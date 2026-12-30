"""Real Web Push and road-route test for all four roles, on isolated data.

Chrome and Edge (installed, throwaway profiles) subscribe with their own push services, and every message travels through
those services. A notification counts as shown only when the browser's own list of displayed notifications contains it.
Two things are simulated and nothing else: device movement (geolocation) and the click on a system notification.
Routes come from the configured routing engine.
"""
from site_visit import finish_visit
import asyncio
import base64
import contextlib
import io
import json
import os
import re
import secrets
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request

import websockets
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import ec
from PIL import Image
from playwright.sync_api import sync_playwright
from pymongo import MongoClient
from service_areas import add_area, shape
from websockets.sync.client import connect

WEB = 'http://127.0.0.1:5196'
SHOTS = os.getenv('SHOTS')
DEST = (16.3071, 80.4372)
START = (16.3230, 80.4420)
PROGRAMS = {'chrome': r'C:\Program Files\Google\Chrome\Application\chrome.exe', 'msedge': r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'}


class Browser:
    """An installed browser with a throwaway profile. Playwright normally attaches to service workers, which makes the
    browser report notifications as denied inside the worker, so its connection passes through a filter that leaves the
    worker alone. The worker then runs exactly as it does for a person."""

    def __init__(self, folder, channel, permission):
        self.folder = folder
        os.mkdir(os.path.join(folder, 'Default'))
        rule = {WEB + ',*': {'setting': 1 if permission else 2}}
        with open(os.path.join(folder, 'Default', 'Preferences'), 'w') as f:
            json.dump({'profile': {'content_settings': {'exceptions': {'notifications': rule, 'geolocation': rule}}}}, f)
        self.process = subprocess.Popen([PROGRAMS[channel], '--headless=new', '--user-data-dir=' + folder, '--remote-debugging-port=0', '--no-first-run', 'about:blank'])
        port = os.path.join(folder, 'DevToolsActivePort')
        until(lambda: os.path.exists(port) and len(open(port).read().split()) == 2, 30, 'browser did not start')
        self.port, path = open(port).read().split()
        ready = threading.Event()

        async def relay(client):
            async with websockets.connect(f'ws://127.0.0.1:{self.port}{path}', max_size=None) as chrome:
                async def up():
                    with contextlib.suppress(websockets.ConnectionClosed):
                        async for text in client:
                            if '"Target.setAutoAttach"' in text:
                                m = json.loads(text)
                                m['params']['filter'] = [{'type': x, 'exclude': True} for x in ('service_worker', 'browser', 'tab')] + [{}]
                                text = json.dumps(m)
                            await chrome.send(text)

                async def down():
                    with contextlib.suppress(websockets.ConnectionClosed):
                        async for text in chrome:
                            await client.send(text)
                await asyncio.wait([asyncio.create_task(up()), asyncio.create_task(down())], return_when=asyncio.FIRST_COMPLETED)

        async def serve():
            async with websockets.serve(relay, '127.0.0.1', 0, max_size=None) as server:
                self.url = f'ws://127.0.0.1:{server.sockets[0].getsockname()[1]}'
                ready.set()
                await asyncio.Future()
        threading.Thread(target=lambda: asyncio.run(serve()), daemon=True).start()
        ready.wait(10)

    def worker(self, script):
        """Runs a script in the service worker over a separate short connection (used only for the simulated click)."""
        targets = json.load(urllib.request.urlopen(f'http://127.0.0.1:{self.port}/json'))
        with connect(next(t for t in targets if t['type'] == 'service_worker')['webSocketDebuggerUrl']) as ws:
            ws.send(json.dumps({'id': 1, 'method': 'Runtime.evaluate', 'params': {'expression': script, 'awaitPromise': True}}))
            while True:
                m = json.loads(ws.recv(timeout=15))
                if m.get('id') == 1:
                    assert 'exceptionDetails' not in m['result'], m
                    return


def test_notifications():
    subprocess.run([sys.executable, __file__], check=True)


def vapid():
    key = ec.generate_private_key(ec.SECP256R1())
    b64 = lambda x: base64.urlsafe_b64encode(x).rstrip(b'=').decode()
    return (b64(key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)),
            b64(key.private_numbers().private_value.to_bytes(32, 'big')))


def until(check, seconds=30, what=''):
    end = time.time() + seconds
    while time.time() < end:
        value = check()
        if value:
            return value
        time.sleep(0.25)
    raise AssertionError(what or 'timed out')


def main():
    sys.path.insert(0, os.getcwd())
    buf = io.BytesIO()
    Image.new('RGB', (48, 48), 'navy').save(buf, 'PNG')
    b64 = base64.b64encode(buf.getvalue()).decode()
    log = lambda *a: print(f'[{time.time() - began:5.0f}s]', *a, flush=True)
    began = time.time()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
        for name in ('db', 'files'):
            os.mkdir(os.path.join(tmp, name))
        procs = [subprocess.Popen(['mongod', '--dbpath', os.path.join(tmp, 'db'), '--port', '27181', '--replSet', 'push', '--bind_ip', '127.0.0.1',
                                   '--logpath', os.path.join(tmp, 'mongo.log')])]
        launched = []
        try:
            mongo = MongoClient('mongodb://127.0.0.1:27181/?directConnection=true', serverSelectionTimeoutMS=10000)
            mongo.admin.command('replSetInitiate', {'_id': 'push', 'members': [{'_id': 0, 'host': '127.0.0.1:27181'}]})
            until(lambda: mongo.admin.command('hello')['isWritablePrimary'])
            public, private = vapid()
            os.environ.update(MONGODB_URI='mongodb://127.0.0.1:27181/?replicaSet=push', MONGODB_DATABASE='easyfix_test_push', JWT_SECRET=secrets.token_hex(32),
                              ADMIN_PASSWORD='AdminPushPass!123', ADMIN_PHONE='9000000001', REDIS_URL='redis://127.0.0.1:27196', EASYFIX_TEST_STORAGE=os.path.join(tmp, 'files'),
                              VAPID_PUBLIC_KEY=public, VAPID_PRIVATE_KEY=private, VAPID_SUBJECT='mailto:test@example.com', EASYFIX_TEST_PUSH='1', MAP_PROVIDER='osm')
            os.environ.pop('EASYFIX_SCHEMA_READY', None)
            os.environ.pop('EASYFIX_MANUAL_TICK', None)
            subprocess.run([sys.executable, '-m', 'app.database.store'], check=True)
            d = mongo.easyfix_test_push
            env = dict(os.environ, EASYFIX_API='http://127.0.0.1:8044', VITE_MAP_PROVIDER='osm')
            procs.append(subprocess.Popen([sys.executable, '-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8044', '--log-level', 'warning'], env=env))
            procs.append(subprocess.Popen(['node', 'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5196', '--strictPort', '--bypass-lock', '--logLevel', 'silent'], cwd='../client', env=env))

            def up():
                assert all(p.poll() is None for p in procs)
                try:
                    return urllib.request.urlopen(WEB + '/api/catalog', timeout=2).status == 200
                except OSError:
                    return False
            until(up, 60, 'servers did not start')

            with sync_playwright() as pw:
                errors = []
                api = pw.request.new_context(base_url=WEB)

                def call(client, path, data=None, expected=200):
                    d.limits.delete_many({'_id': {'$not': re.compile('^maps:')}})
                    path, data = shape(path, data)
                    r = client.post(WEB + '/api/' + path, data=data)
                    assert r.status == expected, (path, r.status, r.text()[:300])
                    return r.json() if r.text() else None

                def sign(user, password):
                    c = pw.request.new_context(base_url=WEB)
                    call(c, 'login', {'username': user, 'password': password})
                    return c

                # ---------- isolated accounts ----------
                admin = sign('admin', 'AdminPushPass!123')
                add_area('Brodipet', 'Guntur')
                call(admin, 'register', {'username': 'agent1', 'name': 'Push Agent', 'role': 'agent', 'phone': '9400002001', 'area': 'Brodipet', 'password': 'AgentPass!1234'})
                call(sign('agent1', 'AgentPass!1234'), 'password', {'current': 'AgentPass!1234', 'password': 'AgentPass!9999'})
                d.system_settings.update_one({'_id': 'dispatch'}, {'$set': {'seconds': 90}}, upsert=True)

                def register(name, phone, **extra):
                    call(api, 'register', {'username': name, 'name': name.title(), 'role': 'worker', 'phone': phone, 'password': 'WorkerPass!123', 'confirmPassword': 'WorkerPass!123',
                                           'city': 'Guntur', 'area': 'Brodipet', 'address': '1 Brodipet', 'experience': '3 years', 'service': 'Plumbing', 'panCard': b64, 'aadhaarFront': b64,
                                           'addressProof': b64, 'addressProofType': 'Driving Licence', 'liveSelfie': b64, 'selfieCaptureMode': 'live_camera', 'consentAccepted': True, 'document': b64, **extra})
                    return d.users.find_one({'username': name})['_id']
                ids = {n: register(n, p) for n, p in (('ravi', '9411112001'), ('sita', '9411112002'))}
                agent = sign('agent1', 'AgentPass!9999')
                for key in ids.values():
                    for doc in agent.get(WEB + '/api/state').json()['workerDocsByWorker'][key]:
                        if not doc['archived']:
                            call(agent, f"verify/{key}/document/{doc['_id']}", {'status': 'Verified', 'remarks': 'OK'})
                    call(agent, f'verify/{key}', {'action': 'Documents verified', 'text': 'Docs OK'})
                    finish_visit(lambda path, data: call(agent, path, data), d, key)
                    call(agent, f'verify/{key}', {'action': 'Approved'})
                call(api, 'register', {'username': 'customer1', 'name': 'Push Customer', 'role': 'customer', 'area': 'Madhapur', 'address': '12 Test Street', 'phone': '9422223001', 'password': 'CustPass!123', 'confirmPassword': 'CustPass!123'})
                ids.update({n: d.users.find_one({'username': n})['_id'] for n in ('agent1', 'customer1')}, admin=d.users.find_one({'role': 'admin'})['_id'])
                assert not d.notifications.find_one({'pushState': 'accepted'})
                log('isolated accounts ready')

                # ---------- browsers ----------
                PASS = {'admin': 'AdminPushPass!123', 'agent1': 'AgentPass!9999', 'ravi': 'WorkerPass!123', 'sita': 'WorkerPass!123', 'customer1': 'CustPass!123'}

                def browser(channel='chrome', permission=True, at=(16.3100, 80.4400)):
                    b = Browser(tempfile.mkdtemp(dir=tmp), channel, permission)
                    launched.append(b)
                    c = pw.chromium.connect_over_cdp(b.url).contexts[0]
                    c.browser_program = b
                    c.set_default_timeout(20000)
                    c.set_geolocation({'latitude': at[0], 'longitude': at[1]})
                    c.pages[0].set_viewport_size({'width': 1440, 'height': 900})
                    return c

                def enter(p, user):
                    d.limits.delete_many({})
                    p.goto(WEB + '/' + d.users.find_one({'username': user})['role'])
                    p.locator('[name="username"]').fill(user)
                    p.locator('[name="password"]').fill(PASS[user])
                    p.get_by_role('button', name='Sign in', exact=True).click()
                    p.locator('nav').first.wait_for()

                def watch(p, who):
                    p.on('pageerror', lambda e: errors.append(f'{who}: {e}'))
                    p.on('console', lambda m: m.type == 'error' and 'Failed to load resource' not in m.text and errors.append(f'{who}: {m.text[:300]}'))
                    return p

                def shot(p, name):
                    if SHOTS:
                        p.screenshot(path=os.path.join(SHOTS, name + '.png'))

                role = {'admin': 'admin', 'agent1': 'agent', 'ravi': 'worker', 'sita': 'worker', 'customer1': 'customer'}
                pages = {}
                for who in PASS:
                    c = browser('msedge' if who == 'sita' else 'chrome', at=START if who == 'ravi' else (16.3100, 80.4400))
                    pages[who] = watch(c.pages[0], who)
                    enter(pages[who], who)
                for who, p in pages.items():
                    p.get_by_role('button', name='Enable Notifications').click()
                pages['admin'].get_by_text('Turning on notifications').wait_for()
                for who in pages:
                    until(lambda: d.push_subscriptions.find_one({'user': ids[who]}), 125, who + ' did not subscribe')
                from app.services import notices  # the same function the application uses

                def event(who, name, category='booking'):
                    row = notices.build(ids[who], name, title=name, body='Test', category=category, event=name)
                    d.notifications.update_one({'_id': row.pop('_id')}, {'$setOnInsert': row}, upsert=True)

                if os.getenv('EASYFIX_PAGES') == '1':  # every page of every portal receives notifications
                    links = {}
                    for who in ('admin', 'agent1', 'ravi', 'customer1'):
                        links[who] = list(dict.fromkeys(pages[who].evaluate("[...document.querySelectorAll('nav a, a[href]')].map(a => a.getAttribute('href')).filter(h => h.startsWith('/%s/'))" % role[who])))
                        assert len(links[who]) > 5, (who, links[who])
                        links[who].insert(0, '/' + role[who])  # the first page of the portal
                        if os.getenv('EASYFIX_PAGES_LIMIT'):
                            del links[who][int(os.environ['EASYFIX_PAGES_LIMIT']):]
                    for n in range(max(map(len, links.values()))):
                        now_on = {who: v[n] for who, v in links.items() if n < len(v)}
                        for who, href in now_on.items():
                            pages[who].goto(WEB + href)
                        for who, href in now_on.items():
                            pages[who].locator('.ef-main > *').first.wait_for(state='attached')
                            pages[who].wait_for_timeout(300)
                        for who, href in now_on.items():
                            before = d.notifications.count_documents({'user': ids[who], 'read': False})
                            title = f'Page check {n}'
                            event(who, title, 'payment')
                            pages[who].get_by_role('status').get_by_text(title, exact=False).first.wait_for(timeout=12000)
                            badge = pages[who].locator('header').first.inner_text()
                            want = str(before + 1) if before < 99 else '99'
                            assert want in badge, (who, href, want, badge)
                    for who, v in links.items():
                        log(who, len(v), 'pages:', ', '.join(x.split('/')[-1] for x in v))
                        until(lambda: d.notifications.count_documents({'user': ids[who], 'pushState': 'accepted', 'title': {'$regex': '^Page check'}}) == len(v), 40, who + ' push')
                    assert not errors, errors
                    print('NOTIFICATIONS ARRIVE ON EVERY PAGE')
                    return

                hosts = {s['user']: s['subscription']['endpoint'].split('/')[2] for s in d.push_subscriptions.find()}
                assert len(hosts) == 5 and 'notify.windows.com' in hosts[ids['sita']] and hosts[ids['ravi']] == 'fcm.googleapis.com', hosts
                log('all four roles subscribed after a click:', sorted(set(hosts.values())))

                # The choice survives a reload, without a second prompt or a second subscription.
                p = pages['customer1']
                p.reload()
                p.locator('nav').first.wait_for()
                p.wait_for_timeout(1500)
                assert not p.get_by_role('button', name='Enable Notifications').count() and d.push_subscriptions.count_documents({'user': ids['customer1']}) == 1

                # The browser's own list of displayed notifications. While EasyFIX is closed, a page of its address is opened
                # only to read the list, after the push service has accepted the message.
                READ = "navigator.serviceWorker.getRegistration('/').then(r => r.getNotifications()).then(a => a.map(n => (%s, {title: n.title, body: n.body, tag: n.tag, url: n.data?.url, stay: n.requireInteraction})))"

                def listing(who, extra='0'):
                    p = pages[who]
                    if p.url.startswith(WEB):
                        return p.evaluate(READ % extra)
                    until(lambda: not d.notifications.find_one({'user': ids[who], 'read': False, 'pushDue': {'$gt': int(time.time()) - 3600}}), 40)
                    time.sleep(3)  # a message that arrives while the page below is open would count as EasyFIX being in front
                    q = p.context.new_page()
                    q.goto(WEB + '/manifest.webmanifest')
                    try:
                        return q.evaluate(READ % extra)
                    finally:
                        q.close()
                shown = listing

                def clear(*people):
                    for who in people or pages:
                        listing(who, 'n.close()')

                def expect(who, title, seconds=30):
                    try:
                        return until(lambda: next((n for n in shown(who) if n['title'] == title), None), seconds)
                    except AssertionError:
                        rows = [{k: v for k, v in r.items() if k not in ('_id', 'user', 'te', 'titleTe', 'bodyTe')} for r in d.notifications.find({'user': ids[who]}).sort('at', -1).limit(4)]
                        subs = [(x['name'], x['family'], d.sessions.count_documents({'family': x['family']})) for x in d.push_subscriptions.find({'user': ids[who]})]
                        raise AssertionError(f'{who}: no "{title}", shown {shown(who)}, now {int(time.time())}, rows {rows}, devices {subs}') from None

                # ---------- agent and admin: a new worker application ----------
                # Both have EasyFIX closed: the only tab shows an empty page.
                for who in ('admin', 'agent1', 'customer1'):
                    pages[who].goto('about:blank')
                ids['kiran'] = register('kiran', '9411112003', lat=16.3120, lng=80.4390)
                n = expect('agent1', 'New worker application')
                assert 'Kiran' in n['body'] and n['url'].startswith('/agent/Notifications?open='), n
                expect('admin', 'New worker application')
                log('agent and admin: application push displayed with EasyFIX closed')

                # ---------- workers: offer, first acceptance, withdrawal ----------
                for who in ('ravi', 'sita'):
                    call(pages[who].request, 'worker/activate')
                    call(pages[who].request, 'location', {'lat': 16.3100, 'lng': 80.4400})
                booked = call(sign('customer1', 'CustPass!123'), 'book', {'lat': DEST[0], 'lng': DEST[1], 'service': 'Plumbing', 'city': 'Guntur', 'area': 'Brodipet', 'address': 'Flat 402 Secret Towers', 'text': 'Kitchen leak'})
                job = booked if isinstance(booked, str) else booked['_id']
                offers = [expect(who, 'New job offer', 45) for who in ('ravi', 'sita')]
                for n in offers:
                    assert 'Tap Repair, Brodipet' in n['body'] and re.search(r'Respond by \d+:\d\d:\d\d [AP]M', n['body']) and n['stay'], n
                    assert not any(x in json.dumps(n) for x in ('Secret', '9422223001', 'Push Customer')), n
                expect('admin', 'New booking')
                log('workers in Chrome and Edge: offer displayed without address or customer; admin: new booking')
                pages['ravi'].get_by_text('Tap Repair', exact=False).first.wait_for()
                pages['sita'].goto('about:blank')  # EasyFIX closed: only a push message can withdraw the displayed offer
                r1 = pages['ravi'].request.post(WEB + '/api/job/' + job, data={'action': 'Accept'})
                r2 = pages['sita'].request.post(WEB + '/api/job/' + job, data={'action': 'Accept'})
                assert (r1.status, r2.status >= 400) == (200, True), (r1.status, r2.status)
                # Ravi has EasyFIX open in front: one in-app message, and no second system notification for the same event.
                pages['ravi'].get_by_text('Job assigned to you. Tap Repair', exact=False).first.wait_for()
                until(lambda: not any(n['title'] == 'New job offer' for n in shown('sita') + shown('ravi')), 30, 'stale offer still displayed')
                assert not [n for n in shown('ravi') if n['title'] == 'Job assigned to you']
                assert [n['title'] for n in shown('sita') if n['tag'].startswith('offer:')] == ['Job offer closed']
                expect('customer1', 'A service professional has been assigned to your booking')
                log('first acceptance wins; the other worker\'s offer notification is withdrawn; customer told')

                # ---------- a click on the notification opens the booking ----------
                clear('customer1')
                cust, admin_p, ravi = pages['customer1'], pages['admin'], pages['ravi']
                cust.goto(WEB + '/customer/Home')
                cust.locator('nav').first.wait_for()
                call(ravi.request, f'job/{job}', {'action': 'On the way'})
                note = until(lambda: d.notifications.find_one({'user': ids['customer1'], 'message': {'$regex': 'on the way'}}), 10)
                cust.context.browser_program.worker("""(async () => {
                    await self.registration.showNotification('click', {tag: 'click', data: {url: '/customer/Notifications?open=%s'}});
                    const n = (await self.registration.getNotifications({tag: 'click'}))[0];
                    self.dispatchEvent(new NotificationEvent('notificationclick', {notification: n}));
                })()""" % note['_id'])
                cust.get_by_role('dialog').get_by_text('Tap Repair', exact=False).first.wait_for()
                until(lambda: d.notifications.find_one({'_id': note['_id']})['read'], 10)
                assert '/customer/Notifications' in cust.url and 'open=' not in cust.url
                cust.keyboard.press('Escape')
                # The click can arrive before the open page knows the notification: it is stored without a live signal here.
                early = dict(d.notifications.find_one({'_id': note['_id']}), _id='early-click', event='early', at=int(time.time()), read=False)
                early.pop('pushDue', None)
                d.notifications.insert_one(early)
                cust.evaluate("history.pushState({}, '', '/customer/Notifications?open=early-click'); dispatchEvent(new PopStateEvent('popstate', {state: {}}))")
                cust.get_by_role('dialog').get_by_text('Tap Repair', exact=False).first.wait_for()
                until(lambda: d.notifications.find_one({'_id': 'early-click'})['read'], 10)
                cust.keyboard.press('Escape')
                d.notifications.delete_one({'_id': 'early-click'})
                cust.evaluate("history.pushState({}, '', '/customer/Notifications?open=gone'); dispatchEvent(new PopStateEvent('popstate', {state: {}}))")
                cust.get_by_text('This notification is no longer available.').wait_for()
                log('click on a notification opens its booking and marks it read, also before the page has received it')

                # ---------- road route: worker, customer, admin ----------
                km = lambda p: float(re.search(r'By road: ([\d.]+) km', p.locator('.ef-map-status').first.inner_text()).group(1))
                cust.locator('.ef-inbox-open', has_text='on the way').first.click()
                cust.get_by_role('dialog').get_by_role('tab', name='Location').click()
                ravi.goto(WEB + '/worker/Bookings')
                ravi.locator('.ef-card', has_text='Kitchen leak').get_by_role('button', name='Manage booking').first.click()
                for p in (ravi, cust):
                    p.locator('.ef-route').get_by_text('Remaining distance').wait_for(timeout=40000)
                    p.locator('path.leaflet-interactive').first.wait_for(state='attached')
                far = until(lambda: km(ravi) > 1 and km(ravi), 30, 'worker route did not start from the live position')
                route = pages['ravi'].request.get(WEB + f'/api/maps/route/{job}', params={'origin_lat': START[0], 'origin_lng': START[1]}).json()
                straight = ((START[0] - DEST[0]) ** 2 + ((START[1] - DEST[1]) * 0.96) ** 2) ** 0.5 * 111
                assert route['provider'] == 'osrm' and len(route['path']) > 10 and route['km'] > straight and route['steps'], (route['km'], straight)
                assert ravi.locator('.ef-route-next').count() == 1
                assert pages['sita'].request.get(WEB + f'/api/maps/route/{job}').status == 403
                log(f"routing engine: {route['km']} km by road ({straight:.1f} km straight), {route['minutes']} min, {len(route['path'])} points, {len(route['steps'])} steps")
                for q in (ravi, cust):
                    q.locator('.ef-route').scroll_into_view_if_needed()
                shot(ravi, 'route-worker')
                shot(cust, 'route-customer')
                admin_p.goto(WEB + '/admin/Operations')
                pin = admin_p.locator('.leaflet-marker-icon[title*="Tap Repair"]')
                admin_p.locator('.leaflet-marker-icon, .ef-cluster').first.wait_for()
                for _ in range(12):
                    if pin.count():
                        break
                    with contextlib.suppress(Exception):  # the cluster may open or move while the map zooms
                        admin_p.locator('.ef-cluster').first.click(timeout=2500)
                    admin_p.wait_for_timeout(700)
                assert not admin_p.locator('.ef-route').count()
                pin.first.click()
                admin_p.locator('.ef-route').get_by_text('Remaining distance').wait_for(timeout=40000)
                shot(admin_p, 'route-admin')
                # Changing the map view keeps the route.
                ravi.get_by_role('radio', name='Satellite View').click()
                ravi.locator('path.leaflet-interactive').first.wait_for(state='attached')
                ravi.get_by_role('radio', name='Normal Map').click()
                # Simulated movement along the real route: everyone's distance falls, without a new request to the routing engine.
                half = route['path'][len(route['path']) // 2]
                ravi.context.set_geolocation({'latitude': half[0], 'longitude': half[1]})
                until(lambda: d.workers.find_one({'_id': ids['ravi']})['location']['coordinates'] == [half[1], half[0]], 40, 'position was not sent')
                for who in ('ravi', 'customer1', 'admin'):
                    until(lambda: km(pages[who]) < far, 45, who + ': distance did not update')
                log(f'after simulated movement: {far} km became {km(ravi)} km for worker, customer and admin')
                # Old position: shown as last known, never as live.
                ravi.goto('about:blank')
                d.workers.update_one({'_id': ids['ravi']}, {'$inc': {'seen': -300}})
                cust.locator('.ef-route').get_by_text('Last known location', exact=True).wait_for(timeout=40000)
                cust.locator('.ef-route').scroll_into_view_if_needed()
                shot(cust, 'route-stale')
                call(ravi.request, f'job/{job}', {'action': 'Arrived'})
                cust.locator('.ef-route').wait_for(state='detached')
                state = cust.request.get(WEB + '/api/state').json()
                assert 'tracking' not in next(j for j in state['jobs'] if j['_id'] == job)
                assert cust.request.get(WEB + f'/api/maps/route/{job}').status == 409
                log('stale position labelled; tracking and route end on arrival')

                # ---------- agent: route to a physical verification ----------
                ag = pages['agent1']
                ag.goto(WEB + '/agent/Notifications')
                ag.get_by_role('button', name=re.compile('New worker application')).filter(has_text='Kiran').first.click()
                ag.get_by_role('dialog').get_by_role('tab', name='Location').click()
                assert not ag.locator('.ef-route').count()
                ag.get_by_role('button', name='Get Directions').click()
                ag.locator('.ef-route').get_by_text('Remaining distance').wait_for(timeout=40000)
                shot(ag, 'route-agent')
                assert d.workers.find_one({'_id': ids['kiran']})['application'] == 'Pending'
                ag.keyboard.press('Escape')

                # ---------- rest of the booking ----------
                clear()
                cust.goto('about:blank')
                worker_act = lambda **a: call(ravi.request, f'job/{job}', a)
                customer_act = lambda **a: call(cust.request, f'job/{job}', a)
                expect_later = [('customer1', 'Your service professional has arrived')]
                worker_act(action='Inspection')
                worker_act(action='Quotation pending', items={'labour': 300, 'materials': 0, 'tax': 0, 'additional': 0})
                time.sleep(3)
                customer_act(action='Quotation approved')
                expect('ravi', 'Quotation approved')
                otp = next(j for j in cust.request.get(WEB + '/api/state').json()['jobs'] if j['_id'] == job)['otp']
                worker_act(action='OTP verified', otp=otp)
                worker_act(action='In progress')
                r = ravi.request.post(WEB + f'/api/files/completion/{job}', data={'image': b64})
                worker_act(action='Awaiting payment')
                worker_act(action='Cash received')
                customer_act(action='Paid')
                worker_act(action='Completed')
                until(lambda: not d.notifications.find_one({'pushDue': {'$exists': True}, 'read': False}), 60, 'push queue did not drain')
                titles = {n['title'] for n in shown('customer1')}
                log('customer notifications displayed:', sorted(titles))
                assert len(titles) >= 5, titles
                rows = list(d.notifications.find())
                assert not [r for r in rows if r.get('pushState') == 'failed']
                keys = [(r['user'], r['event']) for r in rows if r.get('event')]
                assert len(keys) == len(set(keys))

                # ---------- inbox ----------
                cust.goto(WEB + '/customer/Notifications')
                first = cust.locator('.ef-inbox-row')
                first.first.wait_for()
                cust.get_by_role('heading', name='Today').wait_for()
                bell = lambda: int(cust.locator('.ef-bell .ef-badge').inner_text()) if cust.locator('.ef-bell .ef-badge').count() else 0
                unread = d.notifications.count_documents({'user': ids['customer1'], 'read': False})
                assert bell() == unread > 3, (bell(), unread)
                texts = first.evaluate_all("a => a.map(x => [x.querySelector('b').innerText, x.querySelector('.ef-cell-main span')?.innerText || ''])")
                assert all(t and t != b for t, b in texts), texts
                shot(cust, 'inbox-customer')
                cust.get_by_label('Read state').select_option('Unread')
                cust.locator('.ef-inbox-row[data-unread] .ef-inbox-open').first.click()
                cust.get_by_role('dialog').wait_for()
                cust.keyboard.press('Escape')
                until(lambda: bell() == unread - 1, 15, 'bell did not follow')
                cust.get_by_role('link', name='Bookings').first.click()
                cust.locator('.ef-bell').click()
                assert cust.get_by_label('Read state').input_value() == 'Unread'
                cust.get_by_label('Category').select_option('payment')
                cust.locator('.ef-inbox-row').first.wait_for()
                cust.get_by_role('button', name='Reset').click()
                cust.get_by_role('button', name='Mark all as read').click()
                until(lambda: bell() == 0 and not cust.locator('.ef-inbox-row[data-unread]').count(), 15)
                log('inbox: bell, filters kept, record opened, mark all as read')

                # ---------- settings ----------

                for name in ('Same event', 'Same event'):
                    event('customer1', name)
                assert d.notifications.count_documents({'message': 'Same event'}) == 1
                cust.get_by_role('button', name='Notification settings').click()
                box = cust.get_by_role('dialog')
                box.get_by_role('switch', name=re.compile('Booking updates')).click()
                until(lambda: (d.users.find_one({'_id': ids['customer1']}).get('notificationPrefs') or {}).get('booking') is False, 10)
                box.get_by_role('button', name='Send test notification').click()
                box.get_by_text('Test sent').wait_for()
                expect('customer1', 'EasyFIX')
                shot(cust, 'settings')
                cust.goto('about:blank')
                clear('customer1')
                event('customer1', 'Muted booking')
                event('customer1', 'Payment alert', 'payment')
                expect('customer1', 'Payment alert')
                assert not [n for n in shown('customer1') if n['title'] == 'Muted booking']
                log('categories: a muted category stays silent, others arrive; repeated event stored once')

                # Expired subscription: the push service answers 404 or 410 and the device is removed.
                good = d.push_subscriptions.find_one({'user': ids['customer1']})
                gone = json.loads(json.dumps(good['subscription']))
                gone['endpoint'] = 'https://fcm.googleapis.com/fcm/send/expired:APA91bFakeTokenThatNoLongerExists'
                d.push_subscriptions.insert_one({**good, '_id': 'expired', 'subscription': gone})
                event('customer1', 'After expiry', 'payment')
                until(lambda: not d.push_subscriptions.find_one({'_id': 'expired'}), 30, 'expired subscription kept')
                expect('customer1', 'After expiry')
                log('expired subscription removed; the valid device still receives')

                # ---------- sign-out, account switch, disabled account ----------
                call(cust.request, 'logout')
                assert not d.push_subscriptions.find_one({'user': ids['customer1']})
                clear('customer1')
                enter(cust, 'admin')
                cust.get_by_role('button', name='Enable Notifications').click()
                until(lambda: d.push_subscriptions.count_documents({'user': ids['admin']}) == 2, 125)
                cust.goto('about:blank')
                admin_p.goto('about:blank')
                clear('admin')
                event('customer1', 'For the earlier account', 'payment')
                event('admin', 'For the new account', 'payment')
                expect('admin', 'For the new account')
                expect('customer1', 'For the new account')
                assert not [n for n in shown('customer1') if n['title'] == 'For the earlier account']
                log('after sign-out and account switch the browser receives only the new account; two devices of one person both receive')

                admin_p.goto(WEB + '/admin/Notifications')
                admin_p.get_by_role('button', name='Notification settings').click()
                admin_p.get_by_role('button', name='Disable on this device').click()
                until(lambda: d.push_subscriptions.count_documents({'user': ids['admin']}) == 1, 15)
                cust.goto(WEB + '/admin/Notifications')
                cust.get_by_role('button', name='Notification settings').click()
                cust.get_by_role('button', name=re.compile('Disable on all devices')).click()
                until(lambda: not d.push_subscriptions.find_one({'user': ids['admin']}), 15)
                call(admin, 'action/' + ids['sita'], {'action': 'Suspend', 'text': 'Test'})
                assert not d.push_subscriptions.find_one({'user': ids['sita']})
                log('disable on this device, on all devices, and suspended account')

                # Permission refused: instructions instead of repeated prompts.
                c = browser(permission=False)
                p = watch(c.pages[0], 'refused')
                enter(p, 'customer1')
                p.wait_for_timeout(1500)
                assert p.evaluate('Notification.permission') == 'denied' and not p.get_by_role('button', name='Enable Notifications').count()
                p.goto(WEB + '/customer/Notifications')
                p.get_by_role('button', name='Notification settings').click()
                p.get_by_text('Notifications are blocked for EasyFIX').wait_for()
                shot(p, 'blocked')
                p.keyboard.press('Escape')
                log('refused permission: instructions shown, not asked again')

                # ---------- screens ----------
                sizes = [(1920, 1000), (1440, 900), (1280, 800), (1024, 768), (768, 1024), (390, 844)]
                pages['customer1'] = p
                for who in ('customer1', 'admin', 'agent1', 'ravi'):
                    p = pages[who]
                    for lang, theme in (('en', 'light'), ('te', 'dark')):
                        p.goto(f'{WEB}/{role[who]}/Notifications')
                        p.evaluate("([l, t, u]) => { localStorage.setItem('lang', l); localStorage.setItem('easyfix.theme', t); localStorage.setItem('easyfix.prefs.' + u, JSON.stringify({lang: l, theme: t})); }", [lang, theme, ids[who]])
                        p.reload()
                        try:
                            p.locator('.ef-inbox-row').first.wait_for()
                        except Exception:
                            shot(p, 'missing-list')
                            raise AssertionError((who, lang, p.url, p.locator('body').inner_text()[:600], errors)) from None
                        for w, h in sizes:
                            p.set_viewport_size({'width': w, 'height': h})
                            p.wait_for_timeout(250)
                            assert p.evaluate('document.documentElement.scrollWidth <= innerWidth'), (who, lang, w)
                            if w >= 1280:
                                tops = p.evaluate("[...document.querySelectorAll('.ef-toolbar-row > *')].filter(x => x.offsetParent).map(x => Math.round(x.getBoundingClientRect().top + x.getBoundingClientRect().height / 2))")
                                assert max(tops) - min(tops) < 6, (who, w, tops)
                            if lang == 'te' or w in (1440, 390):
                                shot(p, f'{who}-{lang}-{w}')
                log('inbox fits 1920, 1440, 1280, 1024, 768 and 390 wide in English light and Telugu dark')
                assert not errors, errors
                print('ALL NOTIFICATION, PUSH AND ROUTE CHECKS PASSED')
        finally:
            for b in launched:
                b.process.terminate()
                b.process.wait()
            for p in reversed(procs):
                p.terminate()
                p.wait()


if __name__ == '__main__':
    main()
