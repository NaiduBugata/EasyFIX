import sys
sys.path.insert(0,'tests')
from service_areas import add_area, shape
from site_visit import finish_visit
from pymongo import MongoClient
import os,base64,io,secrets
from PIL import Image
from fastapi.testclient import TestClient
from app.main import app,db
if db.name!='easyfix_test' or os.environ['MONGODB_URI']!='mongodb://127.0.0.1:27198':
    raise RuntimeError('Requires temporary browser fixture')
image=io.BytesIO()
Image.new('RGB',(24,24)).save(image,'PNG')
document=base64.b64encode(image.getvalue()).decode()
password=secrets.token_urlsafe(18)
with TestClient(app) as client:
    def post(path,payload,expected=200):
        if path=='register':payload.update(username='u'+payload['phone'],password=password)
        path,payload=shape(path,payload)
        response=client.post('/api/'+path,json=payload)
        assert response.status_code==expected,(path,response.status_code)
        if expected==200:return response.json()
    def login(phone,pw=password):
        client.cookies.clear()
        post('login',dict(username='admin' if phone==os.environ['ADMIN_PHONE'] else 'u'+phone,password=pw))
    def state():return client.get('/api/state').json()
    login(os.environ['ADMIN_PHONE'],os.environ['ADMIN_PASSWORD'])
    before=dict(client.cookies)
    post('refresh',{})
    assert before['refresh']!=client.cookies['refresh']
    assert client.get('/api/state',headers={'cookie':'access='+before['access']}).status_code==401
    first=state()['workers'][0]['_id']
    job=state()['jobs'][0]['_id']
    post('settings',state()['settings'])
    add_area('Test West','Hyderabad')
    agent=post('register',dict(name='West',role='agent',phone='8111111111',area='Test West'))

    post('logout',{})
    assert client.get('/api/state').status_code==401
    worker_docs = dict(
        panCard=document, aadhaarFront=document, addressProof=document, addressProofType='Driving Licence',
        liveSelfie=document, selfieCaptureMode='live_camera', consentAccepted=True, document=document,
    )
    for n in range(3):
        post('register',dict(name='Synthetic worker',role='worker',phone=str(8222222220+n),area='Test West',address='1 Test Street',service='Plumbing',password=password,**worker_docs))
    login('8111111111')
    post('password',dict(current=password,password=secrets.token_urlsafe(20)))
    workers=state()['workers']
    assert len(workers)==3 and all(w['area']=='Test West' for w in workers)
    assert client.get('/api/document/'+first).status_code==403
    post('verify/'+first,dict(action='Approved'),403)
    import time
    visit='verify/'+workers[0]['_id']
    post(visit,dict(action='Visit',text=str(int(time.time())+900)),409)
    post(visit,dict(action='Approved'),409)
    def verify_docs(wid):
        for d_item in [x for x in state()['workerDocsByWorker'][wid] if not x['archived']]:
            post(f"verify/{wid}/document/{d_item['_id']}",dict(status='Verified',remarks='OK'))
    for w in workers[:2]:
        verify_docs(w['_id'])
        finish_visit(post,MongoClient(os.environ['MONGODB_URI'],directConnection=True).easyfix_test,w['_id'],'Synthetic site check')
    for w in workers[:2]:post('verify/'+w['_id'],dict(action='Approved'))
    assisted=dict(phone='8777777777',name='Assisted applicant',username='assisted',password=password,service='Plumbing',**worker_docs)
    post('agent/worker',dict(**assisted,area='Madhapur'),403)
    post('agent/worker',dict(**assisted,area='Test West'))
    assert len(state()['workers'])==4
    post('action/'+first,dict(action='Escalate',text='Denied'),403)
    post('action/'+workers[0]['_id'],dict(action='Escalate',text='Test concern'))
    assert any(x['action']=='Escalate' for x in state()['checks'])
    for n in range(3):
        login(str(8222222220+n))
        assert client.get('/api/document/'+first).status_code==403
        if n<2:
            post('worker/activate',{})
            post('areas',['Madhapur'],403)
            post('areas',['Test West'])
        post('location',dict(lng=78.39,lat=17.44),200 if n<2 else 409)
    post('register',dict(name='Other customer',role='customer',phone='8333333333',area='Madhapur',address='12 Test Street',password=password))
    login('8333333333')
    assert not state()['jobs']
    assert client.get('/api/invoice/'+job).status_code==403
    post('job/'+job,dict(action='Review',rating=5),403)
    key=post('book',dict(service='Plumbing',area='Test West',lng=78.39,lat=17.44,text='Tap',address='Test west'))
    post('job/'+key,dict(action='Cancelled'))
    assert state()['jobs'][0]['status']=='Cancelled'
    key=post('book',dict(service='Plumbing',area='Test West',lng=78.39,lat=17.44,text='Tap',address='Test west'))
    login('8222222220')
    post('job/'+key,dict(action='Decline'))
    assert not state()['offers']
    from app.services.engine import dispatch
    def expire():
        client.portal.call(db.service_requests.update_one,{'_id':key},{'$set':{'due':0}})
        client.portal.call(dispatch,key)
    expire()
    assert not state()['offers']
    declined=state()['user']['_id']
    login(os.environ['ADMIN_PHONE'],os.environ['ADMIN_PASSWORD'])
    post('job/'+key,dict(action='Manual offer',text=declined),409)
    post('job/'+key,dict(action='Cancelled',text='End decline test'))
    login('8333333333')
    key=post('book',dict(service='Plumbing',area='Test West',lng=78.39,lat=17.44,text='Reassign',address='Test west'))
    login('8222222221')
    post('job/'+key,dict(action='Accept'))
    post('action/'+key,dict(action='Reassign'))
    assert not state()['offers']
    login('8222222220')
    assert state()['offers'][0]['job']==key
    post('job/'+key,dict(action='Accept'))
    for action in ['On the way','Arrived','Inspection','Quotation pending']:
        post('job/'+key,dict(action=action,items={'labour':200}))
    login('8333333333')
    post('job/'+key,dict(action='Inspection'))
    assert state()['quotes'][0]['decision']=='Rejected'
    login('8222222220')
    post('job/'+key,dict(action='Quotation pending',items={'labour':100}))
    login('8333333333')
    post('job/'+key,dict(action='Quotation approved'))
    assert len(state()['quotes'])==2
    print('Decline exclusion, worker cancellation, reassignment and quotation revision passed')
    print('Refresh rotation, revocation, two localities, document and customer isolation, unverified worker denial and cancellation passed')
