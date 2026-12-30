from site_visit import finish_visit
import os,subprocess,tempfile,time,io,base64,secrets
from concurrent.futures import ThreadPoolExecutor
from pymongo import MongoClient
from service_areas import add_area, shape
from PIL import Image
from fastapi.testclient import TestClient

def test_flow():
    os.environ['SMS_PROVIDER']='local-test'
    os.environ['EASYFIX_MANUAL_TICK']='1'
    with tempfile.TemporaryDirectory() as path:
        proc=subprocess.Popen(['mongod','--dbpath',path,'--port','27197','--replSet','test','--bind_ip','127.0.0.1','--logpath',path+'/log'])
        try:
            mongo=MongoClient('mongodb://127.0.0.1:27197/?directConnection=true',serverSelectionTimeoutMS=8000)
            assert mongo.admin.command('serverStatus')['pid']==proc.pid
            mongo.admin.command('replSetInitiate',{'_id':'test','members':[{'_id':0,'host':'127.0.0.1:27197'}]})
            for _ in range(80):
                if mongo.admin.command('hello')['isWritablePrimary']:break
                time.sleep(.2)
            os.environ.update(MONGODB_URI='mongodb://127.0.0.1:27197',MONGODB_DATABASE='easyfix_test',JWT_SECRET=secrets.token_hex(32),ADMIN_PASSWORD='local-test-pass',ADMIN_PHONE='1000000000',REDIS_URL='redis://127.0.0.1:27196')
            from app.main import app
            from app.database.store import seed
            with TestClient(app) as c:
                c.portal.call(seed)
                flow(c,mongo.easyfix_test)
        finally:
            proc.terminate()
            proc.wait()

def flow(c,db):
    def post(url,data={},expected=200):
        db.limits.delete_many({'_id':{'$regex':'^(?!.*mobile)'}})
        url,data=shape(url,data)
        r=c.post('/api/'+url,json=data)
        assert r.status_code==expected,(url,r.text)
        return r.json()
    sessions={}
    def login(i):
        c.cookies.clear()
        if i not in sessions:
            post('login',dict(username='ADMIN' if not i else 'Test'+str(i),password='local-test-pass'))
            sessions[i]=dict(c.cookies)
        else:c.cookies.update(sessions[i])
        return sessions[i]
    def state():return c.get('/api/state').json()
    pos=dict(lat=17.44,lng=78.39)
    img=io.BytesIO()
    Image.new('RGB',(20,20)).save(img,'PNG')
    pic=base64.b64encode(img.getvalue()).decode()
    docs=dict(panCard=pic,aadhaarFront=pic,addressProof=pic,liveSelfie=pic,selfieCaptureMode='live_camera',consentAccepted=True)
    login(0)
    for i,role in enumerate(['agent','worker','worker','customer'],1):
        result=post('register',dict(username='test'+str(i),name='Person',role=role,phone=str(1000000000+i),password='local-test-pass',area='Madhapur',service='Plumbing',address='12 Test Street',**(docs if role=='worker' else {})))
    login(1)
    assert list(state())==['user']
    post('manage/area',dict(name='Blocked',detail='Test'),403)
    post('password',dict(current='local-test-pass',password='new-agent-pass'))
    sessions[1]=dict(c.cookies)
    assert base64.b64decode(c.get('/api/document/'+state()['workers'][0]['_id']).json())==img.getvalue()
    for w in state()['workers']:
        for x in state()['workerDocsByWorker'][w['_id']]:post('verify/'+w['_id']+'/document/'+x['_id'],dict(status='Verified',remarks='OK'))
        finish_visit(post,db,w['_id'])
        post('verify/'+w['_id'],dict(action='Approved',text='Checked'))
    tokens=[]
    for i in (2,3):
        tokens.append(login(i))
        post('location',pos,409)
        post('worker/activate')
        future=int(time.time())+4000
        post('windows',[[future,future+120],[future+1,future+600]],409)
        post('windows',[[future,future+120]])
        post('windows',[])
        post('location',pos)
    login(4)
    key=post('book',dict(**pos,service='Plumbing',area='Madhapur',address='Test home',text='Leak'))
    assert post('book',dict(**pos,service='Plumbing',area='Madhapur',address='Test home',text='Leak'))==key
    assert db.service_requests.count_documents({})==1
    assert 'otp' not in state()['jobs'][0]
    url='job/'+key
    def claim(t):
        headers={'cookie':'access='+t['access']}
        offer=c.get('/api/state',headers=headers).json()['offers'][0]
        assert 'address' not in offer and 'location' not in offer
        barrier.wait(timeout=5)
        return c.post('/api/'+url,json=dict(action='Accept'),headers=headers).status_code
    import threading
    barrier=threading.Barrier(2)
    with ThreadPoolExecutor(2) as pool:codes=list(pool.map(claim,tokens))
    assert sorted(codes)==[200,409]
    assert db.dispatch_offers.count_documents({})==0
    login(2+codes.index(409))
    post(url,dict(action='Arrived'),403)
    winner=2+codes.index(200)
    login(winner)
    assert 'otp' not in state()['jobs'][0]
    post(url,dict(action='Completed'),409)
    for action in ['On the way','Arrived','Inspection','Quotation pending']:post(url,dict(action=action,items={'labour':100}))
    login(4)
    post(url,dict(action='Quotation approved'))
    db.service_requests.update_one({'_id':key},{'$set':{'otpUntil':0}})
    login(winner)
    post(url,dict(action='OTP verified',otp='000000'),403)
    login(4)
    post(url,dict(action='Renew OTP'))
    otp=state()['jobs'][0]['otp']
    login(winner)
    post(url,dict(action='In progress'),409)
    post(url,dict(action='OTP verified',otp='000000'),403)
    post(url,dict(action='OTP verified',otp=otp))
    post(url,dict(action='In progress'))
    login(winner)
    post(url,dict(action='Awaiting payment'))
    login(4)
    post('order/'+key,{},503)
    post('payment/webhook',{},503)
    login(winner)
    post(url,dict(action='Cash received'))
    login(4)
    post('action/'+key,dict(action='Dispute',text='Cash amount differs'))
    post(url,dict(action='Paid'),409)
    login(0)
    post('action/'+state()['disputes'][0]['_id'],dict(action='Resolve',text='Amount agreed'))
    login(4)
    post(url,dict(action='Paid'))
    post(url,dict(action='Paid'),409)
    login(winner)
    post(url,dict(action='Completed'))
    post(url,dict(action='Completed'))
    assert c.get('/api/invoice/'+key).content.startswith(b'%PDF')
    login(4)
    post(url,dict(action='Review',rating=5))
    assert db.service_status_history.count_documents({'job':key,'status':'Completed'})==1
    assert db.invoices.find_one()['amount']==299
    assert db.worker_earnings.count_documents({})==1
    assert db.merit_scores.find_one()['level']=='Provisional'
    assert db.merit_scores.find_one()['metrics']['ratings']==100
    assert db.merit_score_history.count_documents({})==2
    login(0)
    assert state()['jobs'][0]['review']==5
    # Simulate a pre-ledger record only in the temporary test database.
    db.service_requests.update_one({'_id':key},{'$unset':{'paymentStatus':1,'settlementStatus':1,'ledgerVersion':1}})
    assert state()['pendingSettlements']==1 and state()['revenuePaise']==29900
    for kind in ('categories','localities'):
        assert '299.00' in c.get('/api/reports/'+kind).text
    post('action/'+key,dict(action='Settle',text='Blocked historical adjustment'),409)
    db.service_requests.update_one({'_id':key},{'$set':{'paymentStatus':'Paid','settlementStatus':'Pending','ledgerVersion':2}})
    add_area('Test region','Hyderabad')
    post('manage/service',dict(name='Windows',detail='Broken pane',fee=200))
    adjustment=dict(action='Adjust',amountPaise=100,text='Correction 1')
    post('action/'+key,adjustment)
    post('action/'+key,adjustment,409)
    post('action/'+key,dict(action='Settle',text='Test receipt'))
    assert db.settlements.find_one()['netPaise']==db.worker_earnings.find_one()['amountPaise']+100
    assert db.settlements.find_one()['amountPaise']==db.commissions.find_one()['amountPaise']-100
    assert db.settlements.find_one()['direction']=='Worker to platform'
    post('action/'+key,dict(adjustment,text='After settlement'),409)
    post('action/'+key,dict(action='Settle',text='Duplicate'),409)
    login(4)
    post('manage/service',dict(name='Windows',detail='Broken pane'),403)
    post('action/'+key,dict(action='Settle',text='Fake'),403)
    post('action/'+key,dict(action='Favourite'))
    post('action/'+key,dict(action='Dispute',text='Invoice question'))
    post('addresses',dict(**pos,address='Test home',area='Madhapur'))
    address_id=next(x['_id'] for x in state()['addresses'] if x['address']=='Test home')
    post('addresses/'+address_id,dict(**pos,address='Edited home',area='Madhapur'))
    assert {x['address'] for x in state()['addresses']}=={'12 Test Street','Edited home'}
    assert len(state()['favourites'])==1
    login(winner)
    assert len(state()['settlements'])==1
    post('skills',dict(name='Windows',detail='Experience'))
    skill=state()['skills'][0]['_id']
    post('action/'+skill,dict(action='Approve'),403)
    login(1)
    post('action/'+skill,dict(action='Approve'))
    login(winner)
    assert 'Windows' in state()['workers'][0]['skills']
    post('action/self',dict(action='Disable',text='Windows'))
    assert 'Windows' not in state()['workers'][0]['skills']
    login(0)
    post('action/'+next(d['_id'] for d in state()['disputes'] if d['status']=='Open'),dict(action='Resolve',text='Checked'))
    assert state()['disputes'][0]['status']=='Resolved'
    from app.services.engine import dispatch
    login(4)
    second=post('book',dict(**pos,service='Plumbing',area='Madhapur',address='Test home',text='Leak',scheduled=int(time.time())+600))
    # Workers are asked ahead of time for a scheduled booking; its rounds and reminders are covered by test_scheduling.
    assert db.dispatch_offers.count_documents({'job':second,'bookingType':'Scheduled'})==2
    post('book',dict(**pos,service='Plumbing',area='Madhapur',address='Test home',text='Leak',scheduled=int(time.time())+900),409)
    moved=int(time.time())+7200
    post('job/'+second,dict(action='Reschedule',scheduled=moved))
    assert db.service_requests.find_one({'_id':second})['scheduled']==moved
    post('job/'+second,dict(action='Cancelled',text='Changed plans'))
    assert not db.dispatch_offers.count_documents({})
    # An immediate booking moves from Worker to Worker as offers expire, then waits for the Admin.
    def expire():
        db.service_requests.update_one({'_id':second},{'$set':{'due':0}})
        c.portal.call(dispatch,second)
    db.workers.update_many({},{'$set':{'seen':0}})
    second=post('book',dict(**pos,service='Plumbing',area='Madhapur',address='Test home',text='Leak'))
    assert not db.dispatch_offers.count_documents({})
    for i in (2,3):
        login(i)
        post('location',pos)
    expire()
    db.dispatch_offers.update_many({},{'$set':{'until':0}})
    post('job/'+second,dict(action='Accept'),409)
    expire()
    expire()
    first=db.dispatch_offers.find_one()['worker']
    expire()
    assert db.dispatch_offers.find_one()['worker']!=first
    expire()
    assert db.service_requests.find_one({'_id':second})['status']=='Unassigned'

    login(0)
    post('job/'+second,dict(action='Manual offer',text=first))
    assert db.dispatch_offers.count_documents({'job':second})==1
    post('job/'+second,dict(action='Cancelled',text='No longer required'))
    assert db.dispatch_offers.count_documents({'job':second})==0
    login(4)
    post('action/'+key,dict(action='Refund',text='Review charge'))
    post('action/'+key,dict(action='ApproveRefund',text='No'),403)
    login(0)
    post('action/'+key,dict(action='ApproveRefund',text='Approved for review'))
    assert db.refunds.find_one()['status']=='Approved - transfer pending'
    from app.modules.verification import provider
    args=dict(phone='1000000004',purpose='recover')
    post('mobile/request',args)
    post('mobile/request',args,429)
    args.update(password='replacement-pass',code='000000')
    post('mobile/confirm',args,403)
    args['code']=provider.inbox[args['phone']]
    post('mobile/confirm',args)
    post('mobile/confirm',args,403)
    c.cookies.clear()
    post('login',dict(username='TEST4',password='local-test-pass'),401)
    post('login',dict(username='TEST4',password=args['password']))
    with c.websocket_connect('/api/live',headers={'origin':'http://testserver'}) as ws:
        assert ws.receive_json()['sync']==state()['user']['_id']

    customer=state()['user']['_id']
    db.notifications.insert_many([dict(_id=f'unread{i}',user=customer,message='Unread',at=i,read=False) for i in range(105)])
    assert state()['unread']==db.notifications.count_documents({'user':customer,'read':False})>100
    old=dict(c.cookies)
    credentials=dict(current='local-test-pass',password='temporary-pass')
    assert c.get('/api/reports/customers').status_code==403
    post('reset/'+customer,credentials,403)
    login(0)
    for kind in 'customers verification workers revenue commissions earnings settlements disputes requests cancellations categories localities'.split():
        r=c.get('/api/reports/'+kind)
        assert r.status_code==200 and 'password' not in r.text and 'text/csv' in r.headers['content-type']
    post('reset/'+customer,credentials)
    c.cookies.clear()
    c.cookies.update(old)
    assert c.get('/api/state').status_code==401
    post('refresh',{},401)
    c.cookies.clear()
    post('login',dict(username='TEST4',password='temporary-pass'))
    assert state()['user']['mustChange']
    post('password',dict(current='temporary-pass',password='permanent-pass'))
    assert not state()['user']['mustChange']
    post('register',dict(username='TEST4',name='Duplicate',role='customer',area='Madhapur',address='12 Test Street',phone='1234567890',password='duplicate-pass'),409)
    image=base64.b64encode(img.getvalue()).decode()
    path='files/profile/'+customer
    post(path,dict(image='invalid'),422)
    post(path,dict(image=image))
    item=c.get('/api/'+path).json()[0]['_id']
    assert c.get('/api/attachment/'+item).content==img.getvalue()
    login(1)
    assert c.get('/api/attachment/'+item).status_code==403
    config=dict(kind='service',name='Plumbing',areas=['Madhapur'],active=False)
    post('coverage',config,403)
    login(0)
    post('coverage',config)
    assert 'Plumbing' not in [x['_id'] for x in c.get('/api/catalog').json()['services']]
    post('coverage',dict(config,active=True,subcategories=['Kitchen'],problems=['Sink']))
    assert db.service_categories.find_one({'_id':'Plumbing'})['subcategories']==['Kitchen']
    assert 'secret' not in c.post('/api/login',json={'password':'secret'}).text
