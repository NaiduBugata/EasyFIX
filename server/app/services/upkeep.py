"""Regular work that is not started by a person: maintenance, and catching up on due work without a scheduler.

With the full infrastructure Celery Beat and the Celery Worker do all of this. With EASYFIX_BACKGROUND=requests, a testing mode for
hosts without them, the requests of signed-in people do it instead: only while somebody uses EasyFIX, and in short, bounded passes."""
import asyncio
import logging
import time
from datetime import datetime, timedelta, timezone

from pymongo.errors import DuplicateKeyError

from app.database.store import db, now
from app.modules import push
from app.modules.workspace import notify
from app.services.engine import process_due, run

EVERY = 2       # seconds between two looks for due dispatch rounds on one server instance
UPKEEP = 60     # seconds between two maintenance passes
LIMIT = 5       # seconds one pass may take; what is left waits for the next one
_next = 0.0


async def maintenance():
    stamp = now()
    await db.sessions.delete_many({'until': {'$lte': stamp}})
    await push.clean()
    from app.services.allocation import recover_unassigned_allocations
    await recover_unassigned_allocations(actor='celery-beat')
    settings = await db.system_settings.find_one({'_id': 'dispatch'}) or {}
    await db.workers.update_many({'state': 'online', 'seen': {'$lt': stamp - settings.get('fresh', 90)}}, {'$set': {'state': 'offline'}})
    await db.workers.update_many({'state': 'unavailable', 'pauseUntil': {'$gt': 0, '$lte': stamp}},
                                 {'$set': {'state': 'offline', 'preferredState': 'offline', 'unavailableNote': ''}, '$unset': {'pauseUntil': ''}})
    from app.services.performance import recalculate
    async for snapshot in db.merit_scores.find({'at': {'$lt': stamp - 86400}}, {'_id': 1}):
        async def refresh(s):
            key = snapshot['_id']
            if await db.merit_scores.find_one({'_id': key, 'at': {'$lt': stamp - 86400}}, session=s):
                await recalculate(key, s)
        await run(refresh)
    for flag, query in [
        ('reminded', {'status': {'$in': ['Scheduled', 'Confirmed']}, 'scheduled': {'$gt': stamp, '$lte': stamp + 900}}),
        ('overdue', {'status': {'$in': ['Assigned', 'On the way']}, 'expected': {'$lt': stamp}}),
    ]:
        query[flag] = {'$ne': True}
        async for job in db.service_requests.find(query, {'_id': 1}):
            async def send(s):
                row = await db.service_requests.find_one_and_update(dict(query, _id=job['_id']), {'$set': {flag: True}}, session=s)
                if not row:
                    return
                name = row.get('serviceName') or row['service']
                if flag == 'reminded':
                    await notify(s, row['customer'], 'Upcoming service within 15 minutes: ' + name, category='booking', job=row['_id'])
                    if row.get('worker'):
                        await notify(s, row['worker'], 'Upcoming assigned service within 15 minutes: ' + name, category='booking', job=row['_id'])
                else:
                    for who in ('admin', row['customer'], row['worker']):
                        await notify(s, who, 'Arrival overdue: ' + row['_id'], body=name + ', #' + row['_id'][-6:].upper(), category='booking', job=row['_id'])
            await run(send)


async def _claim(name, seconds):
    """Whether this request does the pass. MongoDB keeps the turn, so several server instances never work at the same time."""
    try:
        await db.limits.find_one_and_update(
            {'_id': 'pass:' + name, 'until': {'$lte': now()}},
            {'$set': {'until': now() + seconds, 'expires': datetime.now(timezone.utc) + timedelta(days=30)}}, upsert=True)
        return True
    except DuplicateKeyError:
        return False


async def _done(name, wait):
    await db.limits.update_one({'_id': 'pass:' + name}, {'$set': {'until': now() + wait, 'at': now()}})


async def last_pass(name):
    return ((await db.limits.find_one({'_id': 'pass:' + name})) or {}).get('at')


async def catch_up():
    """Due dispatch rounds, availability reminders and maintenance within the current request. It never makes that request fail.
    Every step is a transaction that checks the state of the booking, so an interrupted or repeated pass changes nothing twice."""
    global _next
    if time.monotonic() < _next:
        return
    _next = time.monotonic() + EVERY
    try:
        async with asyncio.timeout(LIMIT):
            if await _claim('dispatch', 3 * LIMIT):
                await process_due(limit=20)
                await push.deliver()
                await _done('dispatch', 1)
            if await _claim('upkeep', UPKEEP):
                await maintenance()
                await _done('upkeep', UPKEEP)
    except Exception as error:
        logging.warning('A pass over due work was not finished (%s)', type(error).__name__)
