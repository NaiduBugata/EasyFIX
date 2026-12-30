"""Role-specific sign-in and registration, catalog management, images, and booking and dispatch eligibility. Uses an isolated database."""
import base64
import io
import os
import secrets
import subprocess
import sys
import tempfile
import time

from PIL import Image
from pymongo import MongoClient
from service_areas import lead

PW = 'CatalogTestPass!1'


def test_catalog():
    subprocess.run([sys.executable, __file__], check=True)


def main():
    sys.path.insert(0, os.getcwd())
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder, tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as files:
        proc = subprocess.Popen(['mongod', '--dbpath', folder, '--port', '27178', '--replSet', 'cat', '--bind_ip', '127.0.0.1', '--logpath', os.path.join(folder, 'mongo.log')])
        try:
            mongo = MongoClient('mongodb://127.0.0.1:27178/?directConnection=true', serverSelectionTimeoutMS=10000)
            assert mongo.admin.command('serverStatus')['pid'] == proc.pid
            mongo.admin.command('replSetInitiate', {'_id': 'cat', 'members': [{'_id': 0, 'host': '127.0.0.1:27178'}]})
            while not mongo.admin.command('hello')['isWritablePrimary']:
                time.sleep(.2)
            os.environ.update(MONGODB_URI='mongodb://127.0.0.1:27178/?replicaSet=cat', MONGODB_DATABASE='easyfix_test_catalog', JWT_SECRET=secrets.token_hex(32),
                              ADMIN_PASSWORD=PW, ADMIN_PHONE='9000000000', REDIS_URL='redis://127.0.0.1:27177', EASYFIX_MANUAL_TICK='1', EASYFIX_TEST_STORAGE=files)
            os.environ.pop('EASYFIX_SCHEMA_READY', None)
            subprocess.run([sys.executable, '-m', 'app.database.store'], check=True)
            check(mongo.easyfix_test_catalog, files)
        finally:
            proc.terminate()
            proc.wait(15)


def picture(size=(1000, 800), fmt='PNG'):
    buf = io.BytesIO()
    Image.effect_noise(size, 40).convert('RGB').save(buf, fmt)
    return base64.b64encode(buf.getvalue()).decode()


def check(d, files):
    from app.main import app
    from app.services.engine import dispatch
    from fastapi.testclient import TestClient
    doc = picture((60, 60))
    lead(d)
    with TestClient(app) as c:
        def post(path, data=None, expected=200, **kw):
            d.limits.delete_many({})
            r = c.post('/api/' + path, json={**(data or {}), **kw})
            assert r.status_code == expected, (path, r.status_code, r.text)
            return r.json() if r.content else None

        def get(path, expected=200):
            r = c.get('/api/' + path)
            assert r.status_code == expected, (path, r.status_code, r.text)
            return r.json()

        def login(name, portal, expected=200):
            c.cookies.clear()
            out = post('login', dict(username=name, password=PW, portal=portal), expected)
            assert bool(c.cookies.get('access')) == (expected == 200)
            return out

        # Accounts: the route decides the role
        login('admin', 'super-admin')
        post('admin/agents', dict(username='agent1', name='Agent One', phone='9000000001', password=PW, area='Madhapur'))
        c.cookies.clear()
        post('admin/agents', dict(username='agent2', name='Agent Two', phone='9000000002', password=PW, area='Madhapur'), 401)
        post('register', dict(username='x1'), 404)
        post('customer/register', dict(username='evil', role='admin', name='Evil', phone='9000000009', password=PW, area='Madhapur', address='12 Main Road'), 403)
        post('customer/register', dict(username='cust1', name='Customer One', phone='9000000003', password=PW, area='Madhapur', address='12 Main Road'))
        papers = dict(consentAccepted=True, panCard=doc, aadhaarFront=doc, addressProof=doc, liveSelfie=doc, selfieCaptureMode='live_camera')
        worker = dict(username='work1', name='Worker One', phone='9000000004', password=PW, area='Madhapur', address='5 Lake Road', service='Plumbing', qualifications='ITI Plumber', **papers)
        post('worker/register', dict(worker, service='No such trade'), 422)
        post('worker/register', dict(worker, liveSelfie=''), 422)
        post('worker/register', dict(worker, selfieCaptureMode='gallery'), 422)
        post('worker/register', worker)
        assert d.users.find_one({'username': 'cust1'})['role'] == 'customer' and not d.users.find_one({'username': 'evil'})
        w = d.workers.find_one({'name': 'Worker One'})
        assert w['qualifications'] == 'ITI Plumber' and w['agentName'] == 'Agent One' and not w['verified']
        d.users.update_one({'username': 'agent1'}, {'$set': {'mustChange': False}})

        # Every account signs in at its own portal only
        for name, role in (('admin', 'super-admin'), ('agent1', 'agent'), ('work1', 'worker'), ('cust1', 'customer')):
            for portal in ('super-admin', 'admin', 'agent', 'worker', 'customer'):
                login(name, portal, 200 if portal == role else 403)
        sessions = d.sessions.count_documents({})
        login('admin', 'customer', 403)
        assert d.sessions.count_documents({}) == sessions
        post('login', dict(username='admin', password=PW), 422)
        login('work1', 'worker')
        post('worker/activate', {}, 409)

        # Starting catalog
        cat = get('catalog')
        assert len(cat['services']) == 10 and len(cat['items']) == 16 and len(cat['professions']) == 10
        assert all(x['image'] and x['te'] and x['teDescription'] for x in cat['items']) and len({x['image'] for x in cat['items']}) == 16
        assert len({x['image'] for x in cat['services']} - {''} - {x['image'] for x in cat['items']}) == 10  # each category has its own picture
        img = c.get('/api/media/' + cat['items'][0]['image'])
        assert img.headers['content-type'] == 'image/webp' and 'immutable' in img.headers['cache-control']
        assert Image.open(io.BytesIO(img.content)).size == (1200, 900)
        assert Image.open(io.BytesIO(c.get('/api/media/' + cat['items'][0]['image'] + '/card').content)).size == (640, 480)
        assert c.get('/api/media/none').status_code == 404

        # Only the Admin may change it
        for name, portal in (('cust1', 'customer'), ('work1', 'worker'), ('agent1', 'agent')):
            login(name, portal)
            get('admin/catalog', 403)
            post('admin/catalog/services/tap-repair/status', dict(action='deactivate', rev=1), 403)
            post('admin/catalog/media', dict(data=picture()), 403)
        login('admin', 'super-admin')

        # Images
        post('admin/catalog/media', dict(data=base64.b64encode(b'<svg onload=alert(1)>' * 20).decode()), 422)
        post('admin/catalog/media', dict(data=picture((300, 200))), 422)
        post('admin/catalog/media', dict(data=picture((700, 700), 'GIF')), 422)
        first = post('admin/catalog/media', dict(data=picture((1600, 900), 'JPEG'), crop=dict(x=.1, y=0, w=.75, h=1)))['id']
        second = post('admin/catalog/media', dict(data=picture()))['id']

        # Categories, professions and skills
        post('admin/catalog/categories', dict(name='plumbing '), 409)
        post('admin/catalog/categories', dict(name='Pest control', te='పెస్ట్ కంట్రోల్', description='Insects'))
        post('admin/catalog/professions', dict(name='Pest controller', te='పెస్ట్ నిపుణుడు'))
        post('admin/catalog/professions', dict(name='Termite treatment', kind='skill'), 422)
        post('admin/catalog/professions', dict(name='Termite treatment', kind='skill', parent='Pest controller'))

        # Services
        price = dict(type='inspection', inspection=149)
        svc = dict(name='Termite Control', te='చెదల నియంత్రణ', description='Treatment of termites', category='Pest control', professions=['Pest controller'], skills=['Termite treatment'], pricing=price, duration=90, image=first, alt='Technician')
        post('admin/catalog/services', dict(svc, professions=[]), 422)
        post('admin/catalog/services', dict(svc, professions=['Wizard']), 422)
        post('admin/catalog/services', dict(svc, category='Nowhere'), 422)
        post('admin/catalog/services', dict(svc, areas=['Nowhere']), 422)
        post('admin/catalog/services', dict(svc, pricing=dict(type='starting', inspection=1)), 422)
        post('admin/catalog/services', dict(svc, pricing=dict(type='inspection', inspection=-5)), 422)
        sid = post('admin/catalog/services', svc)['id']
        post('admin/catalog/services', dict(svc, name='termite  control'), 409)
        assert any(x['_id'] == sid and x['pricing']['inspection'] == 149 for x in get('catalog')['items'])
        post('admin/catalog/services/' + sid, dict(svc, rev=1, image=second))
        assert not d.media.find_one({'_id': first}) and c.get('/api/media/' + first).status_code == 404 and c.get('/api/media/' + second).status_code == 200
        post('admin/catalog/services/' + sid, dict(svc, rev=1, image=second, name='Other'), 409)
        row = get('admin/catalog/services/' + sid)
        assert row['item']['rev'] == 2 and [h['action'] for h in row['history']] == ['Updated', 'Created'] and row['history'][0]['by'] == 'Administrator'

        # Deleting needs no references; categories keep their services
        post('admin/catalog/categories/Pest control/status', dict(action='delete', rev=1), 409)
        post('admin/catalog/professions/Pest controller/status', dict(action='delete', rev=1), 409)
        post('admin/catalog/categories/Pest control/status', dict(action='move', rev=1, to='Cleaning'))
        assert d.services.find_one({'_id': sid})['category'] == 'Cleaning'
        post('admin/catalog/categories/Pest control/status', dict(action='delete', rev=1))
        post('admin/catalog/services/' + sid + '/status', dict(action='delete', rev=3))
        assert not d.services.find_one({'_id': sid}) and not d.media.find_one({'_id': second})

        # Order
        ids = [x['_id'] for x in cat['services']]
        post('admin/catalog/categories/order', dict(ids=ids[::-1]))
        assert [x['_id'] for x in get('catalog')['services']] == ids[::-1]
        post('admin/catalog/services/order', dict(ids=['tap-repair', 'fan-repair']), 422)

        # Booking checks the service, its category and its localities
        def job(**kw):
            return dict(dict(serviceId='tap-repair', area='Madhapur', address='12 Main Road', lat=17.44, lng=78.39, text='Leaking tap', requestId=secrets.token_hex(12)), **kw)
        d.localities.insert_one(dict(_id='Kavuri Hills', city='Hyderabad', active=True))
        tap = d.services.find_one({'_id': 'tap-repair'})
        full = {k: tap[k] for k in ('name', 'te', 'description', 'teDescription', 'category', 'professions', 'skills', 'qualifications', 'pricing', 'duration', 'areas', 'image', 'alt', 'active')}
        login('cust1', 'customer')
        post('book', job(serviceId='nothing'), 422)
        post('book', {k: v for k, v in job().items() if k != 'serviceId'}, 422)
        post('book', job(service='Electrical'), 422)
        post('book', job(fee=1), 409)
        login('admin', 'super-admin')
        post('admin/catalog/services/tap-repair', dict(full, areas=['Kavuri Hills'], rev=1))
        assert d.audit_logs.find_one({'locality': 'Madhapur', 'action': 'Service disabled', 'note': 'Tap Repair'})
        login('cust1', 'customer')
        post('book', job(), 422)
        login('admin', 'super-admin')
        post('admin/catalog/services/tap-repair', dict(full, rev=2, pricing=dict(full['pricing'], inspection=249)))
        post('admin/catalog/categories/Plumbing/status', dict(action='deactivate', rev=2))
        login('cust1', 'customer')
        assert not [x for x in get('catalog')['items'] if x['category'] == 'Plumbing']
        post('book', job(), 422)
        login('admin', 'super-admin')
        post('admin/catalog/categories/Plumbing/status', dict(action='activate', rev=3))
        login('cust1', 'customer')
        key = post('book', job(fee=249))
        later = post('book', job(scheduled=int(time.time()) + 90000, text='Later please'))
        j = d.service_requests.find_one({'_id': key})
        assert (j['service'], j['serviceName'], j['fee'], j['professions']) == ('Plumbing', 'Tap Repair', 249, ['Plumbing'])
        assert d.service_requests.find_one({'_id': later})['kind'] == 'scheduled'

        # History keeps its price, and a booked service can only be archived
        login('admin', 'super-admin')
        post('admin/catalog/services/tap-repair', dict(full, rev=3, pricing=dict(full['pricing'], inspection=299)))
        assert d.service_requests.find_one({'_id': key})['fee'] == 249
        post('admin/catalog/services/tap-repair/status', dict(action='delete', rev=4), 409)
        post('admin/catalog/services/tap-repair/status', dict(action='archive', rev=4))
        assert d.services.find_one({'_id': 'tap-repair'})['archived'] and not [x for x in get('catalog')['items'] if x['_id'] == 'tap-repair']
        assert d.service_requests.find_one({'_id': key})

        # Dispatch reaches approved workers with the profession and every required skill
        agent = d.users.find_one({'username': 'agent1'})['_id']
        point = dict(type='Point', coordinates=[78.39, 17.44])

        def ready(skills, verified=True):
            d.workers.update_one({'_id': w['_id']}, {'$set': dict(verified=verified, application='Approved' if verified else 'Pending', documentStatus='Verified', physicalStatus='Verified', activated=True,
                                 state='online', agent=agent, areas=['Madhapur'], skills=skills, seen=int(time.time()), location=point)})

        def offered(k):
            import asyncio
            d.dispatch_offers.delete_many({})
            d.service_requests.update_one({'_id': k}, {'$set': dict(status='Requested', stage=-1, due=1, skip=[])})
            c.portal.call(dispatch, k)
            return d.dispatch_offers.count_documents({'job': k, 'worker': w['_id']})
        ready(['Plumbing'], verified=False)
        assert offered(key) == 0
        ready(['Electrical'])
        assert offered(key) == 0
        ready(['Plumbing'])
        assert offered(key) == 1
        assert d.dispatch_offers.find_one({'job': key})['serviceName'] == 'Tap Repair'
        d.service_requests.update_one({'_id': key}, {'$set': {'skillsRequired': ['Gas fitting']}})
        assert offered(key) == 0
        ready(['Plumbing', 'Gas fitting'])
        assert offered(key) == 1
        # Bookings made before the catalog existed still match by category
        d.service_requests.update_one({'_id': key}, {'$unset': dict(professions=1, skillsRequired=1, serviceName=1, serviceId=1)})
        assert offered(key) == 1

        # The first set-up never runs twice
        from app.services import catalog
        d.services.delete_one({'_id': 'wall-painting'})
        c.portal.call(catalog.prepare)
        assert not d.services.find_one({'_id': 'wall-painting'})
        assert not os.path.exists(os.path.join(files, 'easyfix_test_catalog', cat['items'][0]['image'] + '.webp'))
    print('catalog ok')


if __name__ == '__main__':
    main()
