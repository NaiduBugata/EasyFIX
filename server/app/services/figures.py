"""Business figures, always calculated from the stored bookings, payments, commissions, earnings, settlements and refunds."""
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qsl

from fastapi import HTTPException

from app.database.store import db, now
from app.services import scope
from app.services.ledger import balance, paise

IST = timezone(timedelta(hours=5, minutes=30))
CLOSED = ('Completed', 'Cancelled')
SCHEDULED = ('Scheduled', 'Awaiting Worker', 'Confirmed', 'Finding Replacement')
PENDING = ('Requested', 'Searching', 'Acknowledgement required', 'Unassigned')
MONEY = ('customerPayments', 'online', 'cash', 'completedValue', 'commissionEarned', 'commissionCollected', 'commissionOutstanding', 'workerEarnings', 'adjustments',
         'payableToWorkers', 'dueFromWorkers', 'settledToWorkers', 'settledFromWorkers', 'refundsRequested', 'refundsApproved', 'netRevenue')


def group(status):
    return status.lower() if status in CLOSED else 'scheduled' if status in SCHEDULED else 'pending' if status in PENDING else 'active'


def blank():
    return {**dict.fromkeys(MONEY, 0), 'pendingSettlements': 0, 'unbalanced': 0, 'payments': 0}


async def index(table, ids):
    return {x['_id']: x async for x in db[table].find({'_id': {'$in': ids}})}


async def finance(query, start=0, end=0, keep=None):
    """Totals, and the same totals per location and category. The period is the time of payment. Amounts are in paise."""
    payments = await db.payments.find({**query.get('money', {}), **({'at': {'$gte': start, '$lte': end or now()}} if start or end else {})}).to_list()
    ids = [x['_id'] for x in payments]
    jobs = {x['_id']: x async for x in db.service_requests.find({'_id': {'$in': ids}, **query.get('jobs', {})},
            {'service': 1, 'status': 1, 'adjustments': 1, 'locationId': 1, 'worker': 1, 'created': 1})}
    earnings, cuts, settled, refunds = [await index(t, ids) for t in ('worker_earnings', 'commissions', 'settlements', 'refunds')]
    total, places, categories, days = blank(), {}, {}, []
    for p in payments:
        j = jobs.get(p['_id'])
        if not j:
            continue
        key, amount = p['_id'], paise(p)
        row = blank()
        row.update(payments=1, customerPayments=amount)
        row['cash' if p['method'] == 'cash' else 'online'] = amount
        refund = refunds.get(key)
        approved = refund and str(refund['status']).startswith('Approved')
        if refund:
            row['refundsApproved' if approved else 'refundsRequested'] = paise(refund) if approved or refund['status'] == 'Requested' else 0
        if key in cuts and key in earnings:
            b = balance(j, p, earnings[key], cuts[key])
            changes = sum(x['amountPaise'] for x in j.get('adjustments', []))
            done = settled.get(key)
            cut = b['commissionPaise']
            # The platform holds the money of online payments. Of a cash payment it has its share only once a transfer is recorded.
            collected = p['method'] != 'cash' or bool(done)
            row.update(completedValue=amount, commissionEarned=cut, workerEarnings=paise(earnings[key]), adjustments=changes, unbalanced=int(not b['balanced']))
            row['commissionCollected' if collected else 'commissionOutstanding'] = cut
            if done:
                to_platform = done.get('direction', b['direction']) == 'Worker to platform'
                row['settledFromWorkers' if to_platform else 'settledToWorkers'] = paise(done)
            else:
                row['pendingSettlements'] = 1
                if b['direction'] != 'No transfer':
                    row['dueFromWorkers' if b['direction'] == 'Worker to platform' else 'payableToWorkers'] = b['duePaise']
            row['netRevenue'] = cut - changes - (cut if approved else 0)
            days.append((cuts[key]['at'], cut))
        if keep is not None:
            keep.append(dict(row, id=key, at=p['at']))
        for target in (total, places.setdefault(j.get('locationId') or '', blank()), categories.setdefault(j['service'], blank())):
            for k, v in row.items():
                target[k] += v
    return dict(total=total, places=places, categories=categories, commissions=days)


async def selection(u, state='', district='', city='', location='', admin='', category='', region=''):
    """The locations a filter means, within what this person may see. None stands for the whole platform."""
    where = {k: v for k, v in dict(state=state, district=district, city=city, lid=location).items() if v}
    if region:
        kind, _, code = region.partition(':')
        where[{'state': 'stateCode', 'district': 'districtCode', 'city': 'cityId'}[kind]] = code
    if u.get('scope') is not None:
        where['$and'] = [{'lid': {'$in': u['scope']['ids']}}]
    if admin:
        ids = (await scope.attach({'_id': admin, 'role': 'admin'}))['scope']['ids']
        where.setdefault('$and', []).append({'lid': {'$in': ids}})
    chosen = await db.localities.find(where, {'lid': 1, 'active': 1, 'city': 1, 'district': 1, 'state': 1}).sort('_id', 1).to_list()
    limit = None if not where else chosen
    jobs = {} if limit is None else {'locationId': {'$in': [x['lid'] for x in chosen]}}
    areas = {} if limit is None else {'area': {'$in': [x['_id'] for x in chosen]}}
    return dict(places=chosen, limited=limit is not None, money=jobs, jobs={**jobs, **({'service': category} if category else {})}, areas=areas)


# What the records behind a figure are, and the permission a restricted Admin needs to open them.
KINDS = {'bookings': ('booking', 'service_requests', ('service', 'serviceName', 'status', 'area', 'created', 'customer', 'worker')),
         'finance': ('booking', 'service_requests', ('service', 'serviceName', 'status', 'area', 'created', 'customer', 'worker')),
         'customers': ('customer', 'users', ('name', 'phone', 'area', 'active', 'created')),
         'locations': ('location', 'localities', ('city', 'district', 'pins', 'active')),
         'workers': ('worker', 'workers', ('name', 'phone', 'area', 'requested', 'skills', 'application', 'verified', 'state')),
         'agents': ('agent', 'users', ('name', 'phone', 'active')), 'admins': ('admin', 'users', ('name', 'phone', 'active'))}


async def records(u, of, start=0, end=0, **filters):
    """The records one figure of the overview or of the finances counts. None for a figure that does not exist."""
    part, _, name = of.partition('.')
    known = {'bookings': ('total', 'active', 'scheduled', 'pending', 'completed', 'cancelled', 'ended', 'unassigned'), 'customers': ('total', 'active', 'new', 'returning'),
             'locations': ('total', 'active', 'inactive', 'short'), 'finance': (*blank(), 'pendingPayments'),
             'workforce': ('admins', 'agents', 'workers', 'approved', 'working', 'online', 'busy', 'offline', 'pending')}
    if name not in known.get(part, ()):
        return None
    group_of = name if name in ('admins', 'agents') else 'workers' if part == 'workforce' else part
    if group_of == 'admins':
        scope.need_super(u)
    elif group_of != 'locations':
        scope.need(u, group_of)
    keep = {}
    await overview(u, start, end, keep, **filters)
    found = [x if isinstance(x, dict) else dict(id=x) for x in keep.get(of, [])]
    kind, table, fields = KINDS[group_of]
    stored = {x['_id']: x async for x in db[table].find({'_id': {'$in': [x['id'] for x in found]}}, dict.fromkeys(fields, 1))}
    if kind == 'booking':
        names = {x['_id']: x.get('name', '') async for x in db.users.find({'_id': {'$in': list({x.get('customer') for x in stored.values()})}}, {'name': 1})}
        for x in stored.values():
            x['customerName'] = names.get(x.get('customer'), '')
    rows = [dict(stored[x['id']], **{k: x[k] for k in ('amount', 'at') if k in x}) for x in found if x['id'] in stored]
    rows.sort(key=lambda x: (-(x.get('at') or x.get('created') or 0), str(x.get('name') or x['_id'])))
    return dict(kind=kind, rows=rows, total=sum(x['amount'] for x in rows) if part == 'finance' else None)


async def names(u, of, by):
    """The ids behind a figure whose filters come as one text, the way a page keeps them in its address."""
    f = {k: v[:300] for k, v in parse_qsl(by, max_num_fields=12) if k in ('state', 'district', 'city', 'location', 'admin', 'category', 'region')}
    if ':' not in f.get('region', ':') or f.get('region', 'city:').split(':')[0] not in ('state', 'district', 'city') or (f.get('admin') and not u.get('super')):
        raise HTTPException(422, 'Check the filters.')
    found = await records(u, of, **f)
    if found is None:
        raise HTTPException(404, 'Not Found')
    return {x['_id'] for x in found['rows']}


def buckets(start, end, first):
    """Days for a short period, otherwise months; at most the last 24 months."""
    begin = datetime.fromtimestamp(start or first or end, IST)
    finish = datetime.fromtimestamp(end, IST)
    daily = (finish - begin).days <= 45
    keys, at = [], begin.date() if daily else begin.date().replace(day=1)
    while at <= finish.date():
        keys.append(at.isoformat() if daily else at.isoformat()[:7])
        at = at + timedelta(days=1) if daily else (at.replace(day=28) + timedelta(days=4)).replace(day=1)
    return keys[-62:] if daily else keys[-24:], (lambda ts: datetime.fromtimestamp(ts, IST).date().isoformat()[:10 if daily else 7])


async def overview(u, start=0, end=0, keep=None, **filters):
    """`keep`, a dictionary, receives the ids behind every figure, so that a list opened from a figure holds exactly what was counted."""
    ids = {}
    count = lambda name, key: ids.setdefault(name, []).append(key)
    sel = await selection(u, **filters)
    stamp = now()
    until = end or stamp
    period = {'created': {'$gte': start, '$lte': until}} if start or end else {}
    fields = {'status': 1, 'created': 1, 'service': 1, 'serviceName': 1, 'locationId': 1, 'customer': 1, 'worker': 1}
    jobs = await db.service_requests.find({**sel['jobs'], **period}, fields).to_list()
    rows = None if keep is None else []
    money = await finance(sel, start, end, rows)
    config = await db.system_settings.find_one({'_id': 'dispatch'}) or {}
    fresh, crew = config.get('fresh', 90), config.get('cohort', 3)

    tally = dict.fromkeys(('active', 'scheduled', 'completed', 'pending', 'cancelled'), 0)
    places = {x['lid']: dict(id=x['lid'], name=x['_id'], city=x.get('city', ''), active=x.get('active') is not False, bookings=0, completed=0, cancelled=0, workers=0, online=0) for x in sel['places']}
    popular, by_person = {}, {}
    for j in jobs:
        kind = group(j['status'])
        tally[kind] += 1
        count('bookings.' + kind, j['_id'])
        if kind in ('completed', 'cancelled') or j['status'] == 'Unassigned':
            count('bookings.ended', j['_id'])
        if j['status'] == 'Unassigned':
            count('bookings.unassigned', j['_id'])
        name = j.get('serviceName') or j['service']
        popular[name] = popular.get(name, 0) + 1
        if kind != 'cancelled':
            by_person[j['customer']] = by_person.get(j['customer'], 0) + 1
        spot = places.get(j.get('locationId'))
        if spot:
            spot['bookings'] += 1
            if kind in ('completed', 'cancelled'):
                spot[kind] += 1
    failed = sum(j['status'] == 'Unassigned' for j in jobs)
    ended = tally['completed'] + tally['cancelled'] + failed

    names = {x['name']: x for x in places.values()}
    enabled = set(await db.users.distinct('_id', {'role': 'worker', 'active': True}))
    crew_rows = await db.workers.find(sel['areas'], {'area': 1, 'verified': 1, 'application': 1, 'state': 1, 'seen': 1, 'activated': 1, 'agent': 1}).to_list()
    staff = dict(workers=len(crew_rows), approved=0, online=0, busy=0, offline=0, pending=0)
    for w in crew_rows:
        good = w.get('verified') and w.get('application') == 'Approved'
        count('workforce.workers', w['_id'])
        if not good:
            if w.get('application') not in ('Rejected', 'Cancelled'):
                staff['pending'] += 1
                count('workforce.pending', w['_id'])
            continue
        staff['approved'] += 1
        here = w['_id'] in enabled and w.get('activated') is not False
        live = 'busy' if here and w.get('state') == 'busy' else 'online' if here and w.get('state') == 'online' and w.get('seen', 0) >= stamp - fresh else 'offline'
        staff[live] += 1
        for name in ('approved', live, *(['working'] if live != 'offline' else [])):
            count('workforce.' + name, w['_id'])
        if w.get('area') in names:
            names[w['area']]['workers'] += 1
            names[w['area']]['online'] += live != 'offline'
    inside = {'locality': {'$in': [x['_id'] for x in sel['places']]}} if sel['limited'] else {}
    work = await db.agent_assignments.find({'active': True, **inside}, {'agent': 1, 'locality': 1}).to_list()
    ids['workforce.agents'] = list({x['agent'] for x in work}) if sel['limited'] else await db.users.distinct('_id', {'role': 'agent'})
    staff['agents'] = len(ids['workforce.agents'])
    care = [dict(admin=k, location=lid) for k, lids in (await scope.assigned_to(places)).items() for lid in lids]
    ids['workforce.admins'] = list({x['admin'] for x in care}) if sel['limited'] else await db.users.distinct('_id', {'role': 'admin'})
    staff['admins'] = len(ids['workforce.admins'])

    people = await db.users.find({'role': 'customer', **sel['areas']}, {'created': 1}).to_list()
    since = start or stamp - 30 * 86400
    recent = by_person if start or end else {j['customer'] for j in jobs if j['created'] >= since and j['status'] != 'Cancelled'}
    ids.update({'customers.total': [x['_id'] for x in people], 'customers.active': list(recent), 'customers.new': [x['_id'] for x in people if since <= x.get('created', 0) <= until],
                'customers.returning': [k for k, n in by_person.items() if n > 1]})
    customers = {k: len(ids['customers.' + k]) for k in ('total', 'active', 'new', 'returning')}

    waiting = await db.service_requests.find({**sel['jobs'], **period, 'status': {'$in': ['Awaiting payment', 'Cash received']}}, {'total': 1}).to_list()
    total = dict(money['total'], pendingPayments=sum((x.get('total') or 0) * 100 for x in waiting), pendingPaymentCount=len(waiting))

    if keep is not None:
        on = {True: [], False: []}
        for x in places.values():
            on[x['active']].append(x['name'])
        keep.update({**ids, 'bookings.total': [j['_id'] for j in jobs], 'locations.total': on[True] + on[False], 'locations.active': on[True], 'locations.inactive': on[False],
                     'locations.short': [x['name'] for x in places.values() if x['active'] and x['workers'] < crew]})
        for name in blank():
            field = 'customerPayments' if name == 'payments' else name
            keep['finance.' + name] = [dict(id=x['id'], at=x['at'], amount=x['dueFromWorkers'] + x['payableToWorkers'] if name == 'pendingSettlements' else x[field]) for x in rows if x[name]]
        keep['finance.pendingPayments'] = [dict(id=x['_id'], amount=round((x.get('total') or 0) * 100)) for x in waiting]
        return None

    first = min([j['created'] for j in jobs] + [x['created'] for x in people if x.get('created')] or [stamp])
    keys, label = buckets(start, until, first)
    trend = {k: dict(at=k, bookings=0, completed=0, cancelled=0, commission=0, customers=0) for k in keys}
    for j in jobs:
        row = trend.get(label(j['created']))
        if row:
            row['bookings'] += 1
            if j['status'] in CLOSED:
                row[j['status'].lower()] += 1
    for at, cut in money['commissions']:
        if label(at) in trend:
            trend[label(at)]['commission'] += cut
    for x in people:
        if x.get('created') and label(x['created']) in trend:
            trend[label(x['created'])]['customers'] += 1
    for key, row in places.items():
        row.update({k: money['places'].get(key, {}).get(k, 0) for k in ('customerPayments', 'commissionEarned', 'commissionOutstanding')})

    result = dict(
        bookings=dict(tally, total=len(jobs), unassigned=failed, successRate=round(100 * tally['completed'] / ended, 1) if ended else None),
        workforce=staff, customers=customers, finance=total, crew=crew,
        locations=dict(total=len(places), active=sum(x['active'] for x in places.values()), inactive=sum(not x['active'] for x in places.values()),
                       short=sorted(x['name'] for x in places.values() if x['active'] and x['workers'] < crew)),
        places=sorted(places.values(), key=lambda x: (-x['bookings'], x['name'])), trend=list(trend.values()),
        popular=[dict(name=k, bookings=v) for k, v in sorted(popular.items(), key=lambda x: (-x[1], x[0]))[:8]])

    apps = {}
    async for a in db.verification_requests.find({'kind': 'application', **inside}, {'agent': 1, 'status': 1, 'closed': 1}):
        if a.get('agent'):
            row = apps.setdefault(a['agent'], dict(approved=0, rejected=0, pending=0))
            row['approved' if a['status'] == 'Approved' else 'rejected' if a.get('closed') else 'pending'] += 1
    who = {x['_id']: x.get('name', '') async for x in db.users.find({'_id': {'$in': [*apps, *{x['admin'] for x in care}]}}, {'name': 1})}
    result['agents'] = sorted((dict(id=k, name=who.get(k, ''), **v) for k, v in apps.items()), key=lambda x: (-x['approved'], x['name']))
    if u.get('super'):
        board = {}
        for x in care:
            spot = places.get(x['location'])
            if spot:
                row = board.setdefault(x['admin'], dict(id=x['admin'], name=who.get(x['admin'], ''), locations=0, bookings=0, completed=0, cancelled=0, commissionEarned=0))
                row['locations'] += 1
                for k in ('bookings', 'completed', 'cancelled', 'commissionEarned'):
                    row[k] += spot[k]
        result['admins'] = sorted(board.values(), key=lambda x: (-x['bookings'], x['name']))
    return result
