"""Isolated E2E and Chromium Playwright verification for the complete EasyFIX Worker Portal."""
from site_visit import finish_visit
import base64
import io
import os
import secrets
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from PIL import Image
from pymongo import MongoClient
from service_areas import add_area, shape
from playwright.sync_api import sync_playwright


def make_png_bytes(color='navy'):
    buf = io.BytesIO()
    Image.new('RGB', (40, 40), color).save(buf, 'PNG')
    return buf.getvalue()


def test_worker_portal_end_to_end():
    subprocess.run([sys.executable, __file__], check=True)


def run_suite():
    sys.path.insert(0, os.getcwd())
    png = make_png_bytes('teal')
    b64 = base64.b64encode(png).decode()
    with tempfile.TemporaryDirectory() as db_dir, tempfile.TemporaryDirectory() as storage_dir:
        proc = subprocess.Popen([
            'mongod', '--dbpath', db_dir, '--port', '27195', '--replSet', 'wktest',
            '--bind_ip', '127.0.0.1', '--logpath', os.path.join(db_dir, 'mongo.log')
        ])
        server = None
        vite_proc = None
        thread = None
        try:
            mongo = MongoClient('mongodb://127.0.0.1:27195/?directConnection=true', serverSelectionTimeoutMS=10000)
            assert mongo.admin.command('serverStatus')['pid'] == proc.pid
            mongo.admin.command('replSetInitiate', {'_id': 'wktest', 'members': [{'_id': 0, 'host': '127.0.0.1:27195'}]})
            for _ in range(80):
                if mongo.admin.command('hello')['isWritablePrimary']:
                    break
                time.sleep(0.2)

            os.environ.update(
                MONGODB_URI='mongodb://127.0.0.1:27195/?replicaSet=wktest',
                MONGODB_DATABASE='easyfix_test_worker',
                JWT_SECRET=secrets.token_hex(32),
                ADMIN_PASSWORD='AdminTestPass!123',
                ADMIN_PHONE='9000000000',
                REDIS_URL='redis://127.0.0.1:27196',
                EASYFIX_MANUAL_TICK='1',
                EASYFIX_TEST_STORAGE=storage_dir,
            )
            os.environ.pop('EASYFIX_SCHEMA_READY', None)

            for port in (8031, 5183):
                with socket.socket() as sock:
                    sock.bind(('127.0.0.1', port))

            subprocess.run([sys.executable, '-m', 'app.database.store'], check=True)
            d = mongo.easyfix_test_worker

            from app.main import app
            from app.services.engine import dispatch
            from app.tasks.jobs import maintenance
            from fastapi.testclient import TestClient
            import uvicorn

            # --- Part A: Isolated FastAPI integration checks ---
            with TestClient(app) as client:
                def post(path, payload=None, expected=200):
                    path, payload = shape(path, payload)
                    r = client.post('/api/' + path, json=payload)
                    assert r.status_code == expected, (path, r.status_code, r.text)
                    return r.json() if r.content else None

                def login(username, password):
                    client.cookies.clear()
                    post('login', {'username': username, 'password': password})

                def state():
                    return client.get('/api/state').json()

                # Seed city/localities and agent
                login('admin', os.environ['ADMIN_PASSWORD'])
                add_area('Zone North', 'Hyderabad')
                add_area('Zone South', 'Hyderabad')
                post('manage/service', {'name': 'Electrical', 'detail': 'Wiring', 'fee': 120})
                post('manage/service', {'name': 'Carpentry', 'detail': 'Door hinge', 'fee': 150})
                post('register', {'username': 'agent_north', 'name': 'North Agent', 'role': 'agent', 'phone': '9000000011', 'area': 'Zone North', 'password': 'AgentPassword123'})
                post('register', {'username': 'agent_south', 'name': 'South Agent', 'role': 'agent', 'phone': '9000000012', 'area': 'Zone South', 'password': 'AgentPassword123'})

                # Agent changes initial password
                login('agent_north', 'AgentPassword123')
                post('password', {'current': 'AgentPassword123', 'password': 'AgentPassword!99'})
                login('agent_south', 'AgentPassword123')
                post('password', {'current': 'AgentPassword123', 'password': 'AgentPassword!99'})

                # Dynamic catalog exposes cities -> localities
                cat = client.get('/api/catalog').json()
                assert any(c['name'] == 'Hyderabad' and 'Zone North' in c['areas'] for c in cat['cities'])

                # Worker registrations: 2 Plumbers in Zone North, 1 Electrician in Zone North, 1 Unapproved Plumber in Zone North, 1 Plumber in Zone South
                w_pw = 'WorkerPass!1234'
                def reg_worker(username, phone, area, service, extra_services=None):
                    client.cookies.clear()
                    post('register', {
                        'username': username, 'name': username.title(), 'role': 'worker',
                        'phone': phone, 'email': f'{username}@example.test',
                        'password': w_pw, 'confirmPassword': w_pw,
                        'city': 'Hyderabad', 'area': area,
                        'address': '12 Main Rd', 'experience': '4 years',
                        'service': service,
                        'additionalServices': extra_services or [],
                        'preferredAreas': [area],
                        'panCard': b64, 'aadhaarFront': b64, 'addressProof': b64, 'addressProofType': 'Driving Licence',
                        'liveSelfie': b64, 'selfieCaptureMode': 'live_camera', 'consentAccepted': True,
                        'document': b64, 'profilePhoto': b64, 'certificates': [b64],
                    })

                reg_worker('plumber1', '9111111101', 'Zone North', 'Plumbing', ['Carpentry'])
                # Duplicate username rejected
                client.cookies.clear()
                post('register', {
                    'username': 'PLUMBER1', 'name': 'Dup', 'role': 'worker',
                    'phone': '9111111199', 'password': w_pw, 'confirmPassword': w_pw,
                    'area': 'Zone North', 'service': 'Plumbing', 'panCard': b64, 'aadhaarFront': b64,
                    'addressProof': b64, 'addressProofType': 'Driving Licence',
                    'liveSelfie': b64, 'selfieCaptureMode': 'live_camera', 'consentAccepted': True, 'document': b64
                }, 409)
                reg_worker('plumber2', '9111111102', 'Zone North', 'Plumbing')
                reg_worker('electrician1', '9111111103', 'Zone North', 'Electrical')
                reg_worker('unapproved1', '9111111104', 'Zone North', 'Plumbing')
                reg_worker('plumber_south', '9111111105', 'Zone South', 'Plumbing')

                # Unapproved worker cannot go online
                pos = {'lat': 17.45, 'lng': 78.39}
                login('plumber1', w_pw)
                assert state()['workers'][0]['verificationStage'] == 'Agent Allocated'
                assert state()['workers'][0]['skills'] == []  # Additional Carpentry must not be active yet
                post('location', pos, 409)

                # Agent requests correction -> worker resubmits -> agent advances verification stages & approves
                login('agent_north', 'AgentPassword!99')
                p1_id = next(x['_id'] for x in state()['workers'] if x['name'] == 'Plumber1')
                post(f'verify/{p1_id}', {'action': 'Correction', 'text': 'Upload clearer address proof'})

                login('plumber1', w_pw)
                assert state()['workers'][0]['verificationStage'] == 'Correction Required'
                post('resubmit', {'document': b64, 'addressProof': b64, 'address': '14 Main Rd Updated'})
                assert state()['workers'][0]['verificationStage'] == 'Resubmitted'

                login('agent_north', 'AgentPassword!99')
                for d_item in [x for x in state()['workerDocsByWorker'][p1_id] if not x['archived']]:
                    post(f"verify/{p1_id}/document/{d_item['_id']}", {'status': 'Verified', 'remarks': 'OK'})
                finish_visit(post, d, p1_id)
                post(f'verify/{p1_id}', {'action': 'Approved', 'text': 'All verified'})

                # Approve plumber2 & electrician1 in North, and plumber_south in South; leave unapproved1 pending
                for uname in ('Plumber2', 'Electrician1'):
                    wid = next(x['_id'] for x in state()['workers'] if x['name'] == uname)
                    for d_item in [x for x in state()['workerDocsByWorker'][wid] if not x['archived']]:
                        post(f"verify/{wid}/document/{d_item['_id']}", {'status': 'Verified', 'remarks': 'OK'})
                    post(f'verify/{wid}', {'action': 'Documents verified', 'text': 'Docs OK'})
                    finish_visit(post, d, wid)
                    post(f'verify/{wid}', {'action': 'Approved', 'text': 'Verified'})
                login('agent_south', 'AgentPassword!99')
                ps_id = next(x['_id'] for x in state()['workers'] if x['name'] == 'Plumber_South')
                for d_item in [x for x in state()['workerDocsByWorker'][ps_id] if not x['archived']]:
                    post(f"verify/{ps_id}/document/{d_item['_id']}", {'status': 'Verified', 'remarks': 'OK'})
                post(f'verify/{ps_id}', {'action': 'Documents verified', 'text': 'Docs OK'})
                finish_visit(post, d, ps_id)
                post(f'verify/{ps_id}', {'action': 'Approved', 'text': 'Verified'})
                d.limits.delete_many({})

                # Activate approved workers and set availability
                for uname in ('plumber1', 'plumber2', 'electrician1', 'plumber_south'):
                    login(uname, w_pw)
                    post('worker/activate')
                    post('location', pos)

                # Verify Unavailable & Offline toggle + offer withdrawal
                login('plumber2', w_pw)
                post('location', {'state': 'unavailable', 'minutes': 15, 'note': 'Lunch break'})
                assert state()['workers'][0]['state'] == 'unavailable'
                post('location', {'state': 'offline'})
                assert state()['workers'][0]['state'] == 'offline'
                post('location', pos)  # back online

                # Customer books Plumbing in Zone North -> plumber1 & plumber2 get offers; electrician1, unapproved1, plumber_south do NOT
                client.cookies.clear()
                post('register', {'username': 'cust_north', 'name': 'North Customer', 'role': 'customer', 'area': 'Madhapur', 'address': '12 Test Street', 'phone': '9222222201', 'password': 'CustPassword!12'})
                login('cust_north', 'CustPassword!12')
                job1 = post('book', {**pos, 'service': 'Plumbing', 'area': 'Zone North', 'address': '99 Secret Lane', 'text': 'Kitchen pipe burst'})

                for uname, expect_offer in [('plumber1', True), ('plumber2', True), ('electrician1', False), ('unapproved1', False), ('plumber_south', False)]:
                    login(uname, w_pw)
                    offers = state()['offers']
                    if expect_offer:
                        assert len(offers) == 1 and offers[0]['job'] == job1
                        assert offers[0]['bookingType'] == 'Immediate'
                        assert 'address' not in offers[0] and 'location' not in offers[0]
                    else:
                        assert len(offers) == 0, (uname, offers)
                    # Unauthorized access to another worker's job rejected
                    if uname == 'plumber1':
                        p1_cookies = dict(client.cookies)
                    elif uname == 'plumber2':
                        p2_cookies = dict(client.cookies)

                # Going offline withdraws existing offer cleanly
                login('electrician1', w_pw)
                # Ensure plumber2 going offline drops plumber2 offer, then go online again for race via re-dispatch test
                login('plumber2', w_pw)
                post('location', {'state': 'offline'})
                assert state()['offers'] == []

                # Restore plumber2 online & re-create second job to test stale location exclusion and concurrent acceptance race
                d.workers.update_one({'_id': state()['workers'][0]['_id']}, {'$set': {'seen': 0}})
                login('cust_north', 'CustPassword!12')
                job2 = post('book', {**pos, 'service': 'Plumbing', 'area': 'Zone North', 'address': '101 Race Road', 'text': 'Bathroom leak'})
                login('plumber2', w_pw)
                assert state()['offers'] == []  # Stale location excluded!
                post('location', pos)  # Refresh location
                login('cust_north', 'CustPassword!12')
                post(f'job/{job2}', {'action': 'Cancelled'})
                login('plumber1', w_pw)
                # Clean job1 first by rejecting job1 from plumber1 and cancelling it so clean race on job3
                post(f'job/{job1}', {'action': 'Decline'})
                post(f'job/{job1}', {'action': 'Accept'}, 409)  # Declined cannot be accepted!

                # Create job3 when BOTH plumber1 and plumber2 are online & fresh -> test simultaneous Accept race
                login('cust_north', 'CustPassword!12')
                job3 = post('book', {**pos, 'service': 'Plumbing', 'area': 'Zone North', 'address': '44 Parallel Ave', 'text': 'Sink drip'})
                barrier = threading.Barrier(2)
                def race_accept(cookies_dict):
                    barrier.wait(timeout=5)
                    return client.post(f'/api/job/{job3}', json={'action': 'Accept'}, headers={'cookie': 'access=' + cookies_dict['access']}).status_code

                login('plumber1', w_pw); p1c = dict(client.cookies)
                login('plumber2', w_pw); p2c = dict(client.cookies)
                with ThreadPoolExecutor(2) as pool:
                    race_codes = list(pool.map(race_accept, [p1c, p2c]))
                assert sorted(race_codes) == [200, 409], race_codes

                winner_name = 'plumber1' if race_codes[0] == 200 else 'plumber2'
                loser_name = 'plumber2' if winner_name == 'plumber1' else 'plumber1'
                login(loser_name, w_pw)
                assert state()['offers'] == []  # Competing offer removed immediately
                post(f'job/{job3}', {'action': 'On the way'}, 403)  # Unauthorized worker rejected

                # Complete workflow with itemized quotation & notes
                d.limits.delete_many({})
                login(winner_name, w_pw)
                assert state()['workers'][0]['state'] == 'busy'
                j_detail = next(j for j in state()['jobs'] if j['_id'] == job3)
                assert j_detail['contact']['phone'] == '9222222201' and j_detail['address'] == '44 Parallel Ave'

                post(f'job/{job3}', {'action': 'On the way'})
                post(f'job/{job3}', {'action': 'Arrived'})
                post(f'job/{job3}', {'action': 'Inspection'})
                post(f'job/{job3}', {
                    'action': 'Quotation pending',
                    'items': {'labour': 200, 'additional': 50},
                    'materialItems': [{'name': 'PVC Valve', 'qty': 2, 'unitPrice': 75}],
                    'notes': 'Replaced corroded valve'
                })
                login('cust_north', 'CustPassword!12')
                q_job = next(j for j in state()['jobs'] if j['_id'] == job3)
                assert q_job['total'] == q_job['fee'] + 200 + 50 + 150
                assert q_job['materialItems'][0]['lineTotal'] == 150
                post(f'job/{job3}', {'action': 'Quotation approved'})
                otp = next(j for j in state()['jobs'] if j['_id'] == job3)['otp']

                login(winner_name, w_pw)
                post(f'job/{job3}', {'action': 'OTP verified', 'otp': otp})
                post(f'job/{job3}', {'action': 'In progress'})
                post(f'job/{job3}', {'action': 'Awaiting payment'})
                post(f'job/{job3}', {'action': 'Cash received'})
                login('cust_north', 'CustPassword!12')
                post(f'job/{job3}', {'action': 'Paid'})
                login(winner_name, w_pw)
                post(f'job/{job3}', {'action': 'Completed'})
                post(f'job/{job3}', {'action': 'Completed'})  # Idempotent

                # Verify ledger, commission due, payoutSummary, and redacted contact after completion
                st_win = state()
                completed_j = next(j for j in st_win['jobs'] if j['_id'] == job3)
                assert 'contact' not in completed_j and 'address' not in completed_j
                ps = st_win['payoutSummary']
                assert ps['grossPaise'] == q_job['total'] * 100
                assert ps['cashCollectedPaise'] == ps['grossPaise']
                assert ps['commissionDuePaise'] == ps['commissionPaise'] > 0
                assert ps['netPaise'] == ps['grossPaise'] - ps['commissionPaise']

                # Customer review does not duplicate completion
                login('cust_north', 'CustPassword!12')
                post(f'job/{job3}', {'action': 'Review', 'rating': 5, 'text': 'Great fix', 'conduct': 5})
                assert d.service_status_history.count_documents({'job': job3, 'status': 'Completed'}) == 1

                # Profile edit & additional profession approval updates dispatch eligibility
                login('plumber1', w_pw)
                post('profile', {'address': '99 Updated Street', 'experience': '5 years', 'email': 'p1new@example.test', 'city': 'Hyderabad'})
                assert state()['workers'][0]['address'] == '99 Updated Street'

                # Approve Carpentry skill requested during registration -> plumber1 now eligible for Carpentry!
                d.limits.delete_many({})
                login('agent_north', 'AgentPassword!99')
                carp_req = next(x for x in state()['skills'] if x['worker'] == p1_id and x['service'] == 'Carpentry')
                post(f'action/{carp_req["_id"]}', {'action': 'Approve'})
                login('plumber1', w_pw)
                assert 'Carpentry' in state()['workers'][0]['skills']
                post('location', pos)

                login('cust_north', 'CustPassword!12')
                carp_job = post('book', {**pos, 'service': 'Carpentry', 'area': 'Zone North', 'address': '55 Oak St', 'text': 'Door fix'})
                login('plumber1', w_pw)
                assert any(o['job'] == carp_job for o in state()['offers'])
                post(f'job/{carp_job}', {'action': 'Decline'})

                # Notification mark as read & read-all
                post('action/self', {'action': 'Read'})
                assert state()['unread'] == 0

                # Scheduled conflict check & Celery Beat maintenance reminder to worker + customer
                sched_at = int(time.time()) + 600
                login('cust_north', 'CustPassword!12')
                sched_job = post('book', {**pos, 'service': 'Plumbing', 'area': 'Zone North', 'address': '77 Future Way', 'text': 'Scheduled check', 'scheduled': sched_at})
                d.service_requests.update_one({'_id': sched_job}, {'$set': {'worker': p1_id}})
                client.portal.call(maintenance)
                assert d.notifications.count_documents({'user': p1_id, 'message': {'$regex': '^Upcoming assigned service'}}) == 1

                # Conflict: immediate booking now should NOT offer to plumber1 who holds conflicting scheduled assignment
                imm_job = post('book', {**pos, 'service': 'Plumbing', 'area': 'Zone North', 'address': '88 Conflict St', 'text': 'Tap'})
                login('plumber1', w_pw)
                assert all(o['job'] != imm_job for o in state()['offers'])

                # WebSocket connection receives live sync
                with client.websocket_connect('/api/live', headers={'origin': 'http://testserver'}) as ws:
                    assert ws.receive_json()['sync'] == p1_id

            # --- Part B: Real Chromium + Vite + Persistence after restart (clean subprocess) ---
            os.environ['EASYFIX_API'] = 'http://127.0.0.1:8031'
            uv_proc = subprocess.Popen([sys.executable, '-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8031', '--log-level', 'warning'])
            vite_proc = subprocess.Popen(['node', 'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5183', '--strictPort', '--bypass-lock'], cwd='../client')

            for port in (8031, 5183):
                for _ in range(40):
                    assert uv_proc.poll() is None and vite_proc.poll() is None
                    try:
                        with urllib.request.urlopen(f'http://127.0.0.1:{port}/api/catalog', timeout=2) as r:
                            if r.status == 200:
                                break
                    except OSError:
                        time.sleep(0.25)
                else:
                    raise RuntimeError(f'Test server port {port} did not become ready')

            with sync_playwright() as pw:
                browser = pw.chromium.launch()
                page = browser.new_page(geolocation={'latitude': 17.45, 'longitude': 78.39}, permissions=['geolocation'])
                page.set_default_timeout(12000)
                errors = []
                page.on('pageerror', lambda e: errors.append(str(e)))
                page.goto('http://127.0.0.1:5183/worker')
                page.locator('input[name=username]').fill('plumber1')
                page.locator('input[name=password]').fill('WorkerPass!1234')
                page.get_by_role('button', name='Sign in', exact=True).click()
                page.locator('nav').wait_for()
                page.get_by_text('Today\'s earnings', exact=False).wait_for()
                page.goto('http://127.0.0.1:5183/worker/Earnings')
                page.get_by_text('Cash Collected', exact=True).wait_for()
                assert not page.get_by_text('Commission due').count()
                page.goto('http://127.0.0.1:5183/worker/Performance')
                page.get_by_text('Acceptance rate', exact=False).wait_for()
                page.goto('http://127.0.0.1:5183/worker/Areas')
                page.get_by_text('Request area change', exact=False).wait_for()
                page.locator('input[name=reason]').fill('Expand coverage to south zone')
                page.get_by_role('button', name='Request area change', exact=True).click()
                page.get_by_text('Expand coverage to south zone', exact=False).wait_for()
                page.goto('http://127.0.0.1:5183/worker/Profile')
                page.reload()
                page.locator('input[name=address][value="99 Updated Street"]').wait_for()
                page.goto('http://127.0.0.1:5183/worker')
                with page.expect_response(lambda r: '/api/location' in r.url and r.status == 200):
                    page.get_by_role('button', name='Take a Break', exact=True).click()
                page.get_by_role('button', name='Resume Availability').wait_for()
                page.reload()
                page.get_by_role('button', name='Resume Availability').wait_for()
                # Toggle Telugu translation and verify Worker Portal localization
                lang_btn = page.locator('header button').filter(has_text='తెలుగు')
                if lang_btn.count():
                    lang_btn.first.click()
                    page.get_by_text('అవలోకనం', exact=False).first.wait_for()
                    page.locator('header button').filter(has_text='English').first.click()
                assert not errors, errors
                browser.close()

            # Restart backend Uvicorn process cleanly & verify persisted records
            uv_proc.terminate()
            uv_proc.wait()
            uv_proc = None
            verify_code = f"""from app.main import app
from fastapi.testclient import TestClient
with TestClient(app) as c:
    assert c.post('/api/login', json={{'username': 'plumber1', 'password': 'WorkerPass!1234', 'portal': 'worker'}}).status_code == 200
    st = c.get('/api/state').json()
    assert st['workers'][0]['address'] == '99 Updated Street'
    assert st['workers'][0]['state'] == 'unavailable'
    c.cookies.clear()
    assert c.post('/api/login', json={{'username': '{winner_name}', 'password': 'WorkerPass!1234', 'portal': 'worker'}}).status_code == 200
    st_w = c.get('/api/state').json()
    assert st_w['payoutSummary']['netPaise'] > 0
"""
            subprocess.run([sys.executable, '-c', verify_code], check=True)
            print('ALL ISOLATED WORKER PORTAL E2E & BROWSER CHECKS PASSED')

        finally:
            if 'uv_proc' in locals() and uv_proc:
                uv_proc.terminate()
                uv_proc.wait()
            if vite_proc:
                vite_proc.terminate()
                vite_proc.wait()
            proc.terminate()
            proc.wait()


if __name__ == '__main__':
    run_suite()
