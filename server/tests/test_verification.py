"""Worker verification: corrections before the site visit, a permanent lock after it, and read-only access for the administrator."""
import base64
import io
import os
import secrets
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor

from fastapi.testclient import TestClient
from PIL import Image
from pymongo import MongoClient
from pymongo.errors import WriteError
from service_areas import add_area, shape
from site_visit import finish_visit

LOCKED = 'Verification completed. These records are locked and cannot be modified.'


def test_verification():
    subprocess.run([sys.executable, __file__], check=True)


def main():
    sys.path.insert(0, os.getcwd())
    os.environ['EASYFIX_MANUAL_TICK'] = '1'
    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as path, tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as files:
        proc = subprocess.Popen(['mongod', '--dbpath', path, '--port', '27171', '--replSet', 'v', '--bind_ip', '127.0.0.1', '--logpath', path + '/log'])
        try:
            m = MongoClient('mongodb://127.0.0.1:27171/?directConnection=true', serverSelectionTimeoutMS=20000)
            assert m.admin.command('serverStatus')['pid'] == proc.pid
            m.admin.command('replSetInitiate', {'_id': 'v', 'members': [{'_id': 0, 'host': '127.0.0.1:27171'}]})
            while not m.admin.command('hello')['isWritablePrimary']:
                time.sleep(.2)
            os.environ.update(MONGODB_URI='mongodb://127.0.0.1:27171/?replicaSet=v', MONGODB_DATABASE='easyfix_test_verify', JWT_SECRET=secrets.token_hex(32),
                              ADMIN_PASSWORD='AdminTestPass!123', ADMIN_PHONE='9000000000', REDIS_URL='redis://127.0.0.1:27170', EASYFIX_TEST_STORAGE=files)
            from app.main import app
            from app.database.store import seed
            from app.services import checks
            with TestClient(app) as c:
                c.portal.call(seed)
                # The normal start skips migrate(); the lock rules must still be there.
                from app.database.store import identities
                for name in checks.RULES:
                    m.easyfix_test_verify.command('collMod', name, validator={})
                c.portal.call(identities)
                run(c, m.easyfix_test_verify, checks)
        finally:
            proc.terminate()
            proc.wait(20)


def run(c, d, checks):
    jars = {}

    def post(url, data=None, code=200, says=None):
        d.limits.delete_many({})
        url, data = shape(url, data or {})
        r = c.post('/api/' + url, json=data)
        assert r.status_code == code, (url, data if 'panCard' not in data else '', r.status_code, r.text)
        if says:
            assert r.json()['detail'] == says, r.text
        return r.json()

    def login(name, password='WorkerPass!123'):
        c.cookies.clear()
        if name in jars:
            return c.cookies.update(jars[name])
        post('login', {'username': name, 'password': password})
        jars[name] = dict(c.cookies)

    def state():
        return c.get('/api/state').json()

    def record(wid):
        return c.get('/api/verify/' + wid).json()

    def done(r):
        return {x['id']: x['done'] for x in r['requirements']}

    img = io.BytesIO()
    Image.new('RGB', (40, 40), 'white').save(img, 'PNG')
    pic = base64.b64encode(img.getvalue()).decode()

    login('admin', 'AdminTestPass!123')
    for i in (1, 2):
        post('register', dict(username=f'agent{i}', name=f'Agent {i}', role='agent', phone=f'911111100{i}', password='AgentPass!1234', area='Madhapur'))
    d.users.update_many({'role': 'agent'}, {'$set': {'mustChange': False}})
    c.cookies.clear()
    for i in range(1, 5):
        post('register', dict(username=f'worker{i}', name=f'Worker {i}', role='worker', phone=f'922222200{i}', password='WorkerPass!123', area='Madhapur', service='Plumbing', address='12 Test Street',
                              panCard=pic, aadhaarFront=pic, addressProof=pic, liveSelfie=pic, selfieCaptureMode='live_camera', consentAccepted=True))
        c.cookies.clear()
    ids = {w['name'][-1]: w['_id'] for w in d.workers.find()}
    # One agent looks after everybody here; allocation itself is covered elsewhere.
    ag = d.users.find_one({'username': 'agent1'})['_id']
    d.workers.update_many({}, {'$set': {'agent': ag}})
    d.verification_requests.update_many({'kind': 'application'}, {'$set': {'agent': ag}})
    docs = lambda w: {x['kind']: x for x in d.verification_documents.find({'owner': w, 'archived': False})}
    w = ids['1']

    # ---------- documents: decide, change the decision, correct ----------
    login('agent1', 'AgentPass!1234')
    r = record(w)
    assert r['stage'] == 'documents' and not r['locked'] and done(r) == dict(personal=False, documents=False, visit=False, work=True)
    post(f'verify/{w}', {'action': 'Visit', 'text': str(int(time.time()) + 900)}, 409, checks.DOCS_FIRST)
    for x in docs(w).values():
        post(f"verify/{w}/document/{x['_id']}", {'status': 'Verified'})
    assert record(w)['stage'] == 'visit'
    pan = docs(w)['pan']['_id']
    post(f'verify/{w}/document/{pan}', {'status': 'Rejected'}, 422)
    post(f'verify/{w}', {'action': 'Visit', 'text': str(int(time.time()) + 900)})
    post(f'verify/{w}/document/{pan}', {'status': 'Rejected', 'remarks': 'Photo is blurred'})
    r = record(w)
    assert r['stage'] == 'documents' and r['waiting'] and r['history'][0]['previous'] == 'Verified' and r['history'][0]['by'] == 'Agent 1' and r['history'][0]['remarks'].endswith('(Photo is blurred)')
    post(f'verify/{w}', {'action': 'Observation', 'text': 'Seen'}, 409, checks.WAITING)
    assert d.notifications.count_documents({'user': w, 'title': 'Document needs correction'}) == 1
    login('worker1')
    post('worker/application', dict(name='Worker 1', phone='9222222001', area='Madhapur', address='12 Test Street', service='Plumbing', panCard=pic, resubmit=True))
    login('agent1', 'AgentPass!1234')
    post(f'verify/{w}/document/{pan}', {'status': 'Verified'}, 409, checks.REPLACED)
    post(f"verify/{w}/document/{docs(w)['pan']['_id']}", {'status': 'Verified'})
    assert d.verification_requests.count_documents({'worker': w, 'action': 'Document Rejected'}) == 1

    # ---------- site visit ----------
    assert record(w)['stage'] == 'visit'
    post(f'verify/{w}', {'action': 'Visit', 'text': str(int(time.time()) - 5)}, 422, checks.PAST)
    post(f'verify/{w}', {'action': 'Observation', 'text': 'Early'}, 409, checks.TOO_EARLY)
    post(f'verify/{w}', {'action': 'CancelVisit'})
    post(f'verify/{w}', {'action': 'Observation', 'text': 'No visit'}, 409, checks.NO_VISIT)
    post(f'verify/{w}', {'action': 'Approved'}, 409, 'Complete the site visit and write your observations.')
    for old in ('Physical verification completed', 'Physical verification pending'):
        post(f'verify/{w}', {'action': old, 'text': old}, 422, checks.UNKNOWN)
    login('agent2', 'AgentPass!1234')
    post(f'verify/{w}', {'action': 'Approved'}, 403, checks.OTHER_AGENT)
    assert c.get('/api/verify/' + w).status_code == 403
    login('agent1', 'AgentPass!1234')
    finish_visit(post, d, w, 'Address checked')
    post(f'verify/{w}', {'action': 'Observation', 'text': 'Address checked'})  # the same request again is harmless
    assert d.verification_requests.count_documents({'worker': w, 'action': 'Observation'}) == 1

    # ---------- the lock, for everybody and in MongoDB itself ----------
    r = record(w)
    assert r['stage'] == 'approval' and r['locked'] and all(done(r).values()) and r['observation'] == 'Address checked' and r['completedBy'] == 'Agent 1'
    sealed = lambda: (list(d.verification_documents.find({'owner': w})), d.verification_requests.find_one({'kind': 'application', 'worker': w}, {'visit': 1, 'observation': 1, 'lockedAt': 1, 'documentStatus': 1, 'physicalStatus': 1, 'documentChecklist': 1}))
    before = sealed()
    post(f"verify/{w}/document/{docs(w)['pan']['_id']}", {'status': 'Rejected', 'remarks': 'Late'}, 409, LOCKED)
    for action, text in (('Visit', str(int(time.time()) + 900)), ('CancelVisit', ''), ('Observation', 'Other words'), ('Correction', 'Change it'), ('Documents verified', '')):
        post(f'verify/{w}', {'action': action, 'text': text}, 409, LOCKED)
    post(f'files/verification/{w}', {'image': pic}, 409, LOCKED)
    login('admin', 'AdminTestPass!123')
    seen = record(w)
    assert seen['requirements'] and seen['history'] and seen['agent'] == 'Agent 1' and seen['observation'] == 'Address checked'
    for who in (w, ids['2']):
        post(f"verify/{who}/document/{docs(who)['pan']['_id']}", {'status': 'Rejected', 'remarks': 'Admin'}, 403, checks.READ_ONLY)
        for action in ('Visit', 'CancelVisit', 'Observation', 'Correction', 'Approved', 'Rejected'):
            post(f'verify/{who}', {'action': action, 'text': 'Admin'}, 403, checks.READ_ONLY)
        post(f'files/verification/{who}', {'image': pic}, 403, checks.READ_ONLY)
    login('worker1')
    post(f'files/address/{w}', {'image': pic}, 409, LOCKED)
    post('worker/application', dict(name='Worker 1', phone='9222222001', area='Madhapur', address='New', service='Plumbing'), 409, LOCKED)
    post('worker/request-correction', {'reason': 'Change my address'}, 409, LOCKED)
    for table, query, change in ((d.verification_requests, {'kind': 'application', 'worker': w}, {'physicalStatus': 'Pending'}),
                                 (d.verification_documents, {'owner': w, 'kind': 'pan', 'locked': True}, {'verificationStatus': 'Rejected'}),
                                 (d.verification_documents, {'owner': w, 'kind': 'pan', 'locked': True}, {'archived': True})):
        try:
            assert not table.update_one(query, {'$set': change}).matched_count, 'MongoDB accepted a change to a locked record'
        except WriteError as e:
            assert e.code == 121
    assert sealed() == before

    # ---------- final approval: once, even when sent several times together ----------
    login('agent1', 'AgentPass!1234')
    told = d.notifications.count_documents({'user': w})
    jar = dict(c.cookies)
    with ThreadPoolExecutor(4) as pool:
        codes = [x.status_code for x in pool.map(lambda _: c.post('/api/verify/' + w, json={'action': 'Approved', 'text': ''}, cookies=jar), range(4))]
    assert codes == [200] * 4, codes
    worker = d.workers.find_one({'_id': w})
    assert worker['verified'] and worker['application'] == 'Approved' and worker['skills'] == ['Plumbing'] and sealed() == before
    assert d.verification_requests.count_documents({'worker': w, 'action': 'Approved'}) == 1 and d.notifications.count_documents({'user': w}) == told + 1
    post(f'verify/{w}', {'action': 'Rejected', 'text': 'Changed my mind'}, 409, checks.DECIDED)
    r = record(w)
    assert r['stage'] == 'done' and r['decision'] == 'Approved' and r['decidedBy'] == 'Agent 1' and r['locked']
    login('worker1')
    post('worker/activate')

    # ---------- a rejection after the visit keeps the evidence locked ----------
    login('agent1', 'AgentPass!1234')
    w2 = ids['2']
    for x in docs(w2).values():
        post(f"verify/{w2}/document/{x['_id']}", {'status': 'Verified'})
    # Missing personal details are caught before the lock, because nobody could approve the worker afterwards.
    d.workers.update_one({'_id': w2}, {'$set': {'address': ''}})
    post(f'verify/{w2}', {'action': 'Visit', 'text': str(int(time.time()) + 900)}, 409, checks.NO_DETAILS)
    d.workers.update_one({'_id': w2}, {'$set': {'address': '12 Test Street'}})
    finish_visit(post, d, w2)
    post(f'verify/{w2}', {'action': 'Rejected'}, 422, checks.NO_REASON)
    post(f'verify/{w2}', {'action': 'Rejected', 'text': 'Wrong address'})
    login('worker2')
    post('resubmit', {'document': pic}, 409, LOCKED)
    assert d.workers.find_one({'_id': w2})['locked'] and not d.workers.find_one({'_id': w2})['verified']

    # ---------- a document decision and the completion of the visit at the same moment ----------
    login('agent1', 'AgentPass!1234')
    jar = dict(c.cookies)
    w3 = ids['3']
    for x in docs(w3).values():
        post(f"verify/{w3}/document/{x['_id']}", {'status': 'Verified'})
    post(f'verify/{w3}', {'action': 'Visit', 'text': str(int(time.time()) + 900)})
    for table, query in ((d.workers, {'_id': w3}), (d.verification_requests, {'kind': 'application', 'worker': w3})):
        table.update_one(query, {'$set': {'visit': int(time.time()) - 60}})
    pan = docs(w3)['pan']['_id']
    jobs = [(f'/api/verify/{w3}', {'action': 'Observation', 'text': 'Checked'}), (f'/api/verify/{w3}/document/{pan}', {'status': 'Rejected', 'remarks': 'Blurred'})]
    with ThreadPoolExecutor(2) as pool:
        both = list(pool.map(lambda j: c.post(j[0], json=j[1], cookies=jar).status_code, jobs))
    app, doc = d.verification_requests.find_one({'kind': 'application', 'worker': w3}), d.verification_documents.find_one({'_id': pan})
    assert sorted(both) == [200, 409] and bool(app.get('locked')) == (doc['verificationStatus'] == 'Verified'), (both, app.get('locked'), doc['verificationStatus'])

    # ---------- records completed the old way, without observations, are locked and can be approved ----------
    w4 = ids['4']
    for x in docs(w4).values():
        post(f"verify/{w4}/document/{x['_id']}", {'status': 'Verified'})
    for table, query in ((d.workers, {'_id': w4}), (d.verification_requests, {'kind': 'application', 'worker': w4})):
        table.update_one(query, {'$set': {'visit': int(time.time()) - 60, 'physicalStatus': 'Verified'}})
    d.verification_requests.insert_one(dict(_id='old', worker=w4, actor=ag, action='Physical verification completed', remarks='Physical verification completed', at=1700000000))
    c.portal.call(checks.seal_completed)
    r = record(w4)
    assert r['locked'] and r['completedAt'] == 1700000000 and r['stage'] == 'approval'
    post(f'verify/{w4}', {'action': 'Approved'})
    assert [x['application'] for x in state()['workers'] if x['_id'] == w4] == ['Approved']
    print('ALL VERIFICATION CHECKS PASSED')


if __name__ == '__main__':
    main()
