"""The geographical hierarchy: state, district, city (or town or village), service location.

States and districts are rows of `location_divisions`, cities, towns and villages rows of `cities`, and service locations
rows of `localities`. A Super Admin looks after states and districts, and the Admins of a district after everything inside it.

The master list of states and districts is in the same `location_divisions`: `added` is False until a Super Admin adds the row
to EasyFIX. Cities and service locations come from `location_directory`, the master list of places; `master` holds its id.

`enabled` is the switch of a row itself. `active` is what the rest of EasyFIX checks: a row is active only while it and
everything above it are switched on. `refresh` keeps `active` right, so switching off a district stops new bookings and
assignments in all of its locations at once, and switching it on again brings back exactly those that were on before.
"""
from fastapi import HTTPException

from app.database.store import db, now
from app.services import scope
from app.services.places import plain

DIRECTORY = 'This name comes from the government directory and stays as it is. You can change its Telugu name.'
SUPER_ONLY_WATCHES = 'Cities, towns, villages and localities are managed by the administrators of their district.'
TYPES = ('City', 'Town', 'Village')


def enabled(row):
    return bool(row.get('enabled', row.get('active') is not False))


def districts(u):
    """Codes of the assigned districts; None means every district."""
    every = scope.everything(u)
    return None if every is None else every.get('districts', [])


def need_local(u, code):
    """Whether this person manages the cities and locations of a district."""
    if u.get('super'):
        scope.deny(SUPER_ONLY_WATCHES)
    if u['role'] != 'admin' or not code or code not in districts(u):
        scope.deny('This district is not assigned to you.')


def need_local_area(u, loc):
    if u.get('super'):
        scope.deny(SUPER_ONLY_WATCHES)
    scope.need_area(u, loc['_id'])


async def division(kind, code, s=None):
    row = await listed(kind, code, s)
    if row.get('added') is False:
        raise HTTPException(409, f"{row['name']} has not been added yet. A Super Admin adds it under States and Districts.")
    return row


async def listed(kind, code, s=None):
    """A state or district of the master list, whether it has been added or not."""
    row = await db.location_divisions.find_one({'_id': f'{kind}:{code}', 'retired': {'$ne': True}}, session=s)
    if not row:
        raise HTTPException(404, kind.capitalize() + ' not found.')
    return row


async def known_pins(s, district, pins):
    """A place added by hand needs PIN codes that the master data knows in that district."""
    if not pins:
        raise HTTPException(422, 'Enter at least one PIN code.')
    found = set(await db.location_directory.distinct('pins', {'districtCode': district['code'], 'pins': {'$in': pins}, 'retired': {'$ne': True}}, session=s))
    wrong = sorted(set(pins) - found)
    if wrong:
        raise HTTPException(422, f"PIN code {', '.join(wrong)} is not known in {district['name']}. Check the code.")


async def not_in_directory(s, district, name, pins, more=None):
    if await db.location_directory.find_one({'districtCode': district, 'order': plain(name), 'pins': {'$in': pins}, 'retired': {'$ne': True}, **(more or {})}, {'_id': 1}, session=s):
        raise HTTPException(409, f'{name} is in the directory. Choose it from the list, so that its PIN codes and outline are kept.')


async def live_district(code, s=None):
    row = await division('district', code, s)
    if row.get('active') is False:
        raise HTTPException(409, f"{row['name']} is inactive, so nothing new can be added or switched on in it.")
    return row


async def city_of(key, s=None):
    row = await db.cities.find_one({'_id': key, 'districtCode': {'$type': 'string'}}, session=s)
    if not row:
        raise HTTPException(422, 'Choose a city, town or village of an assigned district.')
    return row


async def parent_problem(loc, s=None):
    """The inactive region above a service location, if there is one."""
    if loc.get('cityId'):
        city = await db.cities.find_one({'_id': loc['cityId']}, session=s)
        if city and not enabled(city):
            return city['name']
    for kind, code in (('district', loc.get('districtCode')), ('state', loc.get('stateCode'))):
        row = await db.location_divisions.find_one({'_id': f'{kind}:{code}'}, session=s) if code else None
        if row and not enabled(row):
            return row['name']
    return ''


async def refresh(s, where):
    """Work out `active` again for the districts, cities and service locations that match. Returns the locations that changed."""
    states = {x['code']: enabled(x) async for x in db.location_divisions.find({'kind': 'state'}, session=s)}
    on = {}
    async for x in db.location_divisions.find({'kind': 'district'}, session=s):
        on[x['code']] = enabled(x) and states.get(x['stateCode'], True)
        if (x.get('active') is not False) != on[x['code']]:
            await db.location_divisions.update_one({'_id': x['_id']}, {'$set': {'enabled': enabled(x), 'active': on[x['code']]}}, session=s)
    cities = {}
    async for x in db.cities.find({'districtCode': {'$type': 'string'}}, session=s):
        cities[x['_id']] = enabled(x) and on.get(x['districtCode'], True)
        if (x.get('active') is not False) != cities[x['_id']]:
            await db.cities.update_one({'_id': x['_id']}, {'$set': {'enabled': enabled(x), 'active': cities[x['_id']]}}, session=s)
    changed = []
    async for x in db.localities.find(where, session=s):
        right = enabled(x) and on.get(x.get('districtCode'), True) and cities.get(x.get('cityId'), True)
        if (x.get('active') is not False) != right:
            await db.localities.update_one({'_id': x['_id']}, {'$set': {'enabled': enabled(x), 'active': right}}, session=s)
            changed.append((x['_id'], right))
    return changed


async def label_for(s, name, district, state, own=None):
    """What a city is called in lists: its name, with the district where another city has the same name."""
    taken = {str(y).lower() async for x in db.cities.find({'_id': {'$ne': own}, 'districtCode': {'$type': 'string'}}, {'label': 1}, session=s) for y in (x['_id'], x.get('label')) if y}
    for option in (name, f'{name} ({district})', f'{name} ({district}, {state})'):
        if option.lower() not in taken:
            return option
    raise HTTPException(409, f'{name} already exists.')


async def prepare():
    """Give older records their place in the hierarchy. It fills in only what is missing, so repeating it changes nothing.

    A city is linked to a district only when all of its locations are in that district and the record itself or the
    location directory confirms it. Everything else stays as it is and is listed under Needs checking.
    """
    stamp = now()
    divisions = {x['_id']: x async for x in db.location_divisions.find({'kind': {'$in': ['state', 'district']}})}
    for x in list(divisions.values()):
        if x['kind'] == 'district' and not x.get('retired') and 'state:' + x['stateCode'] not in divisions:
            row = dict(_id='state:' + x['stateCode'], kind='state', code=x['stateCode'], name=x['state'], stateCode=x['stateCode'], state=x['state'], updatedAt=stamp)
            await db.location_divisions.update_one({'_id': row['_id']}, {'$setOnInsert': row}, upsert=True)
            divisions[row['_id']] = row
    for x in divisions.values():
        if not x.get('key') and not x.get('retired'):
            fields = dict(key=plain(x['name']), parent='' if x['kind'] == 'state' else x['stateCode'])
            await db.location_divisions.update_one({'_id': x['_id']}, {'$set': {**fields, 'enabled': enabled(x), 'active': x.get('active') is not False}})

    places = [x async for x in db.localities.find()]

    # Regions in use before states and districts had to be added count as added. The others are only in the master list.
    if any('added' not in x for x in divisions.values()):
        used = {x.get('districtCode') for x in places} | set(await db.cities.distinct('districtCode'))
        used |= {str(x).split(':', 1)[-1] for x in await db.admin_assignments.distinct('location')}
        own = lambda x: bool(x.get('custom')) or not enabled(x)
        on = {x['code'] for x in divisions.values() if x['kind'] == 'district' and x.get('added', own(x) or x['code'] in used)}
        states = {x['stateCode'] for x in divisions.values() if x['kind'] == 'district' and x['code'] in on}
        for x in divisions.values():
            if 'added' not in x:
                x['added'] = x['code'] in on if x['kind'] == 'district' else own(x) or x['code'] in states
                await db.location_divisions.update_one({'_id': x['_id'], 'added': {'$exists': False}}, {'$set': {'added': x['added']}})

    async def flag(loc, kind, text):
        await db.location_reviews.update_one({'_id': f"{loc['_id']}:{kind}"}, {'$setOnInsert': dict(locality=loc['_id'], kind=kind, text=text, status='Open', at=stamp)}, upsert=True)

    taken = {(x['districtCode'], x['key']): x['_id'] async for x in db.cities.find({'key': {'$type': 'string'}})}
    for name in sorted({x['city'] for x in places if x.get('city') and not x.get('cityId')}):
        here = [x for x in places if x.get('city') == name and not x.get('cityId')]
        doc = await db.cities.find_one({'_id': name}) or {}
        codes = {x.get('districtCode') for x in places if x.get('city') == name}
        code = doc.get('districtCode')
        if not code and len(codes) == 1 and None not in codes:
            only = codes.copy().pop()
            row = divisions.get('district:' + only)
            known = await db.location_directory.distinct('type', {'districtCode': only, 'order': plain(name), 'retired': {'$ne': True}})
            if row and (only, plain(name)) not in taken and (known or doc.get('district') == row['name']):
                code = only
                kind = 'City' if 'Municipal Corporation' in known else 'Village' if known == ['Village'] else 'Town'
                await db.cities.update_one({'_id': name}, {'$set': dict(name=doc.get('name') or name, label=name, key=plain(name), type=doc.get('type') or kind, districtCode=code, district=row['name'],
                                                                      stateCode=row['stateCode'], state=row['state'], enabled=True, active=True)}, upsert=True)
                taken[(code, plain(name))] = name
        for loc in here:
            if code and loc.get('districtCode') == code:
                await db.localities.update_one({'_id': loc['_id']}, {'$set': {'cityId': name}})
                loc['cityId'] = name
            elif loc.get('districtCode'):
                await flag(loc, 'city', f"{loc['_id']} is listed under {name}, which could not be matched to one city, town or village of {loc.get('district', '')}. Choose the right one.")
    for loc in places:
        if not loc.get('districtCode') and not await db.location_reviews.find_one({'locality': loc['_id'], 'status': 'Open'}):
            await flag(loc, 'unlinked', f"{loc['_id']} ({loc.get('city', '')}) has no known district.")
        fields = {}
        if 'enabled' not in loc:
            fields['enabled'] = loc.get('active') is not False
        if loc.get('cityId') and not loc.get('key'):
            place = await db.location_directory.find_one({'_id': loc['master']}, {'name': 1}) if loc.get('master') else None
            key = plain((place or {}).get('name') or loc['_id'])
            if await db.localities.find_one({'cityId': loc['cityId'], 'key': key}, {'_id': 1}):
                await flag(loc, 'twin', f"Another location with the name {loc['_id']} exists in {loc['city']}.")
            else:
                fields['key'] = key
        if fields:
            await db.localities.update_one({'_id': loc['_id']}, {'$set': fields})

    # The directory entry a city stands for, where exactly one fits.
    async for x in db.cities.find({'key': {'$type': 'string'}, 'master': {'$exists': False}, 'manual': {'$ne': True}}):
        fits = await db.location_directory.find({'districtCode': x['districtCode'], 'order': x['key'], 'type': {'$in': ['Municipal Corporation', 'Municipality', 'Nagar Panchayat', 'Town', 'Village']},
                                                 'municipalityCode': None, 'retired': {'$ne': True}}, {'type': 1, 'pins': 1}).to_list()
        towns = [y for y in fits if y['type'] not in ('Town', 'Village')] if x.get('type') != 'Village' else []
        fits = towns or fits
        if len(fits) == 1 and not await db.cities.find_one({'districtCode': x['districtCode'], 'master': fits[0]['_id']}, {'_id': 1}):
            await db.cities.update_one({'_id': x['_id']}, {'$set': {'master': fits[0]['_id'], 'pins': x.get('pins') or fits[0]['pins']}})

    text = {'$type': 'string'}
    await db.cities.create_index([('districtCode', 1), ('master', 1)], unique=True, partialFilterExpression={'master': text})
    await db.location_divisions.create_index([('kind', 1), ('parent', 1), ('key', 1)], unique=True, partialFilterExpression={'key': text})
    await db.cities.create_index([('districtCode', 1), ('key', 1)], unique=True, partialFilterExpression={'key': text})
    await db.localities.create_index([('cityId', 1), ('key', 1)], unique=True, partialFilterExpression={'key': text})
    await db.localities.create_index([('districtCode', 1), ('active', 1)])
