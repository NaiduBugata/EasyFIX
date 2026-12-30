import asyncio, secrets
from decimal import Decimal, ROUND_HALF_UP
from app.services.performance import estimate,recalculate,distance
from fastapi import HTTPException
from pymongo.errors import DuplicateKeyError
from redis.asyncio import from_url
from app import config
from app.database.store import db,client,now,uid,redis_url
from app.services import merit,notices,scheduling
from app.services.catalog import skill_query

bus=from_url(redis_url,socket_connect_timeout=config.REDIS_WAIT,health_check_interval=30)
CHANNEL='easyfix:'+db.name  # live updates of this database only
listeners=set()

async def signal_change():
    for event in listeners:event.set()
    if config.WITHOUT_REDIS:return
    try:await asyncio.wait_for(bus.publish(CHANNEL,'sync'),config.REDIS_WAIT+.1)
    except Exception:pass
def require(ok,code=409):
    if not ok: raise HTTPException(code,'Action unavailable')

async def run(fn):
    try:
        async with client.start_session() as s:
            result=await s.with_transaction(fn)
    except DuplicateKeyError as exc:
        field=next(iter((exc.details or {}).get('keyPattern',{})),None)
        labels={'username':'Username','phone':'Mobile number','email':'Email address'}
        if field in labels:raise HTTPException(409,labels[field]+' already registered.')
        raise HTTPException(409,'This record already exists.')
    await signal_change()
    return result

# Customer-facing booking event texts (English, Telugu)
CUSTOMER_TEXT={
    'Requested':[('Your service request has been received.','మీ సేవా అభ్యర్థన అందింది.')],
    'Scheduled':[('Your service request has been received.','మీ సేవా అభ్యర్థన అందింది.')],
    'Unassigned':[('We could not find an available service professional for your booking.','మీ బుకింగ్ కోసం అందుబాటులో ఉన్న సేవా నిపుణుడు దొరకలేదు.')],
    'Assigned':[('A service professional has been assigned to your booking.','మీ బుకింగ్‌కు సేవా నిపుణుడు కేటాయించబడ్డారు.')],
    'On the way':[('Your service professional is on the way.','మీ సేవా నిపుణుడు దారిలో ఉన్నారు.')],
    'Arrived':[('Your service professional has arrived.','మీ సేవా నిపుణుడు చేరుకున్నారు.')],
    'Quotation pending':[('Your service quotation is ready for approval.','మీ సేవా కొటేషన్ ఆమోదానికి సిద్ధంగా ఉంది.')],
    'In progress':[('Your service is now in progress.','మీ సేవ ఇప్పుడు జరుగుతోంది.')],
    'Awaiting payment':[('Your service payment is pending.','మీ సేవా చెల్లింపు పెండింగ్‌లో ఉంది.')],
    'Paid':[('Your payment has been confirmed.','మీ చెల్లింపు నిర్ధారించబడింది.')],
    'Completed':[('Your EasyFIX service has been completed successfully.','మీ EasyFIX సేవ విజయవంతంగా పూర్తయింది.'),
                 ('Your service invoice is available.','మీ సేవా ఇన్వాయిస్ అందుబాటులో ఉంది.')],
    'Cancelled':[('Your booking has been cancelled.','మీ బుకింగ్ రద్దు చేయబడింది.')],
}

async def history(j,s,actor='system'):
    for person in {j['customer'],j.get('worker'),'admin'}-{None}:
        role='customer' if person==j['customer'] else 'admin' if person=='admin' else 'worker'
        await notices.status(s,person,role,j,CUSTOMER_TEXT.get(j['status']) if role=='customer' else None,actor)
    await db.service_status_history.insert_one(dict(_id=uid(),job=j['_id'],status=j['status'],actor=actor,at=now()),session=s)
    await db.service_requests.replace_one({'_id':j['_id']},j,session=s)

async def restore_worker_state(worker_id, s):
    w=await db.workers.find_one({'_id':worker_id},session=s)
    if not w:return
    cfg=await db.system_settings.find_one({'_id':'dispatch'},session=s) or {}
    fresh=cfg.get('fresh',90)
    pref=w.get('preferredState','online')
    if pref=='unavailable' and (not w.get('pauseUntil') or w['pauseUntil']>now()):
        target='unavailable'
    elif pref=='online' and w.get('activated') is not False and w.get('seen',0)>=now()-fresh:
        target='online'
    else:
        target='offline'
    await db.workers.update_one({'_id':worker_id},{'$set':{'state':target}},session=s)

async def eligible(j,distance):
    area=await db.localities.find_one({'_id':j['area']})
    # A location that was switched off takes no new bookings; those it already has are still served.
    if not area:return []
    assigned=await db.agent_assignments.distinct('agent',{'locality':j['area'],'active':True})
    if not assigned and area.get('agent'):assigned=[area['agent']]
    if not assigned:return []
    fresh=(j.get('config') or {}).get('fresh',90)
    target_at=j.get('scheduled') or now()
    scheduled=j.get('kind')=='scheduled'
    query={'activated':{'$ne':False},'state':{'$in':['online','busy']} if scheduled else 'online','agent':{'$in':assigned},
           '$or':[{'areas':j['area']},{'areas':{'$exists':False},'area':j['area']}],
           'skills':skill_query(j),'verified':True,'application':'Approved',
           'seen':{'$gte':now()-fresh},'_id':{'$nin':j['skip']}}
    by_locality=None
    if j.get('location'):
        # Workers without GPS (went online by locality) still qualify by locality, after nearby GPS workers.
        by_locality={**query,'locationSource':'locality'}
        query['location']={'$near':{'$geometry':j['location'],'$maxDistance':distance*1000}}
    def on_shift(w):
        windows=w.get('windows',[])
        return not windows or any(a<=now()<b for a,b in windows)
    async def free(w):
        if w.get('hasTypedDocs') and not ((w.get('documentStatus')=='Verified') and (w.get('physicalStatus')=='Verified')):
            return False
        if not await db.users.find_one({'_id':w['_id'],'active':True}):return False
        if scheduled:return not await scheduling.conflict(w['_id'],j)
        conflict=await db.service_requests.find_one({
            'worker':w['_id'],
            'status':{'$nin':['Completed','Cancelled','Unassigned']},
            '$or':[{'scheduled':{'$lte':0}},{'scheduled':{'$gt':target_at-3600,'$lt':target_at+3600}}]
        })
        return not conflict
    found=[w async for w in db.workers.find(query) if on_shift(w) and await free(w)]
    if by_locality:
        seen={w['_id'] for w in found}
        found+=[w async for w in db.workers.find(by_locality) if w['_id'] not in seen and on_shift(w) and await free(w)]
    return found

def merit_rank(w,j,replacement=False):
    """Scheduled ranking: replacements favour professionals who can reach the customer in the time left,
    then the nearer professional; merit points only break near-ties and never bypass eligibility."""
    dist=distance(w['location'],j['location']) if (j.get('location') and w.get('location')) else 10.0
    late=0
    if replacement and j.get('scheduled'):
        minutes=dist/max(1,(j.get('config') or {}).get('speed',20))*60
        late=int(now()+minutes*60>j['scheduled'])
    return late*1000+dist+.002*(100-w.get('meritPoints',100))

async def dispatch(key):
    j=await db.service_requests.find_one({'_id':key,'due':{'$lte':now()}})
    if not j:return
    if j.get('kind')=='scheduled':
        return await scheduling.process(j,eligible,merit_rank,run)
    cfg=j.get('config') or {}
    radii=cfg.get('radii',[2,5,10])
    seconds=cfg.get('seconds',30)
    stage=j['stage']+1
    radius=radii[min(stage,2)]
    pool=await eligible(j,radius)
    if stage<3:
        def rank(w):
            merit=w.get('merit',{})
            score=80 if merit.get('level','Provisional')=='Provisional' else merit['score']
            dist=distance(w['location'],j['location']) if (j.get('location') and w.get('location')) else (float(radius) if j.get('location') else 0.0)
            return dist+.005*(100-score)+.25*int(w.get('last',0)>now()-1800)+.002*(100-w.get('meritPoints',100))
        pool.sort(key=rank)
        if stage<2:pool=pool[:cfg.get('cohort',3)]
    async def update(s):
        nonlocal j
        j={**original,'skip':original['skip'][:]}
        if not await db.service_requests.find_one({'_id':key,'stage':stage-1,'due':j['due'],'skip':j['skip']},session=s):return
        await db.dispatch_offers.delete_many({'job':key},session=s)
        j.update(stage=stage,status='Searching',due=now()+seconds)
        if stage>=3:
            if not pool:
                j.update(status='Unassigned')
                j.pop('due')
                area_agents=await db.agent_assignments.distinct('agent',{'locality':j['area'],'active':True},session=s)
                for aid in ['admin',*area_agents]:
                    await notices.post(s,aid,f"Unassigned {notices.title_of(j)} request in {j['area']} (#{key[-6:]})",title='Booking not assigned',body=f"{notices.title_of(j)}, {j['area']}, {notices.ref_no(key)}",category='booking',job=key,event=f'{key}:unassigned:{stage}')
            else:
                j['skip'].append(pool[0]['_id'])
                j['status']='Acknowledgement required'
        for w in (pool[:1] if stage>=3 else pool):
            if not await db.workers.find_one_and_update({'_id':w['_id'],'state':'online','verified':True,'agent':w['agent'],'areas':w.get('areas')},{'$inc':{'offersIssued':1}},session=s):continue
            await notices.offer(s,w['_id'],j,j['due'],j.get('scheduled',0))
            travel=estimate(w['location'],j['location'],cfg.get('speed',20)) if (j.get('location') and w.get('location')) else {'km':None,'minutes':None}
            btype='Scheduled' if j.get('scheduled') else 'Immediate'
            await db.dispatch_offers.insert_one(dict(_id=key+w['_id'],worker=w['_id'],job=key,until=j['due'],area=j['area'],service=j['service'],serviceName=j.get('serviceName',''),professions=j.get('professions') or [j['service']],problem=j['problem'],fee=j['fee'],bookingType=btype,scheduled=j.get('scheduled',0),radius=radius,stage=stage,**travel),session=s)
        await history(j,s)
    original=j
    await run(update)

async def accept(key,user,decline=False):
    j=await db.service_requests.find_one({'_id':key})
    require(j)
    if j.get('worker')==user:return
    taken='This request was accepted by another professional.'
    gone='This request has expired or is no longer available.'
    if j.get('worker') and not decline:raise HTTPException(409,taken)
    offer=await db.dispatch_offers.find_one({'_id':key+user})
    if not offer or offer['until']<=now():raise HTTPException(409,gone)
    if decline:
        async def reject(s):
            require(await db.dispatch_offers.find_one_and_delete({'_id':offer['_id'],'stage':offer['stage'],'until':{'$gt':now()}},session=s))
            require(await db.service_requests.find_one_and_update({'_id':key,'stage':offer['stage'],'worker':None},{'$addToSet':{'skip':user,'declined':user}},session=s))
            await db.workers.update_one({'_id':user},{'$inc':{'offersDeclined':1}},session=s)
            await db.audit_logs.insert_one(dict(_id=uid(),actor=user,target=key,action='Decline',at=now()),session=s)
        await run(reject)
        return
    w=await db.workers.find_one({'_id':user})
    if j.get('kind')=='scheduled':
        require(w and user in [x['_id'] for x in await eligible({**j,'skip':j.get('cancelledWorkers',[])},offer['radius'])])
        return await scheduling.accept(j,user,offer,run)
    require(w and user in [x['_id'] for x in await eligible({**j,'skip':[]},offer['radius'])])
    async def assign(s):
        if not await db.dispatch_offers.find_one({'_id':key+user,'stage':offer['stage'],'until':{'$gt':now()}},session=s):
            other=await db.service_requests.find_one({'_id':key},{'worker':1},session=s)
            raise HTTPException(409,taken if other and other.get('worker') else gone)
        claimed=await db.service_requests.find_one_and_update({'_id':key,'stage':offer['stage'],'due':{'$gt':now()},'worker':None},{'$set':{'worker':user,'status':'Assigned'},'$unset':{'due':''}},return_document=True,session=s)
        if not claimed:raise HTTPException(409,taken)
        require(await db.workers.find_one_and_update(w,{'$set':{'state':'busy','last':now()},'$inc':{'offersAccepted':1}},session=s))
        window=(j.get('config') or {}).get('seconds',30)
        claimed['expected']=now()+60*((offer.get('minutes') or 10)+10)
        await db.service_assignments.insert_one(dict(_id=uid(),worker=user,job=key,active=True,response=max(0,now()+window-offer['until']),window=window),session=s)
        await db.dispatch_offers.delete_many({'job':key},session=s)
        await db.dispatch_offers.delete_many({'worker':user},session=s)
        await history(claimed,s,user)
    await run(assign)

steps={'Assigned':'On the way','Confirmed':'On the way','On the way':'Arrived','Arrived':'Inspection','Inspection':'Quotation pending','Quotation approved':'OTP verified','OTP verified':'In progress','In progress':'Awaiting payment','Awaiting payment':'Cash received','Paid':'Completed'}
async def advance(key,u,data):
    who=u['_id']
    async def change(s):
        j=await db.service_requests.find_one({'_id':key},session=s)
        require(j,404)
        worker=j.get('worker')==who
        customer=j['customer']==who
        require(customer or worker or (u['role']=='admin' and data.action=='Cancelled'),403)
        old=j['status']
        new=data.action
        if old=='Completed' and worker and new=='Completed':return
        if new=='Cash received':require(not j.get('onlineOrder'))
        if new=='Cancelled':
            if u['role']=='admin':
                require(data.text.strip(),422)
                j['cancelReason']=data.text
            require((customer or u['role']=='admin') and old in ['Requested','Searching','Acknowledgement required','Unassigned','Assigned','Scheduled','Awaiting Worker','Confirmed','Finding Replacement'])
            j.pop('due',None)
            j.pop('reminderDue',None)
            if j.get('sched'):j['sched']['open']=False
            await db.dispatch_offers.delete_many({'job':key},session=s)
        elif new=='Reschedule' and j.get('kind')=='scheduled':
            failed=old=='Unassigned' and (j.get('sched') or {}).get('failed')
            require(customer and (old in ['Scheduled','Awaiting Worker','Confirmed','Finding Replacement'] or failed))
            require(data.scheduled>now()+300 and data.scheduled!=j['scheduled'],422)
            require(not await db.service_requests.find_one({'_id':{'$ne':key},'customer':who,
                'scheduled':{'$gt':data.scheduled-3600,'$lt':data.scheduled+3600},
                'status':{'$nin':['Cancelled','Completed','Unassigned']}},session=s))
            previous=j.get('worker')
            if previous:
                j.setdefault('assignmentHistory',[]).append(dict(worker=previous,event='released',reason='Customer rescheduled',at=now(),actor=who))
                await scheduling.tell(s,previous,'worker_released',j)
            await db.dispatch_offers.delete_many({'job':key},session=s)
            j.pop('reminderDue',None)
            j.update(scheduled=data.scheduled,reminded=False,stage=j.get('stage',0)+1,**scheduling.restart(j))
            j['worker']=None
            new='Scheduled'
        elif new=='Reschedule':
            require(customer and old=='Scheduled' and j['due']>now())
            require(data.scheduled>now() and data.scheduled!=j['scheduled'],422)
            await db.users.update_one({'_id':who},{'$inc':{'scheduleVersion':1}},session=s)
            require(not await db.service_requests.find_one({'_id':{'$ne':key},'customer':who,
                'scheduled':{'$gt':data.scheduled-3600,'$lt':data.scheduled+3600},
                'status':{'$nin':['Cancelled','Completed','Unassigned']}},session=s))
            j.update(scheduled=data.scheduled,due=data.scheduled,reminded=False)
            new=old
        elif new=='Supplement pending':
            require(worker and old=='In progress')
            require(data.amount and data.text.strip(),422)
            quote=uid()
            items=dict(j['items'])
            items['additional']=items.get('additional',0)+data.amount
            await db.quotations.insert_one(dict(_id=quote,job=key,items=items,total=j['total']+data.amount,reason=data.text,at=now()),session=s)
            j['supplement']=dict(id=quote,amount=data.amount,reason=data.text)
        elif old=='Supplement pending':
            require(customer and new in ('Approve supplement','Reject supplement'))
            pending=j.pop('supplement')
            approved=new=='Approve supplement'
            quote=await db.quotations.find_one_and_update({'_id':pending['id'],'job':key,'decision':None},
                {'$set':dict(decision='Approved' if approved else 'Rejected',actor=who,decided=now())},session=s)
            require(quote)
            if approved:j.update(items=quote['items'],total=quote['total'])
            new='In progress'
        elif old=='Quotation approved' and new=='Renew OTP':
            require(customer and (j.get('otpUntil',0)<=now() or j.get('attempts',0)>=5))
            j.update(otp=str(secrets.randbelow(900000)+100000),otpUntil=now()+600,attempts=0)
            new=old
        elif old=='Quotation pending':
            require(customer and new in ('Quotation approved','Inspection'))
            latest=await db.quotations.find_one({'job':key,'decision':{'$exists':False}},sort=[('at',-1)],session=s)
            if latest:
                await db.quotations.update_one({'_id':latest['_id']},{'$set':{'decision':'Approved' if new=='Quotation approved' else 'Rejected','decided':now(),'actor':who}},session=s)
            if new=='Quotation approved':j.update(otp=str(secrets.randbelow(900000)+100000),otpUntil=now()+600,attempts=0)
        elif old=='Cash received':
            require(customer and new=='Paid')
            require(not await db.disputes.find_one({'job':key,'status':'Open'},session=s))
            j['paymentStatus']='Paid'
            await db.payments.insert_one(dict(_id=key,amount=j['total'],amountPaise=j['total']*100,method='cash',at=now(),locationId=j.get('locationId')),session=s)
        elif old=='Completed':
            require(customer and new=='Review' and 1<=data.rating<=5)
            if j.get('review') or await db.reviews.find_one({'_id':key},session=s):raise HTTPException(409,'You have already rated this service.')
            await db.reviews.insert_one(dict(_id=key,worker=j['worker'],rating=data.rating,text=data.text.strip(),at=now()),session=s)
            stars=[x['rating'] for x in await db.reviews.find({'worker':j['worker']},session=s).to_list()]
            await db.workers.update_one({'_id':j['worker']},{'$set':{'rating':sum(stars)/len(stars),'ratingCount':len(stars)}},session=s)
            j['review']=data.rating
            j['conduct']=data.conduct
            new=old
        else:
            require(worker and steps.get(old)==new)
            if old=='Confirmed':
                # A confirmed scheduled booking holds only a time slot; the worker becomes busy when they set off.
                if await db.service_assignments.find_one({'worker':who,'active':True},session=s):
                    raise HTTPException(409,'Finish your current job before starting this scheduled service.')
                await db.service_assignments.insert_one(dict(_id=uid(),worker=who,job=key,active=True,response=0,window=0,scheduled=True),session=s)
                await db.workers.update_one({'_id':who},{'$set':{'state':'busy','last':now()}},session=s)
                j.pop('reminderDue',None)
            if new=='Arrived':j['arrived']=now()
            if old=='Quotation approved':
                require(j.get('otpUntil',0)>now() and j.get('attempts',0)<5,403)
                if not secrets.compare_digest(j['otp'],data.otp):
                    await db.service_requests.update_one({'_id':key},{'$inc':{'attempts':1}},session=s)
                    return False
                j.pop('otp')
            if old=='Inspection':
                items=dict(data.items)
                if (j.get('pricing') or {}).get('type')=='fixed':items['labour']=j['pricing']['base']
                mat_rows=[dict(name=m.name.strip(),qty=m.qty,unitPrice=m.unitPrice,lineTotal=int((Decimal(str(m.qty))*Decimal(str(m.unitPrice))).quantize(Decimal(1),rounding=ROUND_HALF_UP))) for m in data.materialItems]
                if mat_rows:
                    items['materials']=sum(r['lineTotal'] for r in mat_rows)
                j['items']=items
                j['materialItems']=mat_rows
                j['inspectionNotes']=data.notes.strip()
                j['total']=j['fee']+sum(items.values())
                version=await db.quotations.count_documents({'job':key},session=s)+1
                await db.quotations.insert_one(dict(_id=uid(),job=key,version=version,fee=j['fee'],items=items,materialItems=mat_rows,notes=j['inspectionNotes'],total=j['total'],at=now()),session=s)
            if new=='Completed':
                require(await db.payments.find_one({'_id':key,'amount':j['total']},session=s))
                paise=int((Decimal(j['total'])*Decimal(str((j.get('config') or {}).get('commission',10)))).quantize(Decimal(1),rounding=ROUND_HALF_UP))
                cut=paise/100
                gross=j['total']*100
                j.update(settlementStatus='Pending',ledgerVersion=2,earningsPaise=gross-paise,earnings=(gross-paise)/100)
                for c,value in [('invoices',gross),('commissions',paise),('worker_earnings',gross-paise)]:
                    await db[c].insert_one(dict(_id=key,worker=who,amount=value/100,amountPaise=value,at=now(),locationId=j.get('locationId')),session=s)
        if new in ('Completed','Cancelled') and j.get('worker') and old!='Completed':
            held=await db.service_assignments.update_one({'job':key,'active':True},{'$set':{'active':False,'reason':u['role'] if new=='Cancelled' else 'completed'}},session=s)
            if held.modified_count or j.get('kind')!='scheduled':
                await restore_worker_state(j['worker'],s)
        await db.audit_logs.insert_one(dict(_id=uid(),actor=who,action=data.action,target=key,at=now()),session=s)
        j['status']=new
        if data.action=='Review':
            await db.service_requests.update_one({'_id':key},{'$set':{'review':j['review'],'conduct':j['conduct']}},session=s)
            await notices.post(s,j['worker'],'New review',body=f"{notices.title_of(j)}, {notices.ref_no(key)}",category='account',job=key,event=f'{key}:review')
        else:
            await history(j,s,who)
        if new=='Completed':
            await recalculate(j['worker'],s)
            await merit.apply(j['worker'],key,'completed',s)
    require(await run(change) is not False,403)


async def process_due(limit=0):
    """One scheduler pass: dispatch rounds that are due, at most `limit` of them, and availability reminders that are due.
    A short Redis lock keeps the Celery tick and the API fallback loop from running a pass at the same time;
    without Redis the transactions' state checks still prevent duplicate rounds."""
    locked=False
    try:
        if config.WITHOUT_REDIS:raise ConnectionError
        locked=bool(await bus.set('easyfix:due-lock:'+db.name,'1',nx=True,ex=20))
        if not locked:return
    except Exception:
        pass
    try:
        async for j in db.service_requests.find({'due':{'$lte':now()}},{'_id':1}).sort('due',1).limit(limit):
            await dispatch(j['_id'])
        await scheduling.tick(dispatch,run)
    finally:
        if locked:
            try:await bus.delete('easyfix:due-lock:'+db.name)
            except Exception:pass

async def manual_offer(key,worker,actor):
    job=await db.service_requests.find_one({'_id':key,'worker':None,
        'status':{'$in':['Unassigned','Searching','Acknowledgement required']}})
    require(job)
    cfg=job.get('config') or {}
    radius=max(cfg.get('radii',[2,5,10]))
    if worker in job.get('declined',[]):raise HTTPException(409,'This worker already declined this request.')
    pool=await eligible({**job,'skip':job.get('declined',[])},radius)
    chosen=next((w for w in pool if w['_id']==worker),None)
    require(chosen)
    async def send(s):
        row=await db.service_requests.find_one({'_id':key,'status':job['status'],'stage':job['stage'],'worker':None},session=s)
        require(row and worker not in row.get('declined',[]) and await db.workers.find_one(chosen,session=s))
        until=now()+cfg.get('seconds',30)
        row.update(stage=max(3,row['stage']+1),status='Acknowledgement required',due=until,skip=list(set(row.get('skip',[])+[worker])))
        await db.dispatch_offers.delete_many({'job':key},session=s)
        travel=estimate(chosen['location'],row['location'],cfg.get('speed',20)) if (row.get('location') and chosen.get('location')) else {'km':None,'minutes':None}
        btype='Scheduled' if row.get('scheduled') else 'Immediate'
        await db.workers.update_one({'_id':worker},{'$inc':{'offersIssued':1}},session=s)
        await db.dispatch_offers.insert_one(dict(_id=key+worker,job=key,worker=worker,until=until,
            stage=row['stage'],radius=radius,bookingType=btype,scheduled=row.get('scheduled',0),serviceName=row.get('serviceName',''),professions=row.get('professions') or [row['service']],**{k:row[k] for k in ('area','problem','fee','service')},**travel),session=s)
        await notices.offer(s,worker,row,until,row.get('scheduled',0))
        await db.audit_logs.insert_one(dict(_id=uid(),actor=actor,worker=worker,target=key,action='Manual offer',at=now()),session=s)
        await history(row,s,actor)
    await run(send)
