"""Super Admin work: figures, administrators, location details, prices, commission and monitoring.
An Admin can read the figures and prices of the assigned locations here, and change only what a Super Admin allowed."""
import asyncio
import re
import time
from datetime import date, datetime, time as clock
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field, field_validator, model_validator

from app import config
from app.database.store import client, hasher, redis_url
from app.modules import push
from app.schemas.forms import Phone
from app.services import figures, locations as L, pricing, regions as R, scope, upkeep as work
from app.services.engine import bus, db, listeners, now, require, run, uid
from app.services.places import plain

Ids = Annotated[list[Annotated[str, Field(max_length=60)]], Field(max_length=2000)]
Permission = Literal['agents', 'workers', 'customers', 'bookings', 'disputes', 'finance', 'pricing', 'availability']
NAME = r'^[^$\x00<>]*$'


class Admin(BaseModel):
    name: str = Field(min_length=2, max_length=100, pattern=NAME)
    phone: Phone
    email: str = Field(default='', max_length=254, pattern=r'^$|^[^@\s]+@[^@\s]+\.[A-Za-z]{2,}$')
    districts: list[Annotated[str, Field(pattern=r'^\d{1,8}$')]] = Field(default=[], max_length=500, validate_default=True)
    permissions: list[Permission] = list(scope.DEFAULT)

    @field_validator('districts')
    @classmethod
    def somewhere(cls, value):
        """An Admin without a district sees nothing, so an account is never saved without one. To end the access, suspend the account."""
        if not value:
            raise ValueError('Select a state and at least one district for this administrator.')
        return value


class NewAdmin(Admin):
    username: str = Field(pattern=r'^[A-Za-z][A-Za-z0-9_.-]{2,39}$')
    password: str = Field(min_length=12, max_length=128)
    state: str = Field(pattern=r'^\d{1,8}$')


class Place(BaseModel):
    te: str = Field(default='', max_length=100, pattern=NAME)
    city: str = Field(min_length=1, max_length=300, pattern=NAME)
    mandal: str = Field(default='', max_length=100, pattern=NAME)
    pins: list[Annotated[str, Field(pattern=r'^[1-9][0-9]{5}$')]] = Field(default=[], max_length=40)
    lng: float | None = Field(default=None, ge=-180, le=180, allow_inf_nan=False)
    lat: float | None = Field(default=None, ge=-90, le=90, allow_inf_nan=False)
    radiusKm: float | None = Field(default=None, ge=.5, le=100, allow_inf_nan=False)

    @model_validator(mode='after')
    def position(self):
        if (self.lng is None) != (self.lat is None):
            raise ValueError('Latitude and longitude are needed together.')
        if self.radiusKm and self.lng is None:
            raise ValueError('Mark the centre on the map to use a coverage radius.')
        return self


class NewPlace(Place):
    # State and district follow from the city, so nobody can name a parent that does not fit.
    name: str = Field(min_length=2, max_length=100, pattern=r'^[^$\x00<>:|.]+$')


class EditPlace(Place):
    name: str = Field(default='', max_length=100, pattern=r'^[^$\x00<>:|.]*$')


class Offer(BaseModel):
    disabledServices: Ids = []
    disabledCategories: Ids = []


class Rule(BaseModel):
    kind: Literal['commission', 'inspection', 'fixed', 'cancellation', 'discount']
    value: float | None = Field(default=None, ge=0, le=1000000, allow_inf_nan=False)
    location: str = Field(default='', max_length=60)
    category: str = Field(default='', max_length=100)
    service: str = Field(default='', max_length=60)
    start: int = Field(default=0, ge=0, le=4102444800)


FIELDS = {'password': 0, 'notificationPrefs': 0, 'favourites': 0, 'version': 0, 'credentialActions': 0}


def routes(auth):
    router = APIRouter(prefix='/api/platform')

    async def admin(u=Depends(auth)):
        require(u['role'] == 'admin', 403)
        return u

    async def owner(u=Depends(admin)):
        scope.need_super(u)
        return u

    # ---- Figures
    def period(start, end):
        require(not (start and end and start > end), 422)
        return (int(datetime.combine(start, clock.min, figures.IST).timestamp()) if start else 0,
                int(datetime.combine(end, clock.max, figures.IST).timestamp()) if end else 0)

    def filters(state: str = Query('', max_length=80), district: str = Query('', max_length=80), city: str = Query('', max_length=100),
                location: str = Query('', max_length=60), admin: str = Query('', max_length=60), category: str = Query('', max_length=100)):
        return dict(state=state, district=district, city=city, location=location, admin=admin, category=category)

    @router.get('/overview')
    async def overview(start: date | None = None, end: date | None = None, f=Depends(filters), u=Depends(admin)):
        a, b = period(start, end)
        if not u.get('super'):
            f['admin'] = ''
        return await figures.overview(u, a, b, **f)

    @router.get('/records')
    async def records(of: str = Query(pattern=r'^[a-z]{1,12}\.[A-Za-z]{1,24}$'), region: str = Query('', pattern=r'^$|^(state|district|city):[^$\x00]{1,300}$'),
                      start: date | None = None, end: date | None = None, f=Depends(filters), u=Depends(admin)):
        """The records behind one figure, within what this person may see."""
        a, b = period(start, end)
        if not u.get('super'):
            f['admin'] = ''
        found = await figures.records(u, of, a, b, region=region, **f)
        require(found is not None, 404)
        return found

    @router.get('/finance')
    async def finance(start: date | None = None, end: date | None = None, f=Depends(filters), u=Depends(admin)):
        a, b = period(start, end)
        if not u.get('super'):
            f['admin'] = ''
        sel = await figures.selection(u, **f)
        data = await figures.finance(sel, a, b)
        names = {x['lid']: dict(name=x['_id'], city=x.get('city', '')) for x in sel['places']}
        total = data['total']
        return dict(total=total, balanced=total['completedValue'] == total['commissionEarned'] + total['workerEarnings'] and not total['unbalanced'],
                    places=sorted((dict(id=k, **names.get(k, dict(name='', city='')), **v) for k, v in data['places'].items()), key=lambda x: -x['customerPayments']),
                    categories=sorted((dict(name=k, **v) for k, v in data['categories'].items()), key=lambda x: -x['customerPayments']))

    # ---- Administrators
    async def admin_row(x):
        care = await db.admin_assignments.find({'admin': x['_id'], 'active': True}, {'location': 1}).to_list()
        ids = [c['location'] for c in care]
        codes = [i[len(scope.DISTRICT):] for i in ids if i.startswith(scope.DISTRICT)]
        regions = await db.location_divisions.find({'_id': {'$in': ids}}, {'code': 1, 'name': 1, 'te': 1, 'state': 1, 'active': 1}).sort('name', 1).to_list()
        places = await db.localities.find({'$or': [{'lid': {'$in': ids}}, {'districtCode': {'$in': codes}}]}, {'lid': 1, 'city': 1, 'district': 1, 'state': 1, 'active': 1}).sort('_id', 1).to_list()
        return dict({k: v for k, v in x.items() if k not in FIELDS}, districts=[dict(code=r['code'], name=r['name'], te=r.get('te', ''), state=r['state'], active=r.get('active') is not False) for r in regions], locations=[dict(id=p['lid'], name=p['_id'], city=p.get('city', ''), district=p.get('district', ''), active=p.get('active') is not False) for p in places])

    @router.get('/admins')
    async def admins(u=Depends(owner)):
        return [await admin_row(x) async for x in db.users.find({'role': 'admin'}, FIELDS).sort('name', 1)]

    @router.get('/admins/{key}')
    async def admin_detail(key: str, u=Depends(owner)):
        x = await db.users.find_one({'_id': key, 'role': 'admin'}, FIELDS)
        require(x, 404)
        row = await admin_row(x)
        seen = await scope.attach({'_id': key, 'role': 'admin', 'permissions': x.get('permissions')})
        data = await figures.overview(seen)
        areas = seen['scope']['areas']
        ids = await db.agent_assignments.distinct('agent', {'active': True, 'locality': {'$in': areas}})
        return dict(row, bookings=data['bookings'], finance=data['finance'], places=data['places'], workforce=data['workforce'],
                    agents=await db.users.find({'_id': {'$in': ids}}, {'name': 1, 'phone': 1, 'active': 1}).sort('name', 1).to_list(),
                    workers=await db.workers.find({'area': {'$in': areas}}, {'name': 1, 'area': 1, 'requested': 1, 'application': 1, 'state': 1}).sort('name', 1).to_list(300),
                    recent=await db.service_requests.find(scope.jobs(seen), {'service': 1, 'serviceName': 1, 'status': 1, 'area': 1, 'created': 1}).sort('created', -1).to_list(20),
                    activity=await db.audit_logs.find({'actor': key}, {'action': 1, 'at': 1, 'target': 1, 'locality': 1}).sort('at', -1).to_list(50))

    async def assign(s, u, key, codes, state=None):
        """Set the districts of an Admin. Assignments that end are kept as history."""
        ids = {scope.DISTRICT + c for c in codes}
        before = set(await db.admin_assignments.distinct('location', {'admin': key, 'active': True}, session=s))
        found = {x['_id']: x async for x in db.location_divisions.find({'_id': {'$in': list(ids)}, 'retired': {'$ne': True}, 'added': {'$ne': False}}, {'name': 1, 'active': 1, 'stateCode': 1}, session=s)}
        if len(found) != len(ids):
            raise HTTPException(422, 'One of the districts is not available. Add it under States & Districts first.')
        if state and any(x['stateCode'] != state for x in found.values()):
            raise HTTPException(422, 'One of the districts does not belong to the selected state.')
        closed = [found[i]['name'] for i in ids - before if found[i].get('active') is False]
        if closed:
            raise HTTPException(409, ', '.join(sorted(closed)) + ' is inactive. Activate the district before assigning it.')
        stamp = now()
        for i in ids - before:
            await db.admin_assignments.update_one({'_id': key + ':' + i}, {'$set': dict(admin=key, location=i, active=True, assignedBy=u['_id'], at=stamp)}, upsert=True, session=s)
        if before - ids:
            await db.admin_assignments.update_many({'admin': key, 'location': {'$in': list(before - ids)}}, {'$set': dict(active=False, endedBy=u['_id'], endedAt=stamp)}, session=s)
        gone = list(before - ids)
        names = {i: x['name'] for i, x in found.items()}
        names.update({x['_id']: x['name'] async for x in db.location_divisions.find({'_id': {'$in': gone}}, {'name': 1}, session=s)})
        names.update({x['lid']: x['_id'] async for x in db.localities.find({'lid': {'$in': gone}}, {'lid': 1}, session=s)})
        return sorted(names.get(x, x) for x in ids - before), sorted(names.get(x, x) for x in gone)

    @router.post('/admins')
    async def create_admin(a: NewAdmin, u=Depends(owner)):
        key = uid()
        password = await asyncio.to_thread(hasher.hash, a.password)

        async def save(s):
            await db.users.insert_one(dict(_id=key, role='admin', name=a.name.strip(), username=a.username.lower(), phone=a.phone, password=password, active=True, mustChange=True,
                                           created=now(), createdBy=u['_id'], permissions=sorted(set(a.permissions)), **({'email': a.email.lower()} if a.email else {})), session=s)
            added, _ = await assign(s, u, key, a.districts, a.state)
            await scope.record(s, u, 'Administrator created', key, [dict(field='districts', after=added), dict(field='permissions', after=sorted(set(a.permissions)))])
        await run(save)
        return {'id': key}

    @router.post('/admins/{key}')
    async def edit_admin(key: str, a: Admin, u=Depends(owner)):
        async def save(s):
            old = await db.users.find_one({'_id': key, 'role': 'admin'}, session=s)
            require(old, 404)
            fields = dict(name=a.name.strip(), phone=a.phone, permissions=sorted(set(a.permissions)))
            change = {'$set': fields}
            if a.email:
                fields['email'] = a.email.lower()
            elif old.get('email'):
                change['$unset'] = {'email': ''}
            await db.users.update_one({'_id': key}, change, session=s)
            added, removed = await assign(s, u, key, a.districts)
            if added or removed:
                await scope.record(s, u, 'Administrator districts changed', key, [dict(field='added', after=added), dict(field='removed', before=removed)])
            if sorted(old.get('permissions') or []) != fields['permissions']:
                await scope.record(s, u, 'Administrator permissions changed', key, [dict(field='permissions', before=sorted(old.get('permissions') or []), after=fields['permissions'])])
            if any(old.get(k, '') != v for k, v in dict(name=fields['name'], phone=a.phone, email=a.email.lower()).items()):
                await scope.record(s, u, 'Administrator details changed', key)
        await run(save)

    # ---- Locations
    @router.post('/locations')
    async def create_place(a: NewPlace, u=Depends(admin)):
        """A service location that the directory does not list, inside a city, town or village of an assigned district."""
        name = re.sub(r'\s+', ' ', a.name).strip()
        require(len(plain(name)) > 1, 422)
        lid = uid()

        async def save(s):
            city = await R.city_of(a.city, s)
            R.need_local(u, city['districtCode'])
            if city.get('active') is False:
                raise HTTPException(409, f"{city['name']} is inactive, so nothing new can be added or switched on in it.")
            await no_twin(s, city, name)
            district = await R.division('district', city['districtCode'], s)
            await R.known_pins(s, district, a.pins)
            await R.not_in_directory(s, city['districtCode'], name, a.pins)
            await known_mandal(s, district, a.mandal.strip())
            key = await free_name(s, name, city)
            await db.localities.insert_one(dict(_id=key, lid=lid, name=key, key=plain(name), manual=True, enabled=True, active=True, createdAt=now(), activatedAt=now(), activatedBy=u['_id'],
                                                activatedByName=u.get('name', ''), **L.parents(city), **place_fields(a)), session=s)
            await L.log(s, u, 'Location created', key)
            await scope.record(s, u, 'Location created', key)
            return key
        return {'id': lid, 'name': await run(save)}

    async def no_twin(s, city, name, own=None):
        if await db.localities.find_one({'cityId': city['_id'], 'key': plain(name), '_id': {'$ne': own}}, {'_id': 1}, session=s):
            raise HTTPException(409, f"{name} already exists in {city['name']}.")

    async def known_mandal(s, district, name):
        if name and not await db.location_divisions.find_one({'kind': 'mandal', 'districtCode': district['code'], 'name': name, 'retired': {'$ne': True}}, {'_id': 1}, session=s):
            raise HTTPException(422, f"{name} is not a mandal of {district['name']}.")

    async def free_name(s, name, city):
        """Names are unique on the whole platform, so a second place of the same name also carries its city."""
        for option in (name, f"{name} ({city['label']})", f"{name} ({city['label']}, {city['district']})"):
            if not await db.localities.find_one({'_id': option}, {'_id': 1}, collation={'locale': 'en', 'strength': 2}, session=s):
                return option
        raise HTTPException(409, f'{name} already exists.')

    def place_fields(a):
        out = dict(te=a.te.strip(), mandal=a.mandal.strip(), pins=sorted(set(a.pins)), radiusKm=a.radiusKm)
        if a.lng is not None:
            out['location'] = dict(type='Point', coordinates=[a.lng, a.lat])
        return out

    @router.post('/locations/{lid}')
    async def edit_place(lid: str, a: EditPlace, u=Depends(admin)):
        async def save(s):
            old = await db.localities.find_one({'lid': lid}, session=s)
            require(old, 404)
            R.need_local_area(u, old)
            city = await R.city_of(a.city, s)
            fields = place_fields(a)
            fresh = sorted(set(a.pins) - set(old.get('pins') or []))
            if fresh:
                await R.known_pins(s, await R.division('district', city['districtCode'], s), fresh)
            if city['_id'] != old.get('cityId'):
                R.need_local(u, city['districtCode'])
                if old.get('master') and city['districtCode'] != old.get('districtCode'):
                    raise HTTPException(422, f"{old['_id']} belongs to {old['district']} in the government directory. Choose a city, town or village of that district.")
                if city.get('active') is False:
                    raise HTTPException(409, f"{city['name']} is inactive, so nothing new can be added or switched on in it.")
                fields.update(L.parents(city))
            name = re.sub(r'\s+', ' ', a.name).strip()
            known = await db.location_directory.find_one({'_id': old['master']}, {'name': 1}, session=s) if old.get('master') else None
            new = bool(name) and name != old['_id']
            fields['key'] = plain(name if new else (known or {}).get('name') or (old.get('key') if old.get('cityId') else '') or old['_id'])
            if fields['key'] != old.get('key') or 'cityId' in fields:
                await no_twin(s, city, name if new else old['_id'], old['_id']) if new else await no_twin(s, city, fields['key'], old['_id'])
            changes = [dict(field=k, before=old.get(k), after=v) for k, v in fields.items() if k not in ('key', 'cityId', 'stateCode', 'districtCode') and (old.get(k) or None) != (v or None)]
            title = old['_id']
            if new:
                if known:
                    raise HTTPException(409, R.DIRECTORY)
                if await L.in_use(old['_id'], lid, s):
                    raise HTTPException(409, f"{old['_id']} is already used by people or bookings, so its name stays the same. You can change its Telugu name.")
                title = await free_name(s, name, city)
                doc = {**old, **fields, '_id': title, 'name': title}
                await db.localities.delete_one({'_id': old['_id']}, session=s)
                await db.localities.insert_one(doc, session=s)
                await db.audit_logs.update_many({'locality': old['_id']}, {'$set': {'locality': title}}, session=s)
                await db.location_reviews.update_many({'locality': old['_id']}, {'$set': {'locality': title}}, session=s)
                changes.insert(0, dict(field='name', before=old['_id'], after=title))
            else:
                await db.localities.update_one({'lid': lid}, {'$set': fields}, session=s)
            if 'cityId' in fields:
                await db.location_reviews.update_many({'locality': title, 'kind': 'city', 'status': 'Open'}, {'$set': dict(status='Resolved', by=u['_id'], resolvedAt=now())}, session=s)
                await R.refresh(s, {'lid': lid})
            if changes:
                await L.log(s, u, 'Location details changed', title, note=', '.join(x['field'] for x in changes))
                await scope.record(s, u, 'Location details changed', title, changes)
            return title
        return {'id': lid, 'name': await run(save)}

    @router.post('/locations/{lid}/services')
    async def offer(lid: str, a: Offer, u=Depends(admin)):
        """Which categories and services are switched off in one location. Bookings already made are not affected."""
        scope.need(u, 'availability')

        async def save(s):
            old = await db.localities.find_one({'lid': lid}, session=s)
            require(old, 404)
            scope.need_area(u, old['_id'])
            fields = dict(disabledServices=sorted(set(a.disabledServices)), disabledCategories=sorted(set(a.disabledCategories)))
            require(await db.services.count_documents({'_id': {'$in': fields['disabledServices']}}, session=s) == len(fields['disabledServices']), 422)
            require(await db.service_categories.count_documents({'_id': {'$in': fields['disabledCategories']}}, session=s) == len(fields['disabledCategories']), 422)
            await db.localities.update_one({'lid': lid}, {'$set': fields}, session=s)
            await L.log(s, u, 'Service availability changed', old['_id'])
            await scope.record(s, u, 'Service availability changed', old['_id'], [dict(field=k, before=old.get(k) or [], after=v) for k, v in fields.items()])
        await run(save)

    # ---- Prices and commission
    @router.get('/pricing')
    async def prices(location: str = Query('', max_length=60), u=Depends(admin)):
        places = await db.localities.find({} if u.get('scope') is None else {'lid': {'$in': u['scope']['ids']}}, {'lid': 1, 'city': 1}).sort('_id', 1).to_list()
        known = {x['lid'] for x in places}
        if location and location not in known:
            scope.deny()
        rules = await pricing.table()
        base = await pricing.default_commission()
        items = await db.services.find({'archived': {'$ne': True}}, {'name': 1, 'te': 1, 'category': 1, 'pricing': 1, 'active': 1, 'order': 1}).sort([('category', 1), ('order', 1)]).to_list()
        rows = []
        for x in items:
            price, cut, used = pricing.resolve(rules, x, location, base)
            rows.append(dict(id=x['_id'], name=x['name'], te=x.get('te', ''), category=x['category'], active=x.get('active') is not False, catalog=x['pricing'], price=price, commission=cut, rules=used))
        general = rules.get(('commission', '', '', ''))
        history = [x async for x in db.pricing_rules.find({}).sort('seq', -1) if not x['locationId'] or x['locationId'] in known][:300]
        return dict(services=rows, places=[dict(id=x['lid'], name=x['_id'], city=x.get('city', '')) for x in places], history=history,
                    commission=general['value'] if general and general['value'] is not None else base,
                    canEdit=bool(u.get('super') or 'pricing' in u.get('permissions', [])), super=bool(u.get('super')))

    @router.post('/pricing')
    async def set_price(a: Rule, u=Depends(admin)):
        scope.need(u, 'pricing')
        require(not (a.category and a.service), 422)
        if not u.get('super'):
            # A local change never reaches the commission or another location.
            if a.kind == 'commission' or not a.location:
                scope.deny('Only the Super Admin can change this for the whole platform or change the commission.')
        if a.value is not None:
            if a.kind in pricing.PERCENT:
                require(a.value <= 100 and round(a.value, 2) == a.value, 422)
            else:
                require(a.value == int(a.value) and a.value <= 100000, 422)
        value = a.value if a.value is None or a.value != int(a.value) else int(a.value)

        async def save(s):
            if a.location:
                loc = await db.localities.find_one({'lid': a.location}, session=s)
                require(loc, 404)
                scope.need_area(u, loc['_id'])
            if a.category:
                require(await db.service_categories.find_one({'_id': a.category}, session=s), 422)
            if a.service:
                require(await db.services.find_one({'_id': a.service}, session=s), 422)
            if a.start and a.start < now() - 300:
                raise HTTPException(422, 'A change can start now or later, not in the past.')
            old = (await pricing.table(s)).get((a.kind, a.location, a.category, a.service))
            row = await pricing.add(s, u, a.kind, value, a.location, a.category, a.service, a.start)
            await scope.record(s, u, 'Commission changed' if a.kind == 'commission' else 'Price changed', row['_id'],
                               [dict(field=a.kind, before=(old or {}).get('value'), after=value, location=a.location, category=a.category, service=a.service, start=row['from'])])
        await run(save)

    # ---- History and monitoring
    @router.get('/history')
    async def history(offset: int = Query(0, ge=0), limit: int = Query(50, ge=1, le=100), u=Depends(owner)):
        rows = await db.audit_logs.find({'platform': True}).sort('at', -1).skip(offset).limit(limit).to_list()
        ids = {y for x in rows for y in (x.get('actor'), x.get('target')) if y}
        names = {x['_id']: x.get('name', '') async for x in db.users.find({'_id': {'$in': list(ids)}}, {'name': 1})}
        return dict(total=await db.audit_logs.count_documents({'platform': True}), rows=[
            dict(id=x['_id'], at=x['at'], action=x['action'], by=x.get('actorName') or names.get(x.get('actor'), ''), target=names.get(x.get('target')) or (x.get('target', '') if x['action'].startswith(('Location', 'Service', 'State', 'District', 'City')) else ''),
                 changes=x.get('changes', [])) for x in rows])

    @router.get('/monitoring')
    async def monitoring(u=Depends(owner)):
        stamp = now()
        checks = []

        async def check(name, probe):
            began = time.monotonic()
            try:
                note = await asyncio.wait_for(probe(), 4)
                checks.append(dict(name=name, ok=True, ms=round((time.monotonic() - began) * 1000), lastOk=stamp, **(note or {})))
                _seen[name] = stamp
            except Exception as error:
                # The kind of problem only; messages can contain addresses or credentials.
                checks.append(dict(name=name, ok=False, error=type(error).__name__, lastOk=_seen.get(name)))

        async def mongo():
            await client.admin.command('ping')

        async def redis():
            await bus.ping()
        await asyncio.gather(check('MongoDB', mongo), check('Redis', redis))

        async def last(name):
            try:
                value = await bus.get(f'easyfix:{name}:{db.name}')
                return int(value) if value else None
            except Exception:
                return None
        by_requests = config.BY_REQUESTS
        tick, upkeep = (await work.last_pass('dispatch'), await work.last_pass('upkeep')) if by_requests else (await last('tick-last'), await last('maintenance-last'))
        # Beat starts a task every second and the Worker runs it, so a fresh result proves that both work.
        if by_requests:
            absent = dict(ok=False, lastOk=None, error='Testing mode without background services: due work is done only while people use EasyFIX.')
            checks = [dict(absent, name=c['name']) if c['name'] == 'Redis' and config.WITHOUT_REDIS else c for c in checks]
            checks += [dict(absent, name='Celery Worker'), dict(absent, name='Celery Beat')]
        else:
            fresh = bool(tick and tick >= stamp - 15)
            replied = await asyncio.to_thread(_ping) if not fresh else True
            checks.append(dict(name='Celery Worker', ok=bool(replied), lastOk=tick if fresh or not replied else stamp))
            checks.append(dict(name='Celery Beat', ok=fresh, lastOk=tick, **({} if fresh else {'error': 'No scheduled task has finished in the last 15 seconds'})))
        checks.insert(0, dict(name='FastAPI backend', ok=True, lastOk=stamp, since=_started))
        checks.append(dict(absent, name='Live updates', error='Testing mode: pages ask for news every few seconds instead.') if by_requests
                      else dict(name='Live updates', ok=True, lastOk=stamp, connections=len(listeners)))
        late = await db.service_requests.count_documents({'due': {'$lt': stamp - 60}})
        checks.append(dict(name='Scheduled bookings', ok=not late, lastOk=tick, late=late, upkeep=upkeep))
        fields = {'service': 1, 'serviceName': 1, 'area': 1, 'status': 1, 'created': 1, 'scheduled': 1, 'sched.failReason': 1}
        waiting = await db.verification_requests.find({'kind': 'application', 'closed': {'$ne': True}, 'submittedAt': {'$lt': stamp - 3 * 86400}},
                                                      {'worker': 1, 'workerName': 1, 'locality': 1, 'agentName': 1, 'status': 1, 'submittedAt': 1}).sort('submittedAt', 1).to_list(50)
        return dict(at=stamp, checks=checks,
                    dispatch=await db.service_requests.find({'status': 'Unassigned'}, fields).sort('created', -1).to_list(50),
                    failures=await db.system_events.find({}, {'_id': 0, 'task': 1, 'error': 1, 'at': 1}).sort('at', -1).to_list(20), waiting=waiting,
                    upcoming=await db.service_requests.count_documents({'scheduled': {'$gt': stamp}, 'status': {'$nin': ['Completed', 'Cancelled']}}),
                    pushWaiting=await db.notifications.count_documents({'pushDue': {'$lte': stamp - 120, '$gt': stamp - 86400}, 'read': False}), pushEnabled=bool(push.enabled),
                    portals=[dict(role=r, accounts=await db.users.count_documents({'role': r, 'active': True}),
                                  signedIn=len(await db.sessions.distinct('user', {'until': {'$gt': stamp}, 'user': {'$in': await db.users.distinct('_id', {'role': r})}})))
                             for r in ('super_admin', 'admin', 'agent', 'worker', 'customer')])
    return router


_started = now()
_seen = {}


def _ping():
    from celery import Celery
    app = Celery('easyfix-monitor', broker=redis_url)
    app.conf.broker_transport_options = {'global_keyprefix': f'easyfix:{db.name}:', 'socket_connect_timeout': 1}
    app.conf.broker_connection_retry = False
    try:
        return app.control.ping(timeout=1.5)
    except Exception:
        return []
    finally:
        app.close()
