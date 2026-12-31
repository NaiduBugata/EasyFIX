"""Service locations: directory search, activation, and what an inactive location blocks. Uses an isolated database.

The places are real records of the Local Government Directory and OpenStreetMap, as imported by scripts/import_locations.py.
"""
from site_visit import finish_visit
from service_areas import shape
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

REFUSED = 'EasyFIX services are currently unavailable in your selected location.'
SORRY = "We're sorry! EasyFIX services are not available in your location yet."  # what a Customer is told while booking
PLACES = [  # id, name, Telugu, type, state, district, mandal, PIN codes, position
    ('lgd-v-962118', 'Madhapur', 'మాదాపూర్', 'Village', '36', '504', 'Ranga Reddy', '4600', 'Serilingampally', ['500081'], [78.39163, 17.440892]),
    ('osm-hitec', 'HITEC City', 'హైటెక్ సిటీ', 'Suburb', '36', '504', 'Ranga Reddy', '4600', 'Serilingampally', ['500081'], [78.3808, 17.4435]),
    ('osm-kavuri', 'Kavuri Hills', '', 'Neighbourhood', '36', '504', 'Ranga Reddy', '4600', 'Serilingampally', ['500081', '500033'], [78.3990, 17.4370]),
    ('lgd-t-251756', 'Chilakaluripeta', 'చిలకలూరిపేట', 'Municipality', '28', '751', 'Palnadu', '5070', 'Chilakaluripet', ['522616'], [80.1670, 16.0890]),
    ('osm-ntr', 'NTR Colony', '', 'Neighbourhood', '28', '751', 'Palnadu', '5070', 'Chilakaluripet', ['522616'], [80.1610, 16.1010]),
    ('osm-ntr-2', 'NTR Colony', '', 'Neighbourhood', '28', '506', 'Guntur', '5080', 'Tenali', ['522201'], [80.6400, 16.2400]),
]


def test_service_locations():
    subprocess.run([sys.executable, __file__], check=True)


def fill(d):
    from app.services.places import KINDS, STATES, plain, sound, words
    for key, name, te, kind, state, dcode, district, mcode, mandal, pins, at in PLACES:
        d.location_directory.insert_one(dict(
            _id=key, name=name, order=plain(name), te=te, alt=[], type=kind, rank=KINDS.index(kind), stateCode=state, state=STATES[state], districtCode=dcode, district=district,
            mandalCode=mcode, mandal=mandal, municipalityCode=None, municipality='', pins=pins, offices=[], sources=[['test', key]], keys=words(name, te), sounds=[sound(name)],
            officeKeys=[], areaKeys=[plain(mandal)], location=dict(type='Point', coordinates=at)))


def main():
    sys.path.insert(0, os.getcwd())
    buf = io.BytesIO()
    Image.new('RGB', (40, 40), 'teal').save(buf, 'PNG')
    b64 = base64.b64encode(buf.getvalue()).decode()
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder, tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as files:
        proc = subprocess.Popen(['mongod', '--dbpath', folder, '--port', '27188', '--replSet', 'places', '--bind_ip', '127.0.0.1', '--logpath', os.path.join(folder, 'mongo.log')])
        try:
            mongo = MongoClient('mongodb://127.0.0.1:27188/?directConnection=true', serverSelectionTimeoutMS=10000)
            assert mongo.admin.command('serverStatus')['pid'] == proc.pid
            mongo.admin.command('replSetInitiate', {'_id': 'places', 'members': [{'_id': 0, 'host': '127.0.0.1:27188'}]})
            while not mongo.admin.command('hello')['isWritablePrimary']:
                time.sleep(.2)
            os.environ.update(MONGODB_URI='mongodb://127.0.0.1:27188/?replicaSet=places', MONGODB_DATABASE='easyfix_test_places', JWT_SECRET=secrets.token_hex(32),
                              ADMIN_PASSWORD='AdminTestPass!123', ADMIN_PHONE='9000000000', REDIS_URL='redis://127.0.0.1:27187', EASYFIX_MANUAL_TICK='1', EASYFIX_TEST_STORAGE=files)
            os.environ.pop('EASYFIX_SCHEMA_READY', None)
            subprocess.run([sys.executable, '-m', 'app.database.store'], check=True)
            d = mongo.easyfix_test_places
            d.localities.delete_many({})
            fill(d)
            check(d, b64)
        finally:
            proc.terminate()
            proc.wait(15)


def check(d, b64):
    from app.main import app
    from app.services.engine import dispatch
    from fastapi.testclient import TestClient
    with TestClient(app) as c:
        def post(path, data=None, expected=200):
            d.limits.delete_many({})
            path, data = shape(path, data)
            r = c.post('/api/' + path, json=data)
            assert r.status_code == expected, (path, r.status_code, r.text)
            return r.json() if r.content else None

        def get(path, expected=200, **params):
            r = c.get('/api/' + path, params=params)
            assert r.status_code == expected, (path, r.status_code, r.text)
            return r.json()

        def login(name, password):
            c.cookies.clear()
            post('login', {'username': name, 'password': password})

        def refused(path, data):
            assert post(path, data, 422)['detail'] == (SORRY if path in ('book', 'locations/check') else REFUSED), path

        def admin():
            login('admin', 'AdminTestPass!123')

        def customer(n, area, expected=200, **more):
            return post('register', dict({'username': f'customer{n}', 'name': 'Test Customer', 'role': 'customer', 'phone': f'93000000{n:02d}', 'password': 'CustPass!123', 'area': area, 'address': '12 Test Street'}, **more), expected)

        def worker(n, area, expected=200, **more):
            c.cookies.clear()
            return post('register', dict({'username': f'worker{n}', 'name': f'Worker {n}', 'role': 'worker', 'phone': f'94000000{n:02d}', 'password': 'WorkerPass!123', 'area': area, 'address': '14 Test Street', 'service': 'Plumbing',
                                          'panCard': b64, 'aadhaarFront': b64, 'addressProof': b64, 'liveSelfie': b64, 'selfieCaptureMode': 'live_camera', 'consentAccepted': True}, **more), expected)

        # Directory search works for visitors and shows that nothing is active.
        rows = get('locations/search', pin='500081')['rows']
        assert {x['name'] for x in rows} == {'Madhapur', 'HITEC City', 'Kavuri Hills'} and all(x['status'] == 'none' for x in rows)
        assert get('locations/search', pin='500033')['rows'][0]['name'] == 'Kavuri Hills'
        assert get('locations/search', pin='599999')['pin']['known'] is False
        get('locations/search', 422, pin='12')
        assert get('locations/search', q='మాదాపూర్')['rows'][0]['name'] == 'Madhapur'
        assert get('locations/search', q='Chilakaluripet')['rows'][0]['name'] == 'Chilakaluripeta'
        assert len(get('locations/search', q='ntr colony')['rows']) == 2 and len(get('locations/search', q='ntr colony', district='751')['rows']) == 1
        # Nothing but activation makes a place usable.
        refused('register', {'username': 'early', 'name': 'Early Bird', 'role': 'customer', 'phone': '9300000099', 'password': 'CustPass!123', 'area': 'Madhapur', 'address': '12 Test Street'})
        post('service-locations/activate', {'places': ['lgd-v-962118']}, 401)
        admin()
        done = post('service-locations/activate', {'places': ['lgd-v-962118', 'osm-hitec', 'osm-ntr', 'lgd-t-251756']})
        assert done['activated'] == ['Madhapur', 'HITEC City', 'NTR Colony (Chilakaluripet)', 'Chilakaluripeta'], done
        assert post('service-locations/activate', {'places': ['lgd-v-962118']})['already'] == ['Madhapur']
        post('service-locations/activate', {'places': ['made-up']}, 422)
        post('manage/area', {'name': 'Typed Place', 'detail': 'Hyderabad'}, 409)
        assert d.localities.count_documents({}) == 4 and d.localities.find_one({'_id': 'Madhapur'})['activatedBy'] == 'admin'
        page = get('service-locations', state='Telangana')
        assert page['total'] == 2 and page['configured'] == 4 and page['activeCount'] == 4
        assert get('service-locations', pin='5226')['total'] == 2
        assert set(get('catalog')['areas']) == {'Madhapur', 'HITEC City', 'NTR Colony (Chilakaluripet)', 'Chilakaluripeta'}

        # Customers: active localities only. A position sent while registering is not used.
        customer(1, 'Kavuri Hills', 422)
        customer(1, 'Madhapur', 422, pinCode='522616')
        customer(1, 'Madhapur', 422, address='')
        assert not d.users.find_one({'username': 'customer1'})
        customer(1, 'Madhapur', pinCode='500081', lat=16.09, lng=80.16)
        assert d.saved_addresses.find_one({'area': 'Madhapur'})['lat'] is None
        assert d.saved_addresses.count_documents({'area': 'Madhapur'}) == 1

        # Workers: without an agent they wait, and are allocated once an agent is assigned.
        worker(1, 'Kavuri Hills', 422)
        worker(1, 'Madhapur')
        assert d.workers.find_one()['verificationStage'] == 'Awaiting Agent Allocation' and d.notifications.count_documents({'user': 'admin'})
        admin()
        post('register', {'username': 'agent1', 'name': 'First Agent', 'role': 'agent', 'phone': '9100000001', 'password': 'AgentPass!1234', 'area': 'Kavuri Hills'}, 409)
        first = post('register', {'username': 'agent1', 'name': 'First Agent', 'role': 'agent', 'phone': '9100000001', 'password': 'AgentPass!1234', 'area': 'Madhapur', 'areas': ['HITEC City']})['id']
        w1 = d.workers.find_one()
        assert w1['agent'] == first and not w1['verified']
        second = post('register', {'username': 'agent2', 'name': 'Second Agent', 'role': 'agent', 'phone': '9100000002', 'password': 'AgentPass!1234', 'area': 'Madhapur'})['id']
        worker(2, 'Madhapur')
        assert d.workers.find_one({'name': 'Worker 2'})['agent'] == second  # the lower workload

        # An approved worker of Madhapur is offered Madhapur bookings, not those of HITEC City with the same PIN code.
        login('agent1', 'AgentPass!1234')
        post('password', {'current': 'AgentPass!1234', 'password': 'AgentPass!5678'})
        login('agent1', 'AgentPass!5678')
        assert [x['_id'] for x in get('state')['workers']] == [w1['_id']]
        for doc in get('state')['workerDocsByWorker'][w1['_id']]:
            post(f"verify/{w1['_id']}/document/{doc['_id']}", {'status': 'Verified', 'remarks': 'OK'})
        finish_visit(post, d, w1['_id'])
        post('verify/' + w1['_id'], {'action': 'Approved', 'text': 'OK'})
        here = {'lat': 17.4410, 'lng': 78.3915}
        login('worker1', 'WorkerPass!123')
        post('worker/activate')
        post('location', here)
        post('area-requests', {'areas': ['Kavuri Hills']}, 422)
        booking = {**here, 'service': 'Plumbing', 'area': 'Madhapur', 'address': '12 Test Street', 'text': 'Kitchen tap leaks'}
        login('customer1', 'CustPass!123')
        refused('book', {**booking, 'area': 'Kavuri Hills'})
        post('book', {**booking, 'lat': 16.09, 'lng': 80.16}, 422)
        other = post('book', {**booking, 'area': 'HITEC City', 'text': 'Other locality'})
        assert not d.dispatch_offers.count_documents({'job': other})
        job = post('book', booking)
        assert d.dispatch_offers.find_one({'job': job})['worker'] == w1['_id']
        login('worker1', 'WorkerPass!123')
        post('job/' + job, {'action': 'Accept'})

        # Deactivation blocks everything new and leaves the running booking alone.
        login('customer1', 'CustPass!123')
        post('service-locations/status', {'locality': 'Madhapur', 'active': False}, 403)
        admin()
        before = get('service-locations/detail', locality='Madhapur')
        assert before['counts']['activeBookings'] == 1 and before['counts']['approvedWorkers'] == 1 and before['counts']['pendingWorkers'] == 1 and before['counts']['customers'] == 1
        post('service-locations/status', {'locality': 'Madhapur', 'active': False, 'reason': 'Pause'})
        post('agent-assignments', {'agent': second, 'locality': 'Madhapur', 'action': 'add'}, 409)
        customer(2, 'Madhapur', 422)
        worker(3, 'Madhapur', 422)
        assert 'Madhapur' not in get('catalog')['areas'] and get('locations/search', pin='500081', status='inactive')['rows'][0]['area'] == 'Madhapur'
        login('customer1', 'CustPass!123')
        refused('book', {**booking, 'text': 'Another one'})
        refused('book', {**booking, 'text': 'Later one', 'scheduled': int(time.time()) + 86400})
        saved_unsup = post('addresses', {'area': 'Madhapur', 'address': '15 Test Street'})
        assert saved_unsup['availability']['available'] is False
        upd_unsup = post('addresses/' + d.saved_addresses.find_one()['_id'], {'area': 'Madhapur', 'address': '15 Test Street'})
        assert upd_unsup['availability']['available'] is False
        assert next(x for x in get('state')['jobs'] if x['_id'] == job)['status'] == 'Assigned'
        login('worker1', 'WorkerPass!123')
        post('job/' + job, {'action': 'On the way'})
        # A booking that was still searching gets no further offers while the location is inactive.
        d.service_requests.insert_one({**d.service_requests.find_one({'_id': job}), '_id': 'waiting', 'requestId': 'waiting-request-1', 'worker': None, 'status': 'Requested', 'stage': -1, 'due': 0, 'skip': []})
        c.portal.call(dispatch, 'waiting')
        assert not d.dispatch_offers.count_documents({'job': 'waiting'}) and d.service_requests.find_one({'_id': 'waiting'})['status'] != 'Cancelled'

        # Reactivation restores the same record, its agents and the worker's approval.
        admin()
        assert post('service-locations/activate', {'places': ['lgd-v-962118']})['reactivated'] == ['Madhapur']
        after = get('service-locations/detail', locality='Madhapur')
        assert {x['_id'] for x in after['agents']} == {first, second} and d.localities.count_documents({'master': 'lgd-v-962118'}) == 1
        assert d.workers.find_one({'_id': w1['_id']})['verified'] is True
        events = {h['action']: h for h in after['history']}
        assert {'Location activated', 'Location deactivated', 'Location reactivated', 'Agent assigned'} <= set(events)
        assert events['Location deactivated']['note'] == 'Pause' and events['Location deactivated']['by'] == 'Administrator'
        # A service limited to other locations is not offered here, and the change is in the history.
        post('coverage', {'kind': 'service', 'name': 'Plumbing', 'active': True, 'areas': ['HITEC City']})
        x = get('service-locations/detail', locality='Madhapur')
        assert not any(s['available'] for s in x['services'] if s['category'] == 'Plumbing') and 'Service disabled' in {h['action'] for h in x['history']}
        customer(2, 'Madhapur')
        print('Service locations: directory, activation, registration, dispatch, deactivation and reactivation passed')


if __name__ == '__main__':
    main()
