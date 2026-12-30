"""The service catalog: Category -> Service -> required professions and skills -> pricing -> availability.

`service_categories` keeps its original ids, because bookings, reports and worker skills refer to them.
`services` holds the individual services customers book. `professions` holds the trades and extra skills that
Agents verify; a worker's `skills` list contains their ids. `media` describes catalog images, whose files are
public and stored apart from the private verification documents.
"""
import asyncio
import base64
import hashlib
import io
import json
import re

from fastapi import HTTPException
from PIL import Image, ImageOps

from app.database.store import db, now, root, uid
from app.services import files

LIVE = {'active': {'$ne': False}, 'archived': {'$ne': True}}
UNAVAILABLE = 'This service is currently unavailable.'
NOT_HERE = 'This service is not offered in your selected location.'
SIZE = (1200, 900)
CARD = (640, 480)
SMALLEST = (640, 480)
MAX_IMAGE_BYTES = 8 * 1024 * 1024



def plain(name):
    """Names that differ only in case, spacing or punctuation count as the same name."""
    return re.sub(r'[\W_]+', ' ', name or '').strip().casefold()


async def bookable(service_id, area, s=None):
    """The service, its category and the reason it cannot be booked in this locality, if any."""
    item = await db.services.find_one({'_id': service_id, **LIVE}, session=s) if service_id else None
    category = await db.service_categories.find_one({'_id': item['category'], **LIVE}, session=s) if item else None
    if not category:
        raise HTTPException(422, UNAVAILABLE)
    for x in (category, item):
        if x.get('areas') and area not in x['areas']:
            raise HTTPException(422, NOT_HERE)
    off = await db.localities.find_one({'_id': area, '$or': [{'disabledServices': item['_id']}, {'disabledCategories': category['_id']}]}, {'_id': 1}, session=s)
    if off:
        raise HTTPException(422, NOT_HERE)
    return item, category


def skill_query(job):
    """Worker filter for a booking: one of its professions and every required skill."""
    trades = job.get('professions') or [job['service']]
    needed = job.get('skillsRequired') or []
    return {'$in': trades, **({'$all': needed} if needed else {})}


async def known_profession(name, s=None, *, primary=False):
    query = {'_id': name, **LIVE}
    if primary:
        query['kind'] = {'$ne': 'skill'}
    return await db.professions.find_one(query, session=s) if name else None


async def public():
    """What every portal may see: live categories, live services and the professions workers can choose."""
    categories = await db.service_categories.find(LIVE, {'rev': 0}).to_list()
    categories.sort(key=lambda x: (x.get('order', 0), x['_id']))
    rank = {x['_id']: i for i, x in enumerate(categories)}
    items = await db.services.find({'category': {'$in': list(rank)}, **LIVE}, {'rev': 0, 'createdBy': 0, 'updatedBy': 0}).to_list()
    items.sort(key=lambda x: (rank[x['category']], x.get('order', 0), x['name']))
    # Locations that switched something off, and prices that differ from the catalog.
    from app.services import pricing
    places = await db.localities.find({'active': {'$ne': False}}, {'lid': 1, 'disabledServices': 1, 'disabledCategories': 1}).to_list()
    rules = await pricing.table()
    names = [x['_id'] for x in places]
    offered = []
    for x in items:
        off = {p['_id'] for p in places if x['_id'] in (p.get('disabledServices') or []) or x['category'] in (p.get('disabledCategories') or [])}
        if off:
            left = [a for a in x.get('areas') or names if a not in off]
            if not left:
                continue
            x['areas'] = left
        base = x['pricing']
        if rules:
            x['pricing'] = pricing.resolve(rules, dict(x, pricing=base), '', 0)[0]
            local = {p['_id']: pricing.resolve(rules, dict(x, pricing=base), p.get('lid'), 0)[0] for p in places}
            local = {k: v for k, v in local.items() if v != x['pricing']}
            if local:
                x['prices'] = local
        offered.append(x)
    items = offered
    trades = await db.professions.find(LIVE, {'te': 1, 'kind': 1, 'parent': 1, 'order': 1}).to_list()
    trades.sort(key=lambda x: (x.get('kind') == 'skill', x.get('order', 0), x['_id']))
    return dict(services=categories, items=items, professions=trades)


# Images

def _encode(raw, crop=None):
    """Check that the bytes really are a photo, then write it at the one size the catalog uses."""
    if len(raw) > MAX_IMAGE_BYTES:
        raise HTTPException(413, 'The image is larger than 8 MB.')
    try:
        with Image.open(io.BytesIO(raw)) as probe:
            if probe.format not in ('JPEG', 'PNG', 'WEBP') or probe.width * probe.height > 40_000_000 or getattr(probe, 'n_frames', 1) > 1:
                raise ValueError
            probe.verify()
        with Image.open(io.BytesIO(raw)) as source:
            image = ImageOps.exif_transpose(source).convert('RGBA')
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(422, 'Upload a valid JPEG, PNG or WebP photo.')
    flat = Image.new('RGB', image.size, 'white')
    flat.paste(image, mask=image.getchannel('A'))
    if crop:
        w, h = flat.size
        box = (round(crop['x'] * w), round(crop['y'] * h), round((crop['x'] + crop['w']) * w), round((crop['y'] + crop['h']) * h))
        flat = flat.crop((max(0, box[0]), max(0, box[1]), min(w, box[2]), min(h, box[3])))
    if flat.width < SMALLEST[0] or flat.height < SMALLEST[1]:
        raise HTTPException(422, f'The selected part of the photo must be at least {SMALLEST[0]} by {SMALLEST[1]} pixels.')
    made = []
    for size, quality in ((SIZE, 82), (CARD, 80)):
        out = io.BytesIO()
        ImageOps.fit(flat, size, Image.LANCZOS).save(out, 'WEBP', quality=quality, method=5)
        made.append(out.getvalue())
    return made


async def store_image(raw, actor, crop=None, source=None):
    full, card = await asyncio.to_thread(_encode, raw, crop)
    key = uid()

    def write():
        files.write('media', f'{key}.webp', full)
        files.write('media', f'{key}-card.webp', card)
    await asyncio.to_thread(write)
    await db.media.insert_one(dict(_id=key, mime='image/webp', width=SIZE[0], height=SIZE[1], bytes=len(full), cardBytes=len(card),
                                   sha256=hashlib.sha256(full).hexdigest(), created=now(), by=actor, used=False, **({'source': source} if source else {})))
    return key


def decode(value):
    try:
        return base64.b64decode(value, validate=True)
    except Exception:
        raise HTTPException(422, 'Upload a valid JPEG, PNG or WebP photo.')


async def release_images(*keys, stale=0):
    """Remove images nothing shows any more, and uploads that were never saved."""
    query = {'_id': {'$in': [k for k in keys if k]}}
    if stale:
        query = {'$or': [query, {'used': False, 'created': {'$lt': now() - stale}}]}
    async for row in db.media.find(query, {'_id': 1}):
        key = row['_id']
        if await db.services.find_one({'image': key}, {'_id': 1}) or await db.service_categories.find_one({'image': key}, {'_id': 1}):
            continue
        await db.media.delete_one({'_id': key})
        for name in (f'{key}.webp', f'{key}-card.webp'):
            await asyncio.to_thread(files.remove, 'media', name)


# First set-up

async def prepare():
    """Turn the original category list into the full catalog once. Later changes belong to the Admin."""
    await db.services.create_index([('category', 1), ('order', 1)])
    await db.services.create_index('key', unique=True)
    await db.services.create_index('image', sparse=True)
    await db.service_requests.create_index('serviceId', sparse=True)
    await db.audit_logs.create_index([('catalog', 1), ('at', -1)], sparse=True)
    if not await db.service_categories.find_one({}, {'_id': 1}):
        return
    if await db.system_settings.find_one({'_id': 'catalog'}):
        return await category_pictures()
    seeds = json.loads((root / 'seeds' / 'catalog.json').read_text(encoding='utf8'))
    details = {x['id']: x for x in seeds['categories']}
    categories = {x['_id']: x async for x in db.service_categories.find()}
    known = list(details)
    order = sorted(categories, key=lambda k: (known.index(k) if k in details else len(known), k))
    for i, key in enumerate(order):
        extra = {k: v for k, v in details.get(key, {}).items() if k not in ('id', 'photo', 'alt')}
        fields = {'name': key, 'order': i, 'rev': 1, 'archived': False, **extra}
        await db.service_categories.update_one({'_id': key}, {'$set': {k: v for k, v in fields.items() if k not in categories[key]}})
        await db.professions.update_one({'_id': key}, {'$setOnInsert': dict(service=key)}, upsert=True)
        await db.professions.update_one({'_id': key, 'kind': {'$exists': False}}, {'$set': dict(name=key, te=categories[key].get('te', ''), kind='profession', order=i, active=True, archived=False, rev=1)})
    place = {}
    for x in seeds['services']:
        category = categories.get(x['category'])
        if not category or await db.services.find_one({'_id': x['id']}, {'_id': 1}):
            continue
        place[x['category']] = place.get(x['category'], -1) + 1
        image = ''
        photo = root / 'seeds' / 'catalog' / (x['id'] + '.webp')
        if photo.exists():
            image = await store_image(photo.read_bytes(), 'system', source=x.get('photo'))
            await db.media.update_one({'_id': image}, {'$set': {'used': True}})
        await db.services.insert_one(dict(
            _id=x['id'], key=plain(x['category']) + '|' + plain(x['name']), category=x['category'], name=x['name'], te=x['te'], description=x['description'], teDescription=x['teDescription'],
            professions=[x['category']], skills=[], qualifications='', pricing=dict(type='inspection', inspection=category.get('fee', 199), base=0, cancellation=0, quotation=''),
            duration=x.get('duration', 0), areas=[], image=image, alt=x.get('alt', ''), order=place[x['category']], active=True, archived=False, rev=1, created=now(), createdBy='system'))
        if image and not (await db.service_categories.find_one({'_id': x['category']})).get('image'):
            await db.service_categories.update_one({'_id': x['category']}, {'$set': {'image': image, 'alt': x.get('alt', '')}})
    await db.system_settings.update_one({'_id': 'catalog'}, {'$set': {'version': 1, 'at': now()}}, upsert=True)
    await category_pictures()


async def category_pictures():
    """Once: give each category that still borrows the photo of one of its services a picture of its own. Images chosen by the Admin stay."""
    if not (await db.system_settings.update_one({'_id': 'catalog', 'version': 1}, {'$set': {'version': 2}})).modified_count:
        return
    seeds = json.loads((root / 'seeds' / 'catalog.json').read_text(encoding='utf8'))
    for x in seeds['categories']:
        photo = root / 'seeds' / 'categories' / (plain(x['id']).replace(' ', '-') + '.webp')
        row = await db.service_categories.find_one({'_id': x['id']})
        if not row or not photo.exists() or (row.get('image') and not await db.services.find_one({'category': x['id'], 'image': row['image']}, {'_id': 1})):
            continue
        image = await store_image(photo.read_bytes(), 'system', source=x.get('photo'))
        same = {'_id': x['id'], 'image': row['image'] if row.get('image') else {'$in': [None, '']}}
        saved = await db.service_categories.update_one(same, {'$set': {'image': image, 'alt': x.get('alt', '')}, '$inc': {'rev': 1}})
        await db.media.update_one({'_id': image}, {'$set': {'used': bool(saved.modified_count)}})
