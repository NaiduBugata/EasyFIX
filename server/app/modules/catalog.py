"""Admin management of service categories, services, professions and catalog images, and the public images."""
import asyncio
import time
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel, Field, model_validator
from pymongo.errors import DuplicateKeyError

from app.services import catalog as C, files, scope
from app.services.engine import db, now, require, run, uid
from app.services.locations import log

Kind = Literal['categories', 'services', 'professions']
TABLE = {'categories': db.service_categories, 'services': db.services, 'professions': db.professions}
ONE = {'categories': 'category', 'services': 'service', 'professions': 'profession'}
Rupees = Annotated[int, Field(ge=0, le=100000)]
Ids = Annotated[list[str], Field(max_length=30)]
STALE = 'Someone else changed this record. Reload it and apply your change again.'


class Named(BaseModel):
    rev: int = 0
    name: str = Field(min_length=2, max_length=100, pattern=r'^[^$\x00|]+$')
    te: str = Field(default='', max_length=100)
    description: str = Field(default='', max_length=300)
    teDescription: str = Field(default='', max_length=300)
    active: bool = True

    @model_validator(mode='after')
    def trim(self):
        for k, v in self:
            if isinstance(v, str):
                setattr(self, k, v.strip())
        if len(self.name) < 2:
            raise ValueError('Enter a name.')
        return self


class Category(Named):
    fee: Rupees = 199
    image: str = Field(default='', max_length=40)
    alt: str = Field(default='', max_length=160)
    areas: list[str] = Field(default_factory=list, max_length=500)
    problems: list[Annotated[str, Field(min_length=2, max_length=100)]] = Field(default_factory=list, max_length=50)


class Pricing(BaseModel):
    type: Literal['inspection', 'starting'] = 'inspection'
    inspection: Rupees
    base: Rupees = 0
    cancellation: Rupees = 0
    quotation: str = Field(default='', max_length=300)

    @model_validator(mode='after')
    def starting_price(self):
        if self.type == 'starting' and not self.base:
            raise ValueError('Enter the starting price.')
        return self


class Service(Named):
    category: str = Field(min_length=1, max_length=100)
    professions: Ids
    skills: Ids = Field(default_factory=list)
    qualifications: str = Field(default='', max_length=300)
    pricing: Pricing
    duration: int = Field(default=0, ge=0, le=2880)
    areas: list[str] = Field(default_factory=list, max_length=500)
    image: str = Field(default='', max_length=40)
    alt: str = Field(default='', max_length=160)


class Profession(Named):
    kind: Literal['profession', 'skill'] = 'profession'
    parent: str = Field(default='', max_length=100)


MODEL = {'categories': Category, 'services': Service, 'professions': Profession}


class Change(BaseModel):
    action: Literal['activate', 'deactivate', 'archive', 'restore', 'delete', 'move']
    rev: int = 0
    to: str = Field(default='', max_length=100)


class Order(BaseModel):
    ids: list[str] = Field(min_length=1, max_length=500)


class Crop(BaseModel):
    x: float = Field(ge=0, le=1, allow_inf_nan=False)
    y: float = Field(ge=0, le=1, allow_inf_nan=False)
    w: float = Field(gt=0, le=1, allow_inf_nan=False)
    h: float = Field(gt=0, le=1, allow_inf_nan=False)


class Upload(BaseModel):
    data: str = Field(min_length=100, max_length=11_500_000)
    crop: Crop | None = None


async def note(s, u, kind, key, action, changes=()):
    await db.audit_logs.insert_one(dict(_id=uid(), actor=u['_id'], actorName=u.get('name', ''), action=action, target=key,
                                        catalog=f'{ONE[kind]}:{key}', changes=list(changes), at=now(), seq=time.time_ns()), session=s)


async def references(kind, key, s=None):
    """Records that would lose their meaning if this one disappeared."""
    async def count(table, query):
        return await db[table].count_documents(query, session=s)
    if kind == 'services':
        found = {'bookings': await count('service_requests', {'serviceId': key})}
    elif kind == 'categories':
        found = {'services': await count('services', {'category': key}), 'bookings': await count('service_requests', {'service': key})}
    else:
        found = {'services': await count('services', {'$or': [{'professions': key}, {'skills': key}]}),
                 'workers': await count('workers', {'$or': [{'requested': key}, {'skills': key}, {'requestedAdditional': key}]}),
                 'skill requests': await count('skill_approval_requests', {'service': key}),
                 'skills': await count('professions', {'parent': key}),
                 'bookings': await count('service_requests', {'$or': [{'professions': key}, {'skillsRequired': key}, {'professions': {'$exists': False}, 'service': key}]})}
    return {k: v for k, v in found.items() if v}


def listed(found):
    return ', '.join(f'{v} {k[:-1] if v == 1 else k}' for k, v in found.items())


async def coverage_history(s, u, name, before, after):
    """Record the change in the history of every location whose availability it changes."""
    if (before.get('active'), before.get('archived'), sorted(before.get('areas') or [])) == (after.get('active'), after.get('archived'), sorted(after.get('areas') or [])):
        return
    every = set(await db.localities.distinct('_id', {}, session=s))

    def offered(x):
        return set() if x.get('active') is False or x.get('archived') else set(x.get('areas') or every) & every
    old, new = offered(before), offered(after)
    for area in sorted(old ^ new):
        await log(s, u, 'Service enabled' if area in new else 'Service disabled', area, note=name)


_figures = {'until': 0.0, 'data': None}


async def figures():
    """Counts and ratings for the public website, taken from the records themselves. Nothing about a person is included."""
    if _figures['until'] > time.monotonic():
        return _figures['data']
    staff = await db.users.distinct('_id', {'role': 'worker', 'active': True})
    offer = await C.public()
    rated = await db.reviews.aggregate([
        {'$lookup': {'from': 'service_requests', 'localField': '_id', 'foreignField': '_id', 'as': 'job'}},
        {'$match': {'job.serviceId': {'$type': 'string'}}},
        {'$group': {'_id': {'$first': '$job.serviceId'}, 'average': {'$avg': '$rating'}, 'count': {'$sum': 1}}}])
    _figures.update(until=time.monotonic() + 30, data=dict(
        professionals=await db.workers.count_documents({'_id': {'$in': staff}, 'verified': True, 'application': 'Approved', 'activated': {'$ne': False}}),
        locations=await db.localities.count_documents({'active': {'$ne': False}}),
        completed=await db.service_requests.count_documents({'status': 'Completed'}),
        services=len(offer['items']),
        ratings={x['_id']: dict(average=round(x['average'], 1), count=x['count']) async for x in rated}))
    return _figures['data']


def routes(auth):
    router = APIRouter()

    @router.get('/api/public')
    async def public_figures():
        return await figures()

    async def admin(u=Depends(auth)):
        require(u['role'] == 'admin', 403)
        return u

    async def owner(u=Depends(admin)):
        """The catalog belongs to the whole platform, so only a Super Admin changes it."""
        scope.need_super(u)
        return u

    @router.get('/api/media/{key}')
    @router.get('/api/media/{key}/{size}')
    async def media(key: str, size: Literal['card', 'full'] = 'full'):
        row = await db.media.find_one({'_id': key}, {'mime': 1})
        require(row, 404)
        raw = await asyncio.to_thread(files.read, 'media', key + ('-card' if size == 'card' else '') + '.webp')
        require(raw is not None, 404)
        return Response(raw, media_type=row['mime'])

    @router.post('/api/admin/catalog/media')
    async def upload(a: Upload, u=Depends(owner)):
        key = await C.store_image(C.decode(a.data), u['_id'], a.crop.model_dump() if a.crop else None)
        await C.release_images(stale=86400)
        return {'id': key}

    @router.get('/api/admin/catalog')
    async def everything(u=Depends(admin)):
        categories = await db.service_categories.find().sort([('order', 1), ('_id', 1)]).to_list()
        services = await db.services.find({}, {'key': 0}).sort([('order', 1), ('name', 1)]).to_list()
        professions = await db.professions.find().sort([('order', 1), ('_id', 1)]).to_list()
        booked = {x['_id']: x['n'] async for x in await db.service_requests.aggregate([{'$match': {'serviceId': {'$type': 'string'}, **scope.jobs(u)}}, {'$group': {'_id': '$serviceId', 'n': {'$sum': 1}}}])}
        holders = {x['_id']: x['n'] async for x in await db.workers.aggregate([{'$match': {'verified': True, **scope.workers(u)}}, {'$unwind': '$skills'}, {'$group': {'_id': '$skills', 'n': {'$sum': 1}}}])}
        for x in services:
            x['bookings'] = booked.get(x['_id'], 0)
        for x in professions:
            x['workers'] = holders.get(x['_id'], 0)
        return dict(categories=categories, services=services, professions=professions)

    @router.get('/api/admin/catalog/{kind}/{key}')
    async def detail(kind: Kind, key: str, u=Depends(admin)):
        row = await TABLE[kind].find_one({'_id': key})
        require(row, 404)
        history = await db.audit_logs.find({'catalog': f'{ONE[kind]}:{key}'}).sort([('at', -1), ('seq', -1)]).limit(100).to_list()
        result = dict(item=row, uses=await references(kind, key),
                      history=[dict(at=e['at'], action=e['action'], by=e.get('actorName') or 'EasyFIX', changes=e.get('changes', [])) for e in history])
        if kind == 'services':
            result['workers'] = await db.workers.count_documents({'skills': C.skill_query(dict(service=row['category'], professions=row['professions'], skillsRequired=row.get('skills'))), 'verified': True, 'application': 'Approved'})
        return result

    async def checked(kind, body, before, s):
        """The fields to store, after checking every reference they contain."""
        fields = body.model_dump(exclude={'rev'})
        old = before or {}
        for area in fields.get('areas', []):
            if area not in (old.get('areas') or []) and not await db.localities.find_one({'_id': area, 'active': {'$ne': False}}, session=s):
                raise HTTPException(422, f'{area} is not an active service location.')
        if 'areas' in fields:
            fields['areas'] = sorted(set(fields['areas']))
        if fields.get('image') and fields['image'] != old.get('image') and not await db.media.find_one({'_id': fields['image']}, session=s):
            raise HTTPException(422, 'Upload the image again.')
        if kind == 'services':
            category = await db.service_categories.find_one({'_id': fields['category']}, session=s)
            if not category or (category.get('archived') and old.get('category') != fields['category']):
                raise HTTPException(422, 'Choose an existing category.')
            fields['professions'], fields['skills'] = list(dict.fromkeys(fields['professions'])), list(dict.fromkeys(fields['skills']))
            if not fields['professions']:
                raise HTTPException(422, 'Choose at least one required profession.')
            for part, primary in (('professions', True), ('skills', False)):
                for name in fields[part]:
                    if name not in (old.get(part) or []) and not await C.known_profession(name, s, primary=primary):
                        raise HTTPException(422, f'{name} is not an active profession or skill.')
            fields['key'] = C.plain(fields['category']) + '|' + C.plain(fields['name'])
            if await db.services.find_one({'key': fields['key'], '_id': {'$ne': old.get('_id')}}, session=s):
                raise HTTPException(409, 'A service with this name already exists in the category.')
        else:
            wanted = C.plain(fields['name'])
            if not before and '/' in fields['name']:
                raise HTTPException(422, 'Use a name without a slash.')
            async for x in TABLE[kind].find({'_id': {'$ne': old.get('_id')}}, {'name': 1}, session=s):
                if wanted in (C.plain(x['_id']), C.plain(x.get('name'))):
                    raise HTTPException(409, f'A {ONE[kind]} with this name already exists.')
        if kind == 'professions':
            if before:
                # Worker records hold the English name, so it stays as it was approved.
                if C.plain(fields['name']) != C.plain(before['_id']) or fields['kind'] != before.get('kind', 'profession'):
                    raise HTTPException(409, 'The English name and type cannot change once the profession exists. Add a new one instead.')
                fields['name'] = before['_id']
            if fields['kind'] == 'skill':
                parent = await db.professions.find_one({'_id': fields['parent'], 'kind': {'$ne': 'skill'}}, session=s)
                if not parent:
                    raise HTTPException(422, 'Choose the profession this skill belongs to.')
            else:
                fields['parent'] = ''
        return fields

    async def save(kind, body, u, key=''):
        dropped = []

        async def change(s):
            before = await TABLE[kind].find_one({'_id': key}, session=s) if key else None
            require(before or not key, 404)
            if before and before.get('rev', 1) != body.rev:
                raise HTTPException(409, STALE)
            fields = await checked(kind, body, before, s)
            stamp = dict(updated=now(), updatedBy=u['_id'])
            if before:
                was = {**before, 'active': before.get('active') is not False}
                changes = [k for k, v in fields.items() if k != 'key' and was.get(k) != v and not (was.get(k) is None and v in ('', [], 0))]
                if not changes:
                    return before['_id']
                done = await TABLE[kind].update_one({'_id': key, 'rev': before['rev']} if 'rev' in before else {'_id': key}, {'$set': {**fields, **stamp, 'rev': body.rev + 1}}, session=s)
                if not done.matched_count:
                    raise HTTPException(409, STALE)
                names = [k if k != 'pricing' else 'pricing.' + p for k in changes for p in (['x'] if k != 'pricing' else [p for p, v in fields['pricing'].items() if (before.get('pricing') or {}).get(p) != v])]
                await note(s, u, kind, key, 'Updated', names)
                row = {**before, **fields}
                if before.get('image') and before['image'] != fields.get('image'):
                    dropped.append(before['image'])
            else:
                last = await TABLE[kind].find_one({'category': fields['category']} if kind == 'services' else {}, {'order': 1}, sort=[('order', -1)], session=s)
                row = dict(_id=uid() if kind == 'services' else fields['name'], **fields, order=(last or {}).get('order', -1) + 1, archived=False, rev=1, created=now(), createdBy=u['_id'], **stamp)
                if kind == 'categories':
                    row['problem'] = (fields['problems'] or [fields['name']])[0]
                await TABLE[kind].insert_one(row, session=s)
                await note(s, u, kind, row['_id'], 'Created')
            if fields.get('image'):
                await db.media.update_one({'_id': fields['image']}, {'$set': {'used': True}}, session=s)
            if kind != 'professions':
                await coverage_history(s, u, fields['name'], before or {'active': False}, row)
            return row['_id']
        try:
            saved = await run(change)
        except DuplicateKeyError:
            raise HTTPException(409, f'A {ONE[kind]} with this name already exists.')
        await C.release_images(*dropped)
        return {'id': saved}

    @router.post('/api/admin/catalog/categories')
    async def add_category(a: Category, u=Depends(owner)):
        return await save('categories', a, u)

    @router.post('/api/admin/catalog/services')
    async def add_service(a: Service, u=Depends(owner)):
        return await save('services', a, u)

    @router.post('/api/admin/catalog/professions')
    async def add_profession(a: Profession, u=Depends(owner)):
        return await save('professions', a, u)

    @router.post('/api/admin/catalog/{kind}/order')
    async def order(kind: Kind, a: Order, u=Depends(owner)):
        async def change(s):
            rows = await TABLE[kind].find({'_id': {'$in': a.ids}}, {'category': 1}, session=s).to_list()
            require(len(rows) == len(a.ids) == len(set(a.ids)), 409)
            require(kind != 'services' or len({x['category'] for x in rows}) == 1, 422)
            for i, key in enumerate(a.ids):
                await TABLE[kind].update_one({'_id': key}, {'$set': {'order': i}}, session=s)
            await note(s, u, kind, 'order', 'Reordered')
        await run(change)

    @router.post('/api/admin/catalog/categories/{key}')
    async def edit_category(key: str, a: Category, u=Depends(owner)):
        return await save('categories', a, u, key)

    @router.post('/api/admin/catalog/services/{key}')
    async def edit_service(key: str, a: Service, u=Depends(owner)):
        return await save('services', a, u, key)

    @router.post('/api/admin/catalog/professions/{key}')
    async def edit_profession(key: str, a: Profession, u=Depends(owner)):
        return await save('professions', a, u, key)

    @router.post('/api/admin/catalog/{kind}/{key}/status')
    async def status(kind: Kind, key: str, a: Change, u=Depends(owner)):
        dropped = []

        async def change(s):
            row = await TABLE[kind].find_one({'_id': key}, session=s)
            require(row, 404)
            if row.get('rev', 1) != a.rev:
                raise HTTPException(409, STALE)
            if a.action == 'move':
                # Reassign every service of a category, so that the category can be deleted or archived.
                require(kind == 'categories', 422)
                target = await db.service_categories.find_one({'_id': a.to, 'archived': {'$ne': True}}, session=s)
                if not target or a.to == key:
                    raise HTTPException(422, 'Choose another category to move the services to.')
                last = await db.services.find_one({'category': a.to}, {'order': 1}, sort=[('order', -1)], session=s)
                place = (last or {}).get('order', -1)
                async for x in db.services.find({'category': key}, session=s).sort('order', 1):
                    place += 1
                    if await db.services.find_one({'key': C.plain(a.to) + '|' + C.plain(x['name'])}, session=s):
                        raise HTTPException(409, f'{a.to} already has a service named {x["name"]}. Rename one of them first.')
                    await db.services.update_one({'_id': x['_id']}, {'$set': {'category': a.to, 'key': C.plain(a.to) + '|' + C.plain(x['name']), 'order': place, 'updated': now(), 'updatedBy': u['_id']}, '$inc': {'rev': 1}}, session=s)
                    await note(s, u, 'services', x['_id'], f'Moved from {key} to {a.to}')
                await note(s, u, kind, key, f'Services moved to {a.to}')
                return
            if a.action == 'delete':
                found = await references(kind, key, s)
                if found:
                    advice = 'Move or delete its services first, or archive it instead.' if found.get('services') and kind == 'categories' else 'Archive it instead.'
                    raise HTTPException(409, f'This {ONE[kind]} is used by {listed(found)} and cannot be deleted. {advice}')
                await TABLE[kind].delete_one({'_id': key}, session=s)
                await note(s, u, kind, key, f'Deleted {row.get("name", key)}')
                if row.get('image'):
                    dropped.append(row['image'])
                after = {'active': False}
            else:
                after = {'activate': {'active': True, 'archived': False}, 'deactivate': {'active': False}, 'archive': {'active': False, 'archived': True}, 'restore': {'archived': False}}[a.action]
                await TABLE[kind].update_one({'_id': key}, {'$set': {**after, 'updated': now(), 'updatedBy': u['_id'], 'rev': a.rev + 1}}, session=s)
                await note(s, u, kind, key, {'activate': 'Activated', 'deactivate': 'Deactivated', 'archive': 'Archived', 'restore': 'Restored'}[a.action])
            if kind != 'professions':
                await coverage_history(s, u, row.get('name', key), row, {**row, **after})
        await run(change)
        await C.release_images(*dropped)

    return router
