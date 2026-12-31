"""Service locations: which places of the location directory EasyFIX operates in, and the checks built on that.

`location_directory` lists every known place of Andhra Pradesh and Telangana (scripts/import_locations.py).
`localities` holds only the places an Admin activated; `localities.master` is the directory id. A place that is
in the directory but has no active locality is never a valid registration, assignment or booking location.
"""
import re

from fastapi import HTTPException
from app.database.store import db, now, uid
from app.services.places import contains, metres_to_edge, plain, sound
from app.services import regions, scope
from app.services.performance import distance

UNSUPPORTED = 'EasyFIX services are currently unavailable in your selected location.'
# What a Customer is told when the chosen place is not served.
SORRY = "We're sorry! EasyFIX services are not available in your location yet."
ACTIVE = {'active': {'$ne': False}}  # Also false while its city, district or state is inactive; see services/regions.py.
TOWNS = ('Municipal Corporation', 'Municipality', 'Nagar Panchayat')
CITIES = (*TOWNS, 'Town', 'Village')  # Kinds of places that can stand as a city, town or village of a district.
LIVE = {'retired': {'$ne': True}}
GEO = ('stateCode', 'state', 'districtCode', 'district', 'mandalCode', 'mandal', 'municipalityCode', 'municipality', 'pins', 'type', 'te')
EDGE = 1000       # metres a pin may lie outside a published outline, which are generalised
FARTHEST = 6      # kilometres between a village or colony and a service address in it


async def log(s, actor, action, locality, **extra):
    """One line of a location's activity history, kept with the other audit records."""
    await db.audit_logs.insert_one(dict(_id=uid(), actor=actor['_id'], actorName=actor.get('name', ''), action=action, locality=locality, at=now(), **extra), session=s)


async def active_locality(name, s=None, refusal=UNSUPPORTED):
    loc = await db.localities.find_one({'_id': name, **ACTIVE}, session=s) if name else None
    if not loc:
        raise HTTPException(422, refusal)
    return loc


async def check_address_availability(addr: dict, service_id: str = '', s=None):
    """Validate geographical service coverage and optional service availability against MongoDB data.

    Never confuses temporary worker unavailability with geographical service coverage.
    """
    from app.services import catalog as shop

    area = (addr.get('area') or '').strip()
    place_id = (addr.get('placeId') or '').strip()
    loc = None
    if area:
        loc = await db.localities.find_one({'_id': area}, session=s)
    if not loc and place_id:
        loc = await db.localities.find_one({'master': place_id}, session=s)

    if not loc or loc.get('active') is False or loc.get('enabled') is False:
        return {
            'available': False,
            'serviceAvailable': False,
            'area': loc['_id'] if loc else area,
            'reason': 'locality_inactive' if loc else 'locality_unsupported',
            'message': 'Services unavailable at this address.',
        }

    # Verify active state, district, and city hierarchy in MongoDB when linked.
    for kind, code in (('state', loc.get('stateCode') or addr.get('stateCode')), ('district', loc.get('districtCode') or addr.get('districtCode'))):
        if code:
            div = await db.location_divisions.find_one({'_id': f'{kind}:{code}'}, session=s)
            if div and (div.get('active') is False or div.get('enabled') is False or div.get('added') is False):
                return {
                    'available': False,
                    'serviceAvailable': False,
                    'area': loc['_id'],
                    'reason': f'{kind}_inactive',
                    'message': 'Services unavailable at this address.',
                }

    city_id = loc.get('cityId') or addr.get('cityId')
    if city_id:
        city_doc = await db.cities.find_one({'_id': city_id}, session=s)
        if city_doc and (city_doc.get('active') is False or city_doc.get('enabled') is False):
            return {
                'available': False,
                'serviceAvailable': False,
                'area': loc['_id'],
                'reason': 'city_inactive',
                'message': 'Services unavailable at this address.',
            }

    # Check geographical coverage (coordinates/PIN code against locality outlines/radius) if provided.
    lng, lat = addr.get('lng'), addr.get('lat')
    point = dict(type='Point', coordinates=[lng, lat]) if lng is not None and lat is not None else None
    pin = (addr.get('pinCode') or '').strip()
    try:
        await check_destination(loc, point, pin)
    except HTTPException as exc:
        return {
            'available': False,
            'serviceAvailable': False,
            'area': loc['_id'],
            'reason': 'outside_coverage',
            'message': 'Services unavailable at this address.',
            'detail': exc.detail,
        }

    if service_id:
        try:
            await shop.bookable(service_id, loc['_id'], s)
        except HTTPException as exc:
            return {
                'available': True,
                'serviceAvailable': False,
                'area': loc['_id'],
                'reason': 'service_unavailable',
                'message': 'Selected service is unavailable at this address.',
                'detail': exc.detail,
            }

    return {
        'available': True,
        'serviceAvailable': True,
        'area': loc['_id'],
        'reason': '',
        'message': 'Services available at this address.',
    }


async def _outlines(kind, codes):
    return [x['shape'] async for x in db.location_boundaries.find({'_id': {'$in': [f'{kind}:{c}' for c in codes if c]}, 'retired': {'$ne': True}}, {'shape': 1})]


def _within(shapes, point):
    return any(contains(g, point) or metres_to_edge(g, point) <= EDGE for g in shapes)


async def check_destination(loc, point=None, pin=''):
    """Reject an address that is known to be somewhere else than the chosen locality.

    Outlines exist for PIN codes and mandals, not for single colonies, so this proves only that an address is
    outside. Inside the outline the customer's own choice of locality stays decisive.
    """
    pins, name = loc.get('pins') or [], loc['_id']
    if loc.get('radiusKm') and loc.get('location') and point:
        # The Super Admin set an exact coverage radius for this location; it replaces the published outlines.
        if distance(loc['location'], point) > loc['radiusKm']:
            raise HTTPException(422, f'The marked position is outside {name}. Move the pin, or choose the locality of that address.')
        return
    if pin and pins and pin not in pins:
        # The sources often name one PIN code where a village or town has several.
        around = next(({k: loc[k]} for k in ('municipalityCode', 'mandalCode') if loc.get(k)), None)
        if not around or not await db.location_directory.find_one({'pins': pin, **around}, {'_id': 1}):
            raise HTTPException(422, f'PIN code {pin} does not belong to {name}. Check the PIN code or choose the locality of that address.')
    if not point:
        return
    xy = point['coordinates']
    centre = (loc.get('location') or {}).get('coordinates')
    shapes = await _outlines('pin', pins)
    if not shapes or (centre and not _within(shapes, centre)):
        shapes = await _outlines('mandal', [loc.get('mandalCode')])
    far = centre and loc.get('type') not in TOWNS and distance(loc['location'], point) > FARTHEST
    if far or (shapes and not _within(shapes, xy)):
        raise HTTPException(422, f'The marked position is outside {name}. Move the pin, or choose the locality of that address.')


async def place_at(point):
    """PIN code, mandal and district whose published outline contains a position."""
    x, y = point
    found = {}
    async for b in db.location_boundaries.find({'bbox.0': {'$lte': x}, 'bbox.1': {'$lte': y}, 'bbox.2': {'$gte': x}, 'bbox.3': {'$gte': y}, 'retired': {'$ne': True}}):
        if b['kind'] not in found and contains(b['shape'], point):
            found[b['kind']] = b
    return found


async def serving(point):
    """The active service location a position belongs to: the nearest one whose checks a booking there would pass."""
    near = [(distance(x['location'], point), x) async for x in db.localities.find({**ACTIVE, 'location': {'$ne': None}})]
    for km, loc in sorted((x for x in near if x[0] <= 40), key=lambda x: x[0]):
        try:
            await check_destination(loc, point)
        except HTTPException:
            continue
        return loc
    return None


async def nearest_place(point, found):
    """The closest place of the directory in the same PIN code or mandal, at most 3 km away."""
    same = [{'pins': found['pin']['code']}] if 'pin' in found else []
    if 'mandal' in found:
        same.append({'mandalCode': found['mandal']['code']})
    if not same:
        return None
    rows = await db.location_directory.find({'$or': same, 'location': {'$ne': None}, 'retired': {'$ne': True}, 'uninhabited': {'$ne': True}}).to_list()
    close = [x for x in ((distance(x['location'], point), x) for x in rows) if x[0] <= 3]
    return min(close, key=lambda x: x[0])[1] if close else None


async def _free_name(place, s):
    """The place's own name when only one place has it, otherwise the name with its mandal (and district)."""
    base = place['name'].replace('/', '-')[:60]
    where = place.get('mandal') or place.get('municipality') or place['district']
    options = [base, f'{base} ({where})', f"{base} ({where}, {place['district']})", f"{base} ({where}, {place['type']})", f"{base} ({place['_id']})"]
    same = db.location_directory.find({'keys': plain(place['name']), 'retired': {'$ne': True}}, {'name': 1}, session=s)
    if len([1 async for x in same if plain(x['name']) == plain(place['name'])]) > 1:
        options.pop(0)
    for name in options:
        if not await db.localities.find_one({'_id': name}, {'_id': 1}, collation={'locale': 'en', 'strength': 2}, session=s):
            return name
    raise HTTPException(409, f'{base} is already configured.')


def parents(city):
    """What a service location keeps about the regions above it."""
    return dict(cityId=city['_id'], city=city.get('label') or city['_id'], districtCode=city['districtCode'], district=city['district'], stateCode=city['stateCode'], state=city['state'])


def fits_city(loc, text):
    """Whether a city sent along with an address is the one the location belongs to, also under its earlier name."""
    text = text.strip()
    return not text or not loc.get('city') or text in (loc['city'], loc.get('cityId'), *(loc.get('cityNames') or []))


async def in_use(name, lid, s=None):
    """Whether a person, a booking or a setting refers to a location by its name."""
    for table, where in (('users', {'area': name}), ('workers', {'$or': [{'area': name}, {'areas': name}, {'preferredAreas': name}]}), ('service_requests', {'$or': [{'area': name}, {'locationId': lid}]}),
                         ('agent_assignments', {'locality': name}), ('saved_addresses', {'area': name}), ('verification_requests', {'locality': name}), ('area_approval_requests', {'areas': name}),
                         ('allocation_history', {'locality': name}), ('service_categories', {'areas': name}), ('services', {'areas': name})):
        if await db[table].find_one(where, {'_id': 1}, session=s):
            return True
    return False


async def cities_of(code):
    """Directory places that can be a city, town or village of a district. A city that reaches into a district counts there too."""
    across = await db.location_directory.distinct('municipalityCode', {'districtCode': code, 'municipalityCode': {'$type': 'string'}, **LIVE})
    return {**LIVE, '$or': [{'districtCode': code, 'type': {'$in': list(CITIES)}, 'municipalityCode': None}, {'_id': {'$in': ['lgd-t-' + x for x in across]}}]}


async def within(city):
    """Directory places that belong to a city, town or village.

    The directory names the municipality of a place. Other places are offered only when they share a PIN code: villages and
    colonies around a town, and hamlets and colonies of a village in the same mandal.
    """
    code, master = city['districtCode'], city.get('master') or ''
    place = await db.location_directory.find_one({'_id': master}) if master else None
    pins = set(city.get('pins') or [])
    if place and place['districtCode'] == code:
        pins |= set(place['pins'])
    town = master.startswith('lgd-t-')
    fits = [{'_id': master}] if place else [{'municipality': city['name']}, {'mandal': city['name']}]
    if town:
        fits.append({'municipalityCode': master[6:]})
    if pins:
        village = place and place['type'] == 'Village'
        fits.append({'pins': {'$in': sorted(pins)}, 'municipalityCode': None, 'type': {'$nin': list(CITIES if village else TOWNS)}, **({'mandalCode': place.get('mandalCode')} if village else {})})
    elif not place and not await db.location_directory.find_one({'districtCode': code, '$or': fits, **LIVE}, {'_id': 1}):
        return {'districtCode': code, **LIVE}
    return {'districtCode': code, '$or': fits, **LIVE}


async def city_for(s, key, code, admin):
    """The city, town or village of a district that stands for a directory place, and whether it was created now."""
    row = await db.cities.find_one({'districtCode': code, 'master': key}, session=s)
    if row:
        return row, False
    place = await db.location_directory.find_one({'$and': [await cities_of(code), {'_id': key}]}, session=s)
    if not place:
        raise HTTPException(422, 'This place is not a city, town or village of the chosen district.')
    district = await regions.live_district(code, s)
    town = place['type'] in TOWNS
    base, mandal = re.sub(r'[$.<>:|/]', '-', place['name']), re.sub(r'[$.<>:|/]', '-', place.get('mandal') or '')
    options = [base] + ([f'{base} ({mandal})'] if mandal else []) + [f"{base} ({mandal or district['name']}, {p})" for p in place['pins'][:3]]
    same = await db.location_directory.count_documents({'districtCode': code, 'order': place['order'], 'type': {'$in': list(CITIES)}, 'municipalityCode': None, **LIVE}, session=s)
    if same > 1 and not town and len(options) > 1:
        options.pop(0)
    name = ''
    for option in options:
        row = await db.cities.find_one({'districtCode': code, 'key': plain(option)}, session=s)
        if not row:
            name = option
            break
    if not name:
        raise HTTPException(409, f"{base} already exists in {district['name']}.")
    pins = place['pins'] if place['districtCode'] == code else sorted(await db.location_directory.distinct('pins', {'districtCode': code, 'municipalityCode': key[6:], **LIVE}, session=s))
    label = await regions.label_for(s, name, district['name'], district['state'])
    # An older record of that name without a district is left alone, so the new one gets its own id.
    own = label if not await db.cities.find_one({'_id': label}, session=s) else f"{label} ({district['name']}, {code})"
    kind = 'City' if place['type'] == 'Municipal Corporation' else 'Village' if place['type'] == 'Village' else 'Town'
    row = dict(_id=own, name=name, label=label, key=plain(name), te=place.get('te') or '', type=kind, pins=pins, master=key, districtCode=code, district=district['name'],
               stateCode=district['stateCode'], state=district['state'], enabled=True, active=True, createdAt=now(), createdBy=admin['_id'])
    if place.get('location'):
        row['center'] = place['location']['coordinates']
    await db.cities.insert_one(row, session=s)
    await scope.record(s, admin, 'City created', name, [dict(field='district', after=district['name'])])
    return row, True


async def _city(place, s, admin):
    """The town of a place, or the town or village the place itself is. Other places need a choice; none is guessed."""
    if place.get('municipalityCode'):
        key = 'lgd-t-' + place['municipalityCode']
    elif place['type'] in CITIES:
        key = place['_id']
    else:
        raise HTTPException(422, f"Choose the city, town or village of {place['name']}.")
    return (await city_for(s, key, place['districtCode'], admin))[0]


async def activate(s, ids, admin, into='', town=''):
    """Turn directory places into active service locations of a city, which may itself be a new one of the directory (`town`).

    Repeating it changes nothing."""
    chosen = await regions.city_of(into, s) if into else None
    inside = await within(chosen) if chosen else None
    stamp = now()
    result = dict(activated=[], reactivated=[], already=[])
    for key in ids:
        place = await db.location_directory.find_one({'_id': key, 'retired': {'$ne': True}}, session=s)
        if not place:
            raise HTTPException(422, 'A selected location is no longer in the directory. Search again.')
        regions.need_local(admin, place['districtCode'])
        await regions.live_district(place['districtCode'], s)
        if town and not chosen:
            chosen = (await city_for(s, town, place['districtCode'], admin))[0]
            inside = await within(chosen)
        if chosen and chosen['districtCode'] != place['districtCode']:
            raise HTTPException(422, f"{place['name']} is in {place['district']}, not in the district of {chosen['name']}.")
        loc = await db.localities.find_one({'master': key}, session=s)
        if loc and loc.get('active') is not False:
            result['already'].append(loc['_id'])
            continue
        if loc:
            await set_status(s, loc['_id'], True, admin)
            result['reactivated'].append(loc['_id'])
            continue
        if inside and not await db.location_directory.find_one({'$and': [inside, {'_id': key}]}, {'_id': 1}, session=s):
            raise HTTPException(422, f"{place['name']} does not belong to {chosen['name']}. Choose a place of its list.")
        city = chosen or await _city(place, s, admin)
        if city.get('active') is False:
            raise HTTPException(409, f"{city['name']} is inactive, so nothing new can be added or switched on in it.")
        if await db.localities.find_one({'cityId': city['_id'], 'key': plain(place['name'])}, {'_id': 1}, session=s):
            raise HTTPException(409, f"{place['name']} already exists in {city['name']}.")
        name = await _free_name(place, s)
        doc = dict(_id=name, lid=uid(), name=name, key=plain(place['name']), enabled=True, active=True, master=key, createdAt=stamp,
                   activatedAt=stamp, activatedBy=admin['_id'], activatedByName=admin.get('name', ''), **{**{k: place.get(k) for k in GEO}, **parents(city)})
        if place.get('location'):
            doc['location'] = place['location']
        await db.localities.insert_one(doc, session=s)
        await log(s, admin, 'Location activated', name)
        result['activated'].append(name)
    return result


async def set_status(s, name, active, admin, reason=''):
    """Activate or deactivate. Accounts, assignments, bookings and history are left as they are."""
    loc = await db.localities.find_one({'_id': name}, session=s)
    if not loc:
        raise HTTPException(404, 'Location not found.')
    regions.need_local_area(admin, loc)
    if regions.enabled(loc) == active:
        return False
    above = await regions.parent_problem(loc, s) if active else ''
    if above:
        raise HTTPException(409, f'{above} is inactive. {name} can be switched on once {above} is active.')
    stamp = now()
    who = dict(By=admin['_id'], ByName=admin.get('name', ''), At=stamp)
    prefix = 'activated' if active else 'deactivated'
    await db.localities.update_one({'_id': name}, {'$set': {'active': active, 'enabled': active, **{prefix + k: v for k, v in who.items()}}}, session=s)
    await log(s, admin, 'Location reactivated' if active else 'Location deactivated', name, **({'note': reason} if reason else {}))
    return True


FINISHED = ['Completed', 'Cancelled']


async def counts(name):
    jobs = {'area': name}
    pending = ['Requested', 'Searching', 'Acknowledgement required', 'Unassigned', 'Awaiting Worker']
    serves = {'$or': [{'areas': name}, {'areas': {'$exists': False}, 'area': name}]}
    n = db.service_requests.count_documents
    return dict(
        customers=await db.users.count_documents({'role': 'customer', 'area': name}),
        workers=await db.workers.count_documents({'$or': [{'area': name}, {'areas': name}]}),
        approvedWorkers=await db.workers.count_documents({'verified': True, **serves}),
        pendingWorkers=await db.verification_requests.count_documents({'kind': 'application', 'locality': name, 'closed': {'$ne': True}}),
        onlineWorkers=await db.workers.count_documents({'verified': True, 'state': 'online', **serves}),
        agents=await db.agent_assignments.count_documents({'locality': name, 'active': True}),
        scheduledBookings=await n({**jobs, 'scheduled': {'$gt': now()}, 'status': {'$nin': FINISHED}}),
        pendingBookings=await n({**jobs, 'status': {'$in': pending}}),
        activeBookings=await n({**jobs, 'worker': {'$ne': None}, 'status': {'$nin': [*FINISHED, *pending]}}),
        completedBookings=await n({**jobs, 'status': 'Completed'}),
        cancelledBookings=await n({**jobs, 'status': 'Cancelled'}),
        totalBookings=await n(jobs),
    )


def term(q):
    """Conditions that match a typed name, post office, mandal or town, in English or Telugu."""
    key = plain(q)
    if not key:
        return None
    start = {'$regex': '^' + re.escape(key)}
    return {'$or': [{'keys': start}, {'officeKeys': start}, {'areaKeys': start}]}


def close_term(q, part=1):
    """Names that sound alike, or whose first part does when a letter further on is mistyped."""
    s = sound(q)
    if part < 1:
        s = s[:int(len(s) * part)] if len(s) > 6 else ''
    return {'sounds': {'$regex': '^' + s}} if len(s) > 2 else None
