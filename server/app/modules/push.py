"""Standards-based Web Push: device subscriptions, preferences and delivery with retries."""
import asyncio
import hashlib
import json
import logging
import os
import re
from datetime import datetime, timedelta, timezone
from typing import Literal
from fastapi import APIRouter, Depends, HTTPException, Query, Request
from pydantic import BaseModel, Field
from pywebpush import webpush, WebPushException
from app.services.engine import db, now, require, signal_change
from app.services.latin import latin
from app.services.notices import CATEGORIES, PRIVATE, present

public = os.getenv('VAPID_PUBLIC_KEY')
private = os.getenv('VAPID_PRIVATE_KEY')
contact = os.getenv('VAPID_SUBJECT')
# Isolated test databases never reach real push services unless a test asks for it.
enabled = bool(public and private and contact and (not db.name.startswith('easyfix_test') or os.getenv('EASYFIX_TEST_PUSH') == '1'))
KEEP = 3600                 # seconds a notification may wait for delivery
RETRY = (10, 45, 180)       # seconds before each new attempt
MAX_DEVICES = 10
ENDPOINT = (r'^https://(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|web\.push\.apple\.com|[a-z0-9.-]+\.notify\.windows\.com)'
            r'/[a-zA-Z0-9_:/?=.%&+~-]+$')


def worded(device, english, telugu=''):
    """A text in the language of the device."""
    lang = device.get('lang')
    return latin(english) if lang == 'te-Latn' else (lang == 'te' and telugu) or english


class Device(BaseModel):
    endpoint: str = Field(max_length=2048, pattern=ENDPOINT)


class Subscription(Device):
    keys: dict[str, str]
    lang: str = Field(default='', pattern=r'^$|^(en|te|te-Latn)$')
    replaces: str = Field(default='', max_length=2048)


class Removal(BaseModel):
    endpoint: str = Field(default='', max_length=2048)


class Preferences(BaseModel):
    enabled: bool


def device_id(endpoint):
    return hashlib.sha256(endpoint.encode()).hexdigest()


def device_name(agent):
    browser = next((name for mark, name in (('Edg/', 'Microsoft Edge'), ('OPR/', 'Opera'), ('Firefox/', 'Firefox'), ('Chrome/', 'Chrome'), ('Safari/', 'Safari')) if mark in agent), 'Browser')
    system = next((name for mark, name in (('Android', 'Android'), ('iPhone', 'iPhone'), ('iPad', 'iPad'), ('Windows', 'Windows'), ('Mac OS', 'Mac'), ('Linux', 'Linux')) if mark in agent), '')
    return browser + (' on ' + system if system else '')


def routes(auth):
    router = APIRouter(prefix='/api')

    @router.get('/push')
    async def config(u=Depends(auth)):
        rows = await db.push_subscriptions.find({'user': u['_id']}, {'name': 1, 'seen': 1}).sort('seen', -1).to_list()
        return {'key': public if enabled else None, 'devices': rows}

    @router.post('/push')
    async def save(a: Subscription, req: Request, u=Depends(auth)):
        require(enabled, 503)
        require(set(a.keys) == {'auth', 'p256dh'} and all(re.fullmatch(r'[A-Za-z0-9_=-]{16,200}', v) for v in a.keys.values()), 422)
        # One document per browser: signing in as someone else moves it to them, so the earlier account stops receiving here.
        await db.push_subscriptions.update_one(
            {'_id': device_id(a.endpoint)},
            {'$set': dict(user=u['_id'], family=req.state.family, lang=a.lang, name=device_name(req.headers.get('user-agent', '')),
                          subscription=dict(endpoint=a.endpoint, keys=a.keys), seen=now()),
             '$unset': {'lapsed': ''}, '$setOnInsert': {'created': now()}},
            upsert=True)
        if a.replaces and a.replaces != a.endpoint:
            await db.push_subscriptions.delete_one({'_id': device_id(a.replaces), 'user': u['_id']})
        extra = await db.push_subscriptions.find({'user': u['_id']}, {'_id': 1}).sort('seen', -1).skip(MAX_DEVICES).to_list()
        if extra:
            await db.push_subscriptions.delete_many({'_id': {'$in': [x['_id'] for x in extra]}})

    @router.post('/push/remove')
    async def remove(a: Removal | None = None, u=Depends(auth)):
        """This device when an endpoint is given, otherwise every device of the signed-in person."""
        query = {'user': u['_id']}
        if a and a.endpoint:
            query['_id'] = device_id(a.endpoint)
        await db.push_subscriptions.delete_many(query)

    @router.post('/push/test')
    async def test(a: Device, u=Depends(auth)):
        require(enabled, 503)
        row = await db.limits.find_one_and_update(
            {'_id': f"push-test:{u['_id']}:{now() // 60}"},
            {'$inc': {'n': 1}, '$setOnInsert': {'expires': datetime.now(timezone.utc) + timedelta(minutes=2)}}, upsert=True, return_document=True)
        require(row['n'] <= 5, 429)
        device = await db.push_subscriptions.find_one({'_id': device_id(a.endpoint), 'user': u['_id']})
        require(device, 404)
        result = await send(device, dict(id='', title='EasyFIX', body=worded(device, 'Notifications are working on this device.', 'ఈ పరికరంలో నోటిఫికేషన్‌లు పని చేస్తున్నాయి.'),
                                         tag='easyfix-test', url=f"/{u['role'].replace('_', '-')}/Notifications"), 60)
        if result != 'ok':
            raise HTTPException(502, 'The push service did not accept the test. Turn browser notifications off and on again.')

    @router.post('/push/preferences')
    async def preferences(a: Preferences, u=Depends(auth)):
        """One choice for the account. It stops alerts on every device; notifications are still stored and listed."""
        await db.users.update_one({'_id': u['_id']}, {'$set': {'notificationPrefs': a.model_dump()}})
        await signal_change()

    @router.get('/notifications')
    async def inbox(q: str = Query('', max_length=80), state: Literal['', 'Unread', 'Read'] = '', category: Literal['', 'offer', *CATEGORIES] = '',
                    sort: Literal['newest', 'oldest'] = 'newest', limit: int = Query(20, ge=1, le=500), u=Depends(auth)):
        """The signed-in person's own notifications, searched, filtered and sorted in the database."""
        where = {'user': u['_id']}
        if state:
            where['read'] = True if state == 'Read' else {'$ne': True}
        if category:
            where['category'] = category
        if q.strip():
            like = {'$regex': re.escape(q.strip()), '$options': 'i'}
            where['$or'] = [{k: like} for k in ('title', 'body', 'titleTe', 'bodyTe', 'message')]
        way = -1 if sort == 'newest' else 1
        rows = await db.notifications.find(where, {k: 0 for k in PRIVATE if k != 'offer'}).sort([('at', way), ('_id', way)]).limit(limit).to_list()
        return dict(rows=[present(x) for x in rows], total=await db.notifications.count_documents(where))

    @router.get('/notifications/earlier')
    async def earlier(before: int, u=Depends(auth)):
        rows = await db.notifications.find({'user': u['_id'], 'at': {'$lte': before}}, {k: 0 for k in PRIVATE if k != 'offer'}).sort('at', -1).limit(100).to_list()
        return [present(x) for x in rows]

    return router


async def send(device, payload, ttl, urgency='normal'):
    """'ok' means the push service accepted the message, not that the device displayed it."""
    try:
        await asyncio.to_thread(
            webpush, subscription_info=device['subscription'], data=json.dumps(payload, ensure_ascii=False),
            vapid_private_key=private, vapid_claims={'sub': contact}, ttl=max(1, int(ttl)), timeout=5,
            headers={'Urgency': urgency, 'Topic': hashlib.sha256(payload['tag'].encode()).hexdigest()[:32]})
        return 'ok'
    except WebPushException as exc:
        code = getattr(exc.response, 'status_code', None)
        if code in (404, 410):
            await db.push_subscriptions.delete_one({'_id': device['_id']})
            return 'gone'
        logging.warning('Web Push not accepted (HTTP %s)', code)
        return 'failed' if code and 400 <= code < 500 and code != 429 else 'retry'
    except Exception as exc:
        logging.warning('Web Push unreachable (%s)', type(exc).__name__)
        return 'retry'


async def devices_of(user):
    """Devices whose sign-in is still valid. Signing out or an expired session stops delivery at once."""
    live = await db.sessions.distinct('family', {'user': user, 'until': {'$gt': now()}})
    return await db.push_subscriptions.find({'user': user, 'family': {'$in': [x for x in live if x]}}).to_list()


def wants_alerts(user):
    return (user.get('notificationPrefs') or {}).get('enabled', True)


def tag_of(row):
    # A job offer, its withdrawal and its assignment replace each other on the device.
    if row.get('offer'):
        return 'offer:' + row['offer'][:-len(row['user'])]
    if row.get('title') == 'Job assigned to you':
        return 'offer:' + row.get('job', '')
    return 'n:' + row['_id']


async def push_row(row):
    done = {'$unset': {'pushDue': ''}}
    offer = row.get('offer') and await db.dispatch_offers.find_one({'_id': row['offer'], 'until': {'$gt': now()}})
    if row.get('offer') and not offer:
        return await db.notifications.update_one({'_id': row['_id']}, done)
    u = await db.users.find_one({'_id': row['user'], 'active': True}, {'role': 1, 'notificationPrefs': 1})
    shown = present(row)
    allowed = u and wants_alerts(u)
    if allowed and u['role'] == 'admin' and not await db.admin_assignments.find_one({'admin': u['_id'], 'location': row.get('locationId'), 'active': True}, {'_id': 1}):
        allowed = False
    sent = row.get('pushSent', [])
    devices = [x for x in await devices_of(row['user']) if x['_id'] not in sent] if allowed else []
    if not devices:
        return await db.notifications.update_one({'_id': row['_id']}, done)
    until = offer['until'] if offer else row['at'] + KEEP

    async def one(device):
        return device['_id'], await send(device, dict(
            id=row['_id'], tag=tag_of(row), url=f"/{u['role'].replace('_', '-')}/Notifications?open={row['_id']}",
            title=worded(device, shown['title'], shown.get('titleTe')), body=worded(device, shown.get('body') or '', shown.get('bodyTe')),
            offer=bool(offer), until=until if offer else 0, inApp=not offer, silent=False), until - now(), 'high' if offer else 'normal')
    results = await asyncio.gather(*(one(x) for x in devices))
    ok = [key for key, result in results if result == 'ok']
    tries = row.get('pushTries', 1)
    change = {'$addToSet': {'pushSent': {'$each': ok}}}
    if any(result == 'retry' for _, result in results) and tries <= len(RETRY) and now() + RETRY[tries - 1] < until:
        change['$set'] = {'pushDue': now() + RETRY[tries - 1], **({'pushState': 'accepted'} if ok else {})}
    else:
        change['$set'] = {'pushState': 'accepted' if ok or sent else 'failed'}
        change['$unset'] = {'pushDue': ''}
    await db.notifications.update_one({'_id': row['_id']}, change)


async def close_offers():
    """Replace browser notifications of offers that were accepted by someone else, withdrawn or have expired."""
    async for row in db.notifications.find({'pushState': 'accepted', 'offer': {'$exists': True}, 'offerClosed': {'$ne': True}, 'at': {'$gt': now() - KEEP}}):
        if await db.dispatch_offers.find_one({'_id': row['offer'], 'until': {'$gt': now()}}):
            continue
        claimed = await db.notifications.find_one_and_update({'_id': row['_id'], 'offerClosed': {'$ne': True}}, {'$set': {'offerClosed': True}})
        job = await db.service_requests.find_one({'_id': row['offer'][:-len(row['user'])]}, {'worker': 1})
        if not claimed or (job and job.get('worker') == row['user']):
            continue
        if not wants_alerts(await db.users.find_one({'_id': row['user']}, {'notificationPrefs': 1}) or {}):
            continue

        async def one(device):
            await send(device, dict(id=row['_id'], tag=tag_of(row), closed=True, url='/worker/Incoming',
                                    title=worded(device, 'Job offer closed', 'పని అభ్యర్థన ముగిసింది'),
                                    body=worded(device, 'This job offer is no longer available.', 'ఈ అభ్యర్థన ఇకపై అందుబాటులో లేదు.')), 120, 'high')
        await asyncio.gather(*(one(x) for x in await devices_of(row['user'])))


async def deliver():
    """Send due notifications. Runs after every scheduler pass; a failure here never affects bookings."""
    if not enabled:
        return
    rows = []
    for _ in range(25):
        # Claiming moves the due time forward, so another process cannot send the same notification.
        row = await db.notifications.find_one_and_update(
            {'pushDue': {'$gt': now() - KEEP, '$lte': now()}, 'read': False},
            {'$set': {'pushDue': now() + 30}, '$inc': {'pushTries': 1}}, sort=[('pushDue', 1)], return_document=True)
        if not row:
            break
        rows.append(row)
    await asyncio.gather(*(push_row(x) for x in rows))
    await close_offers()


async def clean():
    """Drop devices whose sign-in ended without a sign-out."""
    async for device in db.push_subscriptions.find({}, {'user': 1, 'family': 1, 'lapsed': 1}):
        if await db.sessions.find_one({'user': device['user'], 'family': device.get('family') or '-', 'until': {'$gt': now()}}, {'_id': 1}):
            if device.get('lapsed'):
                await db.push_subscriptions.update_one({'_id': device['_id']}, {'$unset': {'lapsed': ''}})
        elif not device.get('lapsed'):
            await db.push_subscriptions.update_one({'_id': device['_id']}, {'$set': {'lapsed': now()}})
        elif device['lapsed'] < now() - 120:
            await db.push_subscriptions.delete_one({'_id': device['_id'], 'lapsed': device['lapsed']})
