"""Merit points: a 0-100 reliability score (default 100) changed by configurable events.

Every change is recorded in merit_events with the booking, reason and time. The event id is
"<worker>:<booking>:<event>", so the same event can never be applied twice. Admins can reverse an
event; the reversal is recorded as its own event. This sits beside the existing performance merit
(app.services.performance) and is used as a secondary ranking factor in dispatch.
"""
from app.database.store import db, now

DEFAULT_POLICY = {
    'completed': 2,       # Successfully completed service
    'cancel_early': -2,   # Worker cancels more than one hour before service
    'cancel_late': -5,    # Worker cancels within one hour of service
    'unconfirmed': -3,    # Fails to reconfirm availability
    'no_show': -10,       # Confirmed no-show
}
LABELS = {
    'completed': 'Successfully completed service',
    'cancel_early': 'Cancelled more than one hour before service',
    'cancel_late': 'Cancelled within one hour of service',
    'unconfirmed': 'Did not reconfirm availability',
    'no_show': 'Confirmed no-show',
}
START, LOW, HIGH = 100, 0, 100


async def policy(s=None):
    cfg = await db.system_settings.find_one({'_id': 'dispatch'}, session=s) or {}
    return {**DEFAULT_POLICY, **{k: int(v) for k, v in (cfg.get('meritPolicy') or {}).items() if k in DEFAULT_POLICY}}


async def apply(worker, job, event, s, reason='', actor='system'):
    """Apply one merit event inside the caller's transaction. Returns the event, or None if already applied."""
    if not worker or event not in DEFAULT_POLICY:
        return None
    key = f'{worker}:{job}:{event}'
    if await db.merit_events.find_one({'_id': key}, session=s):
        return None
    change = (await policy(s))[event]
    w = await db.workers.find_one({'_id': worker}, {'meritPoints': 1}, session=s)
    if not w:
        return None
    before = w.get('meritPoints', START)
    after = max(LOW, min(HIGH, before + change))
    row = dict(_id=key, worker=worker, job=job, event=event, label=LABELS[event], reason=reason,
               change=after - before, policyChange=change, before=before, after=after, at=now(), actor=actor, reversed=False)
    await db.merit_events.insert_one(row, session=s)
    await db.workers.update_one({'_id': worker}, {'$set': {'meritPoints': after}}, session=s)
    return row


async def reverse(event_id, actor, reason, s):
    """Admin reversal of an incorrect merit event (only once)."""
    row = await db.merit_events.find_one_and_update(
        {'_id': event_id, 'reversed': False, 'event': {'$ne': 'reversal'}},
        {'$set': {'reversed': True, 'reversedBy': actor, 'reversedAt': now(), 'reversalReason': reason}}, session=s)
    if not row:
        return None
    w = await db.workers.find_one({'_id': row['worker']}, {'meritPoints': 1}, session=s) or {}
    before = w.get('meritPoints', START)
    after = max(LOW, min(HIGH, before - row['change']))
    rev = dict(_id=event_id + ':reversal', worker=row['worker'], job=row['job'], event='reversal',
               label='Reversed by administrator: ' + row['label'], reason=reason, change=after - before,
               before=before, after=after, at=now(), actor=actor, reversed=False, reverses=event_id)
    await db.merit_events.insert_one(rev, session=s)
    await db.workers.update_one({'_id': row['worker']}, {'$set': {'meritPoints': after}}, session=s)
    return rev
