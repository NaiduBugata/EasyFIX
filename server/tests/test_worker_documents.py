"""Isolated E2E & Chromium tests for Worker Registration Document Requirements & Live Selfie."""
from site_visit import finish_visit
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
from service_areas import add_area, choose_area, confirm_place, forward, register_worker, shape
from playwright.sync_api import sync_playwright


def make_image(color='navy', fmt='PNG'):
    buf = io.BytesIO()
    Image.new('RGB', (48, 48), color).save(buf, fmt)
    raw = buf.getvalue()
    return raw, base64.b64encode(raw).decode()


def make_pdf(title='EasyFIX Sample PDF'):
    raw = (
        f"%PDF-1.4\n1 0 obj<< /Type /Catalog /Pages 2 0 R >>endobj\n"
        f"2 0 obj<< /Type /Pages /Kids [] /Count 0 >>endobj\n"
        f"% {title}\n%%EOF\n"
    ).encode('ascii')
    return raw, base64.b64encode(raw).decode()


def test_worker_documents_e2e():
    subprocess.run([sys.executable, __file__], check=True)


def main():
    sys.path.insert(0, os.getcwd())
    png_raw, png_b64 = make_image('teal', 'PNG')
    jpg_raw, jpg_b64 = make_image('crimson', 'JPEG')
    pdf_raw, pdf_b64 = make_pdf('PAN Card Document')

    with tempfile.TemporaryDirectory() as db_dir, tempfile.TemporaryDirectory() as storage_dir:
        proc = subprocess.Popen([
            'mongod', '--dbpath', db_dir, '--port', '27187', '--replSet', 'doctest',
            '--bind_ip', '127.0.0.1', '--logpath', os.path.join(db_dir, 'mongo.log'),
        ])
        uv_proc = None
        vite_proc = None
        try:
            mongo = MongoClient('mongodb://127.0.0.1:27187/?directConnection=true', serverSelectionTimeoutMS=10000)
            assert mongo.admin.command('serverStatus')['pid'] == proc.pid
            mongo.admin.command('replSetInitiate', {'_id': 'doctest', 'members': [{'_id': 0, 'host': '127.0.0.1:27187'}]})
            for _ in range(80):
                if mongo.admin.command('hello')['isWritablePrimary']:
                    break
                time.sleep(0.2)

            os.environ.update(
                MONGODB_URI='mongodb://127.0.0.1:27187/?replicaSet=doctest',
                MONGODB_DATABASE='easyfix_test_docs',
                JWT_SECRET=secrets.token_hex(32),
                ADMIN_PASSWORD='AdminDocsPass!123',
                ADMIN_PHONE='9000000000',
                REDIS_URL='redis://127.0.0.1:27186',
                EASYFIX_MANUAL_TICK='1',
                EASYFIX_TEST_STORAGE=storage_dir,
            )
            os.environ.pop('EASYFIX_SCHEMA_READY', None)
            for port in (8039, 5191):
                with socket.socket() as s:
                    s.bind(('127.0.0.1', port))

            subprocess.run([sys.executable, '-m', 'app.database.store'], check=True)
            d = mongo.easyfix_test_docs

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

                # Setup locality + 2 agents (ag_main on Madhapur, ag_other on Other)
                login('admin', os.environ['ADMIN_PASSWORD'])
                add_area('OtherZone', 'Hyderabad')
                ag_main = post('register', {'username': 'doc_ag1', 'name': 'Doc Agent 1', 'role': 'agent', 'phone': '9600001001', 'area': 'Madhapur', 'password': 'AgentPass!1234'})['id']
                post('register', {'username': 'doc_ag2', 'name': 'Doc Agent 2', 'role': 'agent', 'phone': '9600001002', 'area': 'OtherZone', 'password': 'AgentPass!1234'})
                for uname in ('doc_ag1', 'doc_ag2'):
                    login(uname, 'AgentPass!1234')
                    post('password', {'current': 'AgentPass!1234', 'password': 'AgentPass!9999'})

                # Seed a pre-existing legacy approved worker to confirm existing approved accounts are preserved
                d.users.insert_one({'_id': 'legacy_w', 'created': 1700000000, 'role': 'worker', 'name': 'Legacy Pro', 'phone': '9600009999', 'password': 'x', 'active': True, 'username': 'legacy_w'})
                d.workers.insert_one({'_id': 'legacy_w', 'name': 'Legacy Pro', 'area': 'Madhapur', 'agent': ag_main, 'requested': 'Plumbing', 'skills': ['Plumbing'], 'verified': True, 'activated': True, 'state': 'offline', 'application': 'Approved'})

                # 1. API validation checks for missing mandatory docs / gallery selfie / missing consent
                client.cookies.clear()
                base_reg = {
                    'username': 'doc_api_w', 'name': 'Doc API Worker', 'role': 'worker',
                    'phone': '9611111001', 'email': 'docw@test.local',
                    'password': 'WorkerPass!123', 'confirmPassword': 'WorkerPass!123',
                    'city': 'Hyderabad', 'area': 'Madhapur', 'address': '10 Jubilee Hills', 'experience': '4 years',
                    'service': 'Plumbing',
                    'panCard': pdf_b64, 'aadhaarFront': png_b64, 'aadhaarBack': jpg_b64,
                    'addressProof': png_b64, 'addressProofType': 'Utility Bill',
                    'liveSelfie': png_b64, 'selfieCaptureMode': 'live_camera',
                    'certificates': [pdf_b64, jpg_b64],
                    'panNumber': 'ABCDE1234F', 'aadhaarNumber': '123456784321',
                    'consentAccepted': True,
                }
                # Missing consent
                post('register', {**base_reg, 'consentAccepted': False}, 422)
                # Missing PAN
                post('register', {**base_reg, 'panCard': ''}, 422)
                # Missing Aadhaar Front (when alt not chosen)
                post('register', {**base_reg, 'aadhaarFront': ''}, 422)
                # Missing Address Proof
                post('register', {**base_reg, 'addressProof': ''}, 422)
                # Non-live selfie (gallery upload rejected!)
                post('register', {**base_reg, 'selfieCaptureMode': 'gallery'}, 422)
                # Invalid file format rejected
                post('register', {**base_reg, 'panCard': base64.b64encode(b'not-a-valid-file').decode()}, 422)

                # Valid registration with PDF + PNG + JPEG + masked PAN & Aadhaar + live selfie
                post('register', base_reg)

                # Verify Aadhaar & PAN numbers are stored MASKED and never raw in DB
                w_db = d.workers.find_one({'phone': '9611111001'})
                assert w_db['panMasked'] == 'AB*****34F'
                assert w_db['aadhaarMasked'] == 'XXXX-XXXX-4321'
                assert 'ABCDE1234F' not in str(w_db) and '123456784321' not in str(w_db)
                assert w_db['consent']['accepted'] is True
                # Legacy approved worker still intact!
                assert d.workers.find_one({'_id': 'legacy_w'})['verified'] is True

                # Alternative identity flow (when Aadhaar is not used)
                post('register', {
                    **base_reg, 'username': 'doc_alt_w', 'phone': '9611111002', 'email': 'altw@test.local',
                    'aadhaarFront': '', 'aadhaarBack': '', 'aadhaarNumber': '',
                    'aadhaarAlternative': True, 'altIdentity': jpg_b64, 'altIdentityType': 'Passport',
                })

                # Authorized access check on stored attachments & PDF Content-Type
                login('doc_api_w', 'WorkerPass!123')
                st_w = state()
                wid = st_w['workers'][0]['_id']
                pan_doc = next(x for x in st_w['workerDocs'] if x['kind'] == 'pan')
                att = client.get(f"/api/attachment/{pan_doc['_id']}")
                assert att.status_code == 200 and att.headers['content-type'] == 'application/pdf'
                assert att.content == pdf_raw

                # Unauthorized other agent (doc_ag2) gets 403
                login('doc_ag2', 'AgentPass!9999')
                assert client.get(f"/api/attachment/{pan_doc['_id']}").status_code == 403

                # Assigned Agent (doc_ag1) verifies individual documents & hits final approval gate
                login('doc_ag1', 'AgentPass!9999')
                st_ag = state()
                docs_ag = [x for x in st_ag['workerDocsByWorker'][wid] if not x['archived']]
                assert len(docs_ag) == 7  # pan, aadhaar_front, aadhaar_back, address, selfie, 2 certificates
                # Rejection/correction without reason rejected (422)
                post(f"verify/{wid}/document/{pan_doc['_id']}", {'status': 'Rejected', 'remarks': ''}, 422)
                # Verify all except address proof -> cannot approve yet
                for d_item in docs_ag:
                    if d_item['kind'] != 'address':
                        post(f"verify/{wid}/document/{d_item['_id']}", {'status': 'Verified', 'remarks': 'Clear'})
                post(f"verify/{wid}", {'action': 'Visit', 'text': str(int(time.time()) + 3600)}, 409)  # Documents come before the site visit
                post(f"verify/{wid}", {'action': 'Approved'}, 409)  # Address proof still Pending!
                # Agent requests correction on address proof
                addr_item = next(x for x in docs_ag if x['kind'] == 'address')
                post(f"verify/{wid}/document/{addr_item['_id']}", {'status': 'Correction Required', 'remarks': 'Utility bill edge cut off'})

                # Worker replaces Address Proof & submits correction -> old archived, new verified, final approval succeeds!
                login('doc_api_w', 'WorkerPass!123')
                post('worker/application', {
                    'name': 'Doc API Worker', 'phone': '9611111001', 'email': 'docw@test.local',
                    'city': 'Hyderabad', 'area': 'Madhapur', 'address': '10 Jubilee Hills', 'experience': '4 years',
                    'service': 'Plumbing', 'addressProof': pdf_b64, 'addressProofType': 'Voter ID', 'resubmit': True,
                })
                st_w2 = state()
                assert any(x['kind'] == 'address' and x['archived'] for x in st_w2['workerDocs'])
                new_addr = next(x for x in st_w2['workerDocs'] if x['kind'] == 'address' and not x['archived'])
                assert new_addr['format'] == 'PDF' and new_addr['verificationStatus'] == 'Pending'

                login('doc_ag1', 'AgentPass!9999')
                post(f"verify/{wid}/document/{new_addr['_id']}", {'status': 'Verified', 'remarks': 'Voter ID PDF verified'})
                finish_visit(post, d, wid)
                post(f"verify/{wid}", {'action': 'Approved'})
                assert state()['workers'] == [] or all(x['_id'] != wid or x['verified'] for x in state()['workers'])

            # 2. Real Chromium Playwright test: Camera permission denial + live fake camera capture + registration + agent verification + admin monitoring
            os.environ['EASYFIX_API'] = 'http://127.0.0.1:8039'
            uv_proc = subprocess.Popen([sys.executable, '-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8039', '--log-level', 'warning'])
            vite_proc = subprocess.Popen(['node', 'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5191', '--strictPort', '--bypass-lock'], cwd='../client')

            for port in (8039, 5191):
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

            with tempfile.NamedTemporaryFile(suffix='.png', delete=False) as tf_png, tempfile.NamedTemporaryFile(suffix='.pdf', delete=False) as tf_pdf:
                tf_png.write(png_raw)
                tf_pdf.write(pdf_raw)
                png_path = tf_png.name
                pdf_path = tf_pdf.name

            try:
                with sync_playwright() as pw:
                    # 2a. Test camera permission denial error handling clearly
                    browser_deny = pw.chromium.launch()
                    deny_page = browser_deny.new_page()
                    deny_page.add_init_script("""
                        navigator.mediaDevices.getUserMedia = async () => {
                            const err = new Error('Permission denied');
                            err.name = 'NotAllowedError';
                            throw err;
                        };
                    """)
                    deny_page.goto('http://127.0.0.1:5191/worker')
                    deny_page.get_by_role('button', name='Register as a Worker', exact=True).click()
                    for key, value in dict(name='No Camera', username='no_camera', phone='9622222002', password='WorkerPass!123', confirmPassword='WorkerPass!123').items():
                        deny_page.locator(f'[name={key}]').fill(value)
                    forward(deny_page)
                    deny_page.locator('[name=service]').select_option('Plumbing')
                    forward(deny_page)
                    choose_area(deny_page, 'Madhapur')
                    confirm_place(deny_page, '78 Hitech Rd')
                    forward(deny_page)
                    deny_page.get_by_role('button', name='Capture Live Selfie', exact=True).click()
                    deny_page.get_by_text('Camera permission was denied.', exact=False).wait_for()
                    browser_deny.close()

                    # 2b. Full flow with Chromium fake camera stream
                    browser = pw.chromium.launch(args=[
                        '--use-fake-device-for-media-stream',
                        '--use-fake-ui-for-media-stream',
                    ])
                    errors = []
                    wp = browser.new_page(permissions=['camera'])
                    wp.set_default_timeout(15000)
                    wp.on('pageerror', lambda e: errors.append(str(e)))
                    wp.goto('http://127.0.0.1:5191/worker')
                    wp.get_by_role('button', name='Register as a Worker', exact=True).click()

                    def documents():
                        # Verify gallery upload input does NOT exist inside Live Selfie box!
                        assert wp.locator('[data-testid="live-selfie-box"] input[type="file"]').count() == 0

                        # Upload mandatory documents (including PDF PAN Card!)
                        wp.locator('input[aria-label="PAN Card Upload"]').set_input_files(pdf_path)
                        wp.locator('input[aria-label="PAN Number (optional)"]').fill('ZZZZZ9999Z')
                        wp.locator('input[aria-label="Aadhaar Front Upload"]').set_input_files(png_path)
                        wp.locator('input[aria-label="Aadhaar Back Upload"]').set_input_files(png_path)
                        wp.locator('input[aria-label="Aadhaar Last 4 Digits (optional)"]').fill('8765')
                        wp.locator('select[aria-label="Address Proof Type"]').select_option('Driving Licence')
                        wp.locator('input[aria-label="Address Proof Upload"]').set_input_files(png_path)
                        wp.locator('input[aria-label="Business Licences Upload"]').set_input_files([pdf_path, png_path])

                        # Capture -> Retake -> Capture -> Confirm Live Selfie
                        wp.get_by_role('button', name='Capture Live Selfie', exact=True).click()
                        wp.locator('[role="dialog"][aria-label="Live Selfie Camera"]').wait_for()
                        wp.wait_for_timeout(400)
                        wp.get_by_role('button', name='Capture', exact=True).click()
                        wp.get_by_role('button', name='Retake', exact=True).click()
                        wp.wait_for_timeout(400)
                        wp.get_by_role('button', name='Capture', exact=True).click()
                        wp.get_by_role('button', name='Confirm', exact=True).click()
                        wp.get_by_text('Live selfie captured and confirmed.', exact=False).wait_for()

                    register_worker(wp, 'Madhapur', png_path, 'Browser Doc Worker', 'br_doc_worker', '9622222001', 'WorkerPass!123', address='77 Hitech Rd', experience='6 years', documents=documents)

                    # Sign in as registered worker and check masked IDs & checklist persist across reload
                    wp.locator('[name="username"]').fill('br_doc_worker')
                    wp.locator('[name="password"]').fill('WorkerPass!123')
                    wp.get_by_role('button', name='Sign in', exact=True).click()
                    wp.locator('nav').wait_for()
                    wp.locator('dl > div', has_text='PANZZ*****99Z').first.wait_for()
                    wp.locator('dl > div', has_text='AadhaarXXXX-XXXX-8765').first.wait_for()
                    wp.reload()
                    wp.get_by_text('Document Checklist (0/7 verified):', exact=False).wait_for()

                    # Agent logs in, compares Live Selfie, verifies PAN Card in UI, Admin inspects Worker Allocations
                    gp = browser.new_page()
                    gp.set_default_timeout(15000)
                    gp.on('pageerror', lambda e: errors.append(str(e)))
                    gp.goto('http://127.0.0.1:5191/agent')
                    gp.locator('[name="username"]').fill('doc_ag1')
                    gp.locator('[name="password"]').fill('AgentPass!9999')
                    gp.get_by_role('button', name='Sign in', exact=True).click()
                    gp.locator('nav').wait_for()
                    gp.locator('.ef-card.ef-row-click', has_text='Browser Doc Worker').first.click()
                    window = gp.get_by_role('dialog', name='Worker profile: Browser Doc Worker')
                    window.get_by_role('tab', name='Documents').click()
                    cards = window.locator('.ef-doc')
                    assert cards.count() == 7, cards.count()
                    text = window.inner_text()
                    assert ' bytes' not in text and '/api/' not in text and 'Pending Review' in text
                    # Image viewer: zoom, authorized download, close
                    window.get_by_role('listitem', name='Preview Live Selfie').click()
                    viewer = gp.get_by_role('dialog', name='Live Selfie')
                    image = viewer.locator('.ef-viewer-image')
                    image.wait_for()
                    width = image.bounding_box()['width']
                    viewer.get_by_role('button', name='Zoom in').click()
                    assert abs(image.bounding_box()['width'] - width * 1.25) < 3
                    assert image.get_attribute('src').startswith('blob:')
                    with gp.expect_download() as saved:
                        viewer.get_by_role('button', name='Download').click()
                    assert saved.value.suggested_filename.startswith('Live Selfie.')
                    viewer.locator('.ef-dialog-close').click()
                    image.wait_for(state='detached')
                    # PDF viewer
                    window.get_by_role('tab', name='Identity Documents').click()
                    window.get_by_role('listitem', name='Preview PAN Card').get_by_role('button', name='Preview').click()
                    gp.locator('.ef-viewer-frame').wait_for()
                    gp.get_by_role('dialog', name='PAN Card').get_by_role('button', name='Close').last.click()
                    gp.locator('.ef-viewer-frame').wait_for(state='detached')
                    window.get_by_role('tab', name='Profile Documents').click()
                    window.get_by_text('No files uploaded.').wait_for()
                    # Rejection asks for its reason in the confirmation window
                    window.get_by_role('tab', name='Verification', exact=True).click()
                    row = window.locator('.ef-review-row', has_text='PAN Card')
                    row.get_by_role('button', name='Check Document').click()
                    gp.get_by_role('dialog', name='PAN Card').get_by_role('button', name='Reject', exact=True).click()
                    ask = gp.get_by_role('dialog', name='Reject this document?')
                    assert ask.get_by_role('button', name='Reject', exact=True).is_disabled()
                    ask.locator('textarea').fill('Blurred scan')
                    with gp.expect_response(lambda r: '/document/' in r.url and r.status == 200):
                        ask.get_by_role('button', name='Reject', exact=True).click()
                    ask.wait_for(state='detached')
                    gp.locator('.ef-viewer-frame').wait_for(state='detached')
                    row.get_by_text('Rejected', exact=True).wait_for()
                    row.get_by_text('Reason: Blurred scan').wait_for()
                    row.get_by_role('button', name='Change Decision').click()
                    with gp.expect_response(lambda r: '/document/' in r.url and r.status == 200):
                        gp.get_by_role('dialog', name='Mark this document as verified?').get_by_role('button', name='Verify', exact=True).click()
                    row.get_by_text('Verified', exact=True).first.wait_for()
                    window.get_by_role('tab', name='Activity History').click()
                    events = window.locator('.ef-timeline li').all_inner_texts()
                    assert any('Application submitted' in e for e in events) and any('Documents uploaded' in e for e in events) and any('Blurred scan' in e for e in events), events

                    # Admin views Worker Allocations table & inspects Browser Doc Worker documents
                    ap = browser.new_page()
                    ap.set_default_timeout(15000)
                    ap.on('pageerror', lambda e: errors.append(str(e)))
                    ap.goto('http://127.0.0.1:5191/admin')
                    ap.locator('[name="username"]').fill('admin')
                    ap.locator('[name="password"]').fill(os.environ['ADMIN_PASSWORD'])
                    ap.get_by_role('button', name='Sign in', exact=True).click()
                    ap.locator('nav').wait_for()
                    ap.goto('http://127.0.0.1:5191/admin/Worker%20Allocations')
                    ap.get_by_role('tab', name='Worker Applications').click()
                    ap.locator('.ef-card.ef-row-click', has_text='Browser Doc Worker').first.click()
                    dialog = ap.get_by_role('dialog')
                    dialog.get_by_role('tab', name='Overview').click()
                    dialog.get_by_text('Privacy and verification consent recorded', exact=False).wait_for()
                    dialog.get_by_role('tab', name='Documents').click()
                    assert dialog.locator('.ef-doc').count() >= 1
                    dialog.get_by_role('button', name='Preview', exact=True).first.click()
                    ap.locator('.ef-viewer-image, .ef-viewer-frame').first.wait_for()

                    assert not errors, errors
                    browser.close()
            finally:
                for p in (png_path, pdf_path):
                    if os.path.exists(p):
                        os.unlink(p)

            print('ALL WORKER REGISTRATION DOCUMENT & LIVE SELFIE E2E CHECKS PASSED')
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
