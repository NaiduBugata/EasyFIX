"""Location directory search for every portal, and the Admin's management of service locations."""
import re
from typing import Literal
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from app.schemas.forms import Position
from app.services import catalog as shop, figures, locations as L, regions, scope
from app.services.allocation import recover_unassigned_allocations
from app.services.engine import db, now, require, run
from app.services.places import plain, sound

PUBLIC = {k: 1 for k in ('name', 'te', 'alt', 'type', 'pins', 'offices', 'mandal', 'municipality', 'district', 'state', 'location', 'uninhabited')}
CODE = r'^$|^\d{1,8}$'


class Activate(BaseModel):
    places: list[str] = Field(min_length=1, max_length=200)
    city: str = Field(default='', max_length=300)
    town: str = Field(default='', max_length=60)  # A directory place, for a city that has not been added yet.


class Status(BaseModel):
    locality: str = Field(min_length=1, max_length=120)
    active: bool
    reason: str = Field(default='', max_length=300)


class Destination(Position):
    area: str = Field(min_length=1, max_length=120)
    serviceId: str = Field(min_length=1, max_length=60)
    pinCode: str = Field(default='', pattern=r'^$|^[0-9]{4,10}$')


class AvailabilityCheck(BaseModel):
    addressId: str = Field(default='', max_length=60)
    area: str = Field(default='', max_length=120)
    placeId: str = Field(default='', max_length=120)
    stateCode: str = Field(default='', max_length=20)
    districtCode: str = Field(default='', max_length=20)
    cityId: str = Field(default='', max_length=300)
    city: str = Field(default='', max_length=100)
    pinCode: str = Field(default='', pattern=r'^$|^[0-9]{4,10}$')
    lng: float | None = Field(default=None, ge=-180, le=180, allow_inf_nan=False)
    lat: float | None = Field(default=None, ge=-90, le=90, allow_inf_nan=False)
    serviceId: str = Field(default='', max_length=60)


class Review(BaseModel):
    review: str = Field(min_length=1, max_length=200)
    place: str = Field(default='', max_length=60)


async def rows(where, q, limit, offset, first=()):
    """One page of directory places: exact names first, then towns before colonies before villages."""
    key = plain(q)
    exact = {'$or': [{'$eq': ['$order', key]}, {'$eq': [{'$toLower': '$te'}, key]}]} if key else False
    starts = {'$eq': [{'$indexOfCP': ['$order', key]}, 0]} if key else True
    page = await (await db.location_directory.aggregate([
        {'$match': where},
        {'$project': {**PUBLIC, 'rank': 1, 'first': {'$in': ['$_id', list(first)]},
                      'order': 1, 'score': {'$cond': [exact, 0, {'$cond': [starts, 1, 2]}]}}},
        {'$sort': {'first': -1, 'score': 1, 'rank': 1, 'order': 1, '_id': 1}}, {'$skip': offset}, {'$limit': limit},
    ])).to_list()
    return page


async def configured():
    """Directory id and state of every service location."""
    return {x['master']: x async for x in db.localities.find({'master': {'$type': 'string'}}, {'master': 1, 'active': 1})}


def shown(place, known):
    loc = known.get(place['_id'])
    return dict(id=place['_id'], area=loc['_id'] if loc else None, status='none' if not loc else 'inactive' if loc.get('active') is False else 'active',
                location=(place.get('location') or {}).get('coordinates'),
                **{k: place.get(k) for k in ('name', 'te', 'alt', 'type', 'pins', 'offices', 'mandal', 'municipality', 'district', 'state', 'uninhabited') if place.get(k)})


def older(loc):
    """A service location that is not linked to the directory yet."""
    return dict(id=None, area=loc['_id'], name=loc['_id'], status='inactive' if loc.get('active') is False else 'active', pins=loc.get('pins') or [],
                district=loc.get('district') or loc.get('city', ''), state=loc.get('state', ''), municipality=loc.get('city', ''), type='Locality',
                location=(loc.get('location') or {}).get('coordinates'))


async def served(q, pin, state, district, city, limit, offset):
    """Active service locations only, also those that the directory does not list."""
    where = {**L.ACTIVE, **{k: v for k, v in dict(pins=pin, stateCode=state, districtCode=district, cityId=city).items() if v}}
    places = await db.localities.find(where).to_list()
    listed = {x['_id']: x async for x in db.location_directory.find({'_id': {'$in': [x['master'] for x in places if x.get('master')]}}, {'name': 1, 'alt': 1, 'offices': 1, 'keys': 1, 'officeKeys': 1, 'areaKeys': 1, 'sounds': 1})}
    towns = {x['_id']: x async for x in db.cities.find({'_id': {'$in': [x['cityId'] for x in places if x.get('cityId')]}}, {'name': 1, 'te': 1})}
    key, close = plain(q), sound(q)
    exact, near = [], []
    for x in places:
        known = listed.get(x.get('master'), {})
        town = towns.get(x.get('cityId'), {})
        own = [plain(n) for n in (x['_id'], x.get('te', ''), known.get('name', '')) if n] + (known.get('keys') or [])
        wider = [plain(n) for n in (x.get('city', ''), town.get('name', ''), town.get('te', ''), x.get('mandal', ''), x.get('municipality', '')) if n] + (known.get('officeKeys') or []) + (known.get('areaKeys') or [])
        row = dict(id=x.get('master'), area=x['_id'], name=known.get('name') or x.get('name') or x['_id'], te=x.get('te') or '', type=x.get('type') or 'Locality', status='active', pins=x.get('pins') or [],
                   mandal=x.get('mandal') or '', municipality=x.get('municipality') or x.get('city', ''), city=x.get('city', ''), district=x.get('district', ''), state=x.get('state', ''),
                   location=(x.get('location') or {}).get('coordinates'))
        rank = 0 if not key or key in own else 1 if any(n.startswith(key) for n in own) else 2 if any(n.startswith(key) for n in wider) else None
        if rank is not None:
            exact.append((rank, row['name'].lower(), row))
        elif len(close) > 2 and any(n.startswith(close) for n in [sound(x['_id']), *(known.get('sounds') or [])]):
            near.append((0, row['name'].lower(), row))
    found = [x[2] for x in sorted(exact or near, key=lambda x: x[:2])]
    return dict(rows=found[offset:offset + limit], total=len(found), similar=bool(near and not exact))


def routes(auth):
    router = APIRouter(prefix='/api')
    me = Depends(auth)

    async def admin(u=me):
        require(u['role'] == 'admin', 403)
        return u

    @router.get('/locations/divisions')
    async def divisions(kind: Literal['state', 'district', 'city', 'mandal', 'town'], state: str = Query('', max_length=80), district: str = Query('', max_length=80),
                        all: bool = False, q: str = Query('', max_length=80)):
        """The lists for the dependent filters. By default states, districts and cities are those with an active service location; `all=true` returns the full backend geographical hierarchy."""
        if all and kind in ('state', 'district', 'city'):
            if kind == 'state':
                rows = await db.location_divisions.find({'kind': 'state', 'retired': {'$ne': True}}, {'code': 1, 'name': 1, 'te': 1, 'active': 1, 'added': 1}).sort('name', 1).to_list()
                if rows:
                    return [dict(code=x['code'], name=x['name'], te=x.get('te', ''), active=x.get('active') is not False and x.get('added') is not False) for x in rows]
                names = sorted({x['state'] for x in await db.localities.find({'state': {'$type': 'string', '$gt': ''}}, {'state': 1}).to_list()})
                return [dict(code=n, name=n, te='', active=True) for n in names]
            if kind == 'district':
                where = {'kind': 'district', 'retired': {'$ne': True}, **({'stateCode': state} if state else {})}
                rows = await db.location_divisions.find(where, {'code': 1, 'name': 1, 'te': 1, 'stateCode': 1, 'active': 1, 'added': 1}).sort('name', 1).to_list()
                if rows:
                    return [dict(code=x['code'], name=x['name'], te=x.get('te', ''), state=x['stateCode'], active=x.get('active') is not False and x.get('added') is not False) for x in rows]
                names = sorted({x['district'] for x in await db.localities.find({'district': {'$type': 'string', '$gt': ''}, **({'state': state} if state else {})}, {'district': 1}).to_list()})
                return [dict(code=n, name=n, te='', state=state, active=True) for n in names]
            # kind == 'city' with all=True: configured cities first, plus directory cities/towns/villages for the district
            city_where = {}
            if district:
                city_where = {'$or': [{'districtCode': district}, {'district': district}]}
            elif state:
                city_where = {'$or': [{'stateCode': state}, {'state': state}]}
            configured_cities = await db.cities.find(city_where, {'name': 1, 'label': 1, 'te': 1, 'type': 1, 'pins': 1, 'master': 1, 'active': 1, 'districtCode': 1}).sort('name', 1).to_list()
            key_q = plain(q)
            seen_masters = set()
            out = []
            for x in configured_cities:
                label = x.get('label') or x.get('name') or x['_id']
                if key_q and key_q not in plain(label) and key_q not in plain(x.get('te', '')):
                    continue
                if x.get('master'):
                    seen_masters.add(x['master'])
                out.append(dict(code=x['_id'], name=label, te=x.get('te', ''), type=x.get('type', ''), pins=x.get('pins') or [], active=x.get('active') is not False, master=x.get('master') or ''))
            if district and re.fullmatch(r'\d{1,8}', district):
                dir_where = await L.cities_of(district)
                if seen_masters:
                    dir_where = {'$and': [dir_where, {'_id': {'$nin': list(seen_masters)}}]}
                if key_q:
                    dir_where = {'$and': [dir_where, L.term(q)]}
                dir_rows = await db.location_directory.find(dir_where, {'name': 1, 'te': 1, 'type': 1, 'pins': 1, 'rank': 1, 'mandal': 1}).sort([('rank', 1), ('name', 1)]).limit(200).to_list()
                for x in dir_rows:
                    suffix = f" ({x['mandal']})" if x.get('mandal') and x['mandal'] != x['name'] and x['type'] == 'Village' else ''
                    out.append(dict(code=x['_id'], name=x['name'] + suffix, plainName=x['name'], te=x.get('te', ''), type=x.get('type', ''), pins=x.get('pins') or [], active=False, master=x['_id']))
            return out
        if not re.fullmatch(CODE, state) or not re.fullmatch(CODE, district):
            raise HTTPException(422, 'Invalid region code.')
        if kind in ('state', 'district', 'city'):
            field = {'state': 'stateCode', 'district': 'districtCode', 'city': 'cityId'}[kind]
            above = {**({'stateCode': state} if state else {}), **({'districtCode': district} if district else {})}
            served = [x for x in await db.localities.distinct(field, {**L.ACTIVE, **above}) if x]
            if kind == 'city':
                found = await db.cities.find({'_id': {'$in': served}}, {'name': 1, 'te': 1}).sort('name', 1).to_list()
                return [dict(code=x['_id'], name=x['name'], te=x.get('te', '')) for x in found]
            found = await db.location_divisions.find({'_id': {'$in': [kind + ':' + x for x in served]}}, {'code': 1, 'name': 1, 'te': 1, 'stateCode': 1}).sort('name', 1).to_list()
            return [dict(code=x['code'], name=x['name'], te=x.get('te', ''), state=x['stateCode']) for x in found]
        where = {'retired': {'$ne': True}, **({'stateCode': state} if state else {}), **({'districtCode': district} if district else {})}
        if kind == 'town':
            require(state or district, 422)
            found = await db.location_directory.find({**where, 'type': {'$in': list(L.TOWNS)}}, {'name': 1, 'district': 1, 'sources': 1}).sort('name', 1).to_list()
            return [dict(code=x['_id'].rsplit('-', 1)[1], name=x['name'], district=x['district']) for x in found]
        if kind == 'mandal':
            require(district, 422)
        found = await db.location_divisions.find({'kind': kind, **where}, {'code': 1, 'name': 1, 'stateCode': 1}).sort('name', 1).to_list()
        return [dict(code=x['code'], name=x['name'], state=x['stateCode']) for x in found]

    @router.get('/locations/search')
    async def search(q: str = Query('', max_length=80), pin: str = Query('', pattern=r'^$|^\d{6}$'), state: str = Query('', pattern=CODE), district: str = Query('', pattern=CODE),
                     mandal: str = Query('', pattern=CODE), town: str = Query('', pattern=CODE), kind: str = Query('', max_length=30), city: str = Query('', max_length=300),
                     status: Literal['', 'active', 'inactive', 'none'] = '', limit: int = Query(50, ge=1, le=100), offset: int = Query(0, ge=0, le=100000)):
        """Places of the local directory with their EasyFIX availability."""
        q = q.strip()
        if not pin and re.fullmatch(r'[1-9]\d{5}', q):
            pin, q = q, ''
        if q and len(plain(q)) < 2:
            raise HTTPException(422, 'Type at least two letters.')
        require(q or pin or state or district or city or mandal or town or status, 422)
        if status == 'active':
            return await served(q, pin, state, district, city, limit, offset)
        known = await configured()
        where = {'retired': {'$ne': True}}
        for field, value in (('pins', pin), ('stateCode', state), ('districtCode', district), ('mandalCode', mandal), ('type', kind)):
            if value:
                where[field] = value
        if town:
            where.setdefault('$and', []).append({'$or': [{'municipalityCode': town}, {'_id': 'lgd-t-' + town}]})
        if city:
            city_doc = await db.cities.find_one({'_id': city})
            if city_doc and city_doc.get('districtCode'):
                where.setdefault('$and', []).append(await L.within(city_doc))
            elif city.startswith(('lgd-', 'osm-')):
                dir_city = await db.location_directory.find_one({'_id': city})
                if dir_city:
                    where.setdefault('$and', []).append(await L.within({'name': dir_city['name'], 'districtCode': dir_city['districtCode'], 'master': city, 'pins': dir_city.get('pins') or []}))
        ids = [k for k, x in known.items() if (x.get('active') is not False) == (status != 'inactive')]
        if status:
            where['_id'] = {'$nin': list(known)} if status == 'none' else {'$in': ids}
        active = [k for k, x in known.items() if x.get('active') is not False]
        full, similar = {**where, **(L.term(q) or {})} if q else where, False
        total = await db.location_directory.count_documents(full)
        for part in (1, .7):
            if q and not total and L.close_term(q, part):
                full, similar = {**where, **L.close_term(q, part)}, True
                total = await db.location_directory.count_documents(full)
        found = [shown(x, known) for x in await rows(full, q, limit, offset, active)]
        extra = []
        if not offset and status != 'none' and not (mandal or town or kind):
            loc_query = {'master': None}
            if state:
                loc_query['$or'] = [{'stateCode': state}, {'state': state}]
            if district:
                loc_query['$and'] = [*loc_query.get('$and', []), {'$or': [{'districtCode': district}, {'district': district}]}]
            if city:
                loc_query['$and'] = [*loc_query.get('$and', []), {'$or': [{'cityId': city}, {'city': city}]}]
            async for loc in db.localities.find(loc_query):
                if status and (loc.get('active') is not False) != (status == 'active'):
                    continue
                if (pin and pin in (loc.get('pins') or [])) or (q and any(plain(x).startswith(plain(q)) for x in (loc['_id'], loc.get('city', '')))) or ((status or state or district or city) and not q and not pin):
                    extra.append(older(loc))
        result = dict(rows=extra + found, total=total + len(extra), similar=similar)
        if q and not offset:
            # Offices of that name, so that a place listed only under its post office is still found by PIN code.
            result['offices'] = await db.post_offices.find({'keys': {'$regex': '^' + re.escape(plain(q))}, 'retired': {'$ne': True}, **({'stateCode': state} if state else {})}, {'_id': 0, 'name': 1, 'pin': 1}).sort('name', 1).limit(8).to_list()
        if pin:
            offices = await db.post_offices.find({'pin': pin, 'retired': {'$ne': True}}, {'_id': 0, 'name': 1, 'type': 1}).sort('name', 1).to_list()
            kinds = set(await db.location_directory.distinct('type', {'pins': pin, 'retired': {'$ne': True}}))
            result['pin'] = dict(code=pin, known=bool(offices or kinds), offices=offices, neighbourhoods=bool(kinds & {'Suburb', 'Neighbourhood', 'Locality'}))
        return result

    @router.post('/locations/near')
    async def near(p: Position):
        """What the published outlines say about a position, and the active service locations around it."""
        found = await L.place_at([p.lng, p.lat])
        close = []
        async for loc in db.localities.find({**L.ACTIVE, 'location': {'$ne': None}}, {'location': 1, 'pins': 1, 'city': 1, 'type': 1}):
            km = L.distance(loc['location'], p.point())
            if km <= 25:
                close.append(dict(area=loc['_id'], km=round(km, 1), samePin='pin' in found and found['pin']['code'] in (loc.get('pins') or [])))
        close.sort(key=lambda x: (not x['samePin'], x['km']))
        return dict(**{k: found[k]['name'] for k in found}, active=close[:5])

    @router.post('/locations/resolve')
    async def resolve(p: Position):
        """Everything known about a position: its address parts, the nearest place and the active service location it belongs to."""
        found = await L.place_at([p.lng, p.lat])
        loc = await L.serving(p.point())
        place = await L.nearest_place(p.point(), found)
        code = found['pin']['code'] if 'pin' in found else ''
        base = loc or place or {}
        part = lambda k: found[k]['name'] if k in found else base.get(k, '')
        state_code = base.get('stateCode') or (found.get('district') or {}).get('stateCode', '')
        district_code = base.get('districtCode') or (found.get('district') or {}).get('code', '')
        city_id = (loc or {}).get('cityId', '')
        city_name = (loc or {}).get('city') or base.get('municipality') or (place['name'] if place and place.get('type') in L.CITIES else '')
        if not city_id and district_code and city_name:
            city_doc = await db.cities.find_one({'districtCode': district_code, 'key': plain(city_name)}, {'_id': 1, 'label': 1, 'name': 1})
            if city_doc:
                city_id = city_doc['_id']
                city_name = city_doc.get('label') or city_doc.get('name') or city_name
        return dict(area=loc['_id'] if loc else None, pinCode=code or ((base.get('pins') or [''])[0] if len(base.get('pins') or []) == 1 else ''),
                    mandal=part('mandal'), district=part('district'), state=base.get('state', ''), municipality=base.get('municipality') or '',
                    stateCode=state_code, districtCode=district_code, cityId=city_id, city=city_name,
                    placeId=(loc or {}).get('master') or (place or {}).get('_id') or '', available=bool(loc),
                    place=dict(name=place['name'], te=place.get('te', '')) if place else None,
                    # Codes and PIN code of one directory entry, so that the manual selection opens on lists that contain it.
                    start=dict(pin=(code if place and code in place.get('pins', []) else ''), state=place['stateCode'], district=place['districtCode'], mandal=place.get('mandalCode') or '') if place else None)

    @router.post('/locations/availability')
    async def availability(a: AvailabilityCheck, u=me):
        """Validate geographical service coverage and optional service availability against MongoDB."""
        target = a.model_dump()
        if a.addressId.strip():
            saved = await db.saved_addresses.find_one({'_id': a.addressId.strip()})
            require(saved, 404)
            require(saved['user'] == u['_id'], 403)
            target = {**saved, 'serviceId': a.serviceId}
        return await L.check_address_availability(target, a.serviceId)

    @router.post('/locations/check')
    async def check(a: Destination):
        """Whether a service can be booked at an exact position; the booking itself repeats this."""
        loc = await L.active_locality(a.area, refusal=L.SORRY)
        await shop.bookable(a.serviceId, a.area)
        await L.check_destination(loc, a.point(), a.pinCode)

    # ---- Admin
    @router.get('/service-locations')
    async def service_locations(q: str = Query('', max_length=80), state: str = Query('', max_length=60), district: str = Query('', max_length=80), pin: str = Query('', pattern=r'^\d{0,6}$'),
                                status: Literal['', 'Active', 'Inactive'] = '', agent: str = Query('', max_length=60), of: str = Query('', pattern=r'^$|^locations\.[a-z]{1,12}$'), by: str = Query('', max_length=1000), limit: int = Query(24, ge=1, le=100), offset: int = Query(0, ge=0), u=Depends(admin)):
        mine = u.get('scope')
        every = await db.localities.find({} if mine is None else {'_id': {'$in': mine['areas']}}).sort('_id', 1).to_list()
        assigned = {}
        async for x in db.agent_assignments.find({'active': True}, {'agent': 1, 'locality': 1}):
            assigned.setdefault(x['locality'], []).append(x['agent'])
        key, close = plain(q), sound(q)
        only = await figures.names(u, of, by) if of else None
        def fits(x):
            on = x.get('active') is not False
            names = [x['_id'], x.get('te', ''), x.get('city', ''), x.get('mandal', ''), x.get('municipality', ''), x.get('district', '')]
            return ((only is None or x['_id'] in only) and (not status or on == (status == 'Active')) and (not state or x.get('state') == state) and (not district or x.get('district') == district)
                    and (not pin or any(p.startswith(pin) for p in x.get('pins') or []))
                    and (not agent or (not assigned.get(x['_id']) if agent == '__none__' else agent in assigned.get(x['_id'], [])))
                    and (not key or any(key in plain(n) for n in names if n) or (len(close) > 3 and sound(x['_id']).startswith(close)) or any(p.startswith(key) for p in x.get('pins') or [])))
        chosen = [x for x in every if fits(x)]
        page = chosen[offset:offset + limit]
        ids = [x['_id'] for x in page]
        async def tally(table, match, field):
            return {x['_id']: x['n'] for x in await (await db[table].aggregate([{'$match': match}, {'$group': {'_id': '$' + field, 'n': {'$sum': 1}}}])).to_list()}
        workers = await tally('workers', {'area': {'$in': ids}}, 'area')
        customers = await tally('users', {'role': 'customer', 'area': {'$in': ids}}, 'area')
        last = await db.location_imports.find_one(sort=[('at', -1)])
        return dict(
            rows=[dict(x, active=x.get('active') is not False, agents=len(assigned.get(x['_id'], [])), workers=workers.get(x['_id'], 0), customers=customers.get(x['_id'], 0)) for x in page],
            total=len(chosen), configured=len(every), activeCount=sum(x.get('active') is not False for x in every), inactiveCount=sum(x.get('active') is False for x in every),
            withoutAgent=sum(not assigned.get(x['_id']) for x in every),
            states=sorted({x['state'] for x in every if x.get('state')}), districts=sorted({(x['district'], x.get('state', '')) for x in every if x.get('district') and (not state or x.get('state') == state)}),
            reviews=await db.location_reviews.find({'status': 'Open', 'locality': {'$in': [x['_id'] for x in every if mine is not None or not x.get('districtCode')]}}).sort('at', -1).to_list(),
            directory=dict(at=last['at'], counts=last['counts'], sources=last['sources']) if last else None)

    @router.get('/service-locations/options')
    async def options(kind: Literal['city', 'locality'], district: str = Query(pattern=r'^\d{1,8}$'), city: str = Query('', max_length=300), town: str = Query('', max_length=60),
                      q: str = Query('', max_length=80), limit: int = Query(50, ge=1, le=100), offset: int = Query(0, ge=0, le=100000), u=Depends(admin)):
        """What an Admin can add to an assigned district: its cities, towns and villages, or the places of one of them."""
        regions.need_local(u, district)
        await regions.live_district(district)
        q = q.strip()
        digits = re.fullmatch(r'\d{3,6}', q)
        extra, own = [], {}
        if kind == 'city':
            where = await L.cities_of(district)
            rowsof = await db.cities.find({'districtCode': district, 'key': {'$type': 'string'}}).to_list()
            own = {x['master']: x for x in rowsof if x.get('master')}
            extra = [x for x in rowsof if not x.get('master')]
        elif city or town:
            chosen = await regions.city_of(city) if city else await db.location_directory.find_one({'$and': [await L.cities_of(district), {'_id': town}]})
            if not chosen or (city and chosen['districtCode'] != district):
                raise HTTPException(422, 'This place is not a city, town or village of the chosen district.')
            if town and not city:
                chosen = dict(name=chosen['name'], districtCode=district, master=town, pins=[])
            where = await L.within(chosen)
            extra = await db.localities.find({'cityId': city, 'master': None}).to_list() if city else []
        else:
            where = {'districtCode': district, 'retired': {'$ne': True}}
        known = await configured() if kind == 'locality' else {}
        full, similar, key = where, False, plain(q)
        if digits:
            full = {'$and': [where, {'pins': {'$regex': '^' + q}}]}
        elif len(key) > 1:
            full = {'$and': [where, L.term(q)]}
        total = await db.location_directory.count_documents(full)
        for part in (1, .7):
            if not total and not digits and len(key) > 1 and L.close_term(q, part):
                full, similar = {'$and': [where, L.close_term(q, part)]}, True
                total = await db.location_directory.count_documents(full)
        first = [] if q else list(own) if kind == 'city' else [k for k, x in known.items() if x.get('active') is not False]
        found = await rows(full, '' if digits or len(key) < 2 else q, limit, offset, first)
        state = lambda x: 'active' if x.get('active') is not False else 'inactive'

        def row(x):
            if kind == 'city':
                mine = own.get(x['_id'])
                return dict(shown(x, {}), key=x['_id'], place=x['_id'], city=mine['_id'] if mine else '', status=state(mine) if mine else 'none')
            near = bool(city or town) and x['_id'] != chosen.get('master') and not x.get('municipality') and x.get('mandal') != chosen['name']
            return dict(shown(x, known), key=x['_id'], place=x['_id'], near=near, needsCity=not (city or town) and not x.get('municipality') and x['type'] not in L.CITIES)
        result = [row(x) for x in found]
        if not offset:
            # Places added by hand are not in the directory.
            hit = lambda x: any(p.startswith(q) for p in x.get('pins') or []) if digits else len(key) < 2 or any(plain(n).startswith(key) for n in (x.get('name') or x['_id'], x.get('te', '')))
            by_hand = [dict(key='own:' + x['_id'], place='', city=x['_id'] if kind == 'city' else '', name=x.get('label') or x['_id'], te=x.get('te', ''), type=x.get('type') or '', pins=x.get('pins') or [],
                            mandal=x.get('mandal') or '', district=x.get('district', ''), state=x.get('state', ''), status=state(x)) for x in extra if hit(x)]
            result, total = by_hand + result, total + len(by_hand)
        return dict(rows=result, total=total, similar=similar)

    @router.get('/service-locations/detail')
    async def detail(locality: str = Query(max_length=120), u=Depends(admin)):
        loc = await db.localities.find_one({'_id': locality})
        require(loc, 404)
        scope.need_area(u, locality)
        place = await db.location_directory.find_one({'_id': loc['master']}, {'keys': 0, 'sounds': 0, 'digest': 0, 'areaKeys': 0, 'officeKeys': 0}) if loc.get('master') else None
        shapes = [dict(kind=x['kind'], name=x['name'], shape=x['shape'], source=x['source']) async for x in db.location_boundaries.find(
            {'_id': {'$in': ['pin:' + p for p in (loc.get('pins') or [])[:12]] + ['mandal:' + str(loc.get('mandalCode'))]}, 'retired': {'$ne': True}})]
        ids = await db.agent_assignments.find({'locality': locality, 'active': True}).to_list()
        since = {x['agent']: x.get('assignedAt') for x in ids}
        agents = await db.users.find({'_id': {'$in': list(since)}}, {'name': 1, 'username': 1, 'phone': 1, 'active': 1}).to_list()
        workers = await db.workers.find({'$or': [{'area': locality}, {'areas': locality}]}, {'name': 1, 'skills': 1, 'requested': 1, 'state': 1, 'verified': 1, 'application': 1, 'area': 1, 'verificationStage': 1}).sort('name', 1).to_list(500)
        customers = await db.users.find({'role': 'customer', 'area': locality}, {'name': 1, 'phone': 1, 'active': 1, 'created': 1}).sort('name', 1).to_list(500)
        jobs = await db.service_requests.find({'area': locality}, {'service': 1, 'serviceName': 1, 'status': 1, 'created': 1, 'scheduled': 1, 'worker': 1}).sort('created', -1).to_list(200)
        catalog = await db.service_categories.find({}, {'active': 1, 'archived': 1, 'areas': 1}).to_list()
        categories = {x['_id']: x for x in catalog}
        services = await db.services.find({'archived': {'$ne': True}}).sort([('category', 1), ('order', 1)]).to_list()
        events = await db.audit_logs.find({'locality': locality}).sort('at', -1).to_list(200)
        people = {x['_id']: x.get('name', '') async for x in db.users.find({'_id': {'$in': [y for e in events for y in (e.get('actor'), e.get('agent')) if y]}}, {'name': 1})}
        ready = [set(w.get('skills') or []) for w in workers if w.get('verified')]

        def able(x):
            return sum(1 for have in ready if have & set(x['professions']) and set(x.get('skills') or []) <= have)

        def blocked(x):
            owner = categories.get(x['category']) or {}
            if x['_id'] in (loc.get('disabledServices') or []) or x['category'] in (loc.get('disabledCategories') or []):
                return 'Switched off in this location'
            for row, label in ((owner, 'Category'), (x, 'Service')):
                if row.get('active') is False or row.get('archived'):
                    return label + ' switched off'
                if row.get('areas') and locality not in row['areas']:
                    return 'Limited to other locations'
            return ''
        return dict(
            locality=dict(loc, active=loc.get('active') is not False), place=place, boundaries=shapes, counts=await L.counts(locality),
            agents=[dict(a, since=since.get(a['_id'])) for a in agents], workers=workers, customers=customers, bookings=jobs,
            services=[dict(id=x['_id'], name=x['name'], category=x['category'], te=x.get('te', ''), fee=x['pricing']['inspection'], workers=able(x),
                           available=loc.get('active') is not False and not blocked(x), reason=blocked(x)) for x in services],
            history=[dict(at=e['at'], action=e['action'], by=e.get('actorName') or people.get(e.get('actor'), '') or 'EasyFIX', agent=people.get(e.get('agent'), ''), note=e.get('note', '')) for e in events])

    @router.post('/service-locations/activate')
    async def activate(a: Activate, u=Depends(admin)):
        async def save(s):
            return await L.activate(s, list(dict.fromkeys(a.places)), u, a.city, a.town)
        result = await run(save)
        for name in result['reactivated']:
            await recover_unassigned_allocations(name, actor=u['_id'])
        return result

    @router.post('/service-locations/status')
    async def status(a: Status, u=Depends(admin)):
        async def save(s):
            return await L.set_status(s, a.locality, a.active, u, a.reason.strip())
        changed = await run(save)
        if changed and a.active:
            await recover_unassigned_allocations(a.locality, actor=u['_id'])
        return dict(changed=changed)

    @router.post('/service-locations/review')
    async def review(a: Review, u=Depends(admin)):
        """Close a mapping question, optionally by linking the service location to a directory place."""
        async def save(s):
            row = await db.location_reviews.find_one({'_id': a.review, 'status': 'Open'}, session=s)
            require(row, 404)
            loc = await db.localities.find_one({'_id': row['locality']}, session=s) or {}
            if u.get('super'):
                # Without a district a location has no administrator, so only the Super Admin can place it.
                require(not loc.get('districtCode'), 403)
            else:
                scope.need_area(u, row['locality'])
            if a.place:
                place = await db.location_directory.find_one({'_id': a.place, 'retired': {'$ne': True}}, session=s)
                require(place, 404)
                await regions.division('district', place['districtCode'], s)
                if not u.get('super'):
                    regions.need_local(u, place['districtCode'])
                if loc.get('districtCode') and loc['districtCode'] != place['districtCode']:
                    raise HTTPException(422, f"{row['locality']} belongs to {loc['district']}. Choose a place of that district.")
                if await db.localities.find_one({'master': a.place, '_id': {'$ne': row['locality']}}, session=s):
                    raise HTTPException(409, 'Another service location already uses this place.')
                fields = {k: place.get(k) for k in L.GEO}
                if place.get('location'):
                    fields['location'] = place['location']
                await db.localities.update_one({'_id': row['locality']}, {'$set': dict(fields, master=a.place)}, session=s)
                await regions.refresh(s, {'_id': row['locality']})
                await L.log(s, u, 'Location linked to the directory', row['locality'], note=place['name'])
            await db.location_reviews.update_one({'_id': a.review}, {'$set': dict(status='Resolved', by=u['_id'], resolvedAt=now())}, session=s)
        await run(save)
        # A place that has a district now may still need its city.
        await regions.prepare()

    return router
