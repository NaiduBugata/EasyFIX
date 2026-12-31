from datetime import datetime, timedelta, timezone
from fastapi import HTTPException
from app.services.ledger import enrich, balance, paise
from typing import Literal
from pydantic import BaseModel, Field, model_validator
from fastapi import APIRouter, Depends
from app.schemas.forms import AreaRequest, AgentLocalityAssignment
from app.services.performance import recalculate
from app.services.catalog import known_profession
from app.services import checks, notices, scope
from app.services.allocation import allocate_verification_application, reallocate_agent_applications, recover_unassigned_allocations
from app.services.locations import active_locality, check_address_availability, check_destination, fits_city, log, set_status
from app.services.engine import db, run, now, uid, require, history, dispatch, signal_change, restore_worker_state

IST=timezone(timedelta(hours=5,minutes=30))


class Entry(BaseModel):
    name: str = Field(min_length=2,max_length=100,pattern=r'^[^$\x00]+$')
    detail: str = Field(min_length=2,max_length=300)
    fee: int = Field(default=0,ge=0,le=100000)
    te: str = Field(default='',max_length=100)


class Address(BaseModel):
    label: Literal['Home', 'Work', 'Other'] = 'Home'
    houseNo: str = Field(default='', max_length=80)
    street: str = Field(default='', max_length=200)
    landmark: str = Field(default='', max_length=200)
    state: str = Field(default='', max_length=80)
    stateCode: str = Field(default='', max_length=20)
    district: str = Field(default='', max_length=80)
    districtCode: str = Field(default='', max_length=20)
    city: str = Field(default='', max_length=100)
    cityId: str = Field(default='', max_length=300)
    area: str = Field(min_length=1, max_length=120)
    placeId: str = Field(default='', max_length=120)
    pinCode: str = Field(default='', max_length=10, pattern=r'^$|^[0-9]{4,10}$')
    address: str = Field(default='', max_length=300)
    lng: float | None = Field(default=None, ge=-180, le=180, allow_inf_nan=False)
    lat: float | None = Field(default=None, ge=-90, le=90, allow_inf_nan=False)
    isDefault: bool = False

    @model_validator(mode='after')
    def validate_address_fields(self):
        if (self.lng is None) != (self.lat is None):
            raise ValueError('Both latitude and longitude are required when setting coordinates.')
        if not self.area.strip():
            raise ValueError('Select or enter a locality / service region.')
        parts = [self.houseNo.strip(), self.street.strip(), self.landmark.strip(), self.area.strip(), self.city.strip(), self.district.strip(), self.state.strip(), self.pinCode.strip()]
        seen = []
        for p in parts:
            if p and p not in seen:
                seen.append(p)
        combined = ', '.join(seen)
        if not self.address.strip() and combined:
            self.address = combined[:300]
        if len(self.address.strip()) < 2:
            raise ValueError('Provide a valid locality or address.')
        return self


class AddressSetup(BaseModel):
    action: Literal['skip', 'complete']


class LanguageSetup(BaseModel):
    language: Literal['en', 'te', 'te-Latn'] = 'en'


class Coverage(BaseModel):
    kind:Literal['area','service']
    name:str
    active:bool
    areas:list[str]=Field(default_factory=list,max_length=200)
    agent:str|None=None
    problems:list[str]=Field(default_factory=list,max_length=50)
    subcategories:list[str]=Field(default_factory=list,max_length=50)

class Decision(BaseModel):
    amountPaise:int=Field(default=0,ge=-10000000,le=10000000)
    action: Literal['Adjust','Escalate','Approve','Reject','ApproveArea','RejectArea','Enable','Disable','Suspend','Reactivate','Retry','Reassign','Favourite','Remove','Dispute','Resolve','Uphold','Refund','ApproveRefund','RejectRefund','Read','Unread','Settle','Transfer','Allocate','Reallocate','RetryAllocation']
    text: str = Field(default='',max_length=500)
    reason: str = Field(default='',max_length=300)


async def audit(s,u,action,key):
    await db.audit_logs.insert_one(dict(_id=uid(),actor=u['_id'],action=action,worker=key,at=now()),session=s)


async def notify(s,person,message,**kw):
    await notices.post(s,person,message,**kw)


async def extras(result,u):
    role,key=u['role'],u['_id']
    # An Admin no longer sees what was sent about a location that has been taken away from them.
    own={'user':key}
    every=scope.everything(u)
    if role=='admin' and every is not None:own['locationId']={'$in':every['ids']}
    result['unread']=await db.notifications.count_documents({**own,'read':False})
    offers={x['_id'] for x in result.get('offers',[])}
    result['notifications']=[notices.present(x,offers) async for x in db.notifications.find(own).sort('at',-1).limit(100)]
    if role=='admin':
        result['allServices']=await db.service_categories.find().to_list()
        limit=u.get('scope')
        areas=limit['areas'] if limit else None
        inside=[w['_id'] for w in result['workers'] if not w.get('limited')]
        staff=await scope.agents(u)
        result['accounts']=await db.users.find({} if limit is None else {'$or':[{'_id':{'$in':[key,*staff,*(w['_id'] for w in result['workers']),*(j['customer'] for j in result['jobs'])]},'role':{'$ne':scope.SUPER}},{'role':'customer','area':{'$in':areas}}]},{'name':1,'role':1,'phone':1,'username':1,'email':1,'active':1,'lastAllocatedAt':1,'created':1,'area':1}).sort('created',-1).to_list()
        if limit is not None:
            outside={w['_id'] for w in result['workers'] if w.get('limited')}
            for x in result['accounts']:
                if x['_id'] in outside:
                    for field in ('phone','email','username'):x.pop(field,None)
        # Forms save complete lists of locations, so these are never cut down to the one being looked at.
        result['areas']=await db.localities.find({} if every is None else {'_id':{'$in':every['areas']}}).to_list()
        result['agentAssignments']=await db.agent_assignments.find({'active':True,**({} if every is None else {'locality':{'$in':every['areas']}})}).to_list()
        raw_apps=await db.verification_requests.find({'kind':'application',**({} if limit is None else {'worker':{'$in':inside}})}).sort('submittedAt',1).to_list()
        w_map={w['_id']:w for w in result['workers']}
        enriched_apps=[]
        for ap in raw_apps:
            wk=w_map.get(ap['worker'],{})
            ap['workerPhone']=wk.get('phone','')
            ap['profession']=wk.get('requested','')
            ap['additionalProfessions']=wk.get('requestedAdditional',[])
            ap['city']=ap.get('city') or wk.get('city','')
            ap['workerAddress']=ap.get('workerAddress') or wk.get('address','')
            ap['preferredAreas']=ap.get('preferredAreas') or wk.get('preferredAreas',[])
            ap['location']=ap.get('location') or wk.get('location')
            ap['workerExperience']=wk.get('experience','')
            ap['visit']=wk.get('visit')
            ap['observation']=wk.get('observation','')
            ap['remarks']=wk.get('remarks',ap.get('remarks',''))
            ap['hasTypedDocs']=ap.get('hasTypedDocs',wk.get('hasTypedDocs',False))
            ap['documentChecklist']=ap.get('documentChecklist') or wk.get('documentChecklist')
            ap['panMasked']=ap.get('panMasked') or wk.get('panMasked','')
            ap['aadhaarMasked']=ap.get('aadhaarMasked') or wk.get('aadhaarMasked','')
            ap['consent']=ap.get('consent') or wk.get('consent')
            enriched_apps.append(ap)
        result['applications']=enriched_apps
        result['allocationHistory']=await db.allocation_history.find({} if limit is None else {'worker':{'$in':inside}}).sort('at',-1).limit(200).to_list()
        result['checks']=await db.verification_requests.find({'kind':{'$ne':'application'},**({} if limit is None else {'worker':{'$in':inside}})}).sort('at',-1).to_list()
        agents_list=[a for a in result['accounts'] if a.get('role')=='agent']
        assigns_by_agent={}
        for row in result['agentAssignments']:
            assigns_by_agent.setdefault(row['agent'],[]).append(row['locality'])
        apps_by_agent={}
        for ap in enriched_apps:
            if ap.get('agent'):
                apps_by_agent.setdefault(ap['agent'],[]).append(ap)
        workloads=[]
        avail_cnt=occ_cnt=0
        for ag in agents_list:
            my_apps=apps_by_agent.get(ag['_id'],[])
            unres=[a for a in my_apps if not a.get('closed')]
            pend_doc=sum(1 for a in unres if a.get('documentStatus')=='Pending')
            pend_phys=sum(1 for a in unres if a.get('physicalStatus')!='Verified')
            corr_cnt=sum(1 for a in unres if a.get('status')=='Correction Required')
            app_cnt=sum(1 for a in my_apps if a.get('status')=='Approved')
            rej_cnt=sum(1 for a in my_apps if a.get('status') in ('Rejected','Cancelled'))
            is_active=bool(ag.get('active',True))
            w_status='Inactive' if not is_active else ('Available' if len(unres)==0 else 'Occupied')
            if is_active:
                if len(unres)==0:avail_cnt+=1
                else:occ_cnt+=1
            workloads.append(dict(
                agent=ag['_id'],name=ag.get('name',''),username=ag.get('username',''),phone=ag.get('phone',''),
                active=is_active,localities=sorted(assigns_by_agent.get(ag['_id'],[])),
                totalAllocated=len(my_apps),unresolved=len(unres),pendingDocument=pend_doc,
                pendingPhysical=pend_phys,correctionRequired=corr_cnt,approved=app_cnt,rejected=rej_cnt,
                lastAllocatedAt=ag.get('lastAllocatedAt') or 0,workloadStatus=w_status,
            ))
        result['agentWorkloads']=workloads
        result['allocationStats']=dict(
            totalApplications=len(enriched_apps),
            allocatedApplications=sum(1 for a in enriched_apps if a.get('agent')),
            unassignedApplications=sum(1 for a in enriched_apps if not a.get('agent') and not a.get('closed')),
            pendingVerifications=sum(1 for a in enriched_apps if not a.get('closed')),
            pendingDocument=sum(1 for a in enriched_apps if not a.get('closed') and a.get('documentStatus')=='Pending'),
            pendingPhysical=sum(1 for a in enriched_apps if not a.get('closed') and a.get('physicalStatus')!='Verified'),
            correctionRequired=sum(1 for a in enriched_apps if a.get('status')=='Correction Required'),
            approved=sum(1 for a in enriched_apps if a.get('status')=='Approved'),
            rejected=sum(1 for a in enriched_apps if a.get('status') in ('Rejected','Cancelled')),
            availableAgents=avail_cnt,
            occupiedAgents=occ_cnt,
        )
        result['commissions']=await db.commissions.find(scope.jobs(u)).to_list()
    if role=='worker':
        w_doc=result['workers'][0] if result['workers'] else {}
        result['allowedAreas']=await db.agent_assignments.distinct('locality',{'agent':w_doc.get('agent'),'active':True}) if w_doc.get('agent') else ([w_doc['area']] if w_doc.get('area') else [])
        app_doc=await db.verification_requests.find_one({'kind':'application','worker':key})
        result['application']=app_doc
        result['areaRequests']=await db.area_approval_requests.find({'worker':key}).sort('at',-1).to_list()
        doc_status=(app_doc or {}).get('documentStatus') or w_doc.get('documentStatus') or 'Pending'
        docs_list=[]
        primary_id=await db.verification_documents.find_one({'_id':key,'kind':{'$exists':False}},{'uploaded':1,'size':1,'format':1,'mimeType':1})
        if primary_id and not w_doc.get('hasTypedDocs'):
            docs_list.append(dict(_id=key,kind='identity',label='Identity Proof',mandatory=True,archived=False,status=doc_status,verificationStatus=doc_status,uploaded=primary_id.get('uploaded',0),size=primary_id.get('size',0),format=primary_id.get('format','PNG'),mimeType=primary_id.get('mimeType','image/png')))
        label_map={'identity':'Identity Proof (Previous)','profile':'Profile Photograph','address':'Address Proof','certificate':'Business / Professional Licence','pan':'PAN Card','aadhaar_front':'Aadhaar Card (Front)','aadhaar_back':'Aadhaar Card (Back)','alt_identity':'Alternative Identity Document','selfie':'Live Selfie'}
        all_kinds=['pan','aadhaar_front','aadhaar_back','alt_identity','address','certificate','selfie','identity','profile']
        async for item in db.verification_documents.find({'owner':key,'kind':{'$in':all_kinds}},{'kind':1,'docLabel':1,'docSubtype':1,'captureMode':1,'mandatory':1,'verificationStatus':1,'verificationRemarks':1,'verifiedBy':1,'verifiedAt':1,'uploaded':1,'size':1,'format':1,'mimeType':1,'archived':1,'archivedAt':1}).sort('uploaded',-1):
            is_arch=bool(item.get('archived'))
            v_status=item.get('verificationStatus') or doc_status
            docs_list.append(dict(
                _id=item['_id'],kind=item['kind'],label=item.get('docLabel') or label_map.get(item['kind'],item['kind']),
                subtype=item.get('docSubtype',''),captureMode=item.get('captureMode',''),
                mandatory=bool(item.get('mandatory',False)),archived=is_arch,archivedAt=item.get('archivedAt'),
                status='Archived' if is_arch else v_status,verificationStatus='Archived' if is_arch else v_status,
                remarks=item.get('verificationRemarks',''),verifiedBy=item.get('verifiedBy'),verifiedAt=item.get('verifiedAt'),
                uploaded=item.get('uploaded',0),size=item.get('size',0),format=item.get('format','PNG'),
                mimeType=item.get('mimeType','application/pdf' if item.get('format')=='PDF' else 'image/'+str(item.get('format','PNG')).lower()),
            ))
        result['workerDocs']=docs_list
    if role=='customer':
        raw_addrs=await db.saved_addresses.find({'user':key}).sort([('isDefault',-1),('createdAt',1)]).to_list()
        if raw_addrs and not any(x.get('isDefault') for x in raw_addrs):
            # Mark a consistent default for legacy single/multi addresses without an explicit flag.
            match=next((x for x in raw_addrs if x.get('area')==u.get('area') and x.get('address')==u.get('address')),raw_addrs[0])
            match['isDefault']=True
        enriched=[]
        for addr in raw_addrs:
            avail=await check_address_availability(addr)
            enriched.append({**addr,'label':addr.get('label') or 'Home','isDefault':bool(addr.get('isDefault')),'availability':avail})
        result['addresses']=enriched
        result['favourites']=await db.workers.find({'_id':{'$in':u.get('favourites',[])}},{'name':1,'skills':1,'rating':1,'ratingCount':1}).to_list()
    if role!='customer':
        ids=[w['_id'] for w in result['workers'] if not w.get('limited')]
        result['checks']=await db.verification_requests.find({'worker':{'$in':ids},'kind':{'$ne':'application'}}).sort('at',-1).to_list()
        if role in ('admin','agent'):
            if role=='agent':
                raw_agent_apps=await db.verification_requests.find({'kind':'application','agent':key}).sort('submittedAt',1).to_list()
                w_map={w['_id']:w for w in result['workers']}
                for ap in raw_agent_apps:
                    wk=w_map.get(ap['worker'],{})
                    ap['workerName']=ap.get('workerName') or wk.get('name','')
                    ap['workerAddress']=ap.get('workerAddress') or wk.get('address','')
                    ap['location']=ap.get('location') or wk.get('location')
                result['applications']=raw_agent_apps
            label_map={'identity':'Identity Proof (Previous)','profile':'Profile Photograph','address':'Address Proof','certificate':'Business / Professional Licence','pan':'PAN Card','aadhaar_front':'Aadhaar Card (Front)','aadhaar_back':'Aadhaar Card (Back)','alt_identity':'Alternative Identity Document','selfie':'Live Selfie'}
            docs_by_w={}
            apps_by_w={x['worker']:x for x in result.get('applications',[])} if role=='agent' else {}
            workers_by_id={w['_id']:w for w in result['workers']}
            async for item in db.verification_documents.find({'owner':{'$in':ids},'kind':{'$in':['pan','aadhaar_front','aadhaar_back','alt_identity','address','certificate','selfie','profile','identity']}},{'owner':1,'kind':1,'docLabel':1,'docSubtype':1,'captureMode':1,'mandatory':1,'verificationStatus':1,'verificationRemarks':1,'verifiedBy':1,'verifiedAt':1,'uploaded':1,'size':1,'format':1,'mimeType':1,'archived':1,'locked':1,'archivedAt':1}).sort('uploaded',-1):
                is_arch=bool(item.get('archived'))
                v_st=item.get('verificationStatus') or 'Pending'
                final=role=='agent' and item['kind']!='profile' and checks.is_final(workers_by_id.get(item['owner']),apps_by_w.get(item['owner']),item)
                docs_by_w.setdefault(item['owner'],[]).append(dict(
                    final=final,
                    _id=item['_id'],kind=item['kind'],label=item.get('docLabel') or label_map.get(item['kind'],item['kind']),
                    subtype=item.get('docSubtype',''),captureMode=item.get('captureMode',''),
                    mandatory=bool(item.get('mandatory',False)),archived=is_arch,archivedAt=item.get('archivedAt'),
                    status='Archived' if is_arch else v_st,verificationStatus='Archived' if is_arch else v_st,
                    remarks=item.get('verificationRemarks',''),verifiedBy=item.get('verifiedBy'),verifiedAt=item.get('verifiedAt'),
                    uploaded=item.get('uploaded',0),size=item.get('size',0),format=item.get('format','PNG'),
                    mimeType=item.get('mimeType','application/pdf' if item.get('format')=='PDF' else 'image/'+str(item.get('format','PNG')).lower()),
                ))
            if role=='agent':
                reviewers={x for rows in docs_by_w.values() for x in (r['verifiedBy'] for r in rows) if x}
                names={x['_id']:x.get('name','') async for x in db.users.find({'_id':{'$in':list(reviewers)}},{'name':1})}
                for rows in docs_by_w.values():
                    for r in rows:r['verifiedByName']=names.get(r['verifiedBy'],'')
            result['workerDocsByWorker']=docs_by_w
            result['serviceHistory']=await db.service_requests.find({'worker':{'$in':ids},**(scope.jobs(u) if role=='admin' else {})},{'worker':1,'area':1,'service':1,'serviceName':1,'created':1,'status':1}).sort('created',-1).to_list()
            result['areaRequests']=await db.area_approval_requests.find({'worker':{'$in':ids}}).sort('at',-1).to_list()
        result['skills']=await db.skill_approval_requests.find({'worker':{'$in':ids}}).to_list()
    ids=[j['_id'] for j in result['jobs']]
    result['refunds']=await db.refunds.find({'job':{'$in':ids}}).to_list() if role in ('admin','customer') else []
    result['disputes']=await db.disputes.find({'job':{'$in':ids}}).to_list()
    # Agents also see every rating of the Workers they verified, whichever locality it was earned in.
    rated=[w['_id'] for w in result['workers']] if role=='agent' else []
    result['reviews']=await db.reviews.find({'$or':[{'_id':{'$in':ids}},{'worker':{'$in':rated}}]} if rated else {'_id':{'$in':ids}}).sort('at',-1).to_list()
    if role!='customer':
        counts={x['_id']:x async for x in await db.reviews.aggregate([{'$match':{'worker':{'$in':[w['_id'] for w in result['workers']]}}},{'$group':{'_id':'$worker','n':{'$sum':1},'avg':{'$avg':'$rating'}}}])}
        for w in result['workers']:
            w['ratingCount']=counts.get(w['_id'],{}).get('n',0)
            w['rating']=counts.get(w['_id'],{}).get('avg')
    result['timeline']=await db.service_status_history.find({'job':{'$in':ids}}).sort('at',1).to_list()
    result['quotes']=await db.quotations.find({'job':{'$in':ids}}).sort('at',1).to_list()
    if role in ('worker','admin'):
        result['settlements']=await db.settlements.find(scope.jobs(u) if role=='admin' else {'worker':key}).to_list()


    if role!='agent':
        await enrich(result,role)
    if role=='worker':
        w_doc=result['workers'][0] if result['workers'] else {}
        stamp=now()
        today_dt=datetime.fromtimestamp(stamp,IST).date()
        day_start=int(datetime(today_dt.year,today_dt.month,today_dt.day,tzinfo=IST).timestamp())
        week_start=day_start-6*86400
        month_start=day_start-29*86400
        completed_jobs=[j for j in result['jobs'] if j.get('status')=='Completed']
        earnings_rows={e['_id']:e async for e in db.worker_earnings.find({'worker':key})}
        today_p=week_p=month_p=gross_p=comm_p=net_p=cash_p=due_p=settled_p=0
        by_service={}
        history=[]
        settled_map={s['_id']:s for s in result.get('settlements',[])}
        for j in completed_jobs:
            ledger=j.get('ledger')
            erow=earnings_rows.get(j['_id'])
            at_ts=erow.get('at',j.get('created',0)) if erow else j.get('created',0)
            jp_gross=ledger['grossPaise'] if ledger else int((j.get('total') or 0)*100)
            jp_comm=ledger['commissionPaise'] if ledger else max(0,jp_gross-(paise(erow) if erow else jp_gross))
            jp_net=ledger['netPaise'] if ledger else (paise(erow) if erow else max(0,jp_gross-jp_comm))
            jp_held=ledger['workerHeldPaise'] if ledger else (jp_gross if j.get('paymentMethod','cash')=='cash' else 0)
            gross_p+=jp_gross; comm_p+=jp_comm; net_p+=jp_net; cash_p+=jp_held
            if j['_id'] in settled_map:
                settled_p+=settled_map[j['_id']].get('amountPaise',0)
            elif ledger and ledger.get('direction')=='Worker to platform':
                due_p+=ledger.get('duePaise',0)
            if at_ts>=day_start:today_p+=jp_net
            if at_ts>=week_start:week_p+=jp_net
            if at_ts>=month_start:month_p+=jp_net
            svc=by_service.setdefault(j.get('service','Other'),{'service':j.get('service','Other'),'count':0,'netPaise':0,'grossPaise':0})
            svc['count']+=1; svc['netPaise']+=jp_net; svc['grossPaise']+=jp_gross
            history.append(dict(job=j['_id'],at=at_ts,method=j.get('paymentMethod',''),netPaise=jp_net))
        # What customers have paid for this worker's services, from the payment records. It is not what the worker earned.
        received={'cash':0,'online':0}
        for j in result['jobs']:
            if j.get('paymentStatus')=='Paid':received['cash' if j.get('paymentMethod')=='cash' else 'online']+=j.get('paidPaise',0)
        result['payoutSummary']=dict(todayPaise=today_p,weekPaise=week_p,monthPaise=month_p,grossPaise=gross_p,
            commissionPaise=comm_p,netPaise=net_p,cashCollectedPaise=cash_p,commissionDuePaise=due_p,settledPaise=settled_p,
            onlinePaidPaise=received['online'],cashPaidPaise=received['cash'],history=sorted(history,key=lambda x:x['at'],reverse=True),
            byService=sorted(by_service.values(),key=lambda x:x['netPaise'],reverse=True))
        assignments=await db.service_assignments.find({'worker':key}).to_list()
        issued=w_doc.get('offersIssued',0)
        accepted=w_doc.get('offersAccepted',0)
        declined=w_doc.get('offersDeclined',0)
        cancelled_w=sum(1 for a in assignments if not a.get('active') and a.get('reason')=='worker')
        total_assign=len(assignments)
        responses=[a['response'] for a in assignments if 'response' in a and a.get('reason')!='customer']
        punctual=[int(j['arrived']<=j['expected']) for j in completed_jobs if 'arrived' in j and 'expected' in j]
        result['offerStats']=dict(received=issued,accepted=accepted,declined=declined,
            withdrawnOrExpired=max(0,issued-accepted-declined),
            acceptanceRate=round(100*accepted/issued,1) if issued else None,
            completed=len(completed_jobs),cancelled=sum(1 for j in result['jobs'] if j.get('status')=='Cancelled'),
            cancelledByWorker=cancelled_w,
            cancellationRate=round(100*cancelled_w/(len(completed_jobs)+cancelled_w),1) if (len(completed_jobs)+cancelled_w) else 0.0,
            avgResponseSec=round(sum(responses)/len(responses),1) if responses else None,
            onTimeRate=round(100*sum(punctual)/len(punctual),1) if punctual else None,
            avgRating=w_doc.get('rating'),totalAssignments=total_assign)


def routes(auth):
    router=APIRouter(prefix='/api')
    me=Depends(auth)

    @router.post('/manage/{kind}')
    async def manage(kind:Literal['service','area'],a:Entry,u=me):
        scope.need_super(u)
        async def save(s):
            if kind=='area':
                raise HTTPException(409,'Choose service locations from the directory: Service Locations, Add Location.')
            else:
                for table in ['service_subcategories','problem_types']:
                    await db[table].update_one({'_id':a.detail if table=='problem_types' else a.name},{'$set':{'service':a.name}},upsert=True,session=s)
                last=await db.service_categories.find_one({},{'order':1},sort=[('order',-1)],session=s)
                place=(last or {}).get('order',-1)+1
                await db.professions.update_one({'_id':a.name},{'$setOnInsert':dict(name=a.name,te=a.te or a.name,service=a.name,kind='profession',order=place,active=True,archived=False,rev=1)},upsert=True,session=s)
                await db.service_categories.update_one({'_id':a.name},{'$set':dict(problem=a.detail,fee=a.fee,te=a.te or a.name),'$inc':{'rev':1},'$setOnInsert':dict(name=a.name,order=place,active=True,archived=False)},upsert=True,session=s)
            await audit(s,u,kind,a.name)
        await run(save)

    @router.post('/coverage')
    async def coverage(a:Coverage,u=me):
        if a.kind=='service':scope.need_super(u)
        else:
            scope.need(u,'agents')
            scope.need_area(u,a.name)
        async def save(s):
            if a.kind=='service':
                for area in a.areas:
                    require(await db.localities.find_one({'_id':area},session=s))
                fields={'active':a.active,'areas':sorted(set(a.areas))}
                for attr,table in [('problems','problem_types'),('subcategories','service_subcategories')]:
                    if attr not in a.model_fields_set:continue
                    names=list(dict.fromkeys(x.strip() for x in getattr(a,attr) if x.strip()))
                    for label in names:
                        require(len(label)<=100,422)
                        await db[table].update_one({'service':a.name,'label':label},{'$setOnInsert':{'_id':uid(),'service':a.name,'label':label}},upsert=True,session=s)
                    fields[attr]=names
                before=await db.service_categories.find_one({'_id':a.name},session=s)
                require(before)
                await db.service_categories.update_one({'_id':a.name},{'$set':fields,'$inc':{'rev':1}},session=s)
                # Record the change in the history of every location whose availability it changes.
                every=await db.localities.distinct('_id',{},session=s)
                def offered(x):return set() if x.get('active') is False else set(x.get('areas') or every)&set(every)
                for area in sorted(offered(before)^offered(fields)):
                    await log(s,u,'Service enabled' if area in offered(fields) else 'Service disabled',area,note=a.name)
            else:
                fields={}
                await set_status(s,a.name,a.active,u)
                if a.agent:
                    require(a.active,409)
                    require(await db.users.find_one({'_id':a.agent,'role':'agent','active':True},session=s))
                    fields['agent']=a.agent
                    stamp=now()
                    await db.agent_assignments.update_one(
                        {'agent':a.agent,'locality':a.name},
                        {'$set':{'active':True,'assignedBy':u['_id'],'updatedAt':stamp},'$setOnInsert':{'_id':a.agent+':'+a.name,'assignedAt':stamp}},
                        upsert=True,session=s,
                    )
                    await db.workers.update_many({'area':a.name},{'$set':{'agent':a.agent}},session=s)
                    await db.verification_requests.update_many({'kind':'application','locality':a.name,'closed':{'$ne':True}},{'$set':{'agent':a.agent,'updatedAt':stamp}},session=s)
                    await log(s,u,'Agent assigned',a.name,agent=a.agent)
                    await notify(s,a.agent,'Coverage assigned: '+a.name,category='account',ref=dict(type='locality',id=a.name))
                if fields:require(await db.localities.find_one_and_update({'_id':a.name},{'$set':fields},session=s))
            await audit(s,u,'Coverage '+a.kind,a.name)
        await run(save)
        if a.kind=='area' and a.active:
            await recover_unassigned_allocations(a.name,actor=u['_id'])

    @router.post('/agent-assignments')
    async def manage_assignment(a:AgentLocalityAssignment,u=me):
        scope.need(u,'agents')
        scope.need_area(u,a.locality)
        async def save(s):
            stamp=now()
            agent_user=await db.users.find_one({'_id':a.agent,'role':'agent'},session=s)
            require(agent_user,404)
            staff=await scope.agents(u,s)
            if staff is not None and a.agent not in staff and not scope.covers(u,agent_user.get('area')):scope.deny()
            loc=await db.localities.find_one({'_id':a.locality},session=s)
            require(loc,404)
            if a.action=='add':
                if loc.get('active') is False:raise HTTPException(409,a.locality+' is not an active service location.')
                require(agent_user.get('active',True),409)
                await db.agent_assignments.update_one(
                    {'agent':a.agent,'locality':a.locality},
                    {'$set':{'active':True,'assignedBy':u['_id'],'updatedAt':stamp},'$setOnInsert':{'_id':a.agent+':'+a.locality,'assignedAt':stamp}},
                    upsert=True,session=s,
                )
                if not loc.get('agent'):
                    await db.localities.update_one({'_id':a.locality},{'$set':{'agent':a.agent}},session=s)
                await audit(s,u,'Assign agent locality',a.agent+':'+a.locality)
                await log(s,u,'Agent assigned',a.locality,agent=a.agent)
                await notify(s,a.agent,'Locality assigned: '+a.locality,category='account',ref=dict(type='locality',id=a.locality))
            else:
                res=await db.agent_assignments.find_one_and_update(
                    {'agent':a.agent,'locality':a.locality,'active':True},
                    {'$set':{'active':False,'updatedAt':stamp}},
                    session=s,
                )
                require(res,404)
                other=await db.agent_assignments.find_one({'locality':a.locality,'active':True},session=s)
                await db.localities.update_one({'_id':a.locality},{'$set':{'agent':other['agent'] if other else None}},session=s)
                await audit(s,u,'Unassign agent locality',a.agent+':'+a.locality)
                await log(s,u,'Agent removed',a.locality,agent=a.agent)
                await notify(s,a.agent,'Locality assignment removed: '+a.locality,category='account',ref=dict(type='locality',id=a.locality))
        await run(save)
        if a.action=='add':
            await recover_unassigned_allocations(a.locality,actor=u['_id'])
        else:
            await reallocate_agent_applications(a.agent,a.locality,actor=u['_id'],reason='Agent unassigned from locality')
        await signal_change()

    @router.post('/areas/{key}')
    @router.post('/areas')
    async def preferences(areas:list[str],key:str='',u=me):
        if key:require(u['role']=='agent',403)
        else:require(u['role']=='worker',403)
        target=key or u['_id']
        require(0<len(areas)<=30,422)
        async def save(s):
            worker=await db.workers.find_one({'_id':target,'verified':True},session=s)
            require(worker and (not key or worker['agent']==u['_id']),403)
            allowed=await db.agent_assignments.distinct('locality',{'agent':worker['agent'],'active':True},session=s) if worker.get('agent') else [worker['area']]
            require(set(areas)<=set(allowed),403)
            await db.workers.update_one({'_id':target},{'$set':{'areas':sorted(set(areas))}},session=s)
            await db.dispatch_offers.delete_many({'worker':target,'area':{'$nin':areas}},session=s)
            await audit(s,u,'Service areas',target)
        await run(save)
        await signal_change()

    @router.post('/area-requests')
    async def request_areas(a:AreaRequest,u=me):
        require(u['role']=='worker',403)
        clean=sorted(set(x.strip() for x in a.areas if x.strip()))
        require(0<len(clean)<=30,422)
        async def save(s):
            w=await db.workers.find_one({'_id':u['_id'],'verified':True},session=s)
            require(w,403)
            for name in clean:
                require(await db.localities.find_one({'_id':name,'active':{'$ne':False}},session=s),422)
            req_id=uid()
            await db.area_approval_requests.insert_one(dict(_id=req_id,worker=w['_id'],name=w['name'],agent=w['agent'],areas=clean,reason=a.reason.strip(),status='Pending',at=now()),session=s)
            await notify(s,w['agent'],'Service area request · '+w['name'],category='account',ref=dict(type='application',id=w['_id'],tab='location'))
            await audit(s,u,'Area request',w['_id'])
        await run(save)

    async def prepare_address_doc(a:Address,s=None):
        doc=a.model_dump()
        for k in ('houseNo','street','landmark','state','stateCode','district','districtCode','city','cityId','area','placeId','pinCode','address'):
            doc[k]=(doc.get(k) or '').strip()
        loc=await db.localities.find_one({'_id':doc['area']},session=s)
        if not loc and doc['placeId']:
            loc=await db.localities.find_one({'master':doc['placeId']},session=s)
            if loc:
                doc['area']=loc['_id']
        place=await db.location_directory.find_one({'_id':doc['placeId']},session=s) if doc['placeId'] else None
        if doc['placeId'] and not place:
            if not loc:
                raise HTTPException(422,'Selected location does not exist in the geographical directory.')
            doc['placeId']=loc.get('master','')
        if doc['stateCode'] and doc['districtCode']:
            dist_row=await db.location_divisions.find_one({'_id':f"district:{doc['districtCode']}"},session=s)
            if dist_row and dist_row.get('stateCode')!=doc['stateCode']:
                raise HTTPException(422,'Selected district does not belong to the selected state.')
        if loc:
            if doc['city'] and not fits_city(loc,doc['city']):
                raise HTTPException(422,'Selected locality does not belong to selected city.')
            if doc['districtCode'] and loc.get('districtCode') and doc['districtCode']!=loc['districtCode']:
                raise HTTPException(422,'Selected locality does not belong to selected district.')
            for k in ('city','cityId','district','districtCode','state','stateCode'):
                if not doc[k] and loc.get(k):doc[k]=loc[k]
            if not doc['placeId'] and loc.get('master'):doc['placeId']=loc['master']
        elif place:
            if doc['districtCode'] and place.get('districtCode') and doc['districtCode']!=place['districtCode']:
                raise HTTPException(422,'Selected locality does not belong to selected district.')
            for k in ('district','districtCode','state','stateCode'):
                if not doc[k] and place.get(k):doc[k]=place[k]
            if not doc['city']:
                doc['city']=place.get('municipality') or place.get('mandal') or place.get('name','')
        if doc['cityId'] and not doc['city']:
            city_doc=await db.cities.find_one({'_id':doc['cityId']},session=s)
            if city_doc:
                doc['city']=city_doc.get('label') or city_doc.get('name','')
        if not doc['address']:
            seen=[]
            for p in (doc['houseNo'],doc['street'],doc['landmark'],doc['area'],doc['city'],doc['district'],doc['state'],doc['pinCode']):
                if p and p not in seen:seen.append(p)
            doc['address']=', '.join(seen)[:300]
        return doc

    async def sync_user_default(s,user_id:str,addr:dict|None):
        fields=dict(area=addr['area'],city=addr.get('city',''),address=addr.get('address',''),pinCode=addr.get('pinCode','')) if addr else dict(area='',city='',address='',pinCode='')
        await db.users.update_one({'_id':user_id},{'$set':fields},session=s)

    @router.post('/customer/address-setup')
    async def address_setup(a:AddressSetup,u=me):
        require(u['role']=='customer',403)
        stamp=now()
        status='completed' if a.action=='complete' else 'skipped'
        async def save(s):
            await db.users.update_one({'_id':u['_id']},{'$set':{'addressSetupStatus':status,'addressSetupAt':stamp}},session=s)
            await db.audit_logs.insert_one(dict(_id=uid(),actor=u['_id'],action='Address setup '+status,at=stamp),session=s)
        await run(save)
        return dict(ok=True,addressSetupStatus=status)

    @router.post('/customer/language-setup')
    async def language_setup(a:LanguageSetup,u=me):
        require(u['role']=='customer',403)
        stamp=now()
        async def save(s):
            await db.users.update_one({'_id':u['_id']},{'$set':{'languageSetupStatus':'completed','preferredLanguage':a.language,'languageSetupAt':stamp}},session=s)
            await db.audit_logs.insert_one(dict(_id=uid(),actor=u['_id'],action='Language setup '+a.language,at=stamp),session=s)
        await run(save)
        return dict(ok=True,languageSetupStatus='completed',language=a.language)

    @router.post('/addresses')
    async def address(a:Address,u=me):
        require(u['role']=='customer',403)
        key=uid()
        stamp=now()
        async def save(s):
            doc=await prepare_address_doc(a,s)
            count=await db.saved_addresses.count_documents({'user':u['_id']},session=s)
            make_default=bool(doc['isDefault']) or count==0
            doc['isDefault']=make_default
            doc['createdAt']=stamp
            doc['updatedAt']=stamp
            if make_default:
                await db.saved_addresses.update_many({'user':u['_id']},{'$set':{'isDefault':False}},session=s)
                await sync_user_default(s,u['_id'],doc)
            await db.users.update_one({'_id':u['_id']},{'$set':{'addressSetupStatus':'completed','addressSetupAt':stamp}},session=s)
            row=dict(_id=key,user=u['_id'],**doc)
            await db.saved_addresses.insert_one(row,session=s)
            return row
        saved=await run(save)
        saved['availability']=await check_address_availability(saved)
        return saved

    @router.post('/addresses/{key}')
    async def edit_address(key:str,a:Address,u=me):
        require(u['role']=='customer',403)
        stamp=now()
        async def save(s):
            existing=await db.saved_addresses.find_one({'_id':key},session=s)
            require(existing,404)
            require(existing['user']==u['_id'],403)
            doc=await prepare_address_doc(a,s)
            make_default=bool(doc['isDefault'])
            if not make_default and existing.get('isDefault'):
                other_default=await db.saved_addresses.find_one({'user':u['_id'],'_id':{'$ne':key},'isDefault':True},session=s)
                if not other_default:
                    make_default=True
            doc['isDefault']=make_default
            doc['updatedAt']=stamp
            if make_default:
                await db.saved_addresses.update_many({'user':u['_id'],'_id':{'$ne':key}},{'$set':{'isDefault':False}},session=s)
                await sync_user_default(s,u['_id'],doc)
            updated=await db.saved_addresses.find_one_and_update({'_id':key,'user':u['_id']},{'$set':doc},return_document=True,session=s)
            require(updated,404)
            return updated
        saved=await run(save)
        saved['availability']=await check_address_availability(saved)
        return saved

    @router.post('/addresses/{key}/default')
    async def set_default_address(key:str,u=me):
        require(u['role']=='customer',403)
        stamp=now()
        async def save(s):
            existing=await db.saved_addresses.find_one({'_id':key},session=s)
            require(existing,404)
            require(existing['user']==u['_id'],403)
            await db.saved_addresses.update_many({'user':u['_id'],'_id':{'$ne':key}},{'$set':{'isDefault':False}},session=s)
            updated=await db.saved_addresses.find_one_and_update({'_id':key,'user':u['_id']},{'$set':{'isDefault':True,'updatedAt':stamp}},return_document=True,session=s)
            await sync_user_default(s,u['_id'],updated)
            return updated
        saved=await run(save)
        saved['availability']=await check_address_availability(saved)
        return saved

    @router.post('/addresses/{key}/delete')
    async def delete_address(key:str,u=me):
        require(u['role']=='customer',403)
        stamp=now()
        async def save(s):
            existing=await db.saved_addresses.find_one({'_id':key},session=s)
            require(existing,404)
            require(existing['user']==u['_id'],403)
            await db.saved_addresses.delete_one({'_id':key,'user':u['_id']},session=s)
            next_default=None
            if existing.get('isDefault'):
                next_default=await db.saved_addresses.find_one({'user':u['_id']},sort=[('updatedAt',-1),('createdAt',-1)],session=s)
                if next_default:
                    await db.saved_addresses.update_one({'_id':next_default['_id']},{'$set':{'isDefault':True,'updatedAt':stamp}},session=s)
                await sync_user_default(s,u['_id'],next_default)
            return dict(ok=True,nextDefaultId=next_default['_id'] if next_default else None)
        return await run(save)

    @router.post('/skills')
    async def skill(a:Entry,u=me):
        require(u['role']=='worker',403)
        async def save(s):
            w=await db.workers.find_one({'_id':u['_id'],'verified':True},session=s)
            require(w and a.name!=w['requested'] and a.name not in w['skills'])
            require(await known_profession(a.name,s))
            k=w['_id']+':'+a.name
            earlier=await db.skill_approval_requests.find_one({'_id':k},session=s)
            require(not earlier or earlier.get('status')=='Rejected')
            # Keep earlier decisions when a rejected request is sent again.
            history=(earlier.get('history') or [])+[{f:earlier[f] for f in ('status','remarks','evidence','at','reviewedBy','reviewedByName','reviewedAt') if f in earlier}] if earlier else []
            await db.skill_approval_requests.replace_one({'_id':k},dict(_id=k,worker=w['_id'],name=w['name'],service=a.name,evidence=a.detail,status='Pending',at=now(),**({'history':history} if history else {})),upsert=True,session=s)
            await notify(s,w['agent'],'New skill request · '+a.name,body=w.get('name','')+', '+a.name,category='verification',ref=dict(type='skill',id=k))
        await run(save)

    @router.post('/action/{key}')
    async def action(key:str,a:Decision,u=me):
        role,who=u['role'],u['_id']
        op=a.action
        async def change(s):
            if op=='Read':
                await db.notifications.update_many({'user':who,**({} if key=='self' else {'_id':key})},{'$set':{'read':True}},session=s)
                return
            if op=='Unread':
                await db.notifications.update_one({'_id':key,'user':who},{'$set':{'read':False}},session=s)
                return
            if op=='Escalate':
                require(role=='agent',403)
                require(await db.workers.find_one({'_id':key,'agent':who},session=s),403)
                require(a.text.strip(),422)
                await db.verification_requests.insert_one(dict(_id=uid(),worker=key,actor=who,action=op,remarks=a.text,at=now()),session=s)
                await notify(s,'admin','Worker concern '+key+' reported by '+who+': '+a.text,title='Worker concern',body=a.text,category='account',ref=dict(type='application',id=key))
            elif op in ('Suspend','Reactivate'):
                require(role=='admin',403)
                person=await db.users.find_one({'_id':key},session=s)
                require(person,404)
                await scope.need_account(u,person,s)
                target_user=await db.users.find_one_and_update({'_id':key,'role':person['role']},{'$inc':{'version':1},'$set':{'active':op=='Reactivate'}},session=s)
                require(target_user)
                await db.sessions.delete_many({'user':key},session=s)
                await db.workers.update_one({'_id':key,'state':{'$ne':'busy'}},{'$set':{'state':'offline'}},session=s)
                await db.dispatch_offers.delete_many({'worker':key},session=s)
                if person['role']=='admin':await scope.record(s,u,'Administrator suspended' if op=='Suspend' else 'Administrator reactivated',key)
                if op=='Suspend':await db.push_subscriptions.delete_many({'user':key},session=s)
            elif op in ('Transfer','Allocate','Reallocate'):
                scope.need(u,'workers')
                require(a.text.strip(),422)
                w=await db.workers.find_one({'_id':key},session=s)
                require(w,404)
                scope.need_area(u,w['area'])
                staff=await scope.agents(u,s)
                if staff is not None and a.text.strip() not in staff:scope.deny()
                if not w or w.get('application') in ('Approved','Rejected','Cancelled'):raise HTTPException(409,'A final decision was already made for this worker.')
                reason_text=(a.reason or '').strip()
                if op=='Reallocate':
                    if not reason_text:raise HTTPException(422,'Write a reason for changing the agent.')
                    if w.get('agent')==a.text.strip():raise HTTPException(409,'This worker is already assigned to that agent.')
                await allocate_verification_application(
                    key,w['area'],s,method='manual',actor=who,target_agent_id=a.text.strip(),
                    reason=reason_text or 'Manual administrator allocation',
                )
            elif op=='RetryAllocation':
                scope.need(u,'workers')
                if key!='self':
                    w=await db.workers.find_one({'_id':key},session=s)
                    require(w,404)
                    scope.need_area(u,w['area'])
                    require(w and not w.get('agent') and w.get('application') not in ('Approved','Rejected','Cancelled'),409)
                    await allocate_verification_application(
                        key,w['area'],s,method='auto',actor=who,reason='Administrator retried automatic allocation',
                    )
            elif op in ('ApproveArea','RejectArea'):
                require(role in ('agent','admin'),403)
                req=await db.area_approval_requests.find_one({'_id':key,'status':'Pending'},session=s)
                if not req:raise HTTPException(409,'This request was already decided.')
                w=await db.workers.find_one({'_id':req['worker']},session=s)
                if not w or (role!='admin' and w['agent']!=who):raise HTTPException(403,'This worker is now assigned to another agent.')
                if role=='admin':
                    scope.need(u,'workers')
                    scope.need_area(u,w['area'])
                    if op=='ApproveArea':
                        for name in req['areas']:scope.need_area(u,name)
                if op=='RejectArea' and not a.text.strip():raise HTTPException(422,'Write a reason so the worker knows what to do.')
                if op=='ApproveArea':
                    for name in req['areas']:await active_locality(name,s)
                    if role=='agent':
                        allowed=await db.agent_assignments.distinct('locality',{'agent':who,'active':True},session=s)
                        if not set(req['areas'])<=set(allowed):raise HTTPException(403,'Some of these areas are not assigned to you. The administrator can decide this request.')
                    await db.workers.update_one({'_id':w['_id']},{'$set':{'areas':req['areas']}},session=s)
                    await db.dispatch_offers.delete_many({'worker':w['_id'],'area':{'$nin':req['areas']}},session=s)
                status='Approved' if op=='ApproveArea' else 'Rejected'
                await db.area_approval_requests.update_one({'_id':key},{'$set':{'status':status,'remarks':a.text.strip(),'decided':now(),'actor':who}},session=s)
                await notify(s,w['_id'],'Service areas · '+status,title='Service areas updated',body=status,category='account')
            elif op in ('Approve','Reject'):
                require(role in ('agent','admin'),403)
                req=await db.skill_approval_requests.find_one({'_id':key,'status':'Pending'},session=s)
                if not req:raise HTTPException(409,'This request was already decided.')
                w=await db.workers.find_one({'_id':req['worker']},session=s)
                if role!='admin' and w['agent']!=who:raise HTTPException(403,'This worker is now assigned to another agent.')
                if role=='admin':
                    scope.need(u,'workers')
                    scope.need_area(u,w['area'])
                if op=='Reject' and not a.text.strip():raise HTTPException(409,'Write a reason so the worker knows what to do.')
                await db.skill_approval_requests.update_one({'_id':key},{'$set':{'status':op+'d' if op=='Approve' else 'Rejected','remarks':a.text,'reviewedBy':who,'reviewedByName':u.get('name',''),'reviewedAt':now()}},session=s)
                if op=='Approve':
                    await db.workers.update_one({'_id':w['_id']},{'$addToSet':{'skills':req['service']}},session=s)
                await notify(s,w['_id'],req['service']+' · '+op,title='Skill request approved' if op=='Approve' else 'Skill request rejected',body=req['service']+('. '+a.text if op=='Reject' else ''),category='verification',ref=dict(type='skill',id=key))
            elif op in ('Enable','Disable'):
                require(role=='worker',403)
                w=await db.workers.find_one({'_id':who,'verified':True},session=s)
                require(w and (w['requested']==a.text or await db.skill_approval_requests.find_one({'worker':who,'service':a.text,'status':'Approved'},session=s)))
                await db.workers.update_one({'_id':who},{'$addToSet' if op=='Enable' else '$pull':{'skills':a.text}},session=s)
                if op=='Disable':
                    await db.dispatch_offers.delete_many({'worker':who,'$or':[{'professions':a.text},{'professions':{'$exists':False},'service':a.text}]},session=s)
            elif op=='Remove':
                require(role=='customer',403)
                addr_row=await db.saved_addresses.find_one({'_id':key,'user':who},session=s)
                if addr_row:
                    await db.saved_addresses.delete_one({'_id':key,'user':who},session=s)
                    if addr_row.get('isDefault'):
                        next_default=await db.saved_addresses.find_one({'user':who},sort=[('updatedAt',-1),('createdAt',-1)],session=s)
                        if next_default:
                            await db.saved_addresses.update_one({'_id':next_default['_id']},{'$set':{'isDefault':True,'updatedAt':now()}},session=s)
                        await sync_user_default(s,who,next_default)
                await db.users.update_one({'_id':who},{'$pull':{'favourites':key}},session=s)
            elif op in ('ApproveRefund','RejectRefund'):
                scope.need(u,'finance')
                scope.need_job(u,await db.service_requests.find_one({'_id':key},{'locationId':1},session=s) or {})
                require(a.text.strip())
                decision='Approved - transfer pending' if op=='ApproveRefund' else 'Rejected'
                refund=await db.refunds.find_one_and_update({'_id':key,'status':'Requested'},{'$set':dict(status=decision,decision=a.text,actor=who,decided=now())},session=s)
                require(refund)
                await notify(s,refund['customer'],'Refund: '+decision,title='Refund update',body=decision,category='payment',job=refund.get('job') or key)
            elif op in ('Resolve','Uphold'):
                scope.need(u,'disputes')
                about=await db.disputes.find_one({'_id':key},session=s)
                require(about,404)
                scope.need_job(u,await db.service_requests.find_one({'_id':about['job']},{'locationId':1},session=s) or {})
                require(a.text.strip())
                dispute=await db.disputes.find_one_and_update({'_id':key,'status':'Open'},{'$set':{'status':'Resolved','resolution':a.text,'upheld':op=='Uphold'}},session=s)
                require(dispute)
                if op=='Uphold':
                    j=await db.service_requests.find_one({'_id':dispute['job']},session=s)
                    require(j.get('worker') and j['customer']==dispute['user'])
                    await recalculate(j['worker'],s)
                await notify(s,dispute['user'],'Dispute resolved · '+a.text,category='booking',job=dispute['job'])
                if dispute.get('worker') and dispute['worker']!=dispute['user']:
                    await notify(s,dispute['worker'],'Dispute resolved · '+a.text,category='booking',job=dispute['job'])
            else:
                j=await db.service_requests.find_one({'_id':key},session=s)
                require(j,404)
                owner=j['customer']==who
                if role=='admin':
                    scope.need(u,'finance' if op in ('Adjust','Settle') else 'bookings')
                    scope.need_job(u,j)
                if op=='Refund':
                    require(owner,403)
                    require(a.text.strip() and j['status'] in ('Paid','Completed'))
                    payment=await db.payments.find_one({'_id':key},session=s)
                    require(payment)
                    await db.refunds.insert_one(dict(_id=key,job=key,customer=who,amount=payment['amount'],reason=a.text,status='Requested',at=now(),locationId=j.get('locationId')),session=s)
                    await notify(s,'admin','Refund requested',body=notices.title_of(j)+', '+notices.ref_no(key),category='payment',job=key)
                elif op=='Adjust':
                    require(role=='admin',403)
                    require(j.get('ledgerVersion')==2 and j.get('settlementStatus')=='Pending' and j['status']=='Completed')
                    require(a.text.strip() and a.amountPaise,422)
                    change=dict(actor=who,amountPaise=a.amountPaise,reason=a.text.strip(),at=now())
                    adjustments=j.get('adjustments',[])
                    require(not any(x['reason']==change['reason'] and x['amountPaise']==a.amountPaise for x in adjustments))
                    require(j['earningsPaise']+sum(x['amountPaise'] for x in adjustments)+a.amountPaise>=0)
                    await db.service_requests.update_one({'_id':key},{'$push':{'adjustments':change}},session=s)
                    await notify(s,j['worker'],'Settlement adjustment recorded: '+key,category='payment',job=key)
                elif op=='Settle':
                    require(role=='admin',403)
                    require(j['status']=='Completed' and a.text.strip())
                    require(not await db.disputes.find_one({'job':key,'status':'Open'},session=s))
                    require(not await db.refunds.find_one({'_id':key,'status':{'$ne':'Rejected'}},session=s))
                    if j.get('ledgerVersion')!=2:raise HTTPException(409,'Historical balance requires reconciliation approval.')
                    require(j.get('settlementStatus')=='Pending')
                    records=[await db[table].find_one({'_id':key},session=s) for table in ('payments','worker_earnings','commissions')]
                    require(all(records))
                    amounts=balance(j,*records)
                    require(amounts['balanced'])
                    due=amounts['duePaise']
                    await db.settlements.insert_one(dict(_id=key,worker=j['worker'],amount=due/100,amountPaise=due,**amounts,reference=a.text,actor=who,at=now(),locationId=j.get('locationId')),session=s)
                    await db.service_requests.update_one({'_id':key},{'$set':{'settlementStatus':'Reference recorded'}},session=s)
                    await notify(s,j['worker'],'Settlement recorded · '+key,category='payment',job=key)
                elif op=='Dispute':
                    require(owner or j.get('worker')==who,403)
                    require(a.text.strip())
                    await db.disputes.insert_one(dict(_id=uid(),job=key,user=who,worker=j.get('worker'),reason=a.text,status='Open',at=now(),locationId=j.get('locationId')),session=s)
                    await notify(s,'admin','New dispute · '+key,body=notices.title_of(j)+', '+notices.ref_no(key),category='booking',job=key)
                    other=j.get('worker') if owner else j.get('customer')
                    if other:await notify(s,other,'Dispute opened · '+key,body=notices.title_of(j)+', '+notices.ref_no(key),category='booking',job=key)
                elif op=='Favourite':
                    require(owner and j['status']=='Completed',403)
                    await db.users.update_one({'_id':who},{'$addToSet':{'favourites':j['worker']}},session=s)
                else:
                    require((op=='Retry' and (owner or role=='admin') and j['status']=='Unassigned') or (op=='Reassign' and (role=='admin' or j.get('worker')==who) and j['status']=='Assigned'),403)
                    previous=j.pop('worker',None)
                    if previous:
                        await db.service_assignments.update_one({'job':key,'active':True},{'$set':{'active':False,'reason':role}},session=s)
                        await recalculate(previous,s)
                        await restore_worker_state(previous,s)
                        await notify(s,previous,'Assignment withdrawn · '+notices.title_of(j),category='booking')
                    j.update(status='Requested',stage=-1,due=now(),skip=list(set(j.get('declined',[])+([previous] if previous else []))))
                    await history(j,s,who)
            await audit(s,u,op,key)
        await run(change)
        if op=='Suspend':
            target_u=await db.users.find_one({'_id':key},{'role':1})
            if target_u and target_u.get('role')=='agent':
                await reallocate_agent_applications(key,actor=u['_id'],reason='Assigned agent suspended')
        elif op=='Reactivate':
            target_u=await db.users.find_one({'_id':key},{'role':1})
            if target_u and target_u.get('role')=='agent':
                await recover_unassigned_allocations(actor=u['_id'])
        elif op=='RetryAllocation' and key=='self':
            for name in [None] if u.get('scope') is None else u['scope']['areas']:await recover_unassigned_allocations(name,actor=u['_id'])
        if op in ('Retry','Reassign'):await dispatch(key)
    return router
