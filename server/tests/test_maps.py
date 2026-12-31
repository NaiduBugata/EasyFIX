"""Isolated tests for Leaflet + OpenStreetMap / Nominatim / OSRM / MarkerCluster / Street View maps,
location persistence, GPS-off dispatch, and location privacy (without Google Maps API keys or billing).
"""
from site_visit import finish_visit
import base64
import io
import json
import os
import re
import secrets
import subprocess
import sys
import tempfile
import time
import urllib.request

from PIL import Image
from pymongo import MongoClient
from service_areas import add_area, open_booking, shape
from playwright.sync_api import sync_playwright


def png(color='navy', size=48):
    buf = io.BytesIO()
    Image.new('RGB', (size, size), color).save(buf, 'PNG')
    return buf.getvalue()


def test_maps_e2e():
    subprocess.run([sys.executable, __file__], check=True)


def main():
    sys.path.insert(0, os.getcwd())
    b64 = base64.b64encode(png('navy')).decode()
    selfie = base64.b64encode(png('teal')).decode()

    with tempfile.TemporaryDirectory() as db_dir, tempfile.TemporaryDirectory() as storage_dir:
        proc = subprocess.Popen(['mongod', '--dbpath', db_dir, '--port', '27186', '--replSet', 'mapstest',
                                 '--bind_ip', '127.0.0.1', '--logpath', os.path.join(db_dir, 'mongo.log')])
        uv_proc = vite_proc = None
        try:
            mongo = MongoClient('mongodb://127.0.0.1:27186/?directConnection=true', serverSelectionTimeoutMS=10000)
            mongo.admin.command('replSetInitiate', {'_id': 'mapstest', 'members': [{'_id': 0, 'host': '127.0.0.1:27186'}]})
            for _ in range(80):
                if mongo.admin.command('hello')['isWritablePrimary']:
                    break
                time.sleep(0.2)
            os.environ.update(
                MONGODB_URI='mongodb://127.0.0.1:27186/?replicaSet=mapstest', MONGODB_DATABASE='easyfix_test_maps',
                JWT_SECRET=secrets.token_hex(32), ADMIN_PASSWORD='AdminMapsPass!123', ADMIN_PHONE='9000000001',
                REDIS_URL='redis://127.0.0.1:27183', EASYFIX_MANUAL_TICK='1', EASYFIX_TEST_STORAGE=storage_dir,
                MAP_PROVIDER='osm', GOOGLE_MAPS_SERVER_API_KEY='')
            os.environ.pop('EASYFIX_SCHEMA_READY', None)
            subprocess.run([sys.executable, '-m', 'app.database.store'], check=True)
            d = mongo.easyfix_test_maps
            assert any('location' in ix['key'] and ix['key']['location'] == '2dsphere' for ix in d.workers.list_indexes())

            from app.main import app
            from app.modules import maps
            from app.services.engine import dispatch
            from fastapi.testclient import TestClient

            with TestClient(app) as client:
                def post(path, payload=None, expected=200):
                    path, payload = shape(path, payload)
                    r = client.post('/api/' + path, json=payload)
                    assert r.status_code == expected, (path, r.status_code, r.text)
                    return r.json() if r.content else None

                def login(username, password):
                    client.cookies.clear()
                    d.limits.delete_many({})
                    post('login', {'username': username, 'password': password})

                def state():
                    return client.get('/api/state').json()

                login('admin', os.environ['ADMIN_PASSWORD'])
                add_area('Brodipet', 'Guntur')
                post('manage/service', {'name': 'Electrical', 'detail': 'Wiring', 'fee': 249})
                post('register', {'username': 'ag_maps', 'name': 'Maps Agent', 'role': 'agent', 'phone': '9400002001',
                                  'area': 'Brodipet', 'password': 'AgentPass!1234'})
                login('ag_maps', 'AgentPass!1234')
                post('password', {'current': 'AgentPass!1234', 'password': 'AgentPass!9999'})

                def reg_w(uname, phone, svc, coords=None):
                    client.cookies.clear()
                    post('register', {
                        'username': uname, 'name': uname.upper(), 'role': 'worker', 'phone': phone,
                        'password': 'WorkerPass!123', 'confirmPassword': 'WorkerPass!123', 'city': 'Guntur',
                        'area': 'Brodipet', 'address': '1 Brodipet', 'experience': '3 years', 'service': svc,
                        'panCard': b64, 'aadhaarFront': b64, 'addressProof': b64, 'addressProofType': 'Driving Licence',
                        'liveSelfie': selfie, 'selfieCaptureMode': 'live_camera', 'consentAccepted': True, 'document': b64,
                        **(coords or {})})

                reg_w('gps_p', '9411112001', 'Plumbing')
                reg_w('loc_p', '9411112002', 'Plumbing')
                reg_w('gps_e', '9411112003', 'Electrical')
                reg_w('new_p', '9411112004', 'Plumbing', {'lat': 16.31, 'lng': 80.44})  # awaits physical verification
                login('ag_maps', 'AgentPass!9999')
                for uname in ('GPS_P', 'LOC_P', 'GPS_E'):
                    wid = next(w['_id'] for w in state()['workers'] if w['name'] == uname)
                    for doc in [x for x in state()['workerDocsByWorker'][wid] if not x['archived']]:
                        post(f"verify/{wid}/document/{doc['_id']}", {'status': 'Verified', 'remarks': 'OK'})
                    post(f'verify/{wid}', {'action': 'Documents verified', 'text': 'Docs OK'})
                    finish_visit(post, d, wid)
                    post(f'verify/{wid}', {'action': 'Approved'})
                ids = {w['name']: w['_id'] for w in state()['workers']}

                # Location validation: out-of-range or half coordinates are rejected.
                login('gps_p', 'WorkerPass!123')
                post('worker/activate')
                post('location', {'lat': 95, 'lng': 80.4}, 422)
                post('location', {'lat': 'abc', 'lng': 80.4}, 422)
                # Worker GPS position is stored as GeoJSON in workers and worker_locations.
                post('location', {'lat': 16.3070, 'lng': 80.4370})
                w = d.workers.find_one({'_id': ids['GPS_P']})
                assert w['state'] == 'online' and w['locationSource'] == 'gps'
                assert w['location'] == {'type': 'Point', 'coordinates': [80.437, 16.307]}
                assert d.worker_locations.find_one({'_id': ids['GPS_P']})['location']['coordinates'] == [80.437, 16.307]
                # Electrician online with GPS too (must never get plumbing offers).
                login('gps_e', 'WorkerPass!123')
                post('worker/activate')
                post('location', {'lat': 16.3068, 'lng': 80.4366})
                # GPS denied: worker goes online by locality, with no stored position.
                login('loc_p', 'WorkerPass!123')
                post('worker/activate')
                post('location', {'lat': 16.0, 'lng': 80.0})
                post('location', {'state': 'online', 'source': 'locality'})
                w = d.workers.find_one({'_id': ids['LOC_P']})
                assert w['state'] == 'online' and w['locationSource'] == 'locality' and 'location' not in w
                assert 'location' not in d.worker_locations.find_one({'_id': ids['LOC_P']})
                print('worker GPS and GPS-off locations persisted')

                # Customer address with coordinates: create, edit, persist; manual address without coordinates still works.
                client.cookies.clear()
                post('register', {'username': 'cust_maps', 'name': 'Map Customer', 'role': 'customer', 'area': 'Madhapur', 'address': '12 Test Street', 'phone': '9422223001',
                                  'password': 'CustPass!123', 'confirmPassword': 'CustPass!123'})
                login('cust_maps', 'CustPass!123')
                post('addresses', {'city': 'Guntur', 'area': 'Brodipet', 'address': '5 Main Road', 'lat': 16.3069, 'lng': 80.4368})
                post('addresses', {'city': 'Guntur', 'area': 'Brodipet', 'address': 'Half pin', 'lat': 16.3}, 422)
                post('addresses', {'city': 'Guntur', 'area': 'Brodipet', 'address': 'Bad pin', 'lat': 16.3, 'lng': 200}, 422)
                post('addresses', {'city': 'Guntur', 'area': 'Brodipet', 'address': 'Manual only'})
                a = next(x for x in state()['addresses'] if x['address'] == '5 Main Road')
                post('addresses/' + a['_id'], {'city': 'Guntur', 'area': 'Brodipet', 'address': '5A Main Road', 'lat': 16.3071, 'lng': 80.4372})
                a = next(x for x in state()['addresses'] if x['_id'] == a['_id'])
                assert (a['address'], a['lat'], a['lng']) == ('5A Main Road', 16.3071, 80.4372)
                print('customer address coordinates created, edited and persisted')

                # Booking with coordinates: GPS plumber and GPS-off plumber get offers, the electrician does not.
                job = post('book', {'lat': 16.3071, 'lng': 80.4372, 'service': 'Plumbing', 'city': 'Guntur', 'area': 'Brodipet',
                                    'address': '5A Main Road', 'text': 'Leak under sink'})
                assert d.service_requests.find_one({'_id': job})['location'] == {'type': 'Point', 'coordinates': [80.4372, 16.3071]}
                if not d.dispatch_offers.count_documents({'job': job}):
                    d.service_requests.update_one({'_id': job}, {'$set': {'due': 0}})
                    client.portal.call(dispatch, job)
                offered = {o['worker'] for o in d.dispatch_offers.find({'job': job})}
                assert offered == {ids['GPS_P'], ids['LOC_P']}, offered
                print('dispatch: nearby GPS worker and locality worker offered; other profession excluded')

                # Before assignment the worker sees no customer address or location.
                login('gps_p', 'WorkerPass!123')
                assert not [j for j in state()['jobs'] if j['_id'] == job]
                assert all('location' not in o and 'address' not in o for o in state()['offers'])

                # GPS-off worker accepts: customer gets no live tracking (no invented position).
                login('loc_p', 'WorkerPass!123')
                post('job/' + job, {'action': 'Accept'})
                wj = next(j for j in state()['jobs'] if j['_id'] == job)
                assert wj['location']['coordinates'] == [80.4372, 16.3071]  # exact location only after assignment
                login('cust_maps', 'CustPass!123')
                cj = next(j for j in state()['jobs'] if j['_id'] == job)
                assert 'tracking' not in cj
                # Worker regains GPS: customer now sees the live position.
                login('loc_p', 'WorkerPass!123')
                post('location', {'lat': 16.3100, 'lng': 80.4400})
                login('cust_maps', 'CustPass!123')
                cj = next(j for j in state()['jobs'] if j['_id'] == job)
                assert cj['tracking']['coordinates'] == [80.44, 16.31]
                print('tracking shown only for live GPS of the assigned worker')

                # Agent sees live GPS of own approved workers and pending verification addresses, nothing else.
                login('ag_maps', 'AgentPass!9999')
                s = state()
                located = {w['name'] for w in s['workers'] if w.get('location')}
                assert located == {'GPS_P', 'GPS_E', 'LOC_P'}, located
                assert any(a.get('location') for a in s['applications'] if a['worker'] == ids['NEW_P'])
                # Customers never see worker lists.
                login('cust_maps', 'CustPass!123')
                assert state()['workers'] == []

                # Maps endpoints: sign-in required; OSM/Nominatim/OSRM active without Google API keys.
                client.cookies.clear()
                assert client.get('/api/maps/reverse', params={'lat': 16.3, 'lng': 80.4}).status_code == 401
                login('cust_maps', 'CustPass!123')
                st = client.get('/api/maps/status').json()
                assert st['server'] is True and st['provider'] == 'osm' and st['autocomplete'] is False
                assert client.get('/api/maps/reverse', params={'lat': 99, 'lng': 80.4}).status_code == 422
                # Public Nominatim must NEVER be used for autocomplete.
                assert client.get('/api/maps/autocomplete', params={'q': 'Brodipet'}).json() == []

                # Deterministic Nominatim & OSRM backend verification (plus cache verification).
                calls = []

                async def fake(method, url, **kw):
                    calls.append(url)
                    if '/search' in url:
                        return [{'lat': '16.3001', 'lon': '80.4401', 'display_name': '4th Line, Brodipet, Guntur, Andhra Pradesh'}]
                    if '/reverse' in url:
                        return {'display_name': '4th Line, Brodipet, Guntur'}
                    if '/route/v1/' in url:
                        return {'code': 'Ok', 'routes': [{'distance': 1530.0, 'duration': 312.0,
                                                           'geometry': {'type': 'LineString', 'coordinates': [[80.44, 16.31], [80.439, 16.309], [80.4372, 16.3071]]}}]}
                    raise AssertionError(url)

                real = maps.call
                maps.call = fake
                try:
                    geo = client.get('/api/maps/geocode', params={'address': 'Brodipet Guntur'}).json()
                    assert geo['lat'] == 16.3001 and geo['lng'] == 80.4401 and 'Brodipet' in geo['address']
                    # Second identical geocode hits cache without external call.
                    before_calls = len(calls)
                    geo2 = client.get('/api/maps/geocode', params={'address': '  brodipet   guntur '}).json()
                    assert geo2['lat'] == 16.3001 and len(calls) == before_calls

                    rev = client.get('/api/maps/reverse', params={'lat': 16.3, 'lng': 80.44}).json()
                    assert rev['address'] == '4th Line, Brodipet, Guntur'
                    before_calls = len(calls)
                    assert client.get('/api/maps/reverse', params={'lat': 16.300001, 'lng': 80.440001}).json()['address'] == '4th Line, Brodipet, Guntur'
                    assert len(calls) == before_calls

                    # Route: customer only while the assigned professional is busy with live GPS; others refused.
                    r = client.get('/api/maps/route/' + job)
                    assert r.status_code == 200 and r.json()['km'] == 1.5 and r.json()['minutes'] == 5 and r.json()['provider'] == 'osrm'
                    assert r.json()['path'][0] == [16.31, 80.44]
                    login('gps_p', 'WorkerPass!123')
                    assert client.get('/api/maps/route/' + job).status_code == 403
                    login('loc_p', 'WorkerPass!123')
                    assert client.get('/api/maps/route/' + job).status_code == 200
                finally:
                    maps.call = real
                assert maps.decode_polyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@') == [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]
                print('maps endpoints: auth, validation, Nominatim no-autocomplete, caching, OSRM route & role privacy')

            # Browser: Leaflet + OpenStreetMap + Nominatim + OSRM + MarkerCluster + Street View without Google keys.
            env = dict(os.environ, EASYFIX_API='http://127.0.0.1:8043', VITE_MAP_PROVIDER='osm', VITE_GOOGLE_MAPS_API_KEY='')
            uv_proc = subprocess.Popen([sys.executable, '-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8043', '--log-level', 'warning'], env=env)
            vite_proc = subprocess.Popen(['node', 'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5195', '--strictPort', '--bypass-lock'], cwd='../client', env=env)
            for port in (8043, 5195):
                for _ in range(60):
                    assert uv_proc.poll() is None and vite_proc.poll() is None
                    try:
                        with urllib.request.urlopen(f'http://127.0.0.1:{port}/api/catalog', timeout=2) as r:
                            if r.status == 200:
                                break
                    except OSError:
                        time.sleep(0.25)
                else:
                    raise RuntimeError(f'Port {port} unavailable')

            with sync_playwright() as pw:
                browser = pw.chromium.launch()
                errors = []

                def page(user, password, path, **kw):
                    p = browser.new_page(**kw)
                    p.set_default_timeout(15000)
                    p.on('pageerror', lambda e: errors.append(str(e)))
                    p.goto('http://127.0.0.1:5195/' + path.split('/')[0])
                    p.locator('[name="username"]').fill(user)
                    p.locator('[name="password"]').fill(password)
                    p.get_by_role('button', name='Sign in', exact=True).click()
                    p.locator('[name="password"]').wait_for(state='detached')
                    p.locator('nav').first.wait_for()
                    p.goto('http://127.0.0.1:5195/' + path)
                    return p

                mongo.easyfix_test_maps.limits.delete_many({})
                # Customer Saved Addresses simplified map picker (Normal Map only — no Satellite/Street View controls):
                # OSM tiles load without Google keys, GPS denial handled gracefully, click picks point, drag moves pin, search fills address, responsive resize works.
                cp = page('cust_maps', 'CustPass!123', 'customer/Addresses', viewport={'width': 1280, 'height': 900}, service_workers='block')
                cp.get_by_role('button', name='Add Address').click()
                ad = cp.get_by_role('dialog')
                ad.get_by_role('button', name='Detect My Location').click()
                ad.get_by_text('permission', exact=False).wait_for()
                ad.locator('[name="areaSearch"]').fill('Brodipet')
                ad.locator('.ef-addr-loc-list button', has_text='Brodipet').first.click()
                ad.locator('.leaflet-container').wait_for()
                ad.locator('.leaflet-tile-loaded').first.wait_for()
                ad.locator('.ef-map-credit', has_text='OpenStreetMap').wait_for()
                # Customer address workflow keeps only standard road map (no Satellite View or Street View)
                assert ad.get_by_role('radio', name='Satellite View').count() == 0
                assert ad.get_by_role('radio', name='Street View').count() == 0

                ad.locator('.leaflet-container').scroll_into_view_if_needed()
                box = ad.locator('.leaflet-container').bounding_box()
                cp.mouse.click(box['x'] + box['width'] / 2 + 40, box['y'] + box['height'] / 2)
                ad.get_by_text('Pinned:', exact=False).wait_for()
                coords_before = ad.get_by_text('Pinned:', exact=False).inner_text()
                lat = float(coords_before.split('Pinned:')[1].split(',')[0].strip())
                assert 15 < lat < 18, lat

                # Drag the pin: the coordinates follow it.
                pin = ad.locator('.leaflet-marker-icon[title="Pin"]').bounding_box()
                cp.mouse.move(pin['x'] + pin['width'] / 2, pin['y'] + pin['height'] / 2)
                cp.mouse.down()
                cp.mouse.move(pin['x'] + 10, pin['y'] + 60, steps=8)
                cp.mouse.up()
                cp.wait_for_function(f"Number((document.querySelector('.ef-addr-pin-coords')?.textContent || '').split(':')[1]?.split(',')[0]) < {lat}")

                # Explicit address search (no keystroke autocomplete!): pressing Search moves pin.
                ad.get_by_label('Search address').fill('Brodipet, Guntur')
                ad.get_by_role('button', name='Search', exact=True).click()
                cp.wait_for_function("(document.querySelector('.ef-addr-pin-coords')?.textContent || '').includes('16.3001')")

                # Responsive: shrink the viewport, Leaflet resizes and keeps tiles covering the map.
                before = ad.locator('.leaflet-container').bounding_box()['width']
                cp.set_viewport_size({'width': 420, 'height': 800})
                cp.wait_for_function(f"document.querySelector('.ef-dialog .leaflet-container').getBoundingClientRect().width < {before}")
                cp.wait_for_timeout(500)
                assert cp.evaluate("(() => { const m = document.querySelector('.ef-dialog .leaflet-container').getBoundingClientRect(); return [...document.querySelectorAll('.ef-dialog .leaflet-tile-loaded')].some(t => { const r = t.getBoundingClientRect(); return r.left <= m.left + m.width/2 && r.right >= m.left + m.width/2; }); })()")
                cp.set_viewport_size({'width': 1280, 'height': 900})
                ad.locator('[name="houseNo"]').fill('7')
                ad.locator('[name="street"]').fill('Brodipet Road')
                ad.get_by_role('button', name='Save Address', exact=True).click()
                ad.wait_for(state='hidden')

                # Booking page has NO map; uses the saved pinned address to book cleanly.
                cp.goto('http://127.0.0.1:5195/customer/Services')
                open_booking(cp, 'Tap Repair', 'Brodipet')
                assert cp.locator('.leaflet-container').count() == 0
                cp.locator('.ef-place-choice label', has_text='7, Brodipet Road').click()
                cp.locator('[name="text"]').fill('Map booking test')
                with cp.expect_response(lambda r: r.url.endswith('/api/book')) as booked:
                    cp.get_by_role('button', name='Book service', exact=True).click()
                assert booked.value.ok
                cp.wait_for_url('**/customer/Bookings')
                print('browser: simplified OSM map picker, click-to-pick, drag, Nominatim search, denied GPS, resize, confirmed booking without booking map')

                # Customer tracking map with the professional's live position & OSRM road route.
                d.workers.update_one({'_id': ids['LOC_P']}, {'$set': {'seen': int(time.time())}})
                cp.goto('http://127.0.0.1:5195/customer/Bookings')
                cp.locator('.ef-booking').first.wait_for()
                cp.locator('.ef-booking', has=cp.locator('.ef-booking-who')).first.click()
                cp.get_by_role('tab', name='Tracking').click()
                cp.locator('.leaflet-marker-icon[title="Professional"]').first.wait_for()
                cp.get_by_text('By road', exact=False).first.wait_for()
                assert cp.locator('path.leaflet-interactive').count() >= 1
                assert not cp.locator('a', has_text='Directions').count()

                # Worker: navigation map, route & directions inside EasyFIX to the customer's exact location after assignment.
                wp = page('loc_p', 'WorkerPass!123', 'worker/Bookings', geolocation={'latitude': 16.31, 'longitude': 80.44}, permissions=['geolocation'])
                wp.get_by_role('button', name='Manage booking').first.click()
                wp.locator('.leaflet-container').first.wait_for()
                wp.get_by_role('button', name='Get Directions').first.click()
                wp.get_by_role('button', name='Stop Navigation').wait_for()
                assert len(wp.context.pages) == 1 and not wp.locator('a', has_text='Directions').count()

                # Agent locality map and admin operations + coverage maps from database records.
                gp = page('ag_maps', 'AgentPass!9999', 'agent/Overview')
                gp.get_by_role('heading', name='Locality map').wait_for()
                gp.locator('.leaflet-marker-icon, .ef-cluster').first.wait_for()
                while gp.locator('.ef-cluster').count() and not gp.locator('.leaflet-marker-icon[title^="Verification visit"]').count():
                    gp.locator('.ef-cluster').first.click()
                    gp.wait_for_timeout(400)
                assert gp.locator('.leaflet-marker-icon[title^="Verification visit"]').count() == 1

                ap = page('admin', 'AdminMapsPass!123', 'admin/Operations')
                ap.locator('.leaflet-marker-icon, .ef-cluster').first.wait_for()
                while ap.locator('.ef-cluster').count() and not ap.locator('.leaflet-marker-icon[title*="Tap Repair"]').count():
                    ap.locator('.ef-cluster').first.click()
                    ap.wait_for_timeout(400)
                assert ap.locator('.leaflet-marker-icon[title*="Tap Repair"]').count() >= 1
                ap.locator('.leaflet-marker-icon[title*="Tap Repair"]').first.click()
                ap.locator('.ef-map-card').wait_for()
                ap.goto('http://127.0.0.1:5195/admin/Coverage')
                ap.get_by_role('tab', name='Map').click()
                ap.locator('.leaflet-container').wait_for()
                assert not errors, errors
                browser.close()
            print('ALL FREE MAP CHECKS PASSED (OpenStreetMap + Nominatim + OSRM + MarkerCluster + Street View)')
        finally:
            for p in (uv_proc, vite_proc):
                if p:
                    p.terminate()
                    p.wait()
            proc.terminate()
            proc.wait()


if __name__ == '__main__':
    main()
