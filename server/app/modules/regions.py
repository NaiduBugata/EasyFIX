"""States and districts for the Super Admin; cities, towns and villages for the Admins of a district."""
import re
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field

from app.services import locations as L, regions as R, scope
from app.services.allocation import recover_unassigned_allocations
from app.services.engine import db, now, require, run
from app.services.places import plain

NAME = r'^[^$\x00<>:|.]+$'
TELUGU = r'^[^$\x00<>]*$'
CODE = r'^\d{1,8}$'


class Region(BaseModel):
    name: str = Field(min_length=2, max_length=80, pattern=NAME)
    te: str = Field(default='', max_length=100, pattern=TELUGU)


class Choice(BaseModel):
    code: str = Field(pattern=CODE)


class Districts(BaseModel):
    state: str = Field(pattern=CODE)
    codes: list[Annotated[str, Field(pattern=CODE)]] = Field(min_length=1, max_length=100)


class Cities(BaseModel):
    district: str = Field(pattern=CODE)
    places: list[Annotated[str, Field(min_length=1, max_length=60)]] = Field(min_length=1, max_length=100)


class City(Region):
    district: str = Field(pattern=CODE)
    type: Literal['City', 'Town', 'Village'] = 'City'
    pins: list[Annotated[str, Field(pattern=r'^[1-9][0-9]{5}$')]] = Field(default=[], max_length=60)


class Switch(BaseModel):
    active: bool


def tidy(name):
    name = re.sub(r'\s+', ' ', name).strip()
    require(len(plain(name)) > 1, 422)
    return name


def routes(auth):
    router = APIRouter(prefix='/api/platform')

    async def admin(u=Depends(auth)):
        require(u['role'] == 'admin', 403)
        return u

    async def owner(u=Depends(admin)):
        scope.need_super(u)
        return u

    async def save(fn):
        """Run a change, and look again for agents where locations became available."""
        changed = await run(fn) or []
        for name, on in changed:
            if on:
                await recover_unassigned_allocations(name)

    async def told(s, u, changed, region):
        """Every location whose availability follows from a region keeps that in its own history."""
        for name, on in changed:
            await L.log(s, u, 'Location reactivated' if on else 'Location deactivated', name, note=region)
        return changed

    async def unique(s, table, where, name, inside):
        if await db[table].find_one({**where, 'key': plain(name)}, {'_id': 1}, session=s):
            raise HTTPException(409, f'{name} already exists{inside}.')

    # ---- Reading
    @router.get('/regions')
    async def regions(u=Depends(admin)):
        """The hierarchy with its figures. An Admin gets the assigned districts and the states these belong to."""
        mine = R.districts(u)
        live = {'retired': {'$ne': True}, 'added': {'$ne': False}}
        found = await db.location_divisions.find({'kind': 'district', **live, **({} if mine is None else {'code': {'$in': mine}})}, {'digest': 0}).sort('name', 1).to_list()
        states = await db.location_divisions.find({'kind': 'state', **live, **({} if mine is None else {'code': {'$in': [x['stateCode'] for x in found]}})}, {'digest': 0}).sort('name', 1).to_list()
        inside = {} if mine is None else {'districtCode': {'$in': mine}}
        cities = await db.cities.find({**inside, 'key': {'$type': 'string'}}).sort('name', 1).to_list()
        places = await db.localities.find(inside, {'lid': 1, 'districtCode': 1, 'stateCode': 1, 'cityId': 1, 'active': 1}).to_list()
        names = [x['_id'] for x in places]

        async def tally(table, match, field):
            return {x['_id']: x['n'] async for x in await db[table].aggregate([{'$match': match}, {'$group': {'_id': '$' + field, 'n': {'$sum': 1}}}])}
        workers = await tally('workers', {'area': {'$in': names}}, 'area')
        customers = await tally('users', {'role': 'customer', 'area': {'$in': names}}, 'area')
        bookings = await tally('service_requests', {'locationId': {'$in': [x['lid'] for x in places]}}, 'locationId')
        agents = {}
        async for x in db.agent_assignments.find({'active': True, 'locality': {'$in': names}}, {'agent': 1, 'locality': 1}):
            agents.setdefault(x['locality'], set()).add(x['agent'])

        def figures(rows):
            return dict(localities=len(rows), activeLocalities=sum(x.get('active') is not False for x in rows), agents=len(set().union(*(agents.get(x['_id'], set()) for x in rows))),
                        workers=sum(workers.get(x['_id'], 0) for x in rows), customers=sum(customers.get(x['_id'], 0) for x in rows), bookings=sum(bookings.get(x['lid'], 0) for x in rows))

        def group(field):
            out = {}
            for x in places:
                out.setdefault(x.get(field), []).append(x)
            return out
        by_state, by_district, by_city = group('stateCode'), group('districtCode'), group('cityId')
        admins = {}
        if u.get('super'):
            people = {x['_id']: x async for x in db.users.find({'role': 'admin'}, {'name': 1, 'active': 1})}
            async for x in db.admin_assignments.find({'active': True, 'location': {'$regex': '^district:'}}):
                if x['admin'] in people:
                    admins.setdefault(x['location'], []).append(dict(id=x['admin'], name=people[x['admin']]['name'], active=people[x['admin']].get('active') is not False))

        def shown(x, rows, **extra):
            return dict(id=x['_id'], name=x['name'], te=x.get('te', ''), enabled=R.enabled(x), active=x.get('active') is not False, **figures(rows), **extra)
        count = lambda rows, field, value: sum(x.get(field) == value for x in rows)
        return dict(
            states=[shown(x, by_state.get(x['code'], []), code=x['code'], custom=bool(x.get('custom')), districts=count(found, 'stateCode', x['code']), cities=count(cities, 'stateCode', x['code'])) for x in states],
            districts=[shown(x, by_district.get(x['code'], []), code=x['code'], custom=bool(x.get('custom')), stateCode=x['stateCode'], state=x['state'], cities=count(cities, 'districtCode', x['code']), admins=admins.get(x['_id'], [])) for x in found],
            cities=[shown(x, by_city.get(x['_id'], []), label=x.get('label') or x['_id'], type=x.get('type', ''), pins=x.get('pins') or [], districtCode=x['districtCode'], district=x['district'], stateCode=x['stateCode'], state=x['state']) for x in cities])

    # ---- States and districts
    @router.get('/region-options')
    async def region_options(kind: Literal['state', 'district'], state: str = Query('', pattern=r'^$|^\d{1,8}$'), u=Depends(owner)):
        """The master list to choose from. Districts are listed for a state that has been added and is active."""
        where = {'kind': kind, 'retired': {'$ne': True}}
        if kind == 'district':
            await open_state(state)
            where['stateCode'] = state
        rows = await db.location_divisions.find(where, {'code': 1, 'name': 1, 'te': 1, 'added': 1, 'active': 1}).sort('name', 1).to_list()
        return [dict(code=x['code'], name=x['name'], te=x.get('te', ''), added=x.get('added') is not False, active=x.get('active') is not False) for x in rows]

    async def open_state(code, s=None):
        state = await R.division('state', code, s)
        if state.get('active') is False:
            raise HTTPException(409, f"{state['name']} is inactive, so nothing new can be added or switched on in it.")
        return state

    async def add(s, u, kind, row):
        if row.get('added') is not False:
            raise HTTPException(409, f"{row['name']} is already added.")
        await db.location_divisions.update_one({'_id': row['_id']}, {'$set': dict(added=True, enabled=True, active=True, addedAt=now(), addedBy=u['_id'])}, session=s)
        await scope.record(s, u, kind.capitalize() + ' created', row['name'])
        return row['name']

    @router.post('/states')
    async def new_state(a: Choice, u=Depends(owner)):
        async def go(s):
            return await add(s, u, 'state', await R.listed('state', a.code, s))
        return {'added': [await run(go)]}

    @router.post('/districts')
    async def new_districts(a: Districts, u=Depends(owner)):
        async def go(s):
            state = await open_state(a.state, s)
            names = []
            for code in dict.fromkeys(a.codes):
                row = await R.listed('district', code, s)
                if row['stateCode'] != a.state:
                    raise HTTPException(422, f"{row['name']} is a district of {row['state']}, not of {state['name']}.")
                names.append(await add(s, u, 'district', row))
            return names
        return {'added': await run(go)}

    async def rename(u, kind, code, a):
        name = tidy(a.name)

        async def go(s):
            old = await R.division(kind, code, s)
            fields = {'te': a.te.strip()}
            if name != old['name']:
                if not old.get('custom'):
                    raise HTTPException(409, R.DIRECTORY)
                if plain(name) != old['key']:
                    await unique(s, 'location_divisions', {'kind': kind, 'parent': old['parent']}, name, '')
                fields.update(name=name, key=plain(name))
                if kind == 'state':
                    fields['state'] = name
                    await db.location_divisions.update_many({'kind': 'district', 'stateCode': code}, {'$set': {'state': name}}, session=s)
                for table in ('cities', 'localities'):
                    await db[table].update_many({kind + 'Code': code}, {'$set': {kind: name}}, session=s)
            await db.location_divisions.update_one({'_id': old['_id']}, {'$set': fields}, session=s)
            changes = [dict(field=k, before=old.get(k), after=fields[k]) for k in ('name', 'te') if k in fields and (old.get(k) or '') != fields[k]]
            if changes:
                await scope.record(s, u, kind.capitalize() + ' details changed', name, changes)
        await run(go)

    async def switch(u, kind, code, active):
        async def go(s):
            old = await R.division(kind, code, s)
            if R.enabled(old) == active:
                return []
            if active and kind == 'district':
                state = await R.division('state', old['stateCode'], s)
                if state.get('active') is False:
                    raise HTTPException(409, f"{state['name']} is inactive. Activate it first.")
            await db.location_divisions.update_one({'_id': old['_id']}, {'$set': {'enabled': active, 'active': active}}, session=s)
            await scope.record(s, u, kind.capitalize() + (' activated' if active else ' deactivated'), old['name'])
            return await told(s, u, await R.refresh(s, {kind + 'Code': code}), old['name'])
        await save(go)

    @router.post('/states/{code}')
    async def edit_state(code: str, a: Region, u=Depends(owner)):
        await rename(u, 'state', code, a)

    @router.post('/districts/{code}')
    async def edit_district(code: str, a: Region, u=Depends(owner)):
        await rename(u, 'district', code, a)

    @router.post('/states/{code}/status')
    async def state_status(code: str, a: Switch, u=Depends(owner)):
        await switch(u, 'state', code, a.active)

    @router.post('/districts/{code}/status')
    async def district_status(code: str, a: Switch, u=Depends(owner)):
        await switch(u, 'district', code, a.active)

    # ---- Cities, towns and villages
    @router.post('/cities/add')
    async def add_cities(a: Cities, u=Depends(admin)):
        """Add cities, towns and villages of the directory to an assigned district."""
        R.need_local(u, a.district)

        async def go(s):
            await R.live_district(a.district, s)
            names = []
            for key in dict.fromkeys(a.places):
                row, new = await L.city_for(s, key, a.district, u)
                if not new:
                    raise HTTPException(409, f"{row['name']} is already added.")
                names.append(row['label'])
            return names
        return {'added': await run(go)}

    @router.post('/cities')
    async def new_city(a: City, u=Depends(admin)):
        """A city, town or village that the directory does not list."""
        R.need_local(u, a.district)
        name = tidy(a.name)

        async def go(s):
            row = await R.live_district(a.district, s)
            await R.known_pins(s, row, a.pins)
            await unique(s, 'cities', {'districtCode': a.district}, name, ' in ' + row['name'])
            await R.not_in_directory(s, a.district, name, a.pins, {'type': {'$in': list(L.CITIES)}, 'municipalityCode': None})
            label = await R.label_for(s, name, row['name'], row['state'])
            # An older record of that name without a district is left alone, so the new one gets its own id.
            key = label if not await db.cities.find_one({'_id': label}, session=s) else f"{label} ({row['name']}, {a.district})"
            await db.cities.insert_one(dict(_id=key, name=name, label=label, key=plain(name), te=a.te.strip(), type=a.type, pins=sorted(set(a.pins)), districtCode=a.district, district=row['name'],
                                            stateCode=row['stateCode'], state=row['state'], manual=True, enabled=True, active=True, createdAt=now(), createdBy=u['_id']), session=s)
            await scope.record(s, u, 'City created', name, [dict(field='district', after=row['name'])])
            return key
        return {'id': await run(go)}

    async def own_city(s, u, key):
        old = await db.cities.find_one({'_id': key, 'key': {'$type': 'string'}}, session=s)
        require(old, 404)
        R.need_local(u, old['districtCode'])
        return old

    @router.post('/cities/edit')
    async def edit_city(a: City, id: str, u=Depends(admin)):
        name = tidy(a.name)

        async def go(s):
            old = await own_city(s, u, id)
            # A city never moves to another district; its locations, bookings and permissions belong to this one.
            if a.district != old['districtCode']:
                raise HTTPException(422, 'A city stays in its district. Create it in the other district instead.')
            fields = dict(name=name, te=a.te.strip(), type=a.type, pins=sorted(set(a.pins)), key=plain(name))
            if fields['key'] != old['key']:
                await unique(s, 'cities', {'districtCode': a.district}, name, ' in ' + old['district'])
            fresh = sorted(set(a.pins) - set(old.get('pins') or []))
            if fresh:
                await R.known_pins(s, await R.division('district', a.district, s), fresh)
            before = old.get('label') or id
            if name != old['name']:
                fields['label'] = await R.label_for(s, name, old['district'], old['state'], id)
                # Saved addresses still carry the earlier name, so it stays valid for these locations.
                await db.localities.update_many({'cityId': id}, {'$set': {'city': fields['label']}, '$addToSet': {'cityNames': before}}, session=s)
            await db.cities.update_one({'_id': id}, {'$set': fields}, session=s)
            changes = [dict(field=k, before=old.get(k), after=v) for k, v in fields.items() if k not in ('key', 'label') and (old.get(k) or None) != (v or None)]
            if changes:
                await scope.record(s, u, 'City details changed', name, changes)
        await run(go)

    @router.post('/cities/status')
    async def city_status(a: Switch, id: str, u=Depends(admin)):
        async def go(s):
            old = await own_city(s, u, id)
            if R.enabled(old) == a.active:
                return []
            if a.active:
                await R.live_district(old['districtCode'], s)
            await db.cities.update_one({'_id': id}, {'$set': {'enabled': a.active, 'active': a.active}}, session=s)
            await scope.record(s, u, 'City activated' if a.active else 'City deactivated', old['name'])
            return await told(s, u, await R.refresh(s, {'cityId': id}), old['name'])
        await save(go)
    return router
