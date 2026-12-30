"""Isolated E2E & Chromium tests for Worker Application Editing Before Verification."""
import re
import base64
import io
import os
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request

from PIL import Image
from pymongo import MongoClient
from service_areas import add_area, shape
from playwright.sync_api import sync_playwright


def make_png(color='blue'):
    buf = io.BytesIO()
    Image.new('RGB', (36, 36), color).save(buf, 'PNG')
    raw = buf.getvalue()
    return raw, base64.b64encode(raw).decode()


def test_worker_application_edit_e2e():
    subprocess.run([sys.executable, __file__], check=True)


def main():
    sys.path.insert(0, os.getcwd())
    raw1, b64_1 = make_png('navy')
    raw2, b64_2 = make_png('crimson')
    with tempfile.TemporaryDirectory() as db_dir, tempfile.TemporaryDirectory() as storage_dir:
        proc = subprocess.Popen([
            'mongod', '--dbpath', db_dir, '--port', '27189', '--replSet', 'edittest',
            '--bind_ip', '127.0.0.1', '--logpath', os.path.join(db_dir, 'mongo.log')
        ])
        uv_proc = None
        vite_proc = None
        try:
            mongo = MongoClient('mongodb://127.0.0.1:27189/?directConnection=true', serverSelectionTimeoutMS=10000)
            assert mongo.admin.command('serverStatus')['pid'] == proc.pid
            mongo.admin.command('replSetInitiate', {'_id': 'edittest', 'members': [{'_id': 0, 'host': '127.0.0.1:27189'}]})
            for _ in range(80):
                if mongo.admin.command('hello')['isWritablePrimary']:
                    break
                time.sleep(0.2)

            os.environ.update(
                MONGODB_URI='mongodb://127.0.0.1:27189/?replicaSet=edittest',
                MONGODB_DATABASE='easyfix_test_edit',
                JWT_SECRET=secrets.token_hex(32),
                ADMIN_PASSWORD='AdminEditPass!123',
                ADMIN_PHONE='9000000000',
                REDIS_URL='redis://127.0.0.1:27188',
                EASYFIX_MANUAL_TICK='1',
                EASYFIX_TEST_STORAGE=storage_dir,
            )
            os.environ.pop('EASYFIX_SCHEMA_READY', None)
            for port in (8037, 5189):
                with socket.socket() as s:
                    s.bind(('127.0.0.1', port))

            subprocess.run([sys.executable, '-m', 'app.database.store'], check=True)
            d = mongo.easyfix_test_edit

            from app.main import app
            from fastapi.testclient import TestClient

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

                # Setup localities: Hyderabad (Zone A -> ag_a, Zone B -> ag_b, Zone C -> ag_b, Zone NoAgent -> unassigned) and South City (Zone S -> ag_c)
                login('admin', os.environ['ADMIN_PASSWORD'])
                add_area('Zone A', 'Hyderabad')
                add_area('Zone B', 'Hyderabad')
                add_area('Zone C', 'Hyderabad')
                add_area('Zone NoAgent', 'Hyderabad')
                add_area('Zone S', 'South City')
                post('manage/service', {'name': 'Electrical', 'detail': 'Wiring', 'fee': 199})
                ag_a = post('register', {'username': 'edit_ag_a', 'name': 'Agent A', 'role': 'agent', 'phone': '9700001001', 'area': 'Zone A', 'password': 'AgentPass!1234'})['id']
                ag_b = post('register', {'username': 'edit_ag_b', 'name': 'Agent B', 'role': 'agent', 'phone': '9700001002', 'area': 'Zone B', 'areas': ['Zone C'], 'password': 'AgentPass!1234'})['id']
                ag_c = post('register', {'username': 'edit_ag_c', 'name': 'Agent C', 'role': 'agent', 'phone': '9700001003', 'area': 'Zone S', 'password': 'AgentPass!1234'})['id']
                for uname in ('edit_ag_a', 'edit_ag_b', 'edit_ag_c'):
                    login(uname, 'AgentPass!1234')
                    post('password', {'current': 'AgentPass!1234', 'password': 'AgentPass!9999'})

                # Register worker in Zone A with mandatory documents, profile photo, and live selfie
                client.cookies.clear()
                post('register', {
                    'username': 'edit_worker', 'name': 'Initial Worker', 'role': 'worker',
                    'phone': '9711111001', 'email': 'init@test.local',
                    'password': 'WorkerPass!123', 'confirmPassword': 'WorkerPass!123',
                    'city': 'Hyderabad', 'area': 'Zone A', 'address': '1 Old St', 'experience': '2 years',
                    'service': 'Plumbing', 'panCard': b64_1, 'aadhaarFront': b64_1,
                    'addressProof': b64_1, 'addressProofType': 'Driving Licence',
                    'liveSelfie': b64_1, 'selfieCaptureMode': 'live_camera', 'consentAccepted': True,
                    'document': b64_1, 'profilePhoto': b64_1,
                })
                login('edit_worker', 'WorkerPass!123')
                st1 = state()
                wid = st1['workers'][0]['_id']
                assert st1['workers'][0]['agent'] == ag_a
                assert any(x['kind'] == 'pan' and not x['archived'] for x in st1['workerDocs'])
                assert any(x['kind'] == 'aadhaar_front' and not x['archived'] for x in st1['workerDocs'])
                assert any(x['kind'] == 'selfie' and not x['archived'] for x in st1['workerDocs'])
                assert any(x['kind'] == 'profile' and not x['archived'] for x in st1['workerDocs'])

                # Mandatory document removal rejected cleanly (422)
                post('worker/application', {
                    'name': 'Initial Worker', 'phone': '9711111001', 'area': 'Zone A',
                    'service': 'Plumbing', 'removeDocuments': ['pan']
                }, 422)

                # Same-locality personal info + GPS coordinates + document replacement + profile removal + address proof replacement
                # Changing GPS coordinates alone MUST NOT trigger agent reallocation!
                post('worker/application', {
                    'name': 'Updated Name', 'phone': '9711111002', 'email': 'new@test.local',
                    'city': 'Hyderabad', 'area': 'Zone A', 'address': '99 New Ave', 'experience': '5 years',
                    'service': 'Electrical', 'additionalServices': ['Plumbing'], 'preferredAreas': ['Zone A', 'Zone B'],
                    'lat': 17.4486, 'lng': 78.3908,
                    'panCard': b64_2, 'aadhaarFront': b64_2, 'addressProof': b64_2, 'document': b64_2,
                    'removeDocuments': ['profilePhoto'],
                })
                st2 = state()
                assert st2['workers'][0]['agent'] == ag_a  # Locality unchanged -> retains Agent A even when coords changed!
                assert st2['workers'][0]['name'] == 'Updated Name'
                assert st2['workers'][0]['address'] == '99 New Ave'
                assert st2['workers'][0]['location']['coordinates'] == [78.3908, 17.4486]
                assert d.verification_requests.find_one({'kind': 'application', 'worker': wid})['location']['coordinates'] == [78.3908, 17.4486]
                assert d.worker_locations.find_one({'_id': wid})['location']['coordinates'] == [78.3908, 17.4486]
                assert not d.allocation_history.find_one({'worker': wid, 'method': 'reallocated'})
                assert st2['user']['phone'] == '9711111002'
                assert st2['workers'][0]['requested'] == 'Electrical'
                # Verify previous PAN + removed profile photo are safely archived (preserved) & new primary bytes match raw2
                assert any(x['kind'] == 'pan' and x['archived'] for x in st2['workerDocs'])
                assert any(x['kind'] == 'profile' and x['archived'] for x in st2['workerDocs'])
                assert any(x['kind'] == 'address' and not x['archived'] for x in st2['workerDocs'])
                assert base64.b64decode(client.get(f'/api/document/{wid}').json()) == raw2
                assert d.verification_requests.count_documents({'kind': 'application', 'worker': wid}) == 1

                # Locality change to Zone B (Agent A not authorized -> automatically reallocated to Agent B!)
                post('worker/application', {
                    'name': 'Updated Name', 'phone': '9711111002', 'email': 'new@test.local',
                    'city': 'Hyderabad', 'area': 'Zone B', 'address': '99 New Ave', 'experience': '5 years',
                    'service': 'Electrical', 'additionalServices': ['Plumbing'], 'preferredAreas': ['Zone B'],
                })
                st3 = state()
                assert st3['workers'][0]['agent'] == ag_b
                assert st3['application']['locality'] == 'Zone B'
                assert d.verification_requests.count_documents({'kind': 'application', 'agent': ag_a, 'closed': {'$ne': True}}) == 0
                assert d.verification_requests.count_documents({'kind': 'application', 'agent': ag_b, 'closed': {'$ne': True}}) == 1

                # Agent A access is now revoked (403)
                login('edit_ag_a', 'AgentPass!9999')
                assert client.get(f'/api/document/{wid}').status_code == 403
                assert not state()['workers']

                # Locality change to Zone C (Agent B ALSO authorized -> Agent B retained!)
                login('edit_worker', 'WorkerPass!123')
                post('worker/application', {
                    'name': 'Updated Name', 'phone': '9711111002', 'email': 'new@test.local',
                    'city': 'Hyderabad', 'area': 'Zone C', 'address': '99 New Ave', 'experience': '5 years',
                    'service': 'Electrical', 'lat': 17.4511, 'lng': 78.3812,
                })
                assert state()['workers'][0]['agent'] == ag_b
                assert state()['workers'][0]['location']['coordinates'] == [78.3812, 17.4511]

                # Locality change to Zone NoAgent (no eligible agent) -> Awaiting Agent Allocation & previous workload drops to 0
                post('worker/application', {
                    'name': 'Updated Name', 'phone': '9711111002', 'email': 'new@test.local',
                    'city': 'Hyderabad', 'area': 'Zone NoAgent', 'address': '45 Waiting Rd', 'experience': '5 years',
                    'service': 'Electrical', 'lat': 17.46, 'lng': 78.40,
                })
                st_un = state()
                assert st_un['workers'][0]['agent'] is None
                assert st_un['application']['status'] == 'Awaiting Agent Allocation'
                assert st_un['application']['locality'] == 'Zone NoAgent'
                assert d.verification_requests.count_documents({'kind': 'application', 'agent': ag_b, 'closed': {'$ne': True}}) == 0

                # City + Locality change to South City / Zone S -> allocated to Agent C
                post('worker/application', {
                    'name': 'Updated Name', 'phone': '9711111002', 'email': 'new@test.local',
                    'city': 'South City', 'area': 'Zone S', 'address': '12 South Blvd', 'experience': '5 years',
                    'service': 'Electrical', 'lat': 16.3067, 'lng': 80.4365,
                })
                st_sc = state()
                assert st_sc['workers'][0]['city'] == 'South City'
                assert st_sc['workers'][0]['area'] == 'Zone S'
                assert st_sc['workers'][0]['agent'] == ag_c
                assert d.verification_requests.count_documents({'kind': 'application', 'agent': ag_c, 'closed': {'$ne': True}}) == 1

                # Move back to Zone C (Agent B) before verification begins
                post('worker/application', {
                    'name': 'Updated Name', 'phone': '9711111002', 'email': 'new@test.local',
                    'city': 'Hyderabad', 'area': 'Zone C', 'address': '99 New Ave', 'experience': '5 years',
                    'service': 'Electrical', 'lat': 17.4511, 'lng': 78.3812,
                })
                assert state()['workers'][0]['agent'] == ag_b

                # Agent B verifies all documents individually & marks Documents verified -> silent editing (including /api/profile address/city) is blocked (409); worker must Request Correction!
                login('edit_ag_b', 'AgentPass!9999')
                for doc_item in [x for x in state()['workerDocsByWorker'][wid] if not x['archived']]:
                    post(f"verify/{wid}/document/{doc_item['_id']}", {'status': 'Verified', 'remarks': 'OK'})
                post(f'verify/{wid}', {'action': 'Documents verified', 'text': 'Docs look good'})
                login('edit_worker', 'WorkerPass!123')
                post('worker/application', {
                    'name': 'Sneaky Change', 'phone': '9711111002', 'area': 'Zone C', 'service': 'Electrical'
                }, 409)
                post('profile', {'address': 'Sneaky Profile Address', 'city': 'South City'}, 409)
                post('worker/request-correction', {'reason': 'Need to fix residential door number'})

                # Agent B issues Correction -> Worker can edit & resubmit returning to Agent B!
                login('edit_ag_b', 'AgentPass!9999')
                post(f'verify/{wid}', {'action': 'Correction', 'text': 'Fix door number'})
                login('edit_worker', 'WorkerPass!123')
                post('worker/application', {
                    'name': 'Corrected Name', 'phone': '9711111002', 'area': 'Zone C',
                    'address': '101 Fixed Door Ave', 'experience': '5 years', 'service': 'Electrical', 'resubmit': True,
                })
                st_res = state()
                assert st_res['workers'][0]['agent'] == ag_b
                assert st_res['application']['status'] == 'Resubmitted'

            # Real Chromium Playwright test of Edit Application UI (prepopulated, save, lock, reload, restart)
            os.environ['EASYFIX_API'] = 'http://127.0.0.1:8037'
            uv_proc = subprocess.Popen([sys.executable, '-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8037', '--log-level', 'warning'])
            vite_proc = subprocess.Popen(['node', 'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5189', '--strictPort', '--bypass-lock'], cwd='../client')

            for port in (8037, 5189):
                for _ in range(40):
                    assert uv_proc.poll() is None and vite_proc.poll() is None
                    try:
                        with urllib.request.urlopen(f'http://127.0.0.1:{port}/api/catalog', timeout=2) as r:
                            if r.status == 200:
                                break
                    except OSError:
                        time.sleep(0.25)
                else:
                    raise RuntimeError(f'Port {port} not ready')

            with tempfile.NamedTemporaryFile(suffix='.png', delete=False) as tf:
                tf.write(raw1)
                img_path = tf.name

            try:
                with sync_playwright() as pw:
                    browser = pw.chromium.launch()
                    errors = []
                    wp = browser.new_page()
                    wp.set_default_timeout(12000)
                    wp.on('pageerror', lambda e: errors.append(str(e)))
                    wp.goto('http://127.0.0.1:5189/worker')
                    wp.locator('[name="username"]').fill('edit_worker')
                    wp.locator('[name="password"]').fill('WorkerPass!123')
                    wp.get_by_role('button', name='Sign in', exact=True).click()
                    wp.locator('nav').wait_for()

                    # Open Edit Application form and verify prepopulated values (including city, address, coords)
                    wp.get_by_role('button', name='Edit Application', exact=True).click()
                    wp.get_by_text('Edit Worker Application', exact=True).wait_for()
                    assert wp.locator('input[value="Corrected Name"]').count() >= 1
                    assert wp.locator('select[aria-label="Edit City"]').input_value() == 'Hyderabad'
                    assert wp.locator('select[aria-label="Edit Locality"]').input_value() == 'Zone C'
                    assert wp.locator('input[aria-label="Residential address"]').input_value() == '101 Fixed Door Ave'

                    # First test cross-city cascading dropdown: South City -> Zone S + address + coords -> Agent C!
                    wp.locator('select[aria-label="Edit City"]').select_option('South City')
                    assert wp.locator('select[aria-label="Edit Locality"]').input_value() == 'Zone S'
                    wp.locator('input[aria-label="Residential address"]').fill('88 Marina Road')
                    wp.locator('input[aria-label="Latitude"]').fill('16.3067')
                    wp.locator('input[aria-label="Longitude"]').fill('80.4365')
                    with wp.expect_response(lambda r: '/api/worker/application' in r.url):
                        wp.get_by_role('button', name='Save Changes', exact=True).click()
                    wp.get_by_text('Application changes saved and synced.', exact=False).wait_for()
                    wp.locator('dl > div', has_text='LocalityZone S (South City)').first.wait_for()
                    wp.locator('dl > div', has_text='Assigned agentAgent C').first.wait_for()
                    wp.locator('dl > div', has_text='Coordinates16.3067, 80.4365').first.wait_for()

                    # Reload AND re-login to confirm old location never reappears
                    wp.reload()
                    wp.locator('dl > div', has_text='LocalityZone S (South City)').first.wait_for()
                    wp.get_by_role('button', name='Sign out', exact=True).click()
                    wp.locator('[name="username"]').fill('edit_worker')
                    wp.locator('[name="password"]').fill('WorkerPass!123')
                    wp.get_by_role('button', name='Sign in', exact=True).click()
                    wp.locator('nav').wait_for()
                    wp.locator('dl > div', has_text='LocalityZone S (South City)').first.wait_for()

                    # Switch back to Hyderabad / Zone A and replace PAN Card -> reallocates to Agent A!
                    wp.get_by_role('button', name='Edit Application', exact=True).click()
                    wp.locator('input[aria-label="Replace PAN Card"]').set_input_files(img_path)
                    wp.locator('select[aria-label="Edit City"]').select_option('Hyderabad')
                    wp.locator('select[aria-label="Edit Locality"]').select_option('Zone A')
                    wp.locator('input[aria-label="Residential address"]').fill('55 Zone A Main')
                    wp.locator('input[aria-label="Latitude"]').fill('17.4486')
                    wp.locator('input[aria-label="Longitude"]').fill('78.3908')
                    with wp.expect_response(lambda r: '/api/worker/application' in r.url):
                        wp.get_by_role('button', name='Save Changes', exact=True).click()
                    wp.get_by_text('Application changes saved and synced.', exact=False).wait_for()
                    wp.locator('dl > div', has_text='LocalityZone A (Hyderabad)').first.wait_for()
                    wp.locator('dl > div', has_text='Assigned agentAgent A').first.wait_for()
                    wp.reload()
                    wp.locator('dl > div', has_text='LocalityZone A (Hyderabad)').first.wait_for()
                    wp.locator('dl > div', has_text='Address55 Zone A Main').first.wait_for()

                    # Agent A sees worker immediately in Agent Dashboard & Admin sees in Worker Allocations
                    gp = browser.new_page()
                    gp.set_default_timeout(12000)
                    gp.on('pageerror', lambda e: errors.append(str(e)))
                    gp.goto('http://127.0.0.1:5189/agent')
                    gp.locator('[name="username"]').fill('edit_ag_a')
                    gp.locator('[name="password"]').fill('AgentPass!9999')
                    gp.get_by_role('button', name='Sign in', exact=True).click()
                    gp.locator('nav').wait_for()
                    gp.get_by_text('Corrected Name', exact=False).first.wait_for()
                    gp.locator('.ef-card.ef-row-click', has_text='Corrected Name').first.click()
                    gp.get_by_role('dialog').get_by_role('tab', name='Verification', exact=True).click()

                    # Agent A verifies all documents individually then marks Documents verified -> Worker Portal hides Edit Application & shows Request correction
                    gp.get_by_role('button', name=re.compile('^Check Document')).first.wait_for()  # the record loads after the tab opens
                    while gp.get_by_role('button', name=re.compile('^Check Document')).count() > 0:
                        gp.get_by_role('button', name=re.compile('^Check Document')).first.click()
                        with gp.expect_response(lambda r: '/document/' in r.url and r.request.method == 'POST' and r.status == 200):
                            gp.get_by_role('button', name='Verify', exact=True).click()
                        gp.wait_for_timeout(400)
                    wp.reload()
                    assert wp.get_by_role('button', name='Edit Application', exact=True).count() == 0
                    wp.get_by_role('button', name='Request correction', exact=True).click()
                    wp.locator('input[name="reason"]').fill('Need to add another certificate')
                    wp.get_by_role('button', name='Submit correction request', exact=True).click()
                    wp.get_by_text('Correction request sent to your assigned agent.', exact=False).wait_for()

                    assert not errors, errors
                    browser.close()
            finally:
                os.unlink(img_path)

            uv_proc.terminate()
            uv_proc.wait()
            uv_proc = None
            verify_restart = (
                "from app.main import app; from fastapi.testclient import TestClient\n"
                "with TestClient(app) as c:\n"
                "  assert c.post('/api/login', json={'username':'edit_worker','password':'WorkerPass!123','portal':'worker'}).status_code == 200\n"
                "  st = c.get('/api/state').json()\n"
                "  assert st['workers'][0]['area'] == 'Zone A' and st['workers'][0]['city'] == 'Hyderabad' and st['workers'][0]['address'] == '55 Zone A Main' and st['workers'][0]['name'] == 'Corrected Name'\n"
                "  assert st['workers'][0]['location']['coordinates'] == [78.3908, 17.4486]\n"
            )
            subprocess.run([sys.executable, '-c', verify_restart], check=True)
            print('ALL WORKER APPLICATION EDITING E2E CHECKS PASSED')
        finally:
            if uv_proc:
                uv_proc.terminate()
                uv_proc.wait()
            if vite_proc:
                vite_proc.terminate()
                vite_proc.wait()
            proc.terminate()
            proc.wait()


if __name__ == '__main__':
    main()
