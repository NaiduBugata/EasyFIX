"""Scheduled-booking lifecycle: dispatch rounds, retries, confirmation, availability reminders,
worker cancellation, replacement dispatch and deadline handling.

All state lives on the booking document in MongoDB (fields `kind`, `sched`, `due`, `availability`,
`reminderDue`, `assignmentHistory`, `cancelledWorkers`), so the cycle continues when the browser is
closed and resumes after an API or Celery restart. Every step runs in a transaction that matches the
booking's current `due`/`stage`/`reminderDue`, so a step that was already handled (or made outdated by a
cancellation, reassignment or reschedule) does nothing. Times are UTC epoch seconds; messages show IST.
"""
from datetime import datetime, timezone, timedelta
from fastapi import HTTPException
from app.database.store import db, now, uid
from app.services import merit, notices

IST = timezone(timedelta(hours=5, minutes=30))
ACTIVE_STATUSES = ['Completed', 'Cancelled', 'Unassigned']  # statuses that no longer hold a time slot


def settings(cfg):
    cfg = cfg or {}
    return dict(
        window=int(cfg.get('seconds', 30)),                       # acceptance window per round
        retry=int(cfg.get('scheduledRetrySeconds', 7200)),        # two hours between normal rounds
        rounds=int(cfg.get('scheduledMaxRounds', 5)),             # normal rounds, including the first
        final_lead=int(cfg.get('scheduledFinalLead', 1800)),      # last normal round starts this long before service
        replace_every=int(cfg.get('replacementRetrySeconds', 600)),
        replace_rounds=int(cfg.get('replacementMaxRounds', 4)),
        remind_before=int(cfg.get('reminderBefore', 3600)),
        remind_again=int(cfg.get('reminderRepeat', 300)),
        remind_window=int(cfg.get('reminderWindow', 600)),
    )


def when(ts):
    d = datetime.fromtimestamp(ts, IST)
    return d.strftime('%d %b %Y'), d.strftime('%I:%M %p').lstrip('0')


# Notification texts (English, Telugu). Placeholders: {date} {time} {worker}
TEXT = {
    'received': ('Your service request has been received.', 'మీ సేవా అభ్యర్థన అందింది.'),
    'awaiting': ('We have received your scheduled service request. We are currently finding an available service professional and will notify you as soon as your booking is confirmed.',
                 'మీ షెడ్యూల్ చేసిన సేవా అభ్యర్థన మాకు అందింది. అందుబాటులో ఉన్న సేవా నిపుణుడిని వెతుకుతున్నాము. మీ బుకింగ్ నిర్ధారించబడిన వెంటనే మీకు తెలియజేస్తాము.'),
    'confirmed': ('Your EasyFIX service has been confirmed for {date} at {time}. {worker} has been assigned to your booking.',
                  'మీ EasyFIX సేవ {date} న {time} కు నిర్ధారించబడింది. మీ బుకింగ్‌కు {worker} కేటాయించబడ్డారు.'),
    'worker_confirmed': ('You have successfully accepted a scheduled service for {date} at {time}. Please ensure your availability.',
                         'మీరు {date} న {time} కు షెడ్యూల్ చేసిన సేవను విజయవంతంగా అంగీకరించారు. దయచేసి మీ అందుబాటును నిర్ధారించుకోండి.'),
    'remind': ('Your scheduled EasyFIX service starts in one hour. Please confirm your availability.',
               'మీ షెడ్యూల్ చేసిన EasyFIX సేవ ఒక గంటలో ప్రారంభమవుతుంది. దయచేసి మీ అందుబాటును నిర్ధారించండి.'),
    'reconfirmed': ('Your service professional has confirmed their availability.', 'మీ సేవా నిపుణుడు తమ అందుబాటును నిర్ధారించారు.'),
    'replacing': ('Your assigned service professional is unavailable. We are arranging a replacement for your scheduled service. We apologize for the inconvenience.',
                  'మీకు కేటాయించిన సేవా నిపుణుడు అందుబాటులో లేరు. మీ షెడ్యూల్ చేసిన సేవ కోసం మరొకరిని ఏర్పాటు చేస్తున్నాము. అసౌకర్యానికి క్షమించండి.'),
    'replacement': ('A new service professional has been assigned. {worker} will attend on {date} at {time}.',
                    'కొత్త సేవా నిపుణుడు కేటాయించబడ్డారు. {worker} {date} న {time} కు వస్తారు.'),
    'failed': ('We sincerely apologize. We were unable to find an available service professional for your scheduled booking. Please reschedule your service or try again later.',
               'క్షమించండి. మీ షెడ్యూల్ చేసిన బుకింగ్ కోసం అందుబాటులో ఉన్న సేవా నిపుణుడు దొరకలేదు. దయచేసి మీ సేవను రీషెడ్యూల్ చేయండి లేదా తర్వాత మళ్ళీ ప్రయత్నించండి.'),
    'worker_cancelled': ('You cancelled the scheduled service on {date} at {time}. Reason recorded.', 'మీరు {date} న {time} షెడ్యూల్ సేవను రద్దు చేశారు. కారణం నమోదు చేయబడింది.'),
    'worker_unconfirmed': ('You did not confirm availability for the service on {date} at {time}, so it has been reassigned.',
                           '{date} న {time} సేవకు మీరు అందుబాటును నిర్ధారించనందున అది మరొకరికి కేటాయించబడింది.'),
    'worker_released': ('The customer rescheduled the service on {date} at {time}; your assignment was released without penalty.',
                        'వినియోగదారు {date} న {time} సేవను రీషెడ్యూల్ చేశారు; మీ కేటాయింపు జరిమానా లేకుండా విడుదల చేయబడింది.'),
    'admin_failed': ('Scheduled booking #{ref} could not be assigned.', 'షెడ్యూల్ బుకింగ్ #{ref} కేటాయించబడలేదు.'),
}


async def tell(s, user, key, j, kind='booking', **extra):
    date, time_ = when(j.get('scheduled') or now())
    values = dict(date=date, time=time_, worker=extra.pop('worker', ''), ref=j['_id'][-6:])
    en, te = TEXT[key]
    await notices.post(s, user, en.format(**values), te=te.format(**values), job=j['_id'], kind=kind, category='booking', topic=key, **extra)


async def mark(j, s, status, actor='system', note=''):
    await db.service_status_history.insert_one(dict(_id=uid(), job=j['_id'], status=status, actor=actor, note=note, at=now()), session=s)


async def conflict(worker, j, s=None):
    """Another booking of this worker that overlaps the scheduled time (one hour either side)."""
    S = j['scheduled']
    q = {'worker': worker, '_id': {'$ne': j['_id']}, 'status': {'$nin': ACTIVE_STATUSES},
         '$or': [{'scheduled': {'$gt': S - 3600, '$lt': S + 3600}}]}
    if S < now() + 7200:  # an ongoing immediate job only clashes when the slot is near
        q['$or'].append({'scheduled': {'$lte': 0}})
    return await db.service_requests.find_one(q, {'_id': 1}, session=s)


async def _fail(j, s, reason):
    row = await db.service_requests.find_one_and_update(
        {'_id': j['_id'], 'worker': None, 'status': {'$nin': ['Cancelled', 'Completed']}},
        {'$set': {'status': 'Unassigned', 'sched.open': False, 'sched.failed': True, 'sched.failReason': reason, 'sched.failedAt': now()},
         '$unset': {'due': '', 'reminderDue': ''}}, return_document=True, session=s)
    if not row:
        return
    await db.dispatch_offers.delete_many({'job': j['_id']}, session=s)
    await mark(row, s, 'Unassigned', note=reason)
    await tell(s, row['customer'], 'failed', row)
    for who in {'admin', *await db.agent_assignments.distinct('agent', {'locality': row['area'], 'active': True}, session=s)}:
        await tell(s, who, 'admin_failed', row)


async def process(j, eligible, rank, run):
    """Handle a due scheduled booking: close the open round, or start the next one."""
    key, t = j['_id'], now()
    cfg = settings(j.get('config'))
    S = j['scheduled']
    sc = j.get('sched') or {}
    if sc.get('failed') and not sc.get('open'):
        # A failed booking only leaves this state by reschedule, cancellation or an admin's direct offer.
        if j.get('status') == 'Acknowledgement required':
            await db.service_requests.update_one({'_id': key, 'due': j['due']}, {'$set': {'status': 'Unassigned'}, '$unset': {'due': ''}})
        else:
            await db.service_requests.update_one({'_id': key, 'due': j['due']}, {'$unset': {'due': ''}})
        return
    if sc.get('open'):
        async def close(s):
            row = await db.service_requests.find_one({'_id': key, 'due': j['due'], 'stage': j['stage'], 'sched.open': True, 'worker': None}, session=s)
            if not row:
                return
            await db.dispatch_offers.delete_many({'job': key}, session=s)
            if sc.get('mode') == 'replacement':
                nxt = t + cfg['replace_every']
                if sc.get('replacementRounds', 0) >= cfg['replace_rounds'] or nxt >= S - cfg['window']:
                    return await _fail(row, s, 'No replacement professional accepted before the service time')
                await db.service_requests.update_one({'_id': key}, {'$set': {'sched.open': False, 'sched.nextAt': nxt, 'due': nxt}}, session=s)
                return
            if sc.get('rounds', 0) >= cfg['rounds'] or sc.get('final'):
                return await _fail(row, s, f"No professional accepted after {sc.get('rounds', 0)} dispatch rounds")
            final, nxt = False, t + cfg['retry']
            start_by = S - cfg['final_lead']
            if nxt > start_by:
                if t < start_by:
                    nxt, final = start_by, True
                elif S - t > 2 * cfg['window']:
                    nxt, final = t + 1, True
                else:
                    return await _fail(row, s, 'Service time reached without an accepted professional')
            update = {'sched.open': False, 'sched.nextAt': nxt, 'sched.final': final, 'due': nxt, 'status': 'Awaiting Worker'}
            await db.service_requests.update_one({'_id': key}, {'$set': update}, session=s)
            if not sc.get('notifiedAwaiting'):
                await db.service_requests.update_one({'_id': key}, {'$set': {'sched.notifiedAwaiting': True}}, session=s)
                await tell(s, row['customer'], 'awaiting', row)
                await mark(row, s, 'Awaiting Worker')
        await run(close)
        return
    # Start a round. Never send a request that would expire after the service time.
    if t >= S - cfg['window']:
        async def late(s):
            row = await db.service_requests.find_one({'_id': key, 'due': j['due'], 'stage': j['stage'], 'worker': None}, session=s)
            if row:
                await _fail(row, s, 'Service time reached without an accepted professional')
        await run(late)
        return
    replacement = sc.get('mode') == 'replacement'
    if not replacement and sc.get('rounds', 0) >= cfg['rounds']:
        async def done(s):
            row = await db.service_requests.find_one({'_id': key, 'due': j['due'], 'stage': j['stage'], 'worker': None}, session=s)
            if row:
                await _fail(row, s, f"No professional accepted after {sc.get('rounds', 0)} dispatch rounds")
        await run(done)
        return
    radius = max((j.get('config') or {}).get('radii', [2, 5, 10]))
    pool = await eligible({**j, 'skip': j.get('cancelledWorkers', [])}, radius)
    pool.sort(key=lambda w: rank(w, j, replacement))
    stage = j['stage'] + 1
    until = t + cfg['window']

    async def start(s):
        row = await db.service_requests.find_one({'_id': key, 'due': j['due'], 'stage': j['stage'], 'worker': None,
                                                  'status': {'$nin': ['Cancelled', 'Completed']}}, session=s)
        if not row:
            return
        counter = 'sched.replacementRounds' if replacement else 'sched.rounds'
        status = 'Finding Replacement' if replacement else ('Scheduled' if not sc.get('rounds') else 'Awaiting Worker')
        await db.service_requests.update_one({'_id': key}, {
            '$set': {'stage': stage, 'due': until, 'sched.open': True, 'sched.roundEndsAt': until, 'status': status, 'sched.lastRoundAt': t},
            '$inc': {counter: 1}}, session=s)
        await db.dispatch_offers.delete_many({'job': key}, session=s)
        from app.services.performance import estimate
        for w in pool:
            travel = estimate(w['location'], row['location'], (row.get('config') or {}).get('speed', 20)) if (row.get('location') and w.get('location')) else {'km': None, 'minutes': None}
            await db.dispatch_offers.insert_one(dict(
                _id=key + w['_id'], worker=w['_id'], job=key, until=until, area=row['area'], service=row['service'], serviceName=row.get('serviceName', ''), professions=row.get('professions') or [row['service']], problem=row['problem'],
                fee=row['fee'], bookingType='Scheduled', scheduled=S, radius=radius, stage=stage, replacement=replacement, **travel), session=s)
            await db.workers.update_one({'_id': w['_id']}, {'$inc': {'offersIssued': 1}}, session=s)
            await notices.offer(s, w['_id'], row, until, S, message='New scheduled service request', te='కొత్త షెడ్యూల్ సేవా అభ్యర్థన')
        n = (sc.get('replacementRounds', 0) if replacement else sc.get('rounds', 0)) + 1
        await mark(row, s, ('Replacement round ' if replacement else 'Dispatch round ') + str(n), note=f'{len(pool)} eligible professionals')
    await run(start)


async def accept(j, user, offer, run):
    key, t = j['_id'], now()
    cfg = settings(j.get('config'))
    w = await db.workers.find_one({'_id': user})
    replacement = (j.get('sched') or {}).get('mode') == 'replacement'

    async def assign(s):
        if not await db.dispatch_offers.find_one({'_id': key + user, 'stage': offer['stage'], 'until': {'$gt': t}}, session=s):
            raise HTTPException(409, 'This request has expired or was already accepted.')
        if await conflict(user, j, s):
            raise HTTPException(409, 'You already have a booking at this time.')
        S = j['scheduled']
        soon = S - t <= cfg['remind_before']
        availability = (dict(state='requested', requestedAt=t, deadline=t + cfg['remind_window'], second=False) if soon
                        else dict(state='pending', requestAt=S - cfg['remind_before']))
        entry = dict(worker=user, workerName=w.get('name', ''), event='assigned', at=t, replacement=replacement)
        claimed = await db.service_requests.find_one_and_update(
            {'_id': key, 'stage': offer['stage'], 'due': {'$gt': t}, 'worker': None, 'status': {'$nin': ['Cancelled', 'Completed']}},
            {'$set': {'worker': user, 'status': 'Confirmed', 'sched.open': False, 'sched.failed': False, 'confirmedAt': t, 'availability': availability,
                      'reminderDue': (t + cfg['remind_again']) if soon else S - cfg['remind_before']},
             '$unset': {'due': '', 'sched.nextAt': ''}, '$push': {'assignmentHistory': entry}},
            return_document=True, session=s)
        if not claimed:
            raise HTTPException(409, 'This request has expired or was already accepted.')
        await db.workers.update_one({'_id': user}, {'$set': {'last': t}, '$inc': {'offersAccepted': 1}}, session=s)
        await db.dispatch_offers.delete_many({'job': key}, session=s)
        await mark(claimed, s, 'Confirmed', actor=user, note='Replacement assigned' if replacement else 'Worker accepted')
        await tell(s, claimed['customer'], 'replacement' if replacement else 'confirmed', claimed, worker=w.get('name', 'A professional'))
        await tell(s, user, 'worker_confirmed', claimed)
        if soon:
            await tell(s, user, 'remind', claimed, kind='availability')
    await run(assign)


async def remind(j, run):
    """One-hour reminder, one repeat after five minutes, and reassignment after ten minutes without reply."""
    key, t = j['_id'], now()
    cfg = settings(j.get('config'))
    av = j.get('availability') or {}

    async def step(s):
        row = await db.service_requests.find_one({'_id': key, 'reminderDue': j['reminderDue'], 'status': 'Confirmed', 'worker': j.get('worker')}, session=s)
        if not row or not row.get('worker'):
            return
        if av.get('state') == 'pending':
            await db.service_requests.update_one({'_id': key}, {'$set': {
                'availability.state': 'requested', 'availability.requestedAt': t, 'availability.deadline': t + cfg['remind_window'],
                'availability.second': False, 'reminderDue': t + cfg['remind_again']}}, session=s)
            await tell(s, row['worker'], 'remind', row, kind='availability')
            return 'requested'
        if av.get('state') == 'requested' and not av.get('second'):
            await db.service_requests.update_one({'_id': key}, {'$set': {'availability.second': True, 'availability.secondAt': t,
                                                                         'reminderDue': av.get('deadline', t)}}, session=s)
            await tell(s, row['worker'], 'remind', row, kind='availability')
            return 'second'
        if av.get('state') == 'requested':
            await merit.apply(row['worker'], key, 'unconfirmed', s, reason='No reply to availability reminder')
            await tell(s, row['worker'], 'worker_unconfirmed', row)
            await _release(row, s, 'unconfirmed', 'Did not confirm availability')
            return 'released'
    result = await run(step)
    return result


async def _release(row, s, event, reason, actor='system', notify=True):
    """Remove the worker from the booking and start a separate replacement cycle."""
    t = now()
    entry = dict(worker=row['worker'], event=event, reason=reason, at=t, actor=actor)
    await db.service_requests.update_one({'_id': row['_id']}, {
        '$set': {'worker': None, 'status': 'Finding Replacement', 'sched.mode': 'replacement', 'sched.open': False,
                 'sched.replacementRounds': 0, 'due': t, 'availability': None, 'lastCancellation': entry},
        '$unset': {'reminderDue': '', 'confirmedAt': ''},
        '$push': {'assignmentHistory': entry}, '$addToSet': {'cancelledWorkers': row['worker']}}, session=s)
    await db.dispatch_offers.delete_many({'job': row['_id']}, session=s)
    await mark(row, s, 'Finding Replacement', actor=actor, note=reason)
    if notify:
        await tell(s, row['customer'], 'replacing', row)


async def confirm(key, user, run):
    t = now()

    async def go(s):
        row = await db.service_requests.find_one_and_update(
            {'_id': key, 'worker': user, 'status': 'Confirmed', 'availability.state': {'$in': ['pending', 'requested']}},
            {'$set': {'availability.state': 'confirmed', 'availability.confirmedAt': t}, '$unset': {'reminderDue': ''}},
            return_document=True, session=s)
        if not row:
            raise HTTPException(409, 'Availability confirmation is not open for this booking.')
        await mark(row, s, 'Availability confirmed', actor=user)
        await tell(s, row['customer'], 'reconfirmed', row)
    await run(go)


async def worker_cancel(key, user, reason, run):
    reason = (reason or '').strip()
    if len(reason) < 4:
        raise HTTPException(422, 'Enter a cancellation reason.')
    t = now()

    async def go(s):
        row = await db.service_requests.find_one({'_id': key, 'worker': user, 'kind': 'scheduled', 'status': 'Confirmed'}, session=s)
        if not row:
            raise HTTPException(409, 'Only a confirmed scheduled booking that has not started can be cancelled.')
        event = 'cancel_early' if row['scheduled'] - t > 3600 else 'cancel_late'
        await merit.apply(user, key, event, s, reason=reason, actor=user)
        await db.audit_logs.insert_one(dict(_id=uid(), actor=user, action='Worker cancelled scheduled booking', target=key, reason=reason, at=t), session=s)
        await tell(s, user, 'worker_cancelled', row)
        await _release(row, s, 'cancelled', reason, actor=user)
    await run(go)


async def no_show(key, admin, reason, run):
    async def go(s):
        row = await db.service_requests.find_one({'_id': key, 'kind': 'scheduled', 'worker': {'$ne': None},
                                                  'status': {'$in': ['Confirmed', 'On the way']}}, session=s)
        if not row:
            raise HTTPException(409, 'No assigned professional to mark as a no-show.')
        if row['scheduled'] > now():
            raise HTTPException(409, 'A no-show can only be confirmed after the scheduled time.')
        await merit.apply(row['worker'], key, 'no_show', s, reason=reason or 'Confirmed no-show', actor=admin)
        await db.service_assignments.update_many({'job': key, 'active': True}, {'$set': {'active': False, 'reason': 'no_show'}}, session=s)
        await db.service_requests.update_one({'_id': key}, {'$set': {'worker': None, 'status': 'Unassigned', 'sched.failed': True,
                                                                     'sched.failReason': 'Assigned professional did not attend'},
                                                            '$push': {'assignmentHistory': dict(worker=row['worker'], event='no_show', reason=reason, at=now(), actor=admin)},
                                                            '$unset': {'due': '', 'reminderDue': ''}}, session=s)
        await mark(row, s, 'Unassigned', actor=admin, note='No-show confirmed')
        await tell(s, row['customer'], 'failed', row)
    await run(go)


def restart(j):
    """Fields that start a fresh normal dispatch cycle (new booking or reschedule)."""
    return {'sched': dict(rounds=0, replacementRounds=0, mode='normal', open=False, final=False, failed=False, notifiedAwaiting=False),
            'due': now(), 'status': 'Scheduled', 'worker': None, 'availability': None, 'cancelledWorkers': []}


async def tick(dispatch, run):
    """Durable scheduler step, called every second by Celery beat (or the API's fallback loop)."""
    async for j in db.service_requests.find({'reminderDue': {'$lte': now()}, 'status': 'Confirmed'}, {'_id': 1}):
        row = await db.service_requests.find_one({'_id': j['_id']})
        if row and row.get('reminderDue') is not None and row['reminderDue'] <= now():
            result = await remind(row, run)
            if result == 'released':
                await dispatch(j['_id'])
