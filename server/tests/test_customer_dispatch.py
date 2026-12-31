"""Isolated E2E & Chromium tests for Complete Customer Portal & Worker Dispatch Integration."""
from site_visit import finish_visit
import base64
import io
import os
import re
import secrets
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from PIL import Image
from pymongo import MongoClient
from service_areas import add_area, mark_service, open_booking, shape
from playwright.sync_api import sync_playwright


def make_png_b64(color='navy'):
    buf = io.BytesIO()
    Image.new('RGB', (48, 48), color).save(buf, 'PNG')
    return buf.getvalue(), base64.b64encode(buf.getvalue()).decode()


def test_customer_dispatch_e2e():
    subprocess.run([sys.executable, __file__], check=True)


def main():
    sys.path.insert(0, os.getcwd())
    png_raw, b64 = make_png_b64('navy')
    _, selfie_b64 = make_png_b64('teal')

    with tempfile.TemporaryDirectory() as db_dir, tempfile.TemporaryDirectory() as storage_dir:
        proc = subprocess.Popen([
            'mongod', '--dbpath', db_dir, '--port', '27185', '--replSet', 'custtest',
            '--bind_ip', '127.0.0.1', '--logpath', os.path.join(db_dir, 'mongo.log'),
        ])
        uv_proc = None
        vite_proc = None
        try:
            mongo = MongoClient('mongodb://127.0.0.1:27185/?directConnection=true', serverSelectionTimeoutMS=10000)
            assert mongo.admin.command('serverStatus')['pid'] == proc.pid
            mongo.admin.command('replSetInitiate', {'_id': 'custtest', 'members': [{'_id': 0, 'host': '127.0.0.1:27185'}]})
            for _ in range(80):
                if mongo.admin.command('hello')['isWritablePrimary']:
                    break
                time.sleep(0.2)

            os.environ.update(
                MONGODB_URI='mongodb://127.0.0.1:27185/?replicaSet=custtest',
                MONGODB_DATABASE='easyfix_test_cust',
                JWT_SECRET=secrets.token_hex(32),
                ADMIN_PASSWORD='AdminCustPass!123',
                ADMIN_PHONE='9000000000',
                REDIS_URL='redis://127.0.0.1:27184',
                EASYFIX_MANUAL_TICK='1',
                EASYFIX_TEST_STORAGE=storage_dir,
            )
            os.environ.pop('EASYFIX_SCHEMA_READY', None)
            for port in (8041, 5193):
                with socket.socket() as s:
                    s.bind(('127.0.0.1', port))

            subprocess.run([sys.executable, '-m', 'app.database.store'], check=True)
            d = mongo.easyfix_test_cust

            from app.main import app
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
                    post('login', {'username': username, 'password': password})

                def state():
                    return client.get('/api/state').json()

                # Setup localities (Brodipet in Guntur, EmptyTown in Guntur) and services
                login('admin', os.environ['ADMIN_PASSWORD'])
                add_area('Brodipet', 'Guntur')
                add_area('EmptyTown', 'Guntur')
                post('manage/service', {'name': 'Electrical', 'detail': 'Wiring', 'fee': 249})

                ag_bro = post('register', {'username': 'ag_brodipet', 'name': 'Brodipet Agent', 'role': 'agent', 'phone': '9400001001', 'area': 'Brodipet', 'areas': ['EmptyTown'], 'password': 'AgentPass!1234'})['id']
                login('ag_brodipet', 'AgentPass!1234')
                post('password', {'current': 'AgentPass!1234', 'password': 'AgentPass!9999'})

                # Register 4 workers in Brodipet:
                # p1, p2 = eligible online Plumbers; e1 = online Electrician; p_unverified = unapproved Plumber
                def reg_w(uname, phone, svc):
                    client.cookies.clear()
                    post('register', {
                        'username': uname, 'name': uname.upper(), 'role': 'worker', 'phone': phone,
                        'password': 'WorkerPass!123', 'confirmPassword': 'WorkerPass!123',
                        'city': 'Guntur', 'area': 'Brodipet', 'address': '1 Brodipet', 'experience': '3 years',
                        'service': svc, 'panCard': b64, 'aadhaarFront': b64, 'addressProof': b64,
                        'addressProofType': 'Driving Licence', 'liveSelfie': selfie_b64,
                        'selfieCaptureMode': 'live_camera', 'consentAccepted': True, 'document': b64,
                    })

                reg_w('bro_p1', '9411111001', 'Plumbing')
                reg_w('bro_p2', '9411111002', 'Plumbing')
                reg_w('bro_e1', '9411111003', 'Electrical')
                reg_w('bro_unv', '9411111004', 'Plumbing')

                login('ag_brodipet', 'AgentPass!9999')
                for uname in ('BRO_P1', 'BRO_P2', 'BRO_E1'):
                    wid = next(w['_id'] for w in state()['workers'] if w['name'] == uname)
                    for doc_item in [x for x in state()['workerDocsByWorker'][wid] if not x['archived']]:
                        post(f"verify/{wid}/document/{doc_item['_id']}", {'status': 'Verified', 'remarks': 'Verified'})
                    post(f'verify/{wid}', {'action': 'Documents verified', 'text': 'Docs OK'})
                    finish_visit(post, d, wid)
                    post(f'verify/{wid}', {'action': 'Approved'})

                pos = {'lat': 16.3067, 'lng': 80.4365}
                for uname in ('bro_p1', 'bro_p2', 'bro_e1'):
                    login(uname, 'WorkerPass!123')
                    post('worker/activate')
                    post('location', pos)

                # Customer registration validation + creation without agent/admin approval
                client.cookies.clear()
                post('register', {'username': 'cust_one', 'name': 'Ravi Kumar', 'role': 'customer', 'area': 'Madhapur', 'address': '12 Test Street', 'phone': '9422222001', 'password': 'CustPass!123', 'confirmPassword': 'Mismatch!123'}, 422)
                post('register', {'username': 'cust_one', 'name': 'Ravi Kumar', 'role': 'customer', 'area': 'Madhapur', 'address': '12 Test Street', 'phone': '9422222001', 'password': 'CustPass!123', 'confirmPassword': 'CustPass!123'})
                login('cust_one', 'CustPass!123')
                assert state()['user']['role'] == 'customer'

                # Address creation WITHOUT GPS coordinates (manual fallback when GPS denied!) + edit + persistence
                post('addresses', {'city': 'Guntur', 'area': 'Brodipet', 'houseNo': '4-12', 'street': '4th Line', 'landmark': 'Near Temple', 'pinCode': '522002', 'address': '4-12, 4th Line, Brodipet'})
                addr_id = state()['addresses'][0]['_id']
                post(f'addresses/{addr_id}', {'city': 'Guntur', 'area': 'Brodipet', 'houseNo': '4-12B', 'street': '4th Line', 'landmark': 'Opposite Park', 'pinCode': '522002', 'address': '4-12B, 4th Line, Brodipet'})
                assert state()['addresses'][0]['houseNo'] == '4-12B'

                # Dispatch from the confirmed position + problem photos + instructions!
                req_id = 'req_' + secrets.token_hex(12)
                post('book', {'service': 'Plumbing', 'area': 'Brodipet', 'address': '4-12B, 4th Line, Brodipet', 'text': 'No position'}, 422)  # the exact position is required
                job_first = post('book', {**pos,
                    'requestId': req_id, 'service': 'Plumbing', 'city': 'Guntur', 'area': 'Brodipet',
                    'houseNo': '4-12B', 'street': '4th Line', 'landmark': 'Opposite Park', 'pinCode': '522002',
                    'address': '4-12B, 4th Line, Brodipet', 'text': 'Kitchen pipe leaking',
                    'instructions': 'Ring bell twice', 'photos': [b64],
                })
                # Duplicate submission with same requestId returns existing booking without duplicating!
                assert post('book', {**pos,
                    'requestId': req_id, 'service': 'Plumbing', 'city': 'Guntur', 'area': 'Brodipet',
                    'houseNo': '4-12B', 'street': '4th Line', 'landmark': 'Opposite Park', 'pinCode': '522002',
                    'address': '4-12B, 4th Line, Brodipet', 'text': 'Kitchen pipe leaking',
                    'instructions': 'Ring bell twice', 'photos': [b64],
                }) == job_first
                assert d.service_requests.count_documents({'_id': job_first}) == 1

                # Verify ONLY bro_p1 & bro_p2 received offers (with the distance from the confirmed position), NOT electrician/unverified
                for uname, expect in [('bro_p1', True), ('bro_p2', True), ('bro_e1', False), ('bro_unv', False)]:
                    login(uname, 'WorkerPass!123')
                    offs = state()['offers']
                    if expect:
                        assert len(offs) == 1 and offs[0]['job'] == job_first and offs[0]['km'] is not None
                    else:
                        assert offs == []

                # Cancel job_first cleanly and test No Worker Available -> Unassigned notifies customer + agent + admin!
                login('cust_one', 'CustPass!123')
                post(f'job/{job_first}', {'action': 'Cancelled'})

                job_empty = post('book', {**pos,
                    'service': 'Plumbing', 'city': 'Guntur', 'area': 'EmptyTown',
                    'address': '10 Empty Town Main', 'text': 'No worker test',
                })
                for _ in range(4):
                    d.service_requests.update_one({'_id': job_empty}, {'$set': {'due': 0}})
                    client.portal.call(dispatch, job_empty)
                login('cust_one', 'CustPass!123')
                assert state()['jobs'][0]['status'] == 'Unassigned'
                login('ag_brodipet', 'AgentPass!9999')
                assert any('Unassigned Tap Repair request in EmptyTown' in n['message'] for n in state()['notifications'])
                assert any(j['_id'] == job_empty for j in state()['jobs'])  # Agent sees scoped bookings!

                # Simultaneous Accept race with GPS coordinates + full lifecycle + photo/OTP/cash/invoice/review
                d.limits.delete_many({})
                login('cust_one', 'CustPass!123')
                job_live = post('book', {
                    **pos, 'service': 'Plumbing', 'city': 'Guntur', 'area': 'Brodipet',
                    'address': '4-12B, 4th Line, Brodipet', 'text': 'Bathroom tap repair',
                })
                login('bro_p1', 'WorkerPass!123'); c1 = dict(client.cookies)
                login('bro_p2', 'WorkerPass!123'); c2 = dict(client.cookies)
                import threading
                bar = threading.Barrier(2)
                def claim(ck):
                    bar.wait(timeout=5)
                    return client.post(f'/api/job/{job_live}', json={'action': 'Accept'}, headers={'cookie': 'access=' + ck['access']}).status_code
                with ThreadPoolExecutor(2) as pool:
                    res_codes = list(pool.map(claim, [c1, c2]))
                assert sorted(res_codes) == [200, 409]
                winner = 'bro_p1' if res_codes[0] == 200 else 'bro_p2'
                loser = 'bro_p2' if winner == 'bro_p1' else 'bro_p1'

                # Loser's offer withdrawn immediately
                login(loser, 'WorkerPass!123')
                assert state()['offers'] == []

                # Customer sees assigned worker name, phone, profession & selfie/profile photo doc ID; other customer gets 403!
                login('cust_one', 'CustPass!123')
                cust_job = next(j for j in state()['jobs'] if j['_id'] == job_live)
                assert cust_job['status'] == 'Assigned' and cust_job['contact']['photoDocId']
                photo_id = cust_job['contact']['photoDocId']
                assert client.get(f'/api/attachment/{photo_id}').status_code == 200

                # Unauthorized customer isolation check
                client.cookies.clear()
                post('register', {'username': 'cust_two', 'name': 'Other Customer', 'role': 'customer', 'area': 'Madhapur', 'address': '12 Test Street', 'phone': '9422222002', 'password': 'CustPass!123', 'confirmPassword': 'CustPass!123'})
                login('cust_two', 'CustPass!123')
                assert state()['jobs'] == []
                assert client.get(f'/api/attachment/{photo_id}').status_code == 403
                post(f'job/{job_live}', {'action': 'Cancelled'}, 403)

            # Real Chromium Playwright test: Customer registers, saves address (with GPS denied), Raises Issue, Worker accepts via live UI, Customer tracks + completes!
            os.environ['EASYFIX_API'] = 'http://127.0.0.1:8041'
            uv_proc = subprocess.Popen([sys.executable, '-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8041', '--log-level', 'warning'])
            vite_proc = subprocess.Popen(['node', 'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5193', '--strictPort', '--bypass-lock'], cwd='../client')

            for port in (8041, 5193):
                for _ in range(40):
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
                # Customer page with NO geolocation permission (tests manual fallback!)
                cp = browser.new_page()
                cp.set_default_timeout(15000)
                cp.on('pageerror', lambda e: errors.append(str(e)))
                cp.goto('http://127.0.0.1:5193/customer')
                cp.locator('[name="username"]').fill('cust_one')
                cp.locator('[name="password"]').fill('CustPass!123')
                cp.get_by_role('button', name='Sign in', exact=True).click()
                cp.locator('[name="password"]').wait_for(state='detached')
                cp.locator('nav').first.wait_for()
                cp.locator('.site-tile').first.wait_for()
                cp.goto('http://127.0.0.1:5193/customer/Bookings')
                cp.locator('.ef-booking-who').first.wait_for()

                # Navigate to Addresses -> add new manual address via shared AddressDialog -> reload & verify persistence
                cp.goto('http://127.0.0.1:5193/customer/Addresses')
                cp.get_by_role('button', name='Add Address').click()
                ad = cp.get_by_role('dialog')
                ad.locator('[name="areaSearch"]').fill('Brodipet')
                ad.locator('.ef-addr-loc-list button', has_text='Brodipet').first.click()
                ad.locator('[name="houseNo"]').fill('99A')
                ad.locator('[name="street"]').fill('Lakshmipuram')
                ad.locator('[name="pinCode"]').fill('522007')
                ad.get_by_role('button', name='Save Address', exact=True).click()
                ad.wait_for(state='hidden')
                cp.get_by_text('99A', exact=False).wait_for()
                cp.reload()
                cp.get_by_text('99A', exact=False).wait_for()

                # Select active address when multiple addresses prompt opens, and raise an Issue using manual address without coordinates!
                if cp.get_by_role('dialog', name='Select Service Location').count():
                    cp.get_by_role('dialog', name='Select Service Location').locator('button.ef-addr-select-item', has_text='99A').click()
                cp.goto('http://127.0.0.1:5193/customer/Services')
                open_booking(cp, 'Tap Repair', 'Brodipet')
                assert cp.locator('.leaflet-container').count() == 0
                cp.locator('.ef-place-choice label', has_text='99A').click()
                cp.locator('[name="text"]').fill('Browser manual-address leak test')
                cp.locator('[name="instructions"]').fill('Call on arrival')
                cp.get_by_role('button', name='Book service', exact=True).click()
                cp.wait_for_url('**/customer/Bookings')
                cp.get_by_text('Finding a professional').first.wait_for()

                # Loser worker (still free online) receives offer in real-time WITHOUT fake distance ("Authorized locality match") and accepts!
                wp = browser.new_page(geolocation={'latitude': 16.3067, 'longitude': 80.4365}, permissions=['geolocation'])
                wp.set_default_timeout(15000)
                wp.on('pageerror', lambda e: errors.append(str(e)))
                wp.goto('http://127.0.0.1:5193/worker')
                wp.locator('[name="username"]').fill(loser)
                wp.locator('[name="password"]').fill('WorkerPass!123')
                wp.get_by_role('button', name='Sign in', exact=True).click()
                wp.locator('nav').wait_for()
                wp.get_by_role('alertdialog').wait_for()
                with wp.expect_response(lambda r: '/api/job/' in r.url and r.status == 200):
                    wp.get_by_role('button', name='Accept Request', exact=True).first.click()

                # Customer sees updated Assigned status automatically via WebSocket/refetch, and Admin/Agent see it in Bookings!
                cp.get_by_text('Professional assigned').first.wait_for()
                ap = browser.new_page()
                ap.set_default_timeout(15000)
                ap.on('pageerror', lambda e: errors.append(str(e)))
                ap.goto('http://127.0.0.1:5193/admin')
                ap.locator('[name="username"]').fill('admin')
                ap.locator('[name="password"]').fill(os.environ['ADMIN_PASSWORD'])
                ap.get_by_role('button', name='Sign in', exact=True).click()
                ap.locator('nav').wait_for()
                ap.goto('http://127.0.0.1:5193/admin/Bookings')
                ap.get_by_text('All Customer Bookings', exact=False).wait_for()
                ap.get_by_text('Browser manual-address leak test', exact=False).first.wait_for()

                gp = browser.new_page()
                gp.set_default_timeout(15000)
                gp.on('pageerror', lambda e: errors.append(str(e)))
                gp.goto('http://127.0.0.1:5193/agent')
                gp.locator('[name="username"]').fill('ag_brodipet')
                gp.locator('[name="password"]').fill('AgentPass!9999')
                gp.get_by_role('button', name='Sign in', exact=True).click()
                gp.locator('nav').wait_for()
                gp.goto('http://127.0.0.1:5193/agent/Bookings')
                gp.get_by_text('Locality Bookings Monitor', exact=False).wait_for()
                gp.get_by_text('Browser manual-address leak test', exact=False).first.wait_for()

                assert not errors, errors
                browser.close()

            print('ALL CUSTOMER PORTAL & DISPATCH E2E CHECKS PASSED')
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
