"""Maps, Street View and in-app navigation for all four roles, on isolated data with the real providers.

Map images, street photos and routes come from the configured services; nothing is mocked. Device movement is simulated:
the browser is given positions that lie on the route returned by the routing engine. Failures are produced by blocking a
provider's address in the browser.
"""
from site_visit import finish_visit
import base64
import contextlib
import io
import os
import re
import secrets
import subprocess
import sys
import tempfile
import time
import urllib.request

from PIL import Image
from playwright.sync_api import sync_playwright
from pymongo import MongoClient
from service_areas import add_area, shape

DB, API, UI = 27188, 8048, 5198
WEB = f'http://127.0.0.1:{UI}'
SHOTS = os.getenv('SHOTS')
START, DEST = (16.3230, 80.4420), (16.3071, 80.4372)
PLACES = {'Guntur': (START, DEST), 'Chilakaluripet': ((16.0980, 80.1750), (16.0892, 80.1672)), 'Madhapur': ((17.4483, 78.3915), (17.4401, 78.3489))}
STREET = (17.4483, 78.3915)
began = time.time()


def log(*a):
    print(f'[{time.time() - began:5.0f}s]', *a, flush=True)


def until(check, seconds=30, message='condition not met'):
    end = time.time() + seconds
    while time.time() < end:
        value = check()
        if value:
            return value
        time.sleep(.3)
    raise AssertionError(message)


def test_navigation():
    subprocess.run([sys.executable, __file__], check=True)


def main():
    sys.path.insert(0, os.getcwd())
    buf = io.BytesIO()
    Image.new('RGB', (48, 48), 'navy').save(buf, 'PNG')
    b64 = base64.b64encode(buf.getvalue()).decode()
    buf = io.BytesIO()
    Image.new('RGB', (48, 48), 'teal').save(buf, 'PNG')
    selfie = base64.b64encode(buf.getvalue()).decode()
    procs = []
    with tempfile.TemporaryDirectory() as folder, tempfile.TemporaryDirectory() as files:
        try:
            procs.append(subprocess.Popen(['mongod', '--dbpath', folder, '--port', str(DB), '--replSet', 'nav', '--bind_ip', '127.0.0.1', '--logpath', os.path.join(folder, 'm.log')]))
            mongo = MongoClient(f'mongodb://127.0.0.1:{DB}/?directConnection=true', serverSelectionTimeoutMS=10000)
            mongo.admin.command('replSetInitiate', {'_id': 'nav', 'members': [{'_id': 0, 'host': f'127.0.0.1:{DB}'}]})
            until(lambda: mongo.admin.command('hello')['isWritablePrimary'])
            os.environ.update(MONGODB_URI=f'mongodb://127.0.0.1:{DB}/?replicaSet=nav', MONGODB_DATABASE='easyfix_test_nav', JWT_SECRET=secrets.token_hex(32),
                              ADMIN_PASSWORD='AdminNavPass!123', ADMIN_PHONE='9000000001', REDIS_URL='redis://127.0.0.1:27196', EASYFIX_MANUAL_TICK='1',
                              EASYFIX_TEST_STORAGE=files, MAP_PROVIDER='osm', EASYFIX_API=f'http://127.0.0.1:{API}', VITE_MAP_PROVIDER='osm')
            os.environ.pop('EASYFIX_SCHEMA_READY', None)
            subprocess.run([sys.executable, '-m', 'app.database.store'], check=True)
            d = mongo.easyfix_test_nav
            from app.main import app
            from app.services.engine import dispatch
            from fastapi.testclient import TestClient
            with TestClient(app) as client:
                run(d, client, dispatch, procs, b64, selfie)
        finally:
            for p in reversed(procs):
                p.terminate()
                p.wait()


def run(d, client, dispatch, procs, b64, selfie):
    def post(path, payload=None, expected=200):
        path, payload = shape(path, payload)
        r = client.post('/api/' + path, json=payload)
        assert r.status_code == expected, (path, r.status_code, r.text)
        return r.json() if r.content else None

    def login(user, password):
        client.cookies.clear()
        d.limits.delete_many({})
        post('login', {'username': user, 'password': password})

    state = lambda: client.get('/api/state').json()
    login('admin', os.environ['ADMIN_PASSWORD'])
    add_area('Brodipet', 'Guntur')
    post('register', {'username': 'nav_agent', 'name': 'Nav Agent', 'role': 'agent', 'phone': '9400002001', 'area': 'Brodipet', 'password': 'AgentPass!1234'})
    login('nav_agent', 'AgentPass!1234')
    post('password', {'current': 'AgentPass!1234', 'password': 'AgentPass!9999'})
    for i, name in enumerate(('nav_worker', 'nav_other', 'nav_new')):
        client.cookies.clear()
        post('register', {'username': name, 'name': name.upper(), 'role': 'worker', 'phone': f'941111200{i}', 'password': 'WorkerPass!123', 'confirmPassword': 'WorkerPass!123',
                          'city': 'Guntur', 'area': 'Brodipet', 'address': '1 Brodipet', 'experience': '3 years', 'service': 'Plumbing', 'panCard': b64, 'aadhaarFront': b64,
                          'addressProof': b64, 'addressProofType': 'Driving Licence', 'liveSelfie': selfie, 'selfieCaptureMode': 'live_camera', 'consentAccepted': True,
                          'document': b64, **({'lat': DEST[0], 'lng': DEST[1]} if name == 'nav_new' else {})})
    login('nav_agent', 'AgentPass!9999')
    ids = {w['name']: w['_id'] for w in state()['workers']} | {a['name']: a['worker'] for a in state()['applications'] if a.get('name')}
    for name in ('NAV_WORKER', 'NAV_OTHER'):
        wid = ids[name]
        for doc in [x for x in state()['workerDocsByWorker'][wid] if not x['archived']]:
            post(f"verify/{wid}/document/{doc['_id']}", {'status': 'Verified', 'remarks': 'OK'})
        finish_visit(post, d, wid)
        post(f'verify/{wid}', {'action': 'Approved', 'text': 'Checked'})
    for name, at in (('nav_worker', START), ('nav_other', (16.33, 80.45))):
        login(name, 'WorkerPass!123')
        post('worker/activate')
        post('location', {'lat': at[0], 'lng': at[1]})
    client.cookies.clear()
    post('register', {'username': 'nav_customer', 'name': 'Nav Customer', 'role': 'customer', 'area': 'Madhapur', 'address': '12 Test Street', 'phone': '9422223001', 'password': 'CustPass!123', 'confirmPassword': 'CustPass!123'})
    login('nav_customer', 'CustPass!123')
    job = post('book', {'lat': DEST[0], 'lng': DEST[1], 'service': 'Plumbing', 'city': 'Guntur', 'area': 'Brodipet', 'address': '5A Main Road', 'text': 'Leak under sink'})
    if not d.dispatch_offers.count_documents({'job': job}):
        d.service_requests.update_one({'_id': job}, {'$set': {'due': 0}})
        client.portal.call(dispatch, job)
    d.dispatch_offers.update_many({'job': job}, {'$set': {'until': int(time.time()) + 600}})
    # Before assignment a worker can see neither the exact place nor a route to it.
    login('nav_worker', 'WorkerPass!123')
    offer = next(o for o in state()['offers'] if o['job'] == job)
    assert 'location' not in offer and 'address' not in offer
    assert client.get(f'/api/maps/route/{job}', params={'origin_lat': START[0], 'origin_lng': START[1]}).status_code in (403, 404, 409)
    log('exact place and route are hidden before assignment')

    procs.append(subprocess.Popen([sys.executable, '-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', str(API), '--log-level', 'info'], stdout=open(os.path.join(os.environ['EASYFIX_TEST_STORAGE'], 'api.log'), 'w'), stderr=subprocess.STDOUT))
    procs.append(subprocess.Popen(['node', 'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', str(UI), '--strictPort', '--bypass-lock'], cwd='../client', stdout=subprocess.DEVNULL))

    def up():
        with contextlib.suppress(OSError):
            return urllib.request.urlopen(WEB + '/api/catalog', timeout=2).status == 200
    until(up, 60, 'test servers did not start')

    with sync_playwright() as pw:
        chrome = pw.chromium.launch()
        errors, asked = [], []

        def person(user, password, path, at=None, lang='en', theme='light', **kw):
            d.limits.delete_many({})
            ctx = chrome.new_context(viewport={'width': 1440, 'height': 900}, service_workers='block', **({'geolocation': {'latitude': at[0], 'longitude': at[1], 'accuracy': 10}, 'permissions': ['geolocation']} if at else {}), **kw)
            ctx.add_init_script("""window.__watch = 0; window.__opened = 0;
                const g = navigator.geolocation, w = g.watchPosition.bind(g), c = g.clearWatch.bind(g), live = new Set();
                g.watchPosition = (...a) => { const id = w(...a); live.add(id); window.__watch = live.size; return id; };
                g.clearWatch = (id) => { c(id); live.delete(id); window.__watch = live.size; };
                const open = window.open; window.open = (...a) => { window.__opened++; return open(...a); };""")
            p = ctx.new_page()
            p.set_default_timeout(30000)
            p.on('pageerror', lambda e: errors.append(f'{user}: {e}'))
            p.on('request', lambda r: '/api/maps/route/' in r.url and asked.append(user))
            p.goto(WEB + '/')
            p.evaluate("([l, t]) => { localStorage.setItem('lang', l); localStorage.setItem('easyfix.theme', t); }", [lang, theme])
            p.goto(WEB + '/' + path.split('/')[0])
            p.locator('[name="username"]').fill(user)
            p.locator('[name="password"]').fill(password)
            p.locator('form button.ef-btn-primary, form button[type=submit], form button:not([type=button])').last.click()
            p.locator('[name="password"]').wait_for(state='detached')
            p.locator('nav').first.wait_for()
            p.goto(WEB + '/' + path)
            return p

        def shot(p, name):
            if SHOTS:
                p.screenshot(path=os.path.join(SHOTS, name + '.png'))

        def tiles(p, host, scope=''):
            """Real images from the provider, covering the middle of the map."""
            until(lambda: p.evaluate("""([host, scope]) => { const m = document.querySelector(scope + ' .leaflet-container'); if (!m) return false; const b = m.getBoundingClientRect();
                return [...m.querySelectorAll('img.leaflet-tile-loaded')].some(t => { const r = t.getBoundingClientRect(); return t.src.includes(host) && t.naturalWidth > 0 && r.left <= b.left + b.width / 2 && r.right >= b.left + b.width / 2 && r.top <= b.top + b.height / 2 && r.bottom >= b.top + b.height / 2; }); }""", [host, scope]), 30, 'no map images from ' + host)

        def field(p, name):
            text = p.locator('.ef-route dl > div, .ef-route .ef-field').filter(has_text=name).first.inner_text()
            n, unit = text.replace(name, '').split()[:2]
            return float(n) * (1000 if unit == 'km' else 1)
        left = lambda p: field(p, 'Remaining distance')
        move = lambda p, at: p.context.set_geolocation({'latitude': at[0], 'longitude': at[1], 'accuracy': 10})
        status = lambda: d.service_requests.find_one({'_id': job})['status']

        def centred(p):
            """How far the traveller's marker is from the middle of the map, in pixels."""
            return p.evaluate("""() => { const m = document.querySelector('.ef-dialog .leaflet-container').getBoundingClientRect(), i = document.querySelector('.ef-dialog .leaflet-marker-icon[title="Your current location"]').getBoundingClientRect(); return Math.max(Math.abs(i.x + i.width / 2 - m.x - m.width / 2), Math.abs(i.y + i.height / 2 - m.y - m.height / 2)); }""")

        def journey():
            # ---------- acceptance shows the full route at once ----------
            w = person('nav_worker', 'WorkerPass!123', 'worker/Overview', START)
            w.get_by_role('button', name='Accept Request', exact=True).first.click()
            box = w.locator('.ef-dialog')
            box.locator('.ef-map-stage').wait_for()
            box.locator('.ef-route').get_by_text('Total distance').wait_for()
            box.locator('path.leaflet-interactive').first.wait_for(state='attached')
            tiles(w, 'tile.openstreetmap.org', '.ef-dialog')
            assert status() == 'Assigned'
            total = field(w, 'Total distance')
            route = w.request.get(WEB + f'/api/maps/route/{job}', params={'origin_lat': START[0], 'origin_lng': START[1]}).json()
            straight = ((START[0] - DEST[0]) ** 2 + ((START[1] - DEST[1]) * .96) ** 2) ** .5 * 111000
            assert route['provider'] == 'osrm' and len(route['path']) > 20 and route['metres'] > straight and abs(route['totalMetres'] - total) < 100, (route['metres'], total)
            shot(w, '1-accepted')
            log(f"accepted: map and route shown at once, {route['totalMetres']} m by road ({straight:.0f} m straight), {route['minutes']} min, {len(route['steps'])} steps, {len(route['others'])} other routes")

            # ---------- Get Directions stays in the same map ----------
            url = w.url
            box.get_by_role('button', name='Get Directions').click()
            box.get_by_role('button', name='Stop Navigation').wait_for()
            assert w.url == url and len(w.context.pages) == 1 and not w.evaluate('window.__opened')
            assert not w.locator('a[href*="openstreetmap.org/directions"], a[href*="google.com/maps"]').count()
            assert status() == 'Assigned'
            box.locator('.ef-route-next b').wait_for()
            w.wait_for_timeout(1500)
            shot(w, '2-navigating')
            log('Get Directions: navigation runs in the same map; no tab, window or outside link; booking status unchanged')
            w.request.post(WEB + f'/api/job/{job}', data={'action': 'On the way'})

            # ---------- following along the route ----------
            path, turns, seen, before = route['path'], set(), [left(w)], len(asked)
            for share in (.07, .15, .3, .45):
                move(w, path[int(len(path) * share)])
                until(lambda: left(w) < seen[-1], 20, 'remaining distance did not fall')
                seen.append(left(w))
                turns.add(box.locator('.ef-route-next b').inner_text())
            assert asked[before:].count('nav_worker') == 0, 'moving along the route must not ask for a new one'
            assert len(turns) > 1 and abs(field(w, 'Total distance') - total) < 100, turns
            assert status() == 'On the way'
            until(lambda: centred(w) < 40, 6, 'the map does not follow the traveller')
            log(f'simulated movement: remaining {seen}, instructions {sorted(turns)}, no extra route requests, map follows')

            # Looking around pauses following; Recenter Map resumes it.
            m = box.locator('.leaflet-container').bounding_box()
            w.mouse.move(m['x'] + 200, m['y'] + 200)
            w.mouse.down()
            w.mouse.move(m['x'] + 330, m['y'] + 270, steps=6)
            w.mouse.up()
            assert box.get_by_role('button', name='Recenter Map').get_attribute('aria-pressed') == 'false'
            box.get_by_role('button', name='Recenter Map').click()
            assert box.get_by_role('button', name='Recenter Map').get_attribute('aria-pressed') == 'true'

            # ---------- views keep everything ----------
            box.get_by_role('radio', name='Satellite View').click()
            tiles(w, 'eox.at', '.ef-dialog')
            w.wait_for_timeout(1500)
            shot(w, '3-satellite')
            assert box.locator('path.leaflet-interactive').count() and box.locator('.leaflet-marker-icon').count() >= 2
            box.get_by_role('radio', name='Street View').click()
            box.get_by_text('Street View is unavailable for this location', exact=False).wait_for()
            shot(w, '4-street-none')
            assert abs(left(w) - seen[-1]) < 50 and box.get_by_role('button', name='Stop Navigation').count()
            box.get_by_role('button', name='Back to map').click()
            tiles(w, 'tile.openstreetmap.org', '.ef-dialog')
            assert asked[before:].count('nav_worker') == 0
            log('Normal, Satellite and Street View switch without touching route, progress or navigation')

            # ---------- customer and admin follow ----------
            # The worker has stopped within seconds of the last update; their newest position must still arrive.
            c = person('nav_customer', 'CustPass!123', 'customer/History' if d.service_requests.find_one({'_id': job})['status'] == 'Completed' else 'customer/Bookings')
            c.locator('.ef-booking').first.click()
            c.get_by_role('tab', name='Tracking').click()
            c.locator('.ef-route').get_by_text('Remaining distance').wait_for()
            tiles(c, 'tile.openstreetmap.org', '.ef-dialog')
            assert not c.get_by_role('button', name='Start Navigation').count() and not c.get_by_role('button', name='Get Directions').count()
            until(lambda: abs(left(c) - left(w)) < 200, 40, 'the customer does not see the worker\'s newest position')
            far = left(c)
            a = person('admin', os.environ['ADMIN_PASSWORD'], 'admin/Operations')
            tiles(a, 'tile.openstreetmap.org')
            assert not a.locator('.ef-route').count()
            pin = a.locator('.leaflet-marker-icon[title*="Tap Repair"]')
            for _ in range(12):
                if pin.count():
                    break
                with contextlib.suppress(Exception):
                    a.locator('.ef-cluster').first.click(timeout=2500)
                a.wait_for_timeout(700)
            pin.first.click()
            a.locator('.ef-route').get_by_text('Remaining distance').wait_for()
            a.wait_for_timeout(1200)
            shot(c, '5-customer')
            shot(a, '6-admin')

            # ---------- leaving the route ----------
            here = path[int(len(path) * .5)]
            before = len(asked)
            for k in range(1, 4):
                move(w, (here[0] + .001 * k, here[1] + .0035 + .0004 * k))
                w.wait_for_timeout(1500)
            until(lambda: asked[before:].count('nav_worker') >= 1, 20, 'no new route after leaving the old one')
            box.get_by_text('You have left the route', exact=False).wait_for(state='detached')
            w.wait_for_timeout(3000)
            n = asked[before:].count('nav_worker')
            assert n <= 2, f'{n} route requests for one deviation'
            off = (here[0] + .003, here[1] + .0047)
            new = w.request.get(WEB + f'/api/maps/route/{job}', params={'origin_lat': off[0], 'origin_lng': off[1]}).json()
            assert new['path'] != route['path'][-len(new['path']):]
            shot(w, '7-rerouted')
            until(lambda: left(c) != far, 40, 'customer distance did not update')
            until(lambda: abs(left(a) - left(w)) < 300, 40, 'admin distance differs from the worker')
            log(f'left the route: one new route after {n} request(s); worker {left(w):.0f} m, customer {left(c):.0f} m, admin {left(a):.0f} m')

            # ---------- fullscreen, sizes, themes, languages ----------
            box.get_by_role('button', name='Fullscreen', exact=True).first.click()
            until(lambda: w.evaluate("!!document.querySelector('.ef-map-stage[data-full]')"), 5)
            w.wait_for_timeout(800)
            assert box.locator('.ef-route-next').is_visible()
            shot(w, '8-fullscreen')
            box.get_by_role('button', name='Exit fullscreen').first.click()
            for lang, theme in (('en', 'light'), ('te', 'dark')):
                p = w if lang == 'en' else person('nav_worker', 'WorkerPass!123', 'worker/Bookings', off, lang, theme)
                if lang == 'te':
                    p.locator('.ef-card').first.wait_for()
                    p.locator('.ef-card button.ef-btn-secondary').first.click()
                    p.locator('.ef-route-next').wait_for()
                for width in (1920, 1440, 1280, 1024, 768, 390):
                    p.set_viewport_size({'width': width, 'height': 900})
                    p.wait_for_timeout(700)
                    wide = p.evaluate("""() => { const c = document.querySelector('.ef-dialog .ef-map-stage'), r = c.querySelector('.ef-route').getBoundingClientRect(), m = c.querySelector('.ef-map').getBoundingClientRect(), v = c.querySelector('.ef-map-views').getBoundingClientRect();
                        return {page: document.documentElement.scrollWidth - innerWidth, panel: c.querySelector('.ef-route').scrollWidth - Math.ceil(r.width), beside: r.left >= m.right, map: m.width, views: v.right <= m.right + 1, credit: !!c.querySelector('.leaflet-control-attribution')?.offsetWidth}; }""")
                    assert wide['page'] <= 0 and wide['panel'] <= 1 and wide['views'] and wide['credit'], (lang, width, wide)
                    assert wide['beside'] == (width >= 1024), (lang, width, wide)
                    if width in (1440, 390):
                        p.locator('.ef-dialog .ef-map-stage').scroll_into_view_if_needed()
                        shot(p, f'9-{lang}-{width}')
                if lang == 'te':
                    p.context.close()
            w.set_viewport_size({'width': 1440, 'height': 900})
            log('six widths in English light and Telugu dark: panel beside or under the map, no sideways scrolling, credits visible')

            # ---------- failures ----------
            w.context.route('**/api/maps/route/**', lambda r: r.abort())
            box.get_by_role('button', name='Retry Route').click()
            box.locator('.ef-route [role=alert]').wait_for()
            tiles(w, 'tile.openstreetmap.org', '.ef-dialog')
            w.context.unroute('**/api/maps/route/**')
            box.get_by_role('button', name='Retry Route').click()
            box.locator('.ef-route [role=alert]').wait_for(state='detached')
            w.context.route('**/tiles.maps.eox.at/**', lambda r: r.abort())
            w.evaluate('caches.keys().then(k => k.forEach(x => caches.delete(x)))')
            box.get_by_role('radio', name='Satellite View').click()
            for _ in range(3):
                box.get_by_role('button', name='Zoom out').click()
                w.wait_for_timeout(400)
            box.locator('.ef-map-notice').wait_for(timeout=40000)
            w.context.unroute('**/tiles.maps.eox.at/**')
            box.locator('.ef-map-notice button').click()
            tiles(w, 'eox.at', '.ef-dialog')
            box.locator('.ef-map-notice').wait_for(state='detached')
            box.get_by_role('radio', name='Normal Map').click()
            log('routing failure keeps the map; missing images are reported and Retry recovers')

            # ---------- arrival ----------
            end = new['path'][-1]
            move(w, end)
            until(lambda: 'reached the destination' in box.locator('.ef-route').inner_text(), 30, 'arrival not shown')
            w.wait_for_timeout(2000)
            assert status() == 'On the way', 'arrival must never be recorded automatically'
            shot(w, '10-arrived')
            assert w.evaluate('window.__watch') >= 1
            w.request.post(WEB + f'/api/job/{job}', data={'action': 'Arrived'})
            box.locator('.ef-route').wait_for(state='detached', timeout=40000)
            until(lambda: w.evaluate('window.__watch') == 0, 40, 'position is still being followed after arrival')
            c.locator('.ef-route').wait_for(state='detached', timeout=40000)
            assert c.request.get(WEB + f'/api/maps/route/{job}').status == 409
            log('arrival shown but not recorded; after the worker records it, route and position following end for everyone')

            # ---------- the rest of the booking is unchanged ----------
            def act(p, **x):
                r = p.request.post(WEB + f'/api/job/{job}', data=x)
                assert r.ok, (x, r.status, r.text())
            act(w, action='Inspection')
            act(w, action='Quotation pending', items={'labour': 300, 'materials': 0, 'tax': 0, 'additional': 0})
            act(c, action='Quotation approved')
            otp = next(j for j in c.request.get(WEB + '/api/state').json()['jobs'] if j['_id'] == job)['otp']
            act(w, action='OTP verified', otp=otp)
            act(w, action='In progress')
            assert w.request.post(WEB + f'/api/files/completion/{job}', data={'image': b64}).ok
            act(w, action='Awaiting payment')
            act(w, action='Cash received')
            act(c, action='Paid')
            act(w, action='Completed')
            log('rest of the booking completed')

        # EASYFIX_NAV=places runs only the part after the booking journey.
        if os.getenv('EASYFIX_NAV') != 'places':
            journey()

        # ---------- agent: verification visit ----------
        g = person('nav_agent', 'AgentPass!9999', 'agent/Applications', START)
        g.get_by_role('listitem', name='Open worker NAV_NEW').first.click()
        g.get_by_role('dialog').get_by_role('tab', name='Location').click()
        assert not g.locator('.ef-route').count()
        g.get_by_role('button', name='Get Directions').click()
        g.get_by_role('button', name='Stop Navigation').wait_for()
        g.locator('.ef-route-next b').wait_for()
        g.wait_for_timeout(1500)
        shot(g, '11-agent')
        until(lambda: centred(g) < 40, 6, 'the map does not start at the agent')
        far = left(g)
        end = g.request.get(WEB + f"/api/maps/visit/{ids['NAV_NEW']}", params={'origin_lat': START[0], 'origin_lng': START[1]}).json()['path'][-1]
        move(g, end)
        g.get_by_text('You have reached the destination', exact=False).wait_for()
        assert d.workers.find_one({'_id': ids['NAV_NEW']})['application'] == 'Pending' and not g.evaluate('window.__opened') and len(g.context.pages) == 1
        g.get_by_role('button', name='Stop Navigation').click()
        g.get_by_role('button', name='Start Navigation').wait_for()
        log(f'agent: {far:.0f} m visit navigated in place; reaching the place approves nothing')

        # Location refused: a clear message, the map stays, nothing opens elsewhere.
        g2 = person('nav_agent', 'AgentPass!9999', 'agent/Applications')
        g2.get_by_role('listitem', name='Open worker NAV_NEW').first.click()
        g2.get_by_role('dialog').get_by_role('tab', name='Location').click()
        g2.get_by_role('button', name='Get Directions').click()
        g2.get_by_text('Location access is blocked', exact=False).wait_for()
        tiles(g2, 'tile.openstreetmap.org', '.ef-dialog')
        log('refused location permission explained; map kept')

        # ---------- real routes and Street View in the three areas ----------
        for name, (a1, b1) in PLACES.items():
            d.workers.update_one({'_id': ids['NAV_NEW']}, {'$set': {'location.coordinates': [b1[1], b1[0]]}})
            d.verification_requests.update_many({'worker': ids['NAV_NEW'], 'kind': 'application'}, {'$set': {'location': {'type': 'Point', 'coordinates': [b1[1], b1[0]]}}})
            r = g.request.get(WEB + f"/api/maps/visit/{ids['NAV_NEW']}", params={'origin_lat': a1[0], 'origin_lng': a1[1]})
            x = r.json()
            assert r.ok and len(x['path']) > 10 and x['provider'] == 'osrm' and x['km'] < 9, (name, r.text()[:300])
            log(f"{name}: {x['km']} km, {x['minutes']} min, {len(x['path'])} points, first roads {[s['road'] for s in x['steps'] if s['road']][:3]}")
        where = {'type': 'Point', 'coordinates': [STREET[1], STREET[0]]}
        d.service_requests.update_one({'_id': job}, {'$set': {'location': where, 'status': 'Assigned'}})
        c = person('nav_customer', 'CustPass!123', 'customer/History' if d.service_requests.find_one({'_id': job})['status'] == 'Completed' else 'customer/Bookings')
        opened = c.locator('.ef-card, .ef-booking, tr').filter(has_text='Tap Repair').first
        opened.wait_for()
        opened.click()
        c.locator('.ef-dialog').get_by_role('tab', name='Tracking').click()
        tiles(c, 'tile.openstreetmap.org', '.ef-dialog')
        shot(c, '12-madhapur-map')
        c.get_by_role('radio', name='Satellite View').click()
        tiles(c, 'eox.at', '.ef-dialog')
        shot(c, '13-madhapur-satellite')
        c.get_by_role('radio', name='Street View').click()
        photo = c.locator('.ef-street-view img')
        until(lambda: photo.count() and photo.evaluate("i => i.complete && i.naturalWidth > 300 && getComputedStyle(i).visibility === 'visible'"), 60, 'no street photo')
        shot(c, '14-street')
        first = photo.get_attribute('src')
        look = lambda: photo.evaluate('i => i.style.transform')
        start = look()
        c.locator('.ef-street').get_by_role('button', name='Zoom in').click()
        c.locator('.ef-street').get_by_role('button', name='Zoom in').click()
        v = c.locator('.ef-street-view').bounding_box()
        c.mouse.move(v['x'] + 300, v['y'] + 180)
        c.mouse.down()
        c.mouse.move(v['x'] + 220, v['y'] + 140, steps=5)
        c.mouse.up()
        assert look() != start and 'scale(1.69)' in look()
        on = c.locator('.ef-street').get_by_role('button', name='Next photo')
        back = c.locator('.ef-street').get_by_role('button', name='Previous photo')
        until(lambda: on.is_enabled() or back.is_enabled(), 20, 'no way along the street')
        (on if on.is_enabled() else back).click()
        until(lambda: photo.count() and photo.get_attribute('src') != first and photo.evaluate("i => i.complete && i.naturalWidth > 300 && getComputedStyle(i).visibility === 'visible'"), 60, 'the next photo did not open')
        c.wait_for_timeout(500)
        shot(c, '15-street-next')
        c.get_by_role('radio', name='Normal Map').click()
        tiles(c, 'tile.openstreetmap.org', '.ef-dialog')
        log('Street View in Madhapur: real photo opened, moved, zoomed and followed to the next one')

        lines = open(os.path.join(os.environ['EASYFIX_TEST_STORAGE'], 'api.log')).read()
        assert '/api/maps/' in lines and 'origin_lat' not in lines and 'lat=' not in lines, 'coordinates found in the access log'
        assert not errors, errors
        chrome.close()
    log('ALL NAVIGATION CHECKS PASSED')


if __name__ == '__main__':
    main()
