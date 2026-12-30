"""Isolated test of the Agent Skills page: request cards, filters, detail window and decisions."""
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


def test_agent_skills_page():
    subprocess.run([sys.executable, __file__], check=True)


def main():
    sys.path.insert(0, os.getcwd())
    png_raw, png_b64 = make_image('teal', 'PNG')
    jpg_raw, jpg_b64 = make_image('crimson', 'JPEG')
    pdf_raw, pdf_b64 = make_pdf('PAN Card Document')

    with tempfile.TemporaryDirectory() as db_dir, tempfile.TemporaryDirectory() as storage_dir:
        proc = subprocess.Popen([
            'mongod', '--dbpath', db_dir, '--port', '27185', '--replSet', 'skilltest',
            '--bind_ip', '127.0.0.1', '--logpath', os.path.join(db_dir, 'mongo.log'),
        ])
        uv_proc = None
        vite_proc = None
        try:
            mongo = MongoClient('mongodb://127.0.0.1:27185/?directConnection=true', serverSelectionTimeoutMS=10000)
            assert mongo.admin.command('serverStatus')['pid'] == proc.pid
            mongo.admin.command('replSetInitiate', {'_id': 'skilltest', 'members': [{'_id': 0, 'host': '127.0.0.1:27185'}]})
            for _ in range(80):
                if mongo.admin.command('hello')['isWritablePrimary']:
                    break
                time.sleep(0.2)

            os.environ.update(
                MONGODB_URI='mongodb://127.0.0.1:27185/?replicaSet=skilltest',
                MONGODB_DATABASE='easyfix_test_skills',
                JWT_SECRET=secrets.token_hex(32),
                ADMIN_PASSWORD='AdminDocsPass!123',
                ADMIN_PHONE='9000000000',
                REDIS_URL='redis://127.0.0.1:27186',
                EASYFIX_MANUAL_TICK='1',
                EASYFIX_TEST_STORAGE=storage_dir,
            )
            os.environ.pop('EASYFIX_SCHEMA_READY', None)
            for port in (8049, 5199):
                with socket.socket() as s:
                    s.bind(('127.0.0.1', port))

            subprocess.run([sys.executable, '-m', 'app.database.store'], check=True)
            d = mongo.easyfix_test_skills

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

                extra = [x['_id'] for x in client.get('/api/catalog').json()['services'] if x['_id'] != 'Plumbing'][:4]
                people = [('Asha Rao', 'Madhapur'), ('Balu Naik', 'Madhapur'), ('Chitra Devi', 'OtherZone'), ('Dinesh Kumar Venkata Subrahmanyam', 'Madhapur')]
                post_pwd = 'WorkerPass!123'
                ids = {}
                for n, (name, _) in enumerate(people):
                    client.cookies.clear()
                    post('register', {
                        'username': f'skill_w{n}', 'name': name, 'role': 'worker', 'phone': f'961111100{n}', 'email': f'w{n}@test.local',
                        'password': post_pwd, 'confirmPassword': post_pwd, 'city': 'Hyderabad', 'area': 'Madhapur', 'address': '10 Test Street',
                        'experience': '4 years', 'service': 'Plumbing', 'additionalServices': extra[:1] if n else extra[:2],
                        'panCard': pdf_b64, 'aadhaarFront': png_b64, 'aadhaarBack': jpg_b64, 'addressProof': png_b64, 'addressProofType': 'Utility Bill',
                        'liveSelfie': png_b64, 'selfieCaptureMode': 'live_camera', 'certificates': [pdf_b64, jpg_b64] if n == 0 else [],
                        'panNumber': 'ABCDE1234F', 'aadhaarNumber': f'12345678432{n}', 'consentAccepted': True,
                    })
                    ids[name] = d.users.find_one({'username': f'skill_w{n}'})['_id']
                # Balu is an approved worker who asks for another profession from the worker portal.
                d.workers.update_one({'_id': ids['Balu Naik']}, {'$set': {'application': 'Approved', 'verified': True, 'activated': True, 'skills': ['Plumbing']}})
                login('skill_w1', post_pwd)
                post('skills', {'name': extra[2], 'detail': 'Five years with a local contractor'})
                # A decision recorded before reviewer details were stored.
                d.skill_approval_requests.update_one({'worker': ids['Chitra Devi']}, {'$set': {'status': 'Rejected', 'remarks': 'No certificate shown'}})
                login('doc_ag2', 'AgentPass!9999')
                asha = ids['Asha Rao'] + ':' + extra[0]
                post('action/' + asha, {'action': 'Approve'}, 403)
                login('doc_ag1', 'AgentPass!9999')
                post('action/' + asha, {'action': 'Reject'}, 409)
                total = len(state()['skills'])

            os.environ['EASYFIX_API'] = 'http://127.0.0.1:8049'
            uv_proc = subprocess.Popen([sys.executable, '-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', '8049', '--log-level', 'warning'])
            vite_proc = subprocess.Popen(['node', 'node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '5199', '--strictPort', '--bypass-lock'], cwd='../client')
            for port in (8049, 5199):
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

            url = 'http://127.0.0.1:5199'
            shots = os.environ.get('SKILL_SHOTS')
            with sync_playwright() as pw:
                browser = pw.chromium.launch()
                errors = []
                page = browser.new_page(viewport={'width': 1440, 'height': 900})
                page.set_default_timeout(15000)
                page.on('pageerror', lambda e: errors.append(str(e)))

                def shot(name):
                    if shots:
                        page.wait_for_timeout(350)
                        page.screenshot(path=f'{shots}/{name}.png')

                page.goto(url + '/agent')
                page.locator('input[name=username]').fill('doc_ag1')
                page.locator('input[name=password]').fill('AgentPass!9999')
                page.get_by_role('button', name='Sign in', exact=True).click()
                page.locator('nav').first.wait_for()
                page.goto(url + '/agent/Skills')
                cards = page.get_by_role('list', name='Skill requests').get_by_role('listitem')
                cards.first.wait_for()
                assert cards.count() == total == 6, (cards.count(), total)
                assert page.locator('.ef-crumb-root').first.inner_text() == 'Agent workspace'
                assert page.locator('h1 .ef-count').inner_text() == str(total)
                # Cards carry no forms, buttons, dashes or separators.
                assert page.locator('.ef-card-grid button, .ef-card-grid input, .ef-card-grid form').count() == 0
                text = page.locator('.ef-card-grid').inner_text()
                assert '—' not in text and '·' not in text and 'Requested during registration' not in text, text

                # Responsive grid: equal widths, equal heights per row, no overflow.
                for width, per_row in ((1920, None), (1440, 3), (1280, None), (1024, None), (768, 2), (390, 1), (360, 1)):
                    page.set_viewport_size({'width': width, 'height': 900})
                    page.wait_for_timeout(250)
                    m = page.evaluate('''() => {
                        const b = [...document.querySelectorAll('.ef-card-grid > .ef-card')].map(x => x.getBoundingClientRect());
                        const row = b.filter(x => Math.abs(x.top - b[0].top) < 2);
                        const tags = [...document.querySelectorAll('.ef-card-grid > .ef-card')].map(c => { const s = c.querySelector('.ef-status').getBoundingClientRect(), r = c.getBoundingClientRect(); return [Math.round(r.right - s.right), Math.round(s.top - r.top)]; });
                        return { row: row.length, widths: new Set(b.map(x => Math.round(x.width))).size, heights: new Set(row.map(x => Math.round(x.height))).size, w: Math.round(b[0].width), h: Math.round(b[0].height), corner: new Set(tags.map(String)).size, tag: tags[0], over: document.documentElement.scrollWidth - innerWidth };
                    }''')
                    print('GRID', width, m)
                    assert m['widths'] == 1 and m['heights'] == 1 and m['corner'] == 1 and m['over'] <= 0, (width, m)
                    assert per_row is None or m['row'] == per_row, (width, m)
                    shot(f'page-{width}')
                page.set_viewport_size({'width': 1440, 'height': 900})

                # Filters
                bar = page.get_by_role('search').last
                page.get_by_label('Search skill requests').fill('asha')
                assert cards.count() == 2
                page.get_by_role('button', name='Reset filters').click()
                page.get_by_label('Request status').select_option('Rejected')
                assert cards.count() == 1
                shot('one-card')
                page.get_by_label('Requested profession').select_option(extra[2])
                page.get_by_text('No skill requests match these filters').wait_for()
                shot('empty')
                page.get_by_role('button', name='Reset filters').click()
                page.get_by_label('Requested profession').select_option(extra[2])
                assert cards.count() == 1
                page.get_by_role('button', name='Reset filters').click()
                page.get_by_label('Locality', exact=True).select_option('Madhapur')
                assert cards.count() == total
                page.get_by_role('button', name='Reset filters').click()

                # Older decision: only recorded details are shown.
                cards.filter(has_text='Chitra Devi').click()
                window = page.get_by_role('dialog')
                window.get_by_text('No certificate shown').wait_for()
                assert window.get_by_text('Not recorded').count() == 2
                assert window.get_by_role('button', name='Approve').count() == 0 and window.get_by_role('button', name='Reject').count() == 0
                shot('window-old')
                page.keyboard.press('Escape')
                window.wait_for(state='detached')

                # Keyboard opens the right record and focus returns to the card.
                card = cards.filter(has_text='Asha Rao').filter(has_text=extra[0])
                card.focus()
                page.keyboard.press('Enter')
                window.get_by_text('Registration alone is not proof', exact=False).wait_for()
                assert window.locator('.ef-doc').count() == 2
                shot('window-pending')
                window.get_by_role('button', name='Preview', exact=True).last.click()
                page.locator('.ef-viewer-image, .ef-viewer-frame').first.wait_for()
                page.get_by_role('dialog').last.get_by_role('button', name='Close').last.click()
                page.locator('.ef-viewer-image, .ef-viewer-frame').first.wait_for(state='detached')
                foot = [round(b.bounding_box()['height']) for b in window.locator('.ef-dialog-foot button').all()]
                assert len(foot) == 3 and len(set(foot)) == 1, foot
                if shots:
                    for width in (1024, 768, 360):
                        page.set_viewport_size({'width': width, 'height': 800})
                        shot(f'window-{width}')
                    page.set_viewport_size({'width': 1440, 'height': 900})

                # Rejection needs a reason; approval asks for confirmation. Each is sent once.
                sent = []
                page.on('request', lambda r: sent.append(r.post_data) if '/api/action/' in r.url else None)
                window.get_by_role('button', name='Reject', exact=True).click()
                ask = page.get_by_role('dialog', name='Reject this request?')
                confirm = ask.get_by_role('button', name='Confirm Rejection')
                assert confirm.is_disabled() and 'Asha Rao' in ask.inner_text() and extra[0] in ask.inner_text()
                shot('reject')
                ask.locator('textarea').fill('Certificate is not for this trade')
                confirm.dblclick()
                ask.wait_for(state='detached')
                window.get_by_text('Certificate is not for this trade').wait_for()
                assert window.get_by_text('Doc Agent 1').count() == 1 and len(sent) == 1, sent
                shot('window-rejected')
                window.locator('.ef-dialog-foot').get_by_role('button', name='Close').click()
                window.wait_for(state='detached')
                assert card.evaluate('e => e === document.activeElement')
                assert 'Rejected' in card.inner_text()

                cards.filter(has_text='Balu Naik').filter(has_text=extra[2]).click()
                window.get_by_text('Five years with a local contractor').wait_for()
                window.get_by_role('button', name='Approve', exact=True).click()
                ask = page.get_by_role('dialog', name='Approve this request?')
                assert 'Balu Naik' in ask.inner_text() and extra[2] in ask.inner_text() and ask.locator('textarea').count() == 0
                shot('approve')
                ask.get_by_role('button', name='Approve', exact=True).dblclick()
                ask.wait_for(state='detached')
                window.locator('.ef-dialog-foot').get_by_role('button', name='Approve').wait_for(state='detached')
                assert len(sent) == 2, sent
                page.keyboard.press('Escape')
                assert extra[2] in d.workers.find_one({'_id': ids['Balu Naik']})['skills']
                saved = d.skill_approval_requests.find_one({'_id': asha})
                assert saved['status'] == 'Rejected' and saved['reviewedByName'] == 'Doc Agent 1' and saved['reviewedAt']
                for name, service, op in (('Balu Naik', extra[2], 'Approve'), ('Asha Rao', extra[0], 'Reject')):
                    assert d.notifications.count_documents({'user': ids[name], 'message': f'{service} · {op}'}) == 1, name

                if shots:
                    page.evaluate("document.documentElement.dataset.theme='dark'")
                    shot('dark-page')
                    cards.first.click()
                    shot('dark-window')
                    page.keyboard.press('Escape')
                    page.goto(url + '/agent/Profile')
                    page.get_by_role('radio', name='తెలుగు').click()
                    page.wait_for_timeout(700)
                    page.goto(url + '/agent/Skills')
                    page.locator('.ef-card-grid').wait_for()
                    shot('te-page')
                    cards_te = page.locator('.ef-card-grid > .ef-card')
                    cards_te.first.click()
                    shot('te-window')
                    page.locator('.ef-dialog-foot button').nth(1).click()
                    shot('te-reject')
                assert not errors, errors
                browser.close()
            print('AGENT SKILLS PAGE CHECKS PASSED')
        finally:
            for p in (uv_proc, vite_proc):
                if p:
                    p.terminate()
                    p.wait()
            proc.terminate()
            proc.wait()


if __name__ == '__main__':
    main()
