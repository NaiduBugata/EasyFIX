"""Scheduled bookings with a controlled clock: dispatch rounds, two-hour retries, the five-round limit,
deadline handling, confirmation, one-hour availability reminders, worker cancellation, replacement
dispatch, merit points, notifications, reschedule/cancel, schedule conflicts and restart recovery.

Runs against an isolated replica set and the easyfix_test_sched database. Time moves through the
EASYFIX_TEST_CLOCK_FILE offset (honoured only for easyfix_test databases), so hours pass instantly.
"""
from site_visit import finish_visit
import base64
import io
import json
import os
import secrets
import subprocess
import sys
import tempfile
import time
import urllib.request

from PIL import Image
from pymongo import MongoClient
from service_areas import add_area, choose_area, shape
from playwright.sync_api import sync_playwright


def png(color='navy', size=48):
    buf = io.BytesIO()
    Image.new('RGB', (size, size), color).save(buf, 'PNG')
    return buf.getvalue()


def test_scheduling_e2e():
    subprocess.run([sys.executable, __file__], check=True)


def main():
    sys.path.insert(0, os.getcwd())
    b64 = base64.b64encode(png('navy')).decode()
    selfie = base64.b64encode(png('teal')).decode()

    with tempfile.TemporaryDirectory() as db_dir, tempfile.TemporaryDirectory() as storage_dir:
        clock_file = os.path.join(db_dir, 'clock')
        offset = [0]

        def advance(seconds):
            offset[0] += seconds
            with open(clock_file, 'w') as f:
                f.write(str(offset[0]))

        advance(0)
        proc = subprocess.Popen(['mongod', '--dbpath', db_dir, '--port', '27176', '--replSet', 'schedtest',
                                 '--bind_ip', '127.0.0.1', '--logpath', os.path.join(db_dir, 'mongo.log')])
        uv_proc = vite_proc = None
        try:
            mongo = MongoClient('mongodb://127.0.0.1:27176/?directConnection=true', serverSelectionTimeoutMS=10000)
            mongo.admin.command('replSetInitiate', {'_id': 'schedtest', 'members': [{'_id': 0, 'host': '127.0.0.1:27176'}]})
            for _ in range(80):
                if mongo.admin.command('hello')['isWritablePrimary']:
                    break
                time.sleep(0.2)
            os.environ.update(
                MONGODB_URI='mongodb://127.0.0.1:27176/?replicaSet=schedtest', MONGODB_DATABASE='easyfix_test_sched',
                JWT_SECRET=secrets.token_hex(32), ADMIN_PASSWORD='AdminSchedPass!123', ADMIN_PHONE='9000000002',
                REDIS_URL='redis://127.0.0.1:27173', EASYFIX_MANUAL_TICK='1', EASYFIX_TEST_STORAGE=storage_dir,
                EASYFIX_TEST_CLOCK_FILE=clock_file, GOOGLE_MAPS_SERVER_API_KEY='')
            subprocess.run([sys.executable, '-m', 'app.database.store'], check=True)
            d = mongo.easyfix_test_sched

            from app.main import app
            from app.database.store import now
            from app.services.engine import process_due, run
            from app.services import merit
            from fastapi.testclient import TestClient

            with TestClient(app) as client:
                def post(path, payload=None, expected=200):
                    path, payload = shape(path, payload)
                    r = client.post('/api/' + path, json=payload)
                    assert r.status_code == expected, (path, r.status_code, r.text)
                    return r.json() if r.content else None

                def login(username, password='WorkerPass!123'):
                    client.cookies.clear()
                    d.limits.delete_many({})
                    post('login', {'username': username, 'password': password})

                def state():
                    return client.get('/api/state').json()

                def tick():
                    client.portal.call(process_due)

                def job(key):
                    return d.service_requests.find_one({'_id': key})

                def offered(key):
                    return {o['worker'] for o in d.dispatch_offers.find({'job': key})}

                def notes(user, key=None, text=None):
                    q = {'user': user}
                    if key:
                        q['job'] = key
                    rows = list(d.notifications.find(q))
                    return [n for n in rows if text is None or text in n['message']]

                login('admin', os.environ['ADMIN_PASSWORD'])
                add_area('Brodipet', 'Guntur')
                post('register', {'username': 'ag_sched', 'name': 'Sched Agent', 'role': 'agent', 'phone': '9500002001',
                                  'area': 'Brodipet', 'password': 'AgentPass!1234'})
                login('ag_sched', 'AgentPass!1234')
                post('password', {'current': 'AgentPass!1234', 'password': 'AgentPass!9999'})

                # Worker registration: catalog exposes State -> District -> City -> Locality; the selection is stored.
                cat = client.get('/api/catalog').json()
                guntur = next(c for c in cat['cities'] if c['_id'] == 'Guntur')
                assert (guntur['state'], guntur['district']) == ('Andhra Pradesh', 'Guntur') and 'Brodipet' in guntur['areas']
                assert guntur['center'] and len(guntur['center']) == 2
                names = ['P1', 'P2', 'P3', 'P4']
                for i, n in enumerate(names):
                    client.cookies.clear()
                    post('register', {
                        'username': 'w' + n.lower(), 'name': n, 'role': 'worker', 'phone': f'95111120{i:02d}',
                        'password': 'WorkerPass!123', 'confirmPassword': 'WorkerPass!123', 'city': 'Guntur',
                        'state': 'Andhra Pradesh', 'district': 'Guntur', 'area': 'Brodipet',
                        'address': f'{i + 1} Brodipet, Guntur, Guntur, Andhra Pradesh', 'experience': '3 years', 'service': 'Plumbing',
                        'panCard': b64, 'aadhaarFront': b64, 'addressProof': b64, 'addressProofType': 'Driving Licence',
                        'liveSelfie': selfie, 'selfieCaptureMode': 'live_camera', 'consentAccepted': True, 'document': b64,
                        'lat': 16.30 + i / 1000, 'lng': 80.43 + i / 1000})
                p1 = d.workers.find_one({'name': 'P1'})
                assert p1['region'] == {'state': 'Andhra Pradesh', 'district': 'Guntur', 'city': 'Guntur', 'locality': 'Brodipet'}
                assert p1['location'] == {'type': 'Point', 'coordinates': [80.43, 16.3]} and p1['agent']  # allocated to the locality agent
                login('ag_sched', 'AgentPass!9999')
                for n in names:
                    wid = next(w['_id'] for w in state()['workers'] if w['name'] == n)
                    for doc in [x for x in state()['workerDocsByWorker'][wid] if not x['archived']]:
                        post(f"verify/{wid}/document/{doc['_id']}", {'status': 'Verified', 'remarks': 'OK'})
                    post(f'verify/{wid}', {'action': 'Documents verified', 'text': 'Docs OK'})
                    finish_visit(post, d, wid)
                    post(f'verify/{wid}', {'action': 'Approved'})
                ids = {w['name']: w['_id'] for w in state()['workers']}
                for n in names:
                    login('w' + n.lower())
                    post('worker/activate')
                print('registration: state/district/city/locality stored, worker allocated and approved')

                def online(*who):
                    for n in who:
                        login('w' + n.lower())
                        post('location', {'lat': 16.3071, 'lng': 80.4372})

                def offline(*who):
                    d.workers.update_many({'_id': {'$in': [ids[n] for n in who]}}, {'$set': {'state': 'offline'}})

                for i, c in enumerate(['cust1', 'cust2']):
                    client.cookies.clear()
                    post('register', {'username': c, 'name': c.upper(), 'role': 'customer', 'area': 'Madhapur', 'address': '12 Test Street', 'phone': f'94222230{i:02d}',
                                      'password': 'CustPass!123', 'confirmPassword': 'CustPass!123'})
                cust = {c: d.users.find_one({'username': c})['_id'] for c in ('cust1', 'cust2')}

                def book(c, hours, text='Leak'):
                    login(c, 'CustPass!123')
                    return post('book', {'lat': 16.3071, 'lng': 80.4372, 'service': 'Plumbing', 'city': 'Guntur', 'area': 'Brodipet',
                                         'address': '5 Main Road', 'text': text, 'scheduled': now() + int(hours * 3600)})

                # ---- Round 1: saved immediately, offered at once to all eligible workers for 30 seconds.
                online('P1', 'P2')
                offline('P3', 'P4')
                a = book('cust1', 10)
                j = job(a)
                assert j['kind'] == 'scheduled' and j['status'] == 'Scheduled' and j['sched']['rounds'] == 1 and j['sched']['open']
                assert offered(a) == {ids['P1'], ids['P2']}
                o = d.dispatch_offers.find_one({'job': a, 'worker': ids['P1']})
                assert o['until'] - now() <= 30 and o['bookingType'] == 'Scheduled' and o['scheduled'] == j['scheduled']
                login('wp1')
                so = state()['offers']
                assert so and 'address' not in so[0] and 'location' not in so[0] and so[0]['area'] == 'Brodipet'
                assert notes(cust['cust1'], a, 'Your service request has been received.')
                # ---- No reply in 30 s: customer told once, status Awaiting Worker, retry in two hours.
                advance(31)
                tick()
                j = job(a)
                assert j['status'] == 'Awaiting Worker' and not offered(a) and j['due'] == j['sched']['nextAt']
                assert 7190 <= j['due'] - now() <= 7200
                awaiting = 'We have received your scheduled service request. We are currently finding an available service professional'
                assert len(notes(cust['cust1'], a, awaiting)) == 1
                tick()
                tick()
                assert job(a)['sched']['rounds'] == 1 and len(notes(cust['cust1'], a, awaiting)) == 1  # no duplicate rounds or messages
                print('round 1: immediate offers, 30 s window, awaiting message once, retry in 2 hours')

                # ---- Restart recovery: the next round is run by a fresh process (as after an API/Celery restart).
                advance(7200)
                online('P1', 'P2', 'P3')  # P3 newly available
                subprocess.run([sys.executable, '-c', 'import asyncio;from app.services.engine import process_due;asyncio.run(process_due())'],
                               check=True, env=dict(os.environ))
                j = job(a)
                assert j['sched']['rounds'] == 2 and offered(a) == {ids['P1'], ids['P2'], ids['P3']}  # missed workers not excluded
                print('restart recovery: a fresh process continued the cycle from MongoDB')

                # ---- Reject has no penalty; first acceptance wins atomically; the others are withdrawn.
                login('wp1')
                post('job/' + a, {'action': 'Decline'})
                assert merit_points(d, ids['P1']) == 100
                login('wp2')
                post('job/' + a, {'action': 'Accept'})
                login('wp3')
                post('job/' + a, {'action': 'Accept'}, 409)
                j = job(a)
                assert j['status'] == 'Confirmed' and j['worker'] == ids['P2'] and not offered(a) and 'due' not in j
                assert j['availability']['state'] == 'pending' and j['reminderDue'] == j['scheduled'] - 3600
                assert d.workers.find_one({'_id': ids['P2']})['state'] == 'online'  # future booking does not make the worker busy
                assert not d.service_assignments.find_one({'worker': ids['P2'], 'active': True})
                confirm = notes(cust['cust1'], a, 'Your EasyFIX service has been confirmed for')
                assert len(confirm) == 1 and 'P2 has been assigned to your booking.' in confirm[0]['message'] and confirm[0]['te']
                assert notes(ids['P2'], a, 'You have successfully accepted a scheduled service for')
                print('acceptance: atomic, competing offers withdrawn, customer and worker notified (EN + TE)')

                # ---- Non-conflicting immediate work still reaches P2; an overlapping scheduled booking does not.
                login('cust2', 'CustPass!123')
                imm = post('book', {'lat': 16.3071, 'lng': 80.4372, 'service': 'Plumbing', 'city': 'Guntur', 'area': 'Brodipet',
                                    'address': '9 Main Road', 'text': 'Tap'})
                if not offered(imm):
                    d.service_requests.update_one({'_id': imm}, {'$set': {'due': 0}})
                    tick()
                assert ids['P2'] in offered(imm) or ids['P2'] in job(imm).get('skip', [])
                post('job/' + imm, {'action': 'Cancelled'})
                clash = book('cust2', (job(a)['scheduled'] - now()) / 3600 + 0.5, 'Clash')
                assert offered(clash) and ids['P2'] not in offered(clash)
                login('cust2', 'CustPass!123')
                post('job/' + clash, {'action': 'Cancelled'})
                assert job(clash)['status'] == 'Cancelled' and not offered(clash) and 'due' not in job(clash)
                advance(7300)
                tick()
                assert job(clash)['sched']['rounds'] == 1 and job(clash)['status'] == 'Cancelled'  # retries stopped by cancellation
                assert notes(cust['cust2'], clash, 'Your booking has been cancelled.')
                print('conflicts: immediate work allowed, overlapping slot excluded; cancellation stops retries')

                # ---- One-hour reminder, repeat after 5 minutes, unconfirmed after 10 minutes -> penalty and replacement.
                advance(job(a)['scheduled'] - 3600 - now())
                online('P1', 'P3', 'P4')
                tick()
                j = job(a)
                assert j['availability']['state'] == 'requested'
                remind = 'Your scheduled EasyFIX service starts in one hour. Please confirm your availability.'
                assert len(notes(ids['P2'], a, remind)) == 1
                login('wp2')
                assert next(x for x in state()['jobs'] if x['_id'] == a)['availability']['state'] == 'requested'
                advance(300)
                tick()
                assert len(notes(ids['P2'], a, remind)) == 2
                advance(300)
                online('P1', 'P3', 'P4')
                tick()
                j = job(a)
                assert j['status'] == 'Finding Replacement' and j['worker'] is None and ids['P2'] in j['cancelledWorkers']
                assert merit_points(d, ids['P2']) == 97
                assert offered(a) == {ids['P1'], ids['P3'], ids['P4']} and j['sched']['replacementRounds'] == 1
                assert all(o['replacement'] for o in d.dispatch_offers.find({'job': a}))
                assert notes(cust['cust1'], a, 'Your assigned service professional is unavailable. We are arranging a replacement')
                tick()
                assert merit_points(d, ids['P2']) == 97  # no duplicate penalty
                print('reminder: 1 h alert, 5 min repeat, unconfirmed after 10 min -> -3 merit, replacement dispatch')

                # ---- Replacement accepted < 1 h before service: confirmation requested immediately; worker confirms.
                login('wp3')
                post('job/' + a, {'action': 'Accept'})
                j = job(a)
                assert j['status'] == 'Confirmed' and j['worker'] == ids['P3'] and j['availability']['state'] == 'requested'
                assert notes(cust['cust1'], a, 'A new service professional has been assigned.')
                assert notes(ids['P3'], a, remind)
                post('job/' + a, {'action': 'Confirm availability'})
                j = job(a)
                assert j['availability']['state'] == 'confirmed' and j['availability']['confirmedAt'] and 'reminderDue' not in j
                assert notes(cust['cust1'], a, 'Your service professional has confirmed their availability.')
                print('replacement: assigned, availability requested at once and reconfirmed')

                # ---- Worker cancellation within an hour: reason required, -5, booking kept, replacement again.
                post('job/' + a, {'action': 'Worker cancel', 'text': ''}, 422)
                post('job/' + a, {'action': 'Worker cancel', 'text': 'Vehicle breakdown'})
                j = job(a)
                assert j['status'] == 'Finding Replacement' and j['_id'] == a and j['address'] == '5 Main Road'
                assert j['lastCancellation']['reason'] == 'Vehicle breakdown' and ids['P3'] in j['cancelledWorkers']
                assert merit_points(d, ids['P3']) == 95
                assert ids['P3'] not in offered(a) and ids['P2'] not in offered(a)
                ev = d.merit_events.find_one({'worker': ids['P3'], 'job': a})
                assert ev['event'] == 'cancel_late' and ev['reason'] == 'Vehicle breakdown'
                # Admin and agent see the details; the worker sees their own history; admin reverses the penalty once.
                login('admin', os.environ['ADMIN_PASSWORD'])
                aj = next(x for x in state()['jobs'] if x['_id'] == a)
                assert (aj['dispatchAttempts'], aj['replacementAttempts']) == (2, 1), (aj['dispatchAttempts'], aj['replacementAttempts'])
                assert [h['event'] for h in aj['assignmentHistory']] == ['assigned', 'unconfirmed', 'assigned', 'cancelled']
                assert aj['assignmentHistory'][0]['workerName'] == 'P2'
                assert client.get('/api/merit/' + ids['P3']).json()['points'] == 95
                post(f"merit/{ev['_id']}/reverse", {'reason': 'Verified breakdown with photo'})
                post(f"merit/{ev['_id']}/reverse", {'reason': 'Again'}, 409)
                assert merit_points(d, ids['P3']) == 100
                login('ag_sched', 'AgentPass!9999')
                assert client.get('/api/merit/' + ids['P3']).status_code == 200
                post(f"merit/{ev['_id']}/reverse", {'reason': 'Agent cannot'}, 403)
                login('wp1')
                assert client.get('/api/merit/' + ids['P3']).status_code == 403
                login('wp3')
                assert sorted(e['event'] for e in state()['meritEvents']) == ['cancel_late', 'reversal']
                login('cust1', 'CustPass!123')
                cj = next(x for x in state()['jobs'] if x['_id'] == a)
                assert 'cancelledWorkers' not in cj and 'assignmentHistory' not in cj
                print('worker cancel: reason required, -5, replacement started; admin reversal; role access enforced')

                # ---- Replacement rounds are limited and stop at the service time; apology sent once.
                for _ in range(20):
                    j = job(a)
                    if j['status'] == 'Unassigned':
                        break
                    advance(max(1, (j.get('due') or now()) - now()))
                    offline('P1', 'P4')
                    tick()
                j = job(a)
                assert j['status'] == 'Unassigned' and j['sched']['failed'] and j['sched']['replacementRounds'] <= 4
                assert not d.dispatch_offers.find_one({'job': a, 'until': {'$gt': j['scheduled']}})
                apology = 'We sincerely apologize. We were unable to find an available service professional'
                assert len(notes(cust['cust1'], a, apology)) == 1
                print('replacement limit: stopped before the service time, apology sent once')

                # ---- Customer reschedules the failed booking: fresh normal cycle, same booking id.
                online('P1', 'P4')
                login('cust1', 'CustPass!123')
                post('job/' + a, {'action': 'Reschedule', 'scheduled': now() + 6 * 3600})
                j = job(a)
                assert j['status'] == 'Scheduled' and j['sched']['rounds'] == 1 and not j['sched']['failed'] and j['cancelledWorkers'] == []
                assert {ids['P1'], ids['P4']} <= offered(a)
                login('wp1')
                post('job/' + a, {'action': 'Accept'})
                assert job(a)['status'] == 'Confirmed' and job(a)['worker'] == ids['P1']
                login('cust1', 'CustPass!123')
                post('job/' + a, {'action': 'Cancelled'})
                j = job(a)
                assert j['status'] == 'Cancelled' and 'reminderDue' not in j and merit_points(d, ids['P1']) == 100
                print('reschedule after failure works; customer cancellation carries no worker penalty')

                # ---- Five normal rounds at most, two hours apart, then the apology.
                offline('P1', 'P2', 'P3', 'P4')
                b = book('cust2', 20, 'No one')
                starts = [now()]
                for _ in range(30):
                    j = job(b)
                    if j['status'] == 'Unassigned':
                        break
                    advance(max(1, j['due'] - now()))
                    before = j['sched']['rounds']
                    tick()
                    if job(b)['sched']['rounds'] > before:
                        starts.append(now())
                j = job(b)
                assert j['status'] == 'Unassigned' and j['sched']['rounds'] == 5, j['sched']
                assert all(7150 <= y - x <= 7250 for x, y in zip(starts, starts[1:])), starts
                assert len(notes(cust['cust2'], b, apology)) == 1
                print('five normal rounds, two hours apart, then failure notice')

                # ---- Near the service time: final attempt before the deadline instead of waiting two hours.
                c = book('cust2', 3, 'Soon')
                for _ in range(30):
                    j = job(c)
                    if j['status'] == 'Unassigned':
                        break
                    advance(max(1, j['due'] - now()))
                    tick()
                j = job(c)
                assert j['status'] == 'Unassigned' and j['sched']['rounds'] == 3 and j['sched']['final']
                assert j['sched']['lastRoundAt'] <= j['scheduled'] - 1800 + 5  # the clock may tick over between due time and dispatch
                print('deadline: final round 30 min before service, never after it')

                # ---- Merit points: duplicate events ignored, range clamped to 0-100.
                async def twice():
                    async def go(s):
                        first = await merit.apply(ids['P4'], 'job-x', 'completed', s)
                        second = await merit.apply(ids['P4'], 'job-x', 'completed', s)
                        return first, second
                    return await run(go)
                first, second = client.portal.call(twice)
                assert first and second is None and merit_points(d, ids['P4']) == 100

                async def noshow():
                    async def go(s):
                        for k in range(12):
                            await merit.apply(ids['P4'], f'job-n{k}', 'no_show', s)
                    await run(go)
                client.portal.call(noshow)
                assert merit_points(d, ids['P4']) == 0
                print('merit points: idempotent and clamped')

            # ---- Browser: registration cascade and the worker's availability call.
            advance(0)
            r_job = None
            online_env = dict(os.environ, EASYFIX_API='http://127.0.0.1:8047', VITE_MAP_PROVIDER='google', VITE_GOOGLE_MAPS_API_KEY='')
            uv_proc = subprocess.Popen([sys.executable, '-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8047', '--log-level', 'warning'], env=online_env)
            vite_proc = subprocess.Popen(['node', 'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5197', '--strictPort', '--bypass-lock'], cwd='../client', env=online_env)
            for port in (8047, 5197):
                for _ in range(80):
                    assert uv_proc.poll() is None and vite_proc.poll() is None
                    try:
                        with urllib.request.urlopen(f'http://127.0.0.1:{port}/api/catalog', timeout=2) as r:
                            if r.status == 200:
                                break
                    except OSError:
                        time.sleep(0.25)
                else:
                    raise RuntimeError(f'Port {port} unavailable')
            # A confirmed booking that is due for the availability reminder for P1.
            d.workers.update_one({'_id': ids['P1']}, {'$set': {'state': 'online', 'seen': int(time.time()) + offset[0]}})
            t0 = int(time.time()) + offset[0]
            r_job = 'browser-job-1'
            d.service_requests.insert_one(dict(_id=r_job, customer=cust['cust1'], service='Plumbing', area='Brodipet', city='Guntur',
                                               address='5 Main Road', location={'type': 'Point', 'coordinates': [80.4372, 16.3071]},
                                               kind='scheduled', status='Confirmed', worker=ids['P1'], scheduled=t0 + 3000, created=t0,
                                               stage=1, skip=[], fee=199, problem='Leak', text='Browser', assignmentHistory=[],
                                               sched=dict(rounds=1, mode='normal', open=False), availability=dict(state='requested', requestedAt=t0, deadline=t0 + 600, second=False),
                                               reminderDue=t0 + 300))
            with sync_playwright() as pw:
                browser = pw.chromium.launch()
                errors = []
                p = browser.new_page(viewport={'width': 1280, 'height': 900})
                p.set_default_timeout(15000)
                p.on('pageerror', lambda e: errors.append(str(e)))
                p.goto('http://127.0.0.1:5197/customer/register')
                choose_area(p, 'Brodipet')
                p.locator('[name="address"]').fill('12-3 Lakshmipuram, Brodipet')
                p.get_by_role('button', name='Change locality').click()
                choose_area(p, 'Brodipet')
                assert p.locator('[name="address"]').input_value() == '12-3 Lakshmipuram, Brodipet'  # manual correction kept
                print('browser: locality search, address kept when the locality changes')

                p.goto('http://127.0.0.1:5197/worker')
                d.limits.delete_many({})
                p.locator('[name="username"]').fill('wp1')
                p.locator('[name="password"]').fill('WorkerPass!123')
                p.get_by_role('button', name='Sign in', exact=True).click()
                p.locator('nav').wait_for()
                call = p.get_by_label('Availability reminder')
                call.wait_for()
                assert 'starts in one hour' in call.inner_text()
                call.get_by_role('button', name='Confirm Availability').click()
                call.wait_for(state='detached')
                assert d.service_requests.find_one({'_id': r_job})['availability']['state'] == 'confirmed'
                assert not errors, errors
                browser.close()
                print('browser: availability call shown and confirmed')
        finally:
            for p in (uv_proc, vite_proc):
                if p:
                    p.terminate()
                    p.wait()
            proc.terminate()
            proc.wait()


def merit_points(d, worker):
    return d.workers.find_one({'_id': worker}).get('meritPoints', 100)


if __name__ == '__main__':
    main()
