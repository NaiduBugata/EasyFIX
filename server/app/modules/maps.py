"""Server-side geocoding, reverse geocoding, and road routing.

Defaults to free OpenStreetMap Nominatim (geocoding/reverse) and the OSRM routing engine that runs beside
EasyFIX (docker compose service "routing", OpenStreetMap roads of Andhra Pradesh and Telangana), without API
keys or billing. Customer positions are therefore not sent to an outside routing service. Public Nominatim is NEVER used for autocomplete/search-as-you-type,
is throttled globally to <= 1 request/second with a descriptive User-Agent, and responses are cached
in MongoDB (maps_cache). Endpoints are configurable via environment variables for self-hosting.

Existing Google Maps Platform support (Places API (New), Geocoding API, Routes API) remains
optional when MAP_PROVIDER=google and GOOGLE_MAPS_SERVER_API_KEY is configured.
"""
import asyncio
import logging
import os
import time
from datetime import datetime, timedelta, timezone
from math import cos, hypot, radians
import httpx
from fastapi import APIRouter, Depends, HTTPException, Path, Query
from app.services import scope
from app.services.engine import db, now, require
from app.services.performance import distance

TIMEOUT = httpx.Timeout(8.0)
PER_MINUTE = 60
# Bias searches towards the service region (Andhra Pradesh / Telangana) without excluding other places.
BIAS = {'circle': {'center': {'latitude': 16.3067, 'longitude': 80.4365}, 'radius': 50000.0}}
NOMINATIM_VIEWBOX = '76.5,19.5,84.5,12.5'

# Statuses in which the assigned professional is travelling to the customer.
JOURNEY = ('Assigned', 'On the way')
LAST_KNOWN = 1800          # seconds a last known position stays visible, marked as such
OFF_ROUTE = 60             # metres from the route before a new one is requested
JOURNEY_KEEP = 14400       # seconds the route of a journey is remembered
ROUTE_AGE = 900            # seconds before a route is requested again even without a deviation
MAX_SNAP = 1500            # metres between a point and the nearest road
CHOICE = 150               # metres travelled after which other routes are no longer offered
STREET_RADIUS = 500        # metres around a place in which street photos are looked for
STREET_WIDER = (2, 9, 28)  # kilometres searched, one after another, for the nearest photos when there are none there
STREET_LICENCES = {'CC-BY-SA-4.0': 'https://creativecommons.org/licenses/by-sa/4.0/', 'CC-BY-4.0': 'https://creativecommons.org/licenses/by/4.0/', 'etalab-2.0': 'https://www.etalab.gouv.fr/licence-ouverte-open-licence/'}



def without_places(record):
    """Access log lines keep the address of a map request but not the coordinates or addresses asked for."""
    if isinstance(record.args, tuple) and len(record.args) > 2 and '/maps/' in str(record.args[2]):
        record.args = (*record.args[:2], str(record.args[2]).split('?')[0], *record.args[3:])
    return True


logging.getLogger('uvicorn.access').addFilter(without_places)

_nominatim_lock = asyncio.Lock()
_osrm_lock = asyncio.Lock()
_osrm_last_at = 0.0
_nominatim_last_at = 0.0


def _google_key():
    return os.getenv('GOOGLE_MAPS_SERVER_API_KEY', '').strip()


def _provider():
    explicit = os.getenv('MAP_PROVIDER', '').strip().lower()
    if explicit == 'google':
        return 'google' if _google_key() else 'osm'
    if explicit in ('osm', 'nominatim', 'free'):
        return 'osm'
    return 'osm'


def _nominatim_url():
    return os.getenv('NOMINATIM_BASE_URL', 'https://nominatim.openstreetmap.org').strip().rstrip('/')


def _nominatim_ua():
    return os.getenv('NOMINATIM_USER_AGENT', 'EasyFIX/1.0 (https://easyfix.local; support@easyfix.local)').strip()


def _nominatim_interval():
    try:
        return max(1.0, float(os.getenv('NOMINATIM_MIN_INTERVAL', '1.1')))
    except ValueError:
        return 1.1


def _osrm_url():
    return os.getenv('OSRM_BASE_URL', 'http://127.0.0.1:5500').strip().rstrip('/')


def _osrm_profile():
    return os.getenv('OSRM_PROFILE', 'driving').strip() or 'driving'


def _cache_ttl():
    try:
        return max(60, int(os.getenv('MAPS_CACHE_TTL', '86400')))
    except ValueError:
        return 86400


def unavailable(reason):
    raise HTTPException(503, 'maps_' + reason)


async def limited(user):
    bucket = f"maps:{user}:{now() // 60}"
    row = await db.limits.find_one_and_update(
        {'_id': bucket},
        {'$inc': {'n': 1}, '$setOnInsert': {'expires': datetime.now(timezone.utc) + timedelta(minutes=2)}},
        upsert=True,
        return_document=True,
    )
    if row['n'] > PER_MINUTE:
        raise HTTPException(429, 'Too many map requests. Try again in a minute.')


async def cache_get(key):
    try:
        row = await db.maps_cache.find_one({'_id': key, 'expires': {'$gt': datetime.now(timezone.utc)}})
        return row.get('data') if row else None
    except Exception:
        return None


async def cache_set(key, data, ttl_seconds):
    try:
        await db.maps_cache.replace_one(
            {'_id': key},
            {'_id': key, 'data': data, 'expires': datetime.now(timezone.utc) + timedelta(seconds=ttl_seconds)},
            upsert=True,
        )
    except Exception:
        pass


async def call(method, url, **kw):
    key = _google_key()
    if 'googleapis.com' in url and not key:
        unavailable('not_configured')
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT) as h:
            r = await h.request(method, url, **kw)
    except httpx.HTTPError:
        unavailable('network')
    if r.status_code in (401, 403):
        unavailable('key_rejected' if 'googleapis.com' in url else 'provider')
    if r.status_code == 429:
        unavailable('quota')
    if r.status_code == 400 and '/route/v1/' in url:
        raise HTTPException(404, 'maps_no_route')
    if r.status_code >= 400:
        unavailable('provider')
    return r.json()


async def call_nominatim(path, params):
    global _nominatim_last_at
    url = f"{_nominatim_url()}{path}"
    headers = {'User-Agent': _nominatim_ua(), 'Accept': 'application/json', 'Accept-Language': 'en'}
    async with _nominatim_lock:
        wait = _nominatim_interval() - (time.monotonic() - _nominatim_last_at)
        if wait > 0:
            await asyncio.sleep(wait)
        _nominatim_last_at = time.monotonic()
        return await call('GET', url, params=params, headers=headers)


async def call_osrm(o_lng, o_lat, d_lng, d_lat):
    url = f"{_osrm_url()}/route/v1/{_osrm_profile()}/{o_lng},{o_lat};{d_lng},{d_lat}"
    params = {'overview': 'full', 'geometries': 'geojson', 'steps': 'true', 'alternatives': '2'}
    headers = {'User-Agent': _nominatim_ua(), 'Accept': 'application/json'}
    global _osrm_last_at
    # The public OSRM server is for light use: at most one request per second from this application.
    async with _osrm_lock:
        wait = 1.1 - (time.monotonic() - _osrm_last_at) if 'project-osrm.org' in url else 0
        if wait > 0:
            await asyncio.sleep(wait)
        _osrm_last_at = time.monotonic()
        return await call('GET', url, params=params, headers=headers)


def metres(a, b):
    return distance({'coordinates': a}, {'coordinates': b}) * 1000


def follow(route, at):
    """The part of a known road route still ahead of position `at` ([lng, lat]), and how far `at` is from that route."""
    path = route['path']
    kx, ky = 111320 * cos(radians(at[1])), 110540
    best = None
    for i in range(len(path) - 1):
        (y1, x1), (y2, x2) = path[i], path[i + 1]
        ax, ay, bx, by = (x1 - at[0]) * kx, (y1 - at[1]) * ky, (x2 - at[0]) * kx, (y2 - at[1]) * ky
        dx, dy = bx - ax, by - ay
        t = max(0, min(1, -(ax * dx + ay * dy) / ((dx * dx + dy * dy) or 1)))
        off = hypot(ax + t * dx, ay + t * dy)
        if best is None or off < best[0]:
            best = (off, i, [y1 + t * (y2 - y1), x1 + t * (x2 - x1)])
    off, i, start = best
    size = lambda rows: sum(metres([a[1], a[0]], [b[1], b[0]]) for a, b in zip(rows, rows[1:]))
    ahead = [[round(start[0], 6), round(start[1], 6)], *path[i + 1:]]
    share = min(1, size(ahead) / (size(path) or 1))
    steps = [dict(x, index=x['index'] - i) for x in route.get('steps', []) if x['index'] > i]
    return dict(route, path=ahead, metres=round(route['metres'] * share), seconds=round(route['seconds'] * share), steps=steps), off


def summary(route):
    """Distance and time in the units shown on screen. Both come from the routing engine's own road route."""
    return dict(route, km=round(route['metres'] / 1000, 1), minutes=max(1, round(route['seconds'] / 60)), eta=now() + route['seconds'])


async def road_routes(o, dst):
    """Road routes between two [lng, lat] points from the configured routing engine, best first. Never estimated."""
    if _provider() == 'google':
        d = await call(
            'POST',
            'https://routes.googleapis.com/directions/v2:computeRoutes',
            json={
                'origin': {'location': {'latLng': {'latitude': o[1], 'longitude': o[0]}}},
                'destination': {'location': {'latLng': {'latitude': dst[1], 'longitude': dst[0]}}},
                'travelMode': 'TWO_WHEELER',
                'routingPreference': 'TRAFFIC_AWARE',
                'regionCode': 'in',
            },
            headers={'X-Goog-Api-Key': _google_key(), 'X-Goog-FieldMask': 'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline'},
        )
        r = (d.get('routes') or [None])[0]
        path = decode_polyline(r.get('polyline', {}).get('encodedPolyline', '')) if r else []
        if len(path) < 2:
            raise HTTPException(404, 'maps_no_route')
        return [dict(path=path, metres=r.get('distanceMeters', 0), seconds=int(str(r.get('duration', '0s')).rstrip('s') or 0), steps=[], provider='google')]
    d = await call_osrm(o[0], o[1], dst[0], dst[1])
    rows = d.get('routes') or [] if isinstance(d, dict) and d.get('code') == 'Ok' else []
    if any(w.get('distance', 0) > MAX_SNAP for w in d.get('waypoints') or []):
        rows = []
    out = [x for x in map(read_osrm, rows) if x]
    if not out:
        raise HTTPException(404, 'maps_no_route')
    return out


def read_osrm(r):
    coords = (r.get('geometry') or {}).get('coordinates') or []
    if len(coords) < 2:
        return None
    # GeoJSON [lng, lat] -> Leaflet [lat, lng]
    path = [[round(float(pt[1]), 6), round(float(pt[0]), 6)] for pt in coords]
    steps, index = [], 0
    for leg in r.get('legs') or []:
        for x in leg.get('steps') or []:
            m = x.get('maneuver') or {}
            at = m.get('location') or coords[0]
            point = [round(float(at[1]), 6), round(float(at[0]), 6)]
            index = next((k for k in range(index, len(path)) if path[k] == point), index)
            steps.append(dict(type=m.get('type', ''), modifier=m.get('modifier', ''), exit=m.get('exit'), road=x.get('name') or x.get('ref') or '',
                              metres=round(x.get('distance', 0)), at=point, index=index))
    return dict(path=path, metres=round(float(r.get('distance', 0))), seconds=round(float(r.get('duration', 0))), steps=steps, provider='osrm')


async def journey(key, o, dst, accuracy=0, choice=0):
    """Remaining route for a moving traveller, with the whole route and its total length. The known route is followed and
    trimmed; the routing engine is asked again only after a real deviation, a changed destination or when the route is old,
    so small GPS movements cost nothing. `choice` switches to one of the other routes offered at the start."""
    key = f'journey:{_provider()}:{key}'
    known = await cache_get(key)
    known = known if known and known['to'] == dst and 'done' in known else None
    done = 0
    if known:
        left, off = follow(known['route'], o)
        gone = max(0, known['route']['metres'] - left['metres'])
        others = known['others'] if gone < CHOICE else []
        if 0 < choice <= len(others):
            picked = others[choice - 1]
            others = [known['route'], *(x for i, x in enumerate(others) if i != choice - 1)]
            known = dict(known, route=picked, others=others, at=now())
            await cache_set(key, known, JOURNEY_KEEP)
            left, off = follow(picked, o)
        if known['at'] > now() - ROUTE_AGE and off <= max(OFF_ROUTE, min(accuracy or 0, 300)):
            return describe(left, known, others)
        done = known['done'] + gone
    route, *others = await road_routes(o, dst)
    known = dict(route=route, others=others, to=dst, at=now(), done=done)
    await cache_set(key, known, JOURNEY_KEEP)
    return describe(route, known, others)


def describe(left, known, others):
    whole = known['route']
    return dict(summary(left), full=whole['path'], totalMetres=known['done'] + whole['metres'], calculated=known['at'],
                others=[dict(path=x['path'], metres=x['metres'], minutes=max(1, round(x['seconds'] / 60))) for x in others])


async def kartaview(path, params):
    """KartaView: openly licensed street-level photos (CC BY-SA 4.0), no key needed. It looks up to 500 metres around a place."""
    d = await call('GET', os.getenv('STREET_PHOTO_URL', 'https://api.kartaview.org/2.0').rstrip('/') + '/' + path, params=params, headers={'User-Agent': _nominatim_ua(), 'Accept': 'application/json'})
    rows = (d.get('result') or {}).get('data') if isinstance(d, dict) else None
    out = []
    for x in rows if isinstance(rows, list) else []:
        try:
            # The processed file often no longer exists, so the large one comes first.
            urls = [x[k] for k in ('imageLthUrl', 'imageProcUrl') if str(x.get(k) or '').startswith('https://')]
            if urls and x.get('visibility', 'public') == 'public':
                sequence, index = int(x['sequenceId']), int(x['sequenceIndex'])
                out.append(dict(id='k' + str(x['id']), lat=float(x['lat']), lng=float(x['lng']), urls=urls, date=str(x.get('shotDate') or '')[:10],
                                sequence=f'k{sequence}', index=index, pano=False, source='KartaView', page=f'https://kartaview.org/details/{sequence}/{index}/track-info',
                                by='', licence='CC BY-SA 4.0', licenceUrl=STREET_LICENCES['CC-BY-SA-4.0']))
        except (KeyError, TypeError, ValueError):
            continue
    return out


async def panoramax(path, params):
    """Panoramax: the open federation of street-level photos, some of them 360 degree, no key needed."""
    d = await call('GET', os.getenv('PANORAMAX_URL', 'https://api.panoramax.xyz/api').rstrip('/') + '/' + path, params=params, headers={'User-Agent': _nominatim_ua(), 'Accept': 'application/json'})
    out = []
    for i, x in enumerate(d.get('features') or [] if isinstance(d, dict) else []):
        try:
            p, files = x['properties'], x['assets']
            urls = [files[k]['href'] for k in ('sd', 'hd') if str((files.get(k) or {}).get('href') or '').startswith('https://')]
            if urls and p.get('license') in STREET_LICENCES:
                lng, lat = x['geometry']['coordinates'][:2]
                out.append(dict(id=str(x['id']), lat=float(lat), lng=float(lng), urls=urls, date=str(p.get('datetime') or '')[:10],
                                sequence=str(x['collection']), index=int(p.get('geovisio:rank_in_collection') or i),
                                pano=(p.get('pers:interior_orientation') or {}).get('field_of_view') == 360, source='Panoramax',
                                page=f"https://api.panoramax.xyz/#focus=pic&pic={x['id']}", by=str(p.get('geovisio:producer') or '')[:60],
                                licence=p['license'].replace('CC-BY', 'CC BY').replace('-4.0', ' 4.0').replace('etalab-2.0', 'Etalab 2.0'), licenceUrl=STREET_LICENCES[p['license']]))
        except (KeyError, TypeError, ValueError, IndexError):
            continue
    return out


def around(lat, lng, km):
    dy, dx = km / 110.54, km / (111.32 * cos(radians(lat)))
    return ','.join(f'{n:.4f}' for n in (lng - dx, max(-90, lat - dy), lng + dx, min(90, lat + dy)))


async def street_near(lat, lng):
    """Photos of both sources near a place. When there are none, the nearest ones of a wider search."""
    found = await asyncio.gather(
        kartaview('photo/', {'lat': lat, 'lng': lng, 'radius': STREET_RADIUS, 'itemsPerPage': 100}),
        panoramax('search', {'bbox': around(lat, lng, STREET_RADIUS / 1000), 'limit': 200}), return_exceptions=True)
    good = [x for x in found if not isinstance(x, BaseException)]
    rows = [x for part in good for x in part]
    if not good:
        raise found[0]
    if not rows and not isinstance(found[1], BaseException):
        for km in STREET_WIDER:
            rows = await panoramax('search', {'bbox': around(lat, lng, km), 'limit': 500})
            if rows:
                break
    rows.sort(key=lambda x: metres([lng, lat], [x['lng'], x['lat']]))
    return rows[:150], len(good) == len(found)


def geocode_status(d):
    s = d.get('status')
    if s in ('OK', 'ZERO_RESULTS'):
        return d.get('results') or []
    if s == 'REQUEST_DENIED':
        unavailable('key_rejected')
    if s == 'OVER_QUERY_LIMIT':
        unavailable('quota')
    unavailable('provider')


def decode_polyline(text):
    """Google encoded polyline -> [[lat, lng], ...]."""
    out, i, lat, lng = [], 0, 0, 0
    while i < len(text):
        vals = []
        for _ in range(2):
            shift = result = 0
            while True:
                b = ord(text[i]) - 63
                i += 1
                result |= (b & 0x1f) << shift
                shift += 5
                if b < 0x20:
                    break
            vals.append(~(result >> 1) if result & 1 else result >> 1)
        lat += vals[0]
        lng += vals[1]
        out.append([lat / 1e5, lng / 1e5])
    return out


def is_gps(worker):
    return bool(worker and worker.get('location') and worker.get('locationSource', 'gps') != 'locality')


def routes(auth):
    router = APIRouter(prefix='/api/maps')

    @router.get('/status')
    async def status(u=Depends(auth)):
        prov = _provider()
        return {
            'server': True,
            'provider': prov,
            'autocomplete': prov == 'google',
            'googleConfigured': bool(_google_key()),
            'nominatim': _nominatim_url(),
            'osrm': _osrm_url(),
        }

    @router.get('/autocomplete')
    async def autocomplete(q: str = Query(min_length=2, max_length=200), session: str = Query(default='', max_length=64), u=Depends(auth)):
        # Public Nominatim must NEVER be used for autocomplete; only optional Google Places uses this endpoint.
        if _provider() != 'google':
            return []
        key = _google_key()
        await limited(u['_id'])
        body = {'input': q, 'includedRegionCodes': ['in'], 'locationBias': BIAS, 'languageCode': 'en'}
        if session:
            body['sessionToken'] = session
        d = await call(
            'POST',
            'https://places.googleapis.com/v1/places:autocomplete',
            json=body,
            headers={'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'suggestions.placePrediction.placeId,suggestions.placePrediction.text.text'},
        )
        return [
            {'id': s['placePrediction']['placeId'], 'text': s['placePrediction'].get('text', {}).get('text', '')}
            for s in d.get('suggestions', [])
            if s.get('placePrediction')
        ]

    @router.get('/place/{place_id}')
    async def place(place_id: str, session: str = Query(default='', max_length=64), u=Depends(auth)):
        require(0 < len(place_id) <= 300 and place_id.replace('-', '').replace('_', '').isalnum(), 422)
        if _provider() != 'google':
            unavailable('place_requires_google')
        key = _google_key()
        await limited(u['_id'])
        params = {'sessionToken': session} if session else {}
        d = await call(
            'GET',
            f'https://places.googleapis.com/v1/places/{place_id}',
            params=params,
            headers={'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'location,formattedAddress'},
        )
        loc = d.get('location') or {}
        require(loc.get('latitude') is not None, 404)
        return {'lat': loc['latitude'], 'lng': loc['longitude'], 'address': d.get('formattedAddress', '')}

    @router.get('/geocode')
    async def geocode(address: str = Query(min_length=3, max_length=300), u=Depends(auth)):
        await limited(u['_id'])
        norm = ' '.join(address.strip().lower().split())
        prov = _provider()
        cache_key = f'geo:{prov}:{norm}'
        cached = await cache_get(cache_key)
        if cached is not None:
            require(cached.get('results'), 404)
            return cached
        if prov == 'google':
            rows = geocode_status(
                await call('GET', 'https://maps.googleapis.com/maps/api/geocode/json', params={'address': address, 'region': 'in', 'key': _google_key()})
            )
            results = [
                {'lat': r['geometry']['location']['lat'], 'lng': r['geometry']['location']['lng'], 'address': r.get('formatted_address', '')}
                for r in rows[:5]
                if r.get('geometry', {}).get('location')
            ]
        else:
            rows = await call_nominatim(
                '/search',
                {'q': address.strip(), 'format': 'jsonv2', 'addressdetails': 1, 'limit': 5, 'viewbox': NOMINATIM_VIEWBOX, 'bounded': 0},
            )
            if not isinstance(rows, list):
                rows = []
            results = []
            for r in rows:
                try:
                    results.append({'lat': round(float(r['lat']), 6), 'lng': round(float(r['lon']), 6), 'address': r.get('display_name', '')})
                except (KeyError, TypeError, ValueError):
                    continue
        if not results:
            await cache_set(cache_key, {'results': []}, 300)
            raise HTTPException(404, 'Address not found')
        payload = {**results[0], 'results': results}
        await cache_set(cache_key, payload, _cache_ttl())
        return payload

    @router.get('/reverse')
    async def reverse(lat: float = Query(ge=-90, le=90), lng: float = Query(ge=-180, le=180), u=Depends(auth)):
        await limited(u['_id'])
        prov = _provider()
        cache_key = f'rev2:{prov}:{lat:.5f},{lng:.5f}'
        cached = await cache_get(cache_key)
        if cached is not None:
            return cached
        out = dict(address='', houseNo='', street='', landmark='', locality='', city='', district='', state='', pinCode='')
        if prov == 'google':
            rows = geocode_status(
                await call('GET', 'https://maps.googleapis.com/maps/api/geocode/json', params={'latlng': f'{lat},{lng}', 'key': _google_key()})
            )
            if rows:
                top = rows[0]
                out['address'] = top.get('formatted_address', '')
                comps = {t: c.get('long_name', '') for c in top.get('address_components', []) for t in c.get('types', [])}
                out['houseNo'] = comps.get('street_number', '')
                out['street'] = comps.get('route', '')
                out['locality'] = comps.get('sublocality_level_1') or comps.get('sublocality') or comps.get('neighborhood') or ''
                out['city'] = comps.get('locality') or comps.get('administrative_area_level_3') or ''
                out['district'] = comps.get('administrative_area_level_2', '')
                out['state'] = comps.get('administrative_area_level_1', '')
                pin = comps.get('postal_code', '')
                if pin.isdigit() and len(pin) == 6:
                    out['pinCode'] = pin
        else:
            d = await call_nominatim('/reverse', {'lat': lat, 'lon': lng, 'format': 'jsonv2', 'zoom': 18, 'addressdetails': 1})
            if isinstance(d, dict) and not d.get('error'):
                addr = d.get('address') or {}
                pin = str(addr.get('postcode') or '').strip()
                out['address'] = d.get('display_name', '')
                out['houseNo'] = str(addr.get('house_number') or '').strip()
                out['street'] = str(addr.get('road') or addr.get('pedestrian') or addr.get('residential') or '').strip()
                out['landmark'] = str(addr.get('amenity') or addr.get('building') or addr.get('shop') or '').strip()
                out['locality'] = str(addr.get('neighbourhood') or addr.get('suburb') or addr.get('quarter') or addr.get('hamlet') or '').strip()
                out['city'] = str(addr.get('city') or addr.get('town') or addr.get('village') or addr.get('municipality') or '').strip()
                out['district'] = str(addr.get('state_district') or addr.get('county') or addr.get('city_district') or '').strip()
                out['state'] = str(addr.get('state') or '').strip()
                out['pinCode'] = pin if pin.isdigit() and len(pin) == 6 else ''
        await cache_set(cache_key, out, _cache_ttl())
        return out

    @router.get('/route/{job}')
    async def route(
        job: str,
        origin_lat: float | None = Query(default=None, ge=-90, le=90),
        origin_lng: float | None = Query(default=None, ge=-180, le=180),
        accuracy: float = Query(default=0, ge=0, le=100000),
        choice: int = Query(default=0, ge=0, le=3),
        u=Depends(auth),
    ):
        """Road route from the assigned professional's position to the service location, while travelling to it."""
        j = await db.service_requests.find_one({'_id': job})
        require(j and j.get('worker'), 404)
        role = u['role']
        require(scope.sees_job(u, j) or (role == 'worker' and j['worker'] == u['_id']) or (role == 'customer' and j['customer'] == u['_id']), 403)
        if j['status'] not in JOURNEY + (('Confirmed',) if role == 'worker' else ()):
            raise HTTPException(409, 'maps_journey_closed')
        if not j.get('location'):
            raise HTTPException(404, 'maps_no_destination')
        w = await db.workers.find_one({'_id': j['worker']})
        fresh = ((await db.system_settings.find_one({'_id': 'dispatch'})) or {}).get('fresh', 90)
        seen = w.get('seen', 0) if is_gps(w) else 0
        own = role == 'worker' and origin_lat is not None and origin_lng is not None
        # Customers and admins see the position only while the professional is on this job.
        if not own and not (seen >= now() - LAST_KNOWN and (role == 'worker' or w.get('state') == 'busy')):
            raise HTTPException(404, 'maps_no_position')
        o = [origin_lng, origin_lat] if own else w['location']['coordinates']
        await limited(u['_id'])
        out = await journey(job, o, j['location']['coordinates'], accuracy if own else w.get('accuracy', 0), choice if role == 'worker' else 0)
        return dict(out, stale=not own and seen < now() - fresh, updated=now() if own else seen)

    @router.get('/visit/{worker}')
    async def visit(
        worker: str,
        origin_lat: float = Query(ge=-90, le=90),
        origin_lng: float = Query(ge=-180, le=180),
        accuracy: float = Query(default=0, ge=0, le=100000),
        choice: int = Query(default=0, ge=0, le=3),
        u=Depends(auth),
    ):
        """Road route from the agent's own position to a worker's registered location, for a physical verification visit.
        The agent's position is used for this request only and is not stored."""
        w = await db.workers.find_one({'_id': worker})
        require(w, 404)
        require(scope.covers(u, w.get('area')) or (u['role'] == 'agent' and w.get('agent') == u['_id']), 403)
        app = await db.verification_requests.find_one({'kind': 'application', 'worker': worker}) or {}
        spot = app.get('location') or (None if w.get('verified') else w.get('location'))
        if app.get('closed') or app.get('physicalStatus') == 'Verified':
            raise HTTPException(409, 'maps_visit_closed')
        if not spot:
            raise HTTPException(404, 'maps_no_destination')
        await limited(u['_id'])
        out = await journey(f"visit:{u['_id']}:{worker}", [origin_lng, origin_lat], spot['coordinates'], accuracy, choice)
        return dict(out, stale=False, updated=now())

    @router.get('/street')
    async def street(lat: float = Query(ge=-90, le=90), lng: float = Query(ge=-180, le=180), u=Depends(auth)):
        """Real street-level photos near a place, nearest first, each with its distance. Only a rounded position (about 100 metres) is sent out."""
        await limited(u['_id'])
        near = (round(lat, 3), round(lng, 3))
        key = f'street2:{near[0]},{near[1]}'
        rows = await cache_get(key)
        if rows is None:
            rows, complete = await street_near(*near)
            await cache_set(key, rows, _cache_ttl() if complete else 300)
        for x in rows:
            x['away'] = round(metres([lng, lat], [x['lng'], x['lat']]))
        return sorted(rows, key=lambda x: x['away'])

    @router.get('/street/{sequence}')
    async def street_sequence(sequence: str = Path(pattern=r'^(k\d{1,12}|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12})$'), u=Depends(auth)):
        """All photos of one recorded drive, in order, for moving along the street."""
        await limited(u['_id'])
        key = f'street-drive2:{sequence}'
        rows = await cache_get(key)
        if rows is None:
            rows = await (kartaview(f'sequence/{sequence[1:]}/photos', {'itemsPerPage': 1000}) if sequence[0] == 'k' else panoramax(f'collections/{sequence}/items', {'limit': 1000}))
            rows.sort(key=lambda x: x['index'])
            await cache_set(key, rows, _cache_ttl())
        return rows

    return router
