"""Run against the local EasyFIX development instance only."""
import sys
sys.path.insert(0,'tests')
from service_areas import add_area, choose_area, mark_service, nav_links, open_booking, register_worker
import io,secrets,re,time
from pymongo import MongoClient
from pathlib import Path
from PIL import Image
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[2]
import os
assert os.environ['MONGODB_DATABASE']=='easyfix_test'
accounts={role:dict(username=role,phone=str(9000000000+i),password=secrets.token_urlsafe(16)) for i,role in enumerate(['admin','agent','worker','customer'])}
accounts['admin']=dict(username='admin',phone=os.environ['ADMIN_PHONE'],password=os.environ['ADMIN_PASSWORD'])
url='http://127.0.0.1:5181'
buf=io.BytesIO()
Image.new('RGB',(80,80),'navy').save(buf,'PNG')
errors=[]

def click(p,label):
    scope(p).get_by_role('button',name=label,exact=True).first.click()

def scope(p):
    # An open detail window covers the cards behind it.
    dialog=p.get_by_role('dialog')
    return dialog.last if dialog.count() else p

def open_card(p,list_name):
    p.get_by_role('list',name=list_name).get_by_role('listitem').first.locator('h3').click()
    p.get_by_role('dialog').wait_for()

def close_card(p):
    p.keyboard.press('Escape')
    p.get_by_role('dialog').wait_for(state='hidden')

def view_identity(p):
    scope(p).get_by_role('tab',name='Verification',exact=True).click()
    p.locator('.ef-verify').wait_for()
    scope(p).get_by_role('button',name=re.compile('^(Check Document|Preview)')).first.click()
    p.locator('.ef-viewer-image').wait_for()
    p.keyboard.press('Escape')
    p.locator('.ef-viewer-image').wait_for(state='detached')

def approve(p,worker,d):
    check=p.get_by_role('button',name=re.compile('^Check Document'))
    check.first.wait_for()
    while check.count()>0:
        check.first.click()
        with p.expect_response(lambda r:'/document/' in r.url and r.request.method=='POST' and r.status==200):p.get_by_role('button',name='Verify',exact=True).click()
        p.wait_for_timeout(400)
    p.get_by_label('Visit date').fill('2030-01-15')
    p.get_by_label('Visit time').fill('10:30')
    click(p,'Schedule Visit')
    p.get_by_role('button',name='Complete Site Visit').wait_for()
    # The visit cannot be completed before its time, so the test database moves it into the past.
    for table,query in ((d.workers,{'_id':worker}),(d.verification_requests,{'worker':worker,'kind':'application'})):table.update_one(query,{'$set':{'visit':int(time.time())-60}})
    p.reload()
    p.get_by_role('listitem').first.locator('h3').click()
    p.get_by_role('tab',name='Verification',exact=True).click()
    p.get_by_label('Visit Observations').fill('Lives at the address')
    click(p,'Complete Site Visit')
    p.locator('.ef-step[data-done]',has_text='Physical Site Visit').wait_for()
    click(p,'Approve Worker')
    p.locator('.ef-step[data-done]',has_text='Final Approval').wait_for()

def fill(p,role):
    for k,v in accounts[role].items():
        if k=='phone' and not p.locator('input[name=phone]').count():continue
        p.locator('input[name='+k+']:visible').first.fill(v)

def state(p):
    return p.request.get(url+'/api/state').json()

def session(browser,role):
    p=browser.new_page(geolocation={'latitude':17.44,'longitude':78.39},permissions=['geolocation','camera'])
    p.set_default_timeout(13000)
    p.on('pageerror',lambda e:(print('Browser error',str(e)),errors.append(str(e))))
    p.on('response',lambda r:print('HTTP',r.status,r.url) if r.status>=400 and r.status!=401 else None)
    p.goto(url+'/'+role)
    return p

def login(p,role):
    fill(p,role)
    click(p,'Sign in')
    if role=='agent':
        p.fill('[name=current]',accounts[role]['password'])
        accounts[role]['password']=secrets.token_urlsafe(18)
        p.fill('[name=password]',accounts[role]['password'])
        click(p,'Change password')
    p.locator('[name=password]').wait_for(state='detached')
    p.locator('nav').first.wait_for()
    assert state(p)['user']['role']==role
    print(role,'authenticated')

def register(p,role):
    name='Development '+role
    if role=='agent':
        click(p,'Add Agent')
        p.locator('[name=name]').fill(name)
        p.get_by_role('dialog').get_by_label('Madhapur').check()
        fill(p,role)
        click(p,'Create agent')
        p.get_by_text('Agent created.',exact=False).wait_for()
        return
    p.goto(url+'/'+role+'/register')
    if role=='worker':
        demo_file=dict(name='demo.png',mimeType='image/png',buffer=buf.getvalue())
        register_worker(p,'Madhapur',demo_file,name,accounts[role]['username'],accounts[role]['phone'],accounts[role]['password'],pin=(17.44,78.39))
        return
    if role=='customer':
        p.locator('[name=name]').fill(name)
        p.locator('[name=username]').fill(accounts[role]['username'])
        p.locator('[name=password]').fill(accounts[role]['password'])
        click(p,'Create account')
        p.get_by_role('dialog').get_by_text('Choose your preferred language').wait_for()
        click(p,'Continue')
        p.get_by_role('dialog').get_by_text('Welcome! Set up your service address').wait_for()
        click(p,'Add Address')
        ad=p.get_by_role('dialog')
        ad.locator('[name=areaSearch]').fill('Madhapur')
        ad.locator('.ef-addr-loc-list button',has_text='Madhapur').first.click()
        ad.locator('[name=houseNo]').fill('12')
        ad.locator('[name=street]').fill('Test Street')
        ad.get_by_role('button',name='Save Address',exact=True).click()
        ad.wait_for(state='hidden')
        return p.wait_for_url('**/services')
    p.locator('[name=name]').fill(name)
    fill(p,role)
    p.fill('[name=confirmPassword]',accounts[role]['password'])
    choose_area(p,'Madhapur')
    p.fill('[name=address]','12 Test Street')
    p.get_by_label('Accept use of details').check()
    click(p,'Create account')
    p.get_by_text('Account created',exact=False).wait_for()

with sync_playwright() as driver:
    browser=driver.chromium.launch(args=['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream'])
    outage=browser.new_page()
    outage.route('**/api/catalog',lambda route:route.abort())
    outage.goto(url+'/customer')
    outage.get_by_role('button',name='Sign in',exact=True).wait_for()
    outage.keyboard.press('Escape')
    outage.get_by_text('Services could not be loaded.').wait_for()
    outage.close()
    print('catalog failure recovery UI passed')
    a=session(browser,'admin')
    login(a,'admin')
    def missing(role):return accounts[role]['phone'] not in [u['phone'] for u in state(a)['accounts']]
    if missing('agent'):
        a.goto(url+'/admin/Agents')
        register(a,'agent')
        a.get_by_role('list',name='Agents').get_by_text('Development agent').wait_for()
        add_area('New test zone','Test city')
        a.reload()
        click(a,'Add Agent')
        for k,v in dict(name='New locality agent',username='newlocal',email='agent@example.test',phone='8880000000',password=secrets.token_urlsafe(18)).items():
            a.fill('[name='+k+']',v)
        a.get_by_role('dialog').get_by_label('New test zone').check()
        click(a,'Create agent')
        a.get_by_role('list',name='Agents').get_by_text('New locality agent').wait_for()
        a.reload()
        a.get_by_role('list',name='Agents').get_by_text('New locality agent').wait_for()
        assert any(x['email']=='agent@example.test' for x in state(a)['accounts'] if x['username']=='newlocal')
        print('Agent creation with all existing areas occupied passed',flush=True)
    g=session(browser,'agent')
    login(g,'agent')
    w=session(browser,'worker')
    if missing('worker'):register(w,'worker')
    if not state(g)['workers'][0]['verified']:
        g.goto(url+'/agent/Applications')
        open_card(g,'Workers')
        view_identity(g)
        g.locator('summary',has_text='Other actions').click()
        g.get_by_role('button',name='Ask for corrected details',exact=True).click()
        scope(g).locator('textarea').fill('Upload a clearer copy')
        with g.expect_response(lambda r:'/api/verify/' in r.url and r.status==200):click(g,'Send to worker')
        g.get_by_role('dialog',name='Ask for corrected details?').wait_for(state='detached')
        close_card(g)
        g.get_by_text('No applications').wait_for()
        login(w,'worker')
        w.set_input_files('input[type=file]',dict(name='corrected.png',mimeType='image/png',buffer=buf.getvalue()))
        click(w,'Resubmit application')
        open_card(g,'Workers')
        view_identity(g)
        approve(g,state(g)['workers'][0]['_id'],MongoClient(os.environ['MONGODB_URI'],directConnection=True).easyfix_test)
        close_card(g)
        g.get_by_text('No applications').wait_for()
    with w.expect_response(lambda r:'/api/worker/activate' in r.url) as activated:click(w,'Activate worker account')
    assert activated.value.ok
    w.goto(url+'/worker/Professions')
    w.fill('[name=detail]','Two years of experience')
    click(w,'Request approval')
    g.goto(url+'/agent/Skills')
    g.get_by_role('list',name='Skill requests').get_by_role('listitem').first.click()
    click(g,'Approve')
    click(g,'Approve')
    g.get_by_role('dialog',name='Approve this request?').wait_for(state='detached')
    g.keyboard.press('Escape')
    w.get_by_role('button',name='Disable',exact=True).nth(1).wait_for()
    print('correction, activation and additional skill passed')
    w.goto(url+'/worker')
    if state(w)['workers'][0]['state']=='offline':w.get_by_role('switch',name='Go online').click()
    w.locator('.ef-avail[data-state=online],.ef-avail[data-state=busy]').wait_for()
    original=accounts['worker']
    accounts['worker']=dict(username='backupworker',phone='9777777701',password=secrets.token_urlsafe(16))
    other=session(browser,'worker')
    register(other,'worker')
    g.goto(url+'/agent/Applications')
    open_card(g,'Workers')
    view_identity(g)
    approve(g,next(x['_id'] for x in state(g)['workers'] if x['application']=='Pending'),MongoClient(os.environ['MONGODB_URI'],directConnection=True).easyfix_test)
    login(other,'worker')
    click(other,'Activate worker account')
    other.get_by_role('switch',name='Go online').click()
    other.get_by_role('switch',name='Go offline').wait_for()
    other.context.grant_permissions(['geolocation','notifications'])
    other.evaluate('''() => {
      window.rings=0
      const original=AudioContext.prototype.createOscillator
      AudioContext.prototype.createOscillator=function(){ window.rings++;return original.call(this) }
    }''')
    other.locator('h1').first.click()  # browsers allow sound after the first click
    accounts['worker']=original
    c=session(browser,'customer')
    if missing('customer'):register(c,'customer')
    else:login(c,'customer')
    if not any(x['status'] not in ('Completed','Cancelled') for x in state(c)['jobs']):
        c.goto(url+'/customer/Services')
        open_booking(c,'Tap Repair','Madhapur')
        c.fill('[name=text]','Test tap')
        if c.locator('input[type=tel]').count():c.fill('input[type=tel]',accounts['customer']['phone'])
        click(c,'Book service')
        c.wait_for_url('**/customer/Bookings')
    else:c.goto(url+'/customer/Bookings')
    print('booking submitted')
    j=state(c)['jobs'][0]
    if j['status']=='Unassigned':
        c.locator('.ef-booking').first.click()
        click(c,'Search again')
    if not j.get('worker'):
        w.get_by_role('button',name='Accept Request',exact=True).first.wait_for(timeout=65000)
        other.get_by_role('button',name='Accept Request',exact=True).first.wait_for()
        other.wait_for_function('window.rings > 0')
        with w.expect_response(lambda r:'/api/job/' in r.url and r.request.method=='POST') as claim:
            click(w,'Accept Request')
        assert claim.value.ok
        other.get_by_role('button',name='Accept Request',exact=True).first.wait_for(state='hidden')
        rings=other.evaluate('window.rings')
        other.wait_for_timeout(3300)
        assert other.evaluate('window.rings')==rings and not state(other)['offers']
        print('Second browser offer and Web Audio alarm stopped')
        other.close()
    w.goto(url+'/worker/Bookings')
    def stage():
        return state(c)['jobs'][0]['status']
    def step(page,label):
        with page.expect_response(lambda r:'/api/job/' in r.url and r.request.method=='POST') as resp:click(page,label)
        assert resp.value.ok,resp.value.text()
        print(label.encode('ascii','replace'))
    if stage()=='Assigned':step(w,'On the way')
    if stage()=='On the way':step(w,'Arrived')
    if stage()=='Arrived':step(w,'Inspection')
    if stage()=='Inspection':
        click(w,'Prepare quotation')
        w.fill('[name="items.labour"]','150')
        step(w,'Send quotation')
    if stage()=='Quotation pending':
        if not c.get_by_role('dialog').count():c.locator('.ef-booking').first.click()
        step(c,'Approve quotation')
    if stage()=='Quotation approved':
        otp=c.locator('.ef-otp b').inner_text()
        w.fill('[name=otp]',otp)
        step(w,'OTP verified')
        step(w,'In progress')
    if stage()=='In progress':
        w.get_by_text('Additional work',exact=True).click()
        w.get_by_placeholder('Reason for additional work').fill('Replace washer')
        w.get_by_placeholder('Extra cost in INR').fill('50')
        step(w,'Request extra work')
        step(c,'Approve extra work')
        assert state(c)['jobs'][0]['total']==j['fee']+200
        step(w,'Awaiting payment')
    if stage()=='Awaiting payment':step(w,'Confirm cash received')
    if stage()=='Cash received':step(c,'Confirm payment')
    if stage()=='Paid':
        with w.expect_response(lambda r:'/api/job/' in r.url) as completed:
            w.get_by_role('slider').first.press('End')
        assert completed.value.ok
    c.goto(url+'/customer/History')
    rate=c.get_by_role('dialog',name='Rate Your Professional')
    rate.locator('input[type=radio]').nth(4).check()
    rate.locator('textarea').fill('Local test review')
    step(c,'Submit Rating')
    rate.wait_for(state='detached')
    c.locator('.ef-booking').first.click()
    with c.expect_download() as pdf:
        c.get_by_text('Download invoice').first.click()
    assert pdf.value.path().read_bytes().startswith(b'%PDF')
    assert state(a)['jobs'][0]['review']==5
    assert state(w)['workers'][0]['rating']==5
    for p,role in [(a,'admin'),(g,'agent'),(w,'worker'),(c,'customer')]:
        p.goto(url+('/admin' if role!='admin' else '/customer'))
        p.wait_for_url(url+('/services' if role=='customer' else '/'+role))
        p.locator('nav').first.wait_for(state='attached')
        links=nav_links(p) if role!='customer' else [url+'/services',url+'/categories',url+'/help',*[url+'/customer/'+x for x in ('Bookings','Scheduled','History','Notifications','Profile','Addresses','Payments','Favourites','Reviews','Disputes')]]
        for link in links:
            p.goto(link)
            p.locator('main h1').first.wait_for()
            for width in [360,390,768,1024,1280,1366,1440,1920,2560]:
                p.set_viewport_size({'width':width,'height':900})
                p.evaluate("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))")
                if p.evaluate('document.documentElement.scrollWidth>innerWidth'):
                    print(width,link,p.evaluate("[...document.querySelectorAll('body *')].filter(x=>x.getBoundingClientRect().right>innerWidth).slice(0,5).map(x=>[x.tagName,x.className,x.getBoundingClientRect().right])"))
                    errors.append(link)
        print(role,len(links),'routes checked')
    assert not errors,errors
    browser.close()
