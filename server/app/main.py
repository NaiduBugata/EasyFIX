from datetime import datetime, timezone, timedelta
import os,io,base64,hashlib,jwt,re,logging
from contextlib import asynccontextmanager
from fastapi import FastAPI,Request,Response,WebSocket,Depends
from fastapi.middleware.cors import CORSMiddleware
from pymongo.errors import ConnectionFailure
from PIL import Image
from app.schemas.forms import MeritPolicy,MeritReversal
from app.schemas.forms import Activation,Account,Login,Booking,Action,Settings,PasswordChange,Availability,ProfileUpdate,WorkerApplicationEdit,CorrectionRequest,DocumentVerificationAction
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from app import config
from app.database.store import hasher,migrate,identities,prepare_catalog
from app.services.engine import *
from app.services import merit,scheduling,checks,scope,pricing
from app.modules.workspace import routes, extras, notify
from app.services.allocation import allocate_verification_application, recover_unassigned_allocations
from app.realtime.events import stream, local_scheduler
from app.services import upkeep

secret=config.JWT_SECRET
if len(secret)<32:raise RuntimeError('Set JWT_SECRET')
@asynccontextmanager
async def lifespan(app):
    if os.getenv('EASYFIX_SCHEMA_READY')!='1':await migrate()
    # In production the separate prepare step has done all of this, so that a new instance starts quickly.
    if not (config.PRODUCTION and os.getenv('EASYFIX_SCHEMA_READY')=='1'):
        await identities()
        await prepare_catalog()
    scheduler=asyncio.create_task(local_scheduler())
    yield
    scheduler.cancel()
    await asyncio.gather(scheduler,return_exceptions=True)
    await client.close()
    await bus.aclose()
# The API pages are a development tool; a production backend does not describe itself to visitors.
app=FastAPI(title='EasyFIX',lifespan=lifespan,**(dict(docs_url=None,redoc_url=None,openapi_url=None) if config.PRODUCTION else {}))

def unreachable():
    return JSONResponse({'detail':'EasyFIX is unavailable for a moment. Please try again.'},503)

@app.exception_handler(ConnectionFailure)
async def database_away(req,exc):
    logging.getLogger('uvicorn.error').error('The database did not answer (%s)',type(exc).__name__)
    return unreachable()

@app.exception_handler(RequestValidationError)
async def invalid(req,exc):
    return JSONResponse({'detail':[{'loc':e['loc'],'msg':e['msg']} for e in exc.errors()]},422)

@app.middleware('http')
async def protect(req:Request,next):
    if req.method=='POST':
        if req.headers.get('origin') and not config.same_origin(req.headers['origin'],req.headers['host']):return Response(status_code=403)
        length=req.headers.get('content-length')
        if not length or not length.isdecimal():return Response(status_code=411)
        if int(length)>20000000:return Response(status_code=413)
        bucket=req.client.host+str(now()//60)
        try:count=await db.limits.find_one_and_update({'_id':bucket},{'$inc':{'n':1},'$setOnInsert':{'expires':datetime.now(timezone.utc)+timedelta(minutes=2)}},upsert=True,return_document=True)
        except ConnectionFailure:return unreachable()
        if count['n']>100:return Response(status_code=429)
    res=await next(req)
    # Catalog images never change under the same address; everything else may be private.
    keep=req.url.path.startswith('/api/media/') and res.status_code in (200,304)
    res.headers.update({'Cache-Control':'public, max-age=31536000, immutable' if keep else 'no-store','X-Content-Type-Options':'nosniff','X-Frame-Options':'DENY'})
    return res

# Only for a website on an address of its own. Cookies stay SameSite=Strict, so both addresses need the same registered domain.
if config.ORIGINS:
    app.add_middleware(CORSMiddleware,allow_origins=config.ORIGINS,allow_credentials=True,allow_methods=['GET','POST'],allow_headers=['Content-Type'],expose_headers=['Content-Disposition'],max_age=600)

def digest(token):return hashlib.sha256(token.encode()).hexdigest()
async def resolve_user_from_access(req:Request):
    payload=getattr(req.state,'live',None)
    if payload:
        if payload['until']<now():return None
    else:
        token=req.cookies.get('access','')
        if not token:return None
        # A ticket for live updates names its audience, so it is refused here.
        try: payload=jwt.decode(token,secret,algorithms=['HS256'])
        except jwt.InvalidTokenError:return None
    session=await db.sessions.find_one({'_id':payload.get('sid'),'user':payload.get('sub'),'until':{'$gt':now()}})
    if not session:return None
    req.state.sid,req.state.family=session['_id'],session.get('family') or session['_id']
    u=await db.users.find_one({'_id':payload['sub'],'active':True},{'password':0})
    if not u or session.get('version',0)!=u.get('version',0):return None
    return await scope.attach(u)

async def identify(req):
    u=await resolve_user_from_access(req)
    require(u,401)
    require(not u.get('mustChange') or req.url.path in ('/api/state','/api/password'),403)
    return u
async def auth(req:Request):return await identify(req)
me=Depends(auth)
from app.modules import verification,push,reports,maps,locations,platform,regions as regions_api,catalog as catalog_admin,language as lang_api
from app.services import catalog as shop
from app.services.language import localize_booking_text
from app.services.locations import SORRY,UNSUPPORTED,active_locality,check_address_availability,check_destination,fits_city,log
app.include_router(reports.routes(auth))
app.include_router(platform.routes(auth))
app.include_router(regions_api.routes(auth))
app.include_router(maps.routes(auth))
app.include_router(push.routes(auth))
app.include_router(locations.routes(auth))
app.include_router(catalog_admin.routes(auth))
app.include_router(lang_api.routes(auth))
app.include_router(verification.router)
app.include_router(routes(auth))

async def issue(res,user,version,family=None):
    sid=uid()
    token=secrets.token_urlsafe(48)
    await db.sessions.insert_one(dict(_id=sid,family=family or sid,user=user,version=version,hash=digest(token),until=now()+604800))
    for k,v,age in [('access',jwt.encode(dict(sub=user,sid=sid,exp=now()+900),secret,algorithm='HS256'),900),('refresh',token,604800)]:
        res.set_cookie(k,v,max_age=age,httponly=True,samesite='strict',secure=config.SECURE_COOKIES)

@app.post('/api/login')
async def login(data:Login,res:Response,req:Request):
    identifier=data.username.strip().lower()
    bucket='login:'+digest(identifier)+':'+str(now()//300)
    row=await db.limits.find_one_and_update({'_id':bucket},{'$inc':{'n':1},
        '$setOnInsert':{'expires':datetime.now(timezone.utc)+timedelta(minutes=6)}},upsert=True,return_document=True)
    require(row['n']<=8,429)
    if '@' in identifier:
        query={'$or':[{'email':identifier},{'username':identifier}]}
    elif identifier.isdigit() and len(identifier)==10:
        query={'phone':identifier}
    else:
        query={'username':identifier}
    u=await db.users.find_one(query)
    if not u:raise HTTPException(401,'Invalid email, username, phone, or password.')
    try:await asyncio.to_thread(hasher.verify,u['password'],data.password)
    except Exception:raise HTTPException(401,'Invalid email, username, phone, or password.')
    # The stored role decides. Nothing is issued and the current session stays when the portal does not match.
    portal=data.portal.replace('-','_')
    if u['role']!=portal:
        label=portal.replace('_',' ').title()
        await db.audit_logs.insert_one(dict(_id=uid(),actor=u['_id'],action='Sign-in refused at the '+portal.replace('_',' ')+' portal',at=now()))
        raise HTTPException(403,f'This account cannot sign in to the {label} portal. Use the sign-in page for your own account.')
    if not u.get('active',False):raise HTTPException(401,'Account is inactive or suspended.')
    await db.limits.delete_one({'_id':bucket})
    await db.audit_logs.insert_one(dict(_id=uid(),actor=u['_id'],action='Login',at=now()))
    # Signing in replaces whoever was signed in on this browser, including their notifications here.
    earlier=await db.sessions.find_one_and_delete({'hash':digest(req.cookies['refresh'])}) if req.cookies.get('refresh') else None
    if earlier:await db.push_subscriptions.delete_many({'family':earlier.get('family') or earlier['_id']})
    await issue(res,u['_id'],u.get('version',0))

@app.get('/api/session')
async def session_status(req:Request):
    u=await resolve_user_from_access(req)
    if u:
        return {'authenticated':True,'role':scope.real_role(u),'mustChange':bool(u.get('mustChange',False)),'needsRefresh':False}
    refresh_token=req.cookies.get('refresh','')
    if refresh_token:
        row=await db.sessions.find_one({'hash':digest(refresh_token),'until':{'$gt':now()}})
        if row:
            u=await db.users.find_one({'_id':row['user'],'active':True},{'password':0})
            if u and row.get('version',0)==u.get('version',0):
                return {'authenticated':True,'role':u['role'],'mustChange':bool(u.get('mustChange',False)),'needsRefresh':True}
    return {'authenticated':False,'needsRefresh':False}

@app.post('/api/password')
@app.post('/api/reset/{target}')
async def password_change(data:PasswordChange,res:Response,target:str='',u=me,req:Request=None):
    actor=u['_id']
    reset=req.url.path.startswith('/api/reset/')
    if reset:require(u['role']=='admin' and target!=actor,403)
    else:target=actor
    account=await db.users.find_one({'_id':actor,'active':True})
    try:await asyncio.to_thread(hasher.verify,account['password'],data.current)
    except Exception:raise HTTPException(403,'Current password is incorrect.')
    require(data.current!=data.password,422)
    hashed=await asyncio.to_thread(hasher.hash,data.password)
    async def change(s):
        require(await db.users.find_one_and_update({'_id':actor,'password':account['password'],'active':True},
            {'$inc':{'credentialActions':1}},session=s),403)
        query={'_id':target}
        if reset:
            person=await db.users.find_one(query,session=s)
            require(person,404)
            await scope.need_account(u,person,s)
        require(await db.users.find_one_and_update(query,{'$inc':{'version':1},'$set':{'password':hashed,'mustChange':reset}},session=s))
        await db.sessions.delete_many({'user':target},session=s)
        await db.audit_logs.insert_one(dict(_id=uid(),actor=actor,action='Reset password' if reset else 'Change password',target=target,at=now(),**({'platform':True} if reset and person['role']=='admin' else {})),session=s)
    await run(change)
    if not reset:await issue(res,actor,account.get("version",0)+1)

@app.post('/api/refresh')
@app.post('/api/logout')
async def refresh(req:Request,res:Response):
    token=req.cookies.get('refresh','')
    row=await db.sessions.find_one_and_delete({'hash':digest(token),'until':{'$gt':now()}}) if token else None
    secure_cookie=config.SECURE_COOKIES
    if req.url.path.endswith('logout'):
        actor=row['user'] if row else None
        families={row.get('family') or row['_id']} if row else set()
        access_token=req.cookies.get('access','')
        if access_token:
            try:
                payload=jwt.decode(access_token,secret,algorithms=['HS256'],options={'verify_exp':False})
                if payload.get('sid'):
                    ended=await db.sessions.find_one_and_delete({'_id':payload['sid']})
                    families.add((ended or {}).get('family') or payload['sid'])
                actor=actor or payload.get('sub')
            except jwt.InvalidTokenError:pass
        if families:await db.push_subscriptions.delete_many({'family':{'$in':list(families)}})
        if actor:await db.audit_logs.insert_one(dict(_id=uid(),actor=actor,action='Logout',at=now()))
        res.delete_cookie('access',httponly=True,samesite='strict',secure=secure_cookie)
        res.delete_cookie('refresh',httponly=True,samesite='strict',secure=secure_cookie)
    else:
        if not row:
            res.delete_cookie('access',httponly=True,samesite='strict',secure=secure_cookie)
            res.delete_cookie('refresh',httponly=True,samesite='strict',secure=secure_cookie)
            raise HTTPException(401,'Session expired. Please sign in again.')
        u=await db.users.find_one({'_id':row['user'],'active':True},{'version':1})
        if not u or u.get('version',0)!=row.get('version',0):
            res.delete_cookie('access',httponly=True,samesite='strict',secure=secure_cookie)
            res.delete_cookie('refresh',httponly=True,samesite='strict',secure=secure_cookie)
            raise HTTPException(401,'Session expired. Please sign in again.')
        await issue(res,row['user'],u.get('version',0),row.get('family') or row['_id'])

@app.get('/api/health')
async def health():
    return {'process':'running'}

@app.get('/api/ready')
async def ready(res:Response):
    checks={'mongo':False,'redis':False,'dispatch':False}
    try:
        hello=await client.admin.command('hello')
        checks['mongo']=bool(hello.get('setName') and hello.get('isWritablePrimary') and await db.system_settings.find_one({'_id':'dispatch'}))
    except Exception:pass
    try:
        checks['redis']=await asyncio.wait_for(bus.ping(),1)
        checks['dispatch']=bool(await bus.get('easyfix:tick:'+db.name))
    except Exception:pass
    # In the testing mode the API is ready without Redis and the scheduler; they are still reported as absent.
    if not (checks['mongo'] and config.BY_REQUESTS or all(checks.values())):res.status_code=503
    return {**checks,'background':config.BACKGROUND}

def regions():
    """Reference state, district and approximate centre for supported cities (server/database/seeds/regions.txt).
    A city document's own state/district fields take precedence."""
    from pathlib import Path
    rows={}
    path=Path(__file__).resolve().parents[1]/'database'/'seeds'/'regions.txt'
    if path.exists():
        for line in path.read_text(encoding='utf8').splitlines():
            parts=[x.strip() for x in line.split('|')]
            if len(parts)==5 and parts[0]:
                rows[parts[0].lower()]=dict(state=parts[1],district=parts[2],center=[float(parts[4]),float(parts[3])])
    return rows

@app.get('/api/catalog')
async def catalog():
    offer=await shop.public()
    locs=await db.localities.find({'active':{'$ne':False}}).to_list()
    cities=await db.cities.find().to_list()
    city_docs={c['_id']:c for c in cities}
    city_names,city_map,found={},{},{}
    loc_rows=[]
    for loc in locs:
        c_id=loc.get('city') or 'Other'
        city_map.setdefault(c_id,[]).append(loc['_id'])
        doc=city_docs.get(loc.get('cityId') or c_id) or {}
        city_names[c_id]=c_id if loc.get('cityId') else doc.get('name',c_id)
        # The regions kept with the location itself are the ones an administrator confirmed.
        found.setdefault(c_id,{**doc,**({k:loc[k] for k in ('state','district') if loc.get(k)} if loc.get('cityId') else {})})
        # Visitors see where services are available, not who runs a location.
        loc_rows.append({**{k:loc[k] for k in ('_id','active','agent','te','state','district','mandal','municipality','pins','type','location') if loc.get(k) is not None},'name':loc.get('name',loc['_id']),'city':c_id})
    ref=regions()
    def region(c_id):
        doc=found.get(c_id) or {}
        known=ref.get(str(city_names.get(c_id,c_id)).lower()) or ref.get(str(c_id).lower()) or {}
        return dict(state=doc.get('state') or known.get('state') or 'Other',district=doc.get('district') or known.get('district') or city_names.get(c_id,c_id),
                    center=doc.get('center') or known.get('center'))
    city_rows=[{'_id':c_id,'name':city_names.get(c_id,c_id),'areas':sorted(area_list),**region(c_id)} for c_id,area_list in sorted(city_map.items()) if area_list]
    loc_rows.sort(key=lambda x:x['_id'])
    return dict(**offer,areas=sorted(l['_id'] for l in locs),cities=city_rows,localities=loc_rows,maxDocumentBytes=MAX_DOCUMENT_BYTES)

from app.services import files

MAX_DOCUMENT_BYTES=int(os.getenv('MAX_DOCUMENT_BYTES',str(2*1024*1024)))
ADDRESS_PROOF_TYPES=('Driving Licence','Voter ID','Utility Bill','Passport','Other')
ALT_IDENTITY_TYPES=('Driving Licence','Voter ID','Passport')
DOC_LABELS={
    'pan':'PAN Card',
    'aadhaar_front':'Aadhaar Card (Front)',
    'aadhaar_back':'Aadhaar Card (Back)',
    'alt_identity':'Alternative Identity Document',
    'address':'Address Proof',
    'certificate':'Business / Professional Licence',
    'selfie':'Live Selfie',
    'profile':'Profile Photograph',
    'identity':'Identity Proof (Previous)',
}
_PAN_RE=re.compile(r'^[A-Z]{5}[0-9]{4}[A-Z]$')

def mask_pan(value:str)->str:
    cleaned=re.sub(r'\s+','',value or '').upper()
    if not cleaned:return ''
    if not _PAN_RE.match(cleaned):
        raise HTTPException(422,'Enter a valid 10-character PAN number (e.g. ABCDE1234F).')
    return cleaned[:2]+'*****'+cleaned[-3:]

def mask_aadhaar(value:str)->str:
    digits=re.sub(r'[\s-]+','',value or '')
    if not digits:return ''
    if not digits.isdigit() or len(digits) not in (4,12):
        raise HTTPException(422,'Enter only the last 4 digits or a valid 12-digit Aadhaar number.')
    return 'XXXX-XXXX-'+digits[-4:]

def store_document(value,*,allow_pdf=True,max_bytes=MAX_DOCUMENT_BYTES):
    max_b64=int(max_bytes*4/3)+256
    require(bool(value) and len(value)<=max_b64,413 if value and len(value)>max_b64 else 422)
    try:
        raw=base64.b64decode(value,validate=True)
    except Exception:
        raise HTTPException(422,'Invalid document encoding.')
    if len(raw)>max_bytes:
        raise HTTPException(413,f'File exceeds maximum allowed size of {max_bytes//1024} KB.')
    if allow_pdf and raw.startswith(b'%PDF-') and b'%%EOF' in raw[-2048:]:
        fmt='PDF'
        mime='application/pdf'
    else:
        try:
            image=Image.open(io.BytesIO(raw))
            if image.format not in ('PNG','JPEG') or image.width*image.height>=12000000:
                raise ValueError()
            image.verify()
            with Image.open(io.BytesIO(raw)) as decoded:decoded.load()
            fmt=image.format
            mime='image/'+fmt.lower()
        except Exception:
            allowed='PDF, PNG, or JPEG' if allow_pdf else 'PNG or JPEG image'
            raise HTTPException(422,f'Upload a valid {allowed}.')

    file=uid()
    files.write('private',file,raw)
    return dict(file=file,sha256=hashlib.sha256(raw).hexdigest(),size=len(raw),format=fmt,mimeType=mime,uploaded=now())

async def compute_doc_checklist(worker_id:str,w_doc:dict,s=None):
    active_docs=await db.verification_documents.find(
        {'owner':worker_id,'archived':{'$ne':True},'kind':{'$in':['pan','aadhaar_front','aadhaar_back','alt_identity','address','certificate','selfie']}},
        session=s,
    ).sort('uploaded',1).to_list()
    mandatory_kinds=['pan','alt_identity' if w_doc.get('aadhaarAlternative') else 'aadhaar_front','address','selfie']
    checklist=[]
    by_kind={}
    for item in active_docs:
        k=item['kind']
        st=item.get('verificationStatus','Pending')
        entry=dict(
            _id=item['_id'],
            kind=k,
            label=item.get('docLabel') or DOC_LABELS.get(k,k),
            subtype=item.get('docSubtype',''),
            status=st,
            remarks=item.get('verificationRemarks',''),
            format=item.get('format','PNG'),
            mimeType=item.get('mimeType','image/png'),
            mandatory=k in mandatory_kinds,
            captureMode=item.get('captureMode',''),
            verifiedBy=item.get('verifiedBy'),
            verifiedAt=item.get('verifiedAt'),
            uploaded=item.get('uploaded',0),
        )
        checklist.append(entry)
        by_kind.setdefault(k,[]).append(entry)
    if w_doc.get('hasTypedDocs'):
        missing=[k for k in mandatory_kinds if not by_kind.get(k)]
        all_docs_verified=bool(checklist) and not missing and all(x['status']=='Verified' for x in checklist)
        any_rejected=any(x['status']=='Rejected' for x in checklist)
        any_correction=any(x['status']=='Correction Required' for x in checklist)
    else:
        all_docs_verified=True
        any_rejected=any(x['status']=='Rejected' for x in checklist)
        any_correction=any(x['status']=='Correction Required' for x in checklist)
        missing=[]
    selfie_row=(by_kind.get('selfie') or [{}])[0]
    summary=dict(
        total=len(checklist),
        verified=sum(1 for x in checklist if x['status']=='Verified'),
        pending=sum(1 for x in checklist if x['status']=='Pending'),
        rejected=sum(1 for x in checklist if x['status']=='Rejected'),
        correctionRequired=sum(1 for x in checklist if x['status']=='Correction Required'),
        missingMandatory=missing,
        allApplicableVerified=all_docs_verified,
        anyRejected=any_rejected,
        anyCorrection=any_correction,
        selfieSubmitted=bool(by_kind.get('selfie')),
        selfieStatus=selfie_row.get('status','Not submitted' if w_doc.get('hasTypedDocs') else 'N/A'),
        items=checklist,
    )
    return summary

async def file_access(kind,key,u,write=False):
    role,who=u['role'],u['_id']
    if kind=='profile':
        if write or key==who:
            require(key==who,403)
        else:
            worker=await db.workers.find_one({'_id':key})
            cust_ok=role=='customer' and bool(await db.service_requests.find_one({'customer':who,'worker':key,'status':{'$ne':'Cancelled'}}))
            require(worker and (scope.sees_worker(u,worker) or cust_ok or (role=='agent' and worker.get('agent')==who)),403)
    elif kind=='selfie':
        worker=await db.workers.find_one({'_id':key})
        require(worker,404)
        cust_ok=(not write) and role=='customer' and bool(await db.service_requests.find_one({'customer':who,'worker':key,'status':{'$ne':'Cancelled'}}))
        reviewer=scope.covers(u,worker.get('area')) or (role=='agent' and worker['agent']==who)
        if write:require(who==key,403)
        else:require(reviewer or cust_ok or who==key,403)
    elif kind in ('address','certificate','verification','identity','pan','aadhaar_front','aadhaar_back','alt_identity'):
        require(not write or kind!='identity',403)
        worker=await db.workers.find_one({'_id':key})
        require(worker,404)
        reviewer=scope.covers(u,worker.get('area')) or (role=='agent' and worker['agent']==who)
        if write and kind=='verification' and role=='admin':checks.refuse(checks.READ_ONLY,403,actor=who,worker=key)
        if write:require(reviewer if kind=='verification' else who==key,403)
        else:require(reviewer or who==key,403)
    elif kind in ('problem','completion','dispute'):
        dispute=await db.disputes.find_one({'_id':key}) if kind=='dispute' else None
        if kind=='dispute':require(dispute,404)
        job=await db.service_requests.find_one({'_id':dispute['job'] if dispute else key})
        require(job,404)
        party=who in (job['customer'],dispute.get('worker') if dispute else job.get('worker'))
        require(scope.sees_job(u,job) or party,403)
        if write:
            if kind=='dispute':require(party and dispute['status']=='Open',403)
            elif kind=='problem':require(job['customer']==who and job['status'] not in ('Completed','Cancelled'),403)
            else:require(job.get('worker')==who and job['status'] in ('In progress','Awaiting payment','Paid','Completed'),403)
    else:raise HTTPException(404)

@app.post('/api/files/{kind}/{key}')
async def upload(kind:str,key:str,data:dict[str,str],u=me):
    await file_access(kind,key,u,True)
    evidence=kind in checks.KINDS
    if evidence and checks.is_locked(await db.workers.find_one({'_id':key}),await db.verification_requests.find_one({'kind':'application','worker':key})):
        checks.refuse(checks.LOCKED,worker=key,kind=kind,actor=u['_id'])
    meta=await asyncio.to_thread(store_document,data.get('image',''))
    async def save(s):
        if evidence:
            open_app=await db.verification_requests.update_one({'kind':'application','worker':key,'locked':{'$ne':True}},{'$set':{'updatedAt':now()}},session=s)
            if not open_app.matched_count:checks.refuse(checks.LOCKED,worker=key,kind=kind,actor=u['_id'])
        await db.verification_documents.insert_one(dict(_id=uid(),kind=kind,owner=key,actor=u['_id'],**meta),session=s)
        await db.audit_logs.insert_one(dict(_id=uid(),actor=u['_id'],target=key,action='Upload '+kind,at=now()),session=s)
    await run(save)

@app.get('/api/files/{kind}/{key}')
async def versions(kind:str,key:str,u=me):
    await file_access(kind,key,u)
    return await db.verification_documents.find({'owner':key,'kind':kind},{'uploaded':1,'size':1,'format':1,'archived':1,'archivedAt':1}).sort('uploaded',-1).to_list()

@app.get('/api/attachment/{item}')
async def attachment(item:str,u=me):
    doc=await db.verification_documents.find_one({'_id':item,'kind':{'$exists':True}})
    require(doc,404)
    await file_access(doc['kind'],doc['owner'],u)
    await checks.openable(doc,doc['owner'],u)
    raw=await read_file(doc)
    await db.audit_logs.insert_one(dict(_id=uid(),actor=u['_id'],target=item,action='Download '+doc['kind'],at=now()))
    fmt=(doc.get('format') or 'PNG').lower()
    mime=doc.get('mimeType') or ('application/pdf' if fmt=='pdf' else 'image/'+fmt)
    ext='pdf' if fmt=='pdf' else ('jpg' if fmt=='jpeg' else fmt)
    return Response(raw,media_type=mime,headers={'Content-Disposition':'inline; filename="document.'+ext+'"'})

@app.post('/api/resubmit')
async def resubmit(payload:dict,u=me):
    require(u['role']=='worker',403)
    key=u['_id']
    worker=await db.workers.find_one({'_id':key,'application':{'$in':['Correction','Rejected']}})
    require(worker)
    if checks.is_locked(worker,await db.verification_requests.find_one({'kind':'application','worker':key})):checks.refuse(checks.LOCKED,worker=key,actor=key)
    value=payload.get('document','')
    addr_proof=payload.get('addressProof','')
    cert=payload.get('certificate','')
    require(bool(value or addr_proof or cert or payload.get('address') or payload.get('experience')),422)
    metadata=await asyncio.to_thread(store_document,value) if value else None
    addr_meta=await asyncio.to_thread(store_document,addr_proof) if addr_proof else None
    cert_meta=await asyncio.to_thread(store_document,cert) if cert else None
    async def save(s):
        stamp=now()
        updates={'application':'Pending','verificationStage':'Resubmitted','documentStatus':'Pending'}
        if isinstance(payload.get('address'),str) and payload['address'].strip():
            updates['address']=payload['address'].strip()[:300]
        if isinstance(payload.get('experience'),str) and payload['experience'].strip():
            updates['experience']=payload['experience'].strip()[:300]
        if isinstance(payload.get('preferredAreas'),list):
            updates['preferredAreas']=[x for x in payload['preferredAreas'] if isinstance(x,str)][:30]
        hist_item=dict(status='Resubmitted',stage='Resubmitted',actor=key,at=stamp,remarks='Application and documents resubmitted')
        w=await db.workers.find_one_and_update(
            {'_id':key,'application':{'$in':['Correction','Rejected']}},
            {'$set':updates,'$push':{'verificationHistory':hist_item}},
            return_document=True,session=s,
        )
        require(w)
        await db.verification_requests.update_one(
            {'kind':'application','worker':key},
            {'$set':{'status':'Resubmitted','documentStatus':'Pending','closed':False,'updatedAt':stamp,'at':stamp},'$push':{'history':hist_item}},
            session=s,
        )
        await db.verification_requests.insert_one(dict(_id=uid(),worker=key,actor=key,action='Resubmitted',remarks='Application and documents resubmitted',at=stamp),session=s)
        if metadata:
            previous=await db.verification_documents.find_one_and_update({'_id':key},{'$set':metadata},session=s)
            if previous and 'file' in previous:
                await db.verification_documents.insert_one({**previous,'_id':uid(),'kind':'identity','owner':key,'archived':True,'archivedAt':stamp,'archivedBy':key},session=s)
        if addr_meta:
            await db.verification_documents.update_many({'owner':key,'kind':'address','archived':{'$ne':True}},{'$set':{'archived':True,'archivedAt':stamp,'archivedBy':key}},session=s)
            await db.verification_documents.insert_one(dict(_id=uid(),kind='address',owner=key,actor=key,archived=False,mandatory=bool(w.get('hasTypedDocs')),docLabel='Address Proof',verificationStatus='Pending',verificationRemarks='',**addr_meta),session=s)
        if cert_meta:
            await db.verification_documents.insert_one(dict(_id=uid(),kind='certificate',owner=key,actor=key,archived=False,mandatory=False,docLabel='Business / Professional Licence',verificationStatus='Pending',verificationRemarks='',**cert_meta),session=s)
        if w.get('hasTypedDocs'):
            doc_summary=await compute_doc_checklist(key,w,s=s)
            await db.workers.update_one({'_id':key},{'$set':{'documentChecklist':doc_summary}},session=s)
            await db.verification_requests.update_one({'kind':'application','worker':key},{'$set':{'documentChecklist':doc_summary}},session=s)
        assigned=w.get('agent')
        if assigned and await db.users.find_one({'_id':assigned,'role':'agent','active':True},session=s):
            await notify(s,assigned,'Application resubmitted · '+w['name'],category='verification',ref=dict(type='application',id=key))
        else:
            await allocate_verification_application(key,w['area'],s,method='recovery',actor=key,reason='Reallocated after resubmission')
    await run(save)

REGISTRATION={'/api/customer/register':'customer','/api/worker/register':'worker','/api/admin/agents':'agent'}
@app.post('/api/admin/agents')
@app.post('/api/worker/register')
@app.post('/api/customer/register')
async def register(a:Account,req:Request):
    key=uid()
    role=REGISTRATION[req.url.path]
    require(a.role in ('',role),403)
    a.role=role
    if len(a.name.strip())<2:raise HTTPException(422,'Enter a full name.')
    if len(a.password)<(12 if a.role=='agent' else 10):
        raise HTTPException(422,'Password must be at least 12 characters.' if a.role=='agent' else 'Password must be at least 10 characters.')
    if a.role!='customer' and not re.fullmatch(r'[0-9]{10}',a.phone):
        raise HTTPException(422,'Please enter a valid 10-digit mobile number.')
    actor=None
    if a.role=='agent':
        actor=await identify(req)
        require(actor['role']=='admin',403)
        scope.need(actor,'agents')
        for place in {a.area,*a.areas}-{''}:scope.need_area(actor,place)
        if not a.area.strip():raise HTTPException(422,'Select an active service location. New ones are added on the Service Locations page.')
    if a.confirmPassword and a.confirmPassword!=a.password:
        raise HTTPException(422,'Passwords do not match.')
    has_customer_addr=a.role=='customer' and bool(a.area.strip() or a.address.strip())
    if a.role!='agent' and (a.role!='customer' or has_customer_addr):
        loc=await active_locality(a.area)
        # A Customer gives the exact position with each booking, not while registering.
        if a.role=='customer':a.lng=a.lat=None
        await check_destination(loc,a.point(),a.pinCode)
        if a.role=='customer' and len(a.address.strip())<4:raise HTTPException(422,'Enter your complete address.')
    password=await asyncio.to_thread(hasher.hash,a.password)
    if a.role=='worker':
        # Workers register themselves; an agent only verifies the workers allocated to them.
        signed_in=await resolve_user_from_access(req)
        if signed_in and signed_in['role']=='agent':raise HTTPException(403,'Agents cannot register workers. Workers use their own registration page.')
        if not a.consentAccepted:
            raise HTTPException(422,'Please accept the identity verification consent and data usage disclosure.')
        if not a.panCard:
            raise HTTPException(422,'PAN Card upload is mandatory.')
        if a.aadhaarAlternative:
            if a.altIdentityType not in ALT_IDENTITY_TYPES:
                raise HTTPException(422,'Select a valid alternative government identity document type.')
            if not a.altIdentity:
                raise HTTPException(422,'Alternative identity document is required when Aadhaar is omitted.')
        else:
            if not a.aadhaarFront:
                raise HTTPException(422,'Aadhaar Card (Front) upload is mandatory unless alternative identity verification is selected.')
        if not a.addressProof:
            raise HTTPException(422,'Address Proof upload is mandatory.')
        addr_type=(a.addressProofType or 'Driving Licence').strip()
        if addr_type not in ADDRESS_PROOF_TYPES:
            raise HTTPException(422,'Select a valid Address Proof type.')
        if not a.liveSelfie or a.selfieCaptureMode!='live_camera':
            raise HTTPException(422,'Live Selfie captured directly via camera is mandatory.')

        pan_masked=mask_pan(a.panNumber) if a.panNumber else ''
        aadhaar_masked=mask_aadhaar(a.aadhaarNumber) if a.aadhaarNumber else ''

        pan_meta=await asyncio.to_thread(store_document,a.panCard,allow_pdf=True)
        id_front_meta=await asyncio.to_thread(store_document,a.altIdentity if a.aadhaarAlternative else a.aadhaarFront,allow_pdf=True)
        id_back_meta=await asyncio.to_thread(store_document,a.aadhaarBack,allow_pdf=True) if (not a.aadhaarAlternative and a.aadhaarBack) else None
        addr_meta=await asyncio.to_thread(store_document,a.addressProof,allow_pdf=True)
        selfie_meta=await asyncio.to_thread(store_document,a.liveSelfie,allow_pdf=False)
        cert_metas=[await asyncio.to_thread(store_document,c,allow_pdf=True) for c in a.certificates if c]
        photo_meta=await asyncio.to_thread(store_document,a.profilePhoto,allow_pdf=False) if a.profilePhoto else None
        legacy_meta=await asyncio.to_thread(store_document,a.document,allow_pdf=True) if a.document else None
        primary_meta=next((m for m in (legacy_meta,id_front_meta,pan_meta,selfie_meta) if m and m.get('format') in ('PNG','JPEG')),selfie_meta)
    async def create(s):
        await db.users.insert_one(dict(_id=key,created=now(),role=a.role,name=a.name.strip(),**({'phone':a.phone} if a.phone else {}),**({'email':a.email.lower()} if a.email else {}),password=password,active=True,username=a.username.lower(),mustChange=a.role=="agent"),session=s)
        if not actor:
            await db.audit_logs.insert_one(dict(_id=uid(),actor=key,target=key,action='Register '+a.role,at=now()),session=s)
        if a.role=='customer':
            stamp=now()
            if has_customer_addr:
                home=await active_locality(a.area,s)
                fields=dict(city=home.get('city',''),cityId=home.get('cityId',''),district=home.get('district',''),districtCode=home.get('districtCode',''),state=home.get('state',''),stateCode=home.get('stateCode',''),area=a.area,address=a.address.strip(),pinCode=a.pinCode)
                await db.users.update_one({'_id':key},{'$set':{**fields,'addressSetupStatus':'completed','languageSetupStatus':'completed','addressSetupAt':stamp}},session=s)
                await db.saved_addresses.insert_one(dict(_id=uid(),user=key,label='Home',isDefault=True,houseNo='',street='',landmark='',lng=None,lat=None,placeId=home.get('master',''),createdAt=stamp,updatedAt=stamp,**fields),session=s)
            else:
                await db.users.update_one({'_id':key},{'$set':{'city':'','area':'','address':'','pinCode':'','addressSetupStatus':'pending','languageSetupStatus':'pending'}},session=s)
            return
        area=await db.localities.find_one({'_id':a.area,'active':{'$ne':False}},session=s)
        if not area:raise HTTPException(409,UNSUPPORTED)
        if a.role=='agent':
            stamp=now()
            assigned_areas=sorted(set([a.area,*a.areas]))
            for name in assigned_areas:
                loc_doc=await db.localities.find_one({'_id':name,'active':{'$ne':False}},session=s)
                if not loc_doc:
                    raise HTTPException(409,f'{name} is not an active service location.')
                await db.agent_assignments.update_one(
                    {'agent':key,'locality':name},
                    {'$set':{'active':True,'assignedBy':actor['_id'],'updatedAt':stamp},'$setOnInsert':{'_id':key+':'+name,'assignedAt':stamp}},
                    upsert=True,session=s,
                )
                if not loc_doc.get('agent'):
                    await db.localities.update_one({'_id':name},{'$set':{'agent':key}},session=s)
            await db.audit_logs.insert_one(dict(_id=uid(),actor=actor['_id'],action='Create agent',agent=key,areas=assigned_areas,at=stamp),session=s)
            for name in assigned_areas:await log(s,actor,'Agent assigned',name,agent=key)
        else:
            if not await shop.known_profession(a.service,s,primary=True):raise HTTPException(422,'Selected primary profession is invalid or unavailable.')
            if not fits_city(area,a.city):
                raise HTTPException(422,'Selected locality does not belong to selected city.')
            extra_areas=[]
            for p_area in a.preferredAreas:
                if p_area and p_area!=a.area:
                    require(await db.localities.find_one({'_id':p_area,'active':{'$ne':False}},session=s),422)
                    extra_areas.append(p_area)
            extra_skills=[]
            for svc in a.additionalServices:
                if svc and svc!=a.service:
                    if not await shop.known_profession(svc,s):raise HTTPException(422,f'Additional profession "{svc}" is invalid or unavailable.')
                    extra_skills.append(svc)
            stamp=now()
            reg_point=a.point()
            consent_doc=dict(accepted=True,aadhaarAlternativeUsed=bool(a.aadhaarAlternative),purpose='Onboarding identity, address and safety verification',acceptedAt=stamp,version='2026-12')
            hist=[dict(status='Submitted',stage='Submitted',actor=key,at=stamp,remarks='Application submitted with mandatory verification documents and live selfie')]
            worker_doc=dict(
                _id=key,name=a.name.strip(),phone=a.phone,email=a.email.lower() if a.email else '',
                hasProfilePhoto=bool(photo_meta),hasTypedDocs=True,
                aadhaarAlternative=bool(a.aadhaarAlternative),altIdentityType=a.altIdentityType if a.aadhaarAlternative else '',
                addressProofType=addr_type,panMasked=pan_masked,aadhaarMasked=aadhaar_masked,consent=consent_doc,
                city=a.city.strip() or area.get('city',''),address=a.address.strip(),experience=a.experience.strip(),qualifications=a.qualifications.strip(),
                region=dict(state=a.state.strip(),district=a.district.strip(),city=a.city.strip() or area.get('city',''),locality=a.area),
                area=a.area,preferredAreas=sorted(set([a.area,*extra_areas])),agent=None,agentName='',
                submittedAt=stamp,allocatedAt=None,requested=a.service,requestedAdditional=sorted(set(extra_skills)),
                skills=[],activated=False,verified=False,state='offline',preferredState='offline',
                application='Pending',verificationStage='Submitted',documentStatus='Pending',physicalStatus='Pending',
                verificationHistory=hist,
            )
            if reg_point:
                worker_doc['location']=reg_point
            await db.workers.insert_one(worker_doc,session=s)
            if reg_point:
                await db.worker_locations.replace_one({'_id':key},dict(_id=key,worker=key,location=reg_point,area=a.area,seen=0,updatedAt=stamp),upsert=True,session=s)
            await db.verification_documents.insert_one(dict(_id=key,**primary_meta),session=s)
            def doc_row(kind,meta,label,mandatory=False,subtype='',capture=''):
                return dict(_id=uid(),kind=kind,owner=key,actor=key,archived=False,mandatory=mandatory,docLabel=label,docSubtype=subtype,captureMode=capture,verificationStatus='Pending',verificationRemarks='',**meta)
            await db.verification_documents.insert_one(doc_row('pan',pan_meta,'PAN Card',mandatory=True),session=s)
            if a.aadhaarAlternative:
                await db.verification_documents.insert_one(doc_row('alt_identity',id_front_meta,f'Alternative Identity ({a.altIdentityType})',mandatory=True,subtype=a.altIdentityType),session=s)
            else:
                await db.verification_documents.insert_one(doc_row('aadhaar_front',id_front_meta,'Aadhaar Card (Front)',mandatory=True),session=s)
                if id_back_meta:
                    await db.verification_documents.insert_one(doc_row('aadhaar_back',id_back_meta,'Aadhaar Card (Back)',mandatory=False),session=s)
            await db.verification_documents.insert_one(doc_row('address',addr_meta,f'Address Proof ({addr_type})',mandatory=True,subtype=addr_type),session=s)
            await db.verification_documents.insert_one(doc_row('selfie',selfie_meta,'Live Selfie',mandatory=True,capture='live_camera'),session=s)
            for idx,cm in enumerate(cert_metas,1):
                await db.verification_documents.insert_one(doc_row('certificate',cm,f'Business / Professional Licence #{idx}',mandatory=False),session=s)
            if photo_meta:
                await db.verification_documents.insert_one(doc_row('profile',photo_meta,'Profile Photograph',mandatory=False),session=s)
            doc_summary=await compute_doc_checklist(key,worker_doc,s=s)
            await db.workers.update_one({'_id':key},{'$set':{'documentChecklist':doc_summary}},session=s)
            allocated_agent=await allocate_verification_application(
                key,a.area,s,
                method='auto',
                actor=key,
                reason='Automatic locality & workload allocation',
            )
            for svc in sorted(set(extra_skills)):
                k=key+':'+svc
                await db.skill_approval_requests.insert_one(dict(_id=k,worker=key,name=a.name.strip(),service=svc,evidence='Requested during registration',status='Pending'),session=s)
            if extra_areas:
                await db.area_approval_requests.insert_one(dict(_id=uid(),worker=key,name=a.name.strip(),agent=allocated_agent,areas=sorted(set([a.area,*extra_areas])),reason='Requested during registration',status='Pending',at=stamp),session=s)
    await run(create)
    if actor:
        assigned_list=sorted(set([a.area,*a.areas]))
        for name in assigned_list:
            await recover_unassigned_allocations(name,actor=actor['_id'])
        return {'id':key,'username':a.username.lower(),'areas':assigned_list}

@app.post('/api/activate')
async def activate(a:Activation):
    password=await asyncio.to_thread(hasher.hash,a.password)
    async def consume(s):
        row=await db.sessions.find_one_and_delete({'_id':'invite:'+digest(a.token),'until':{'$gt':now()}},session=s)
        require(row,403)
        require(await db.users.find_one_and_update({'_id':row['user'],'role':'agent','active':False},{'$set':{'active':True,'password':password}},session=s))
    await run(consume)

@app.post('/api/worker/application')
async def edit_worker_application(a:WorkerApplicationEdit,u=me):
    require(u['role']=='worker',403)
    key=u['_id']
    if len(a.name.strip())<2:raise HTTPException(422,'Enter a full name.')
    rem_set=set(a.removeDocuments)
    if ('identity' in rem_set or key in rem_set) and not a.document:
        raise HTTPException(422,'Identity proof is mandatory and cannot be removed.')
    if 'pan' in rem_set and not a.panCard:
        raise HTTPException(422,'PAN Card is mandatory and cannot be removed without replacement.')
    if 'aadhaar_front' in rem_set and not (a.aadhaarFront or (a.aadhaarAlternative and a.altIdentity)):
        raise HTTPException(422,'Aadhaar Card (Front) is mandatory and cannot be removed without replacement.')
    if 'alt_identity' in rem_set and not (a.altIdentity or (a.aadhaarAlternative is False and a.aadhaarFront)):
        raise HTTPException(422,'Alternative Identity document is mandatory and cannot be removed without replacement.')
    if ('address' in rem_set or 'addressProof' in rem_set) and not a.addressProof:
        raise HTTPException(422,'Address Proof cannot be removed without a replacement for workers requiring address proof.')
    if 'selfie' in rem_set and not a.liveSelfie:
        raise HTTPException(422,'Live Selfie is mandatory and must be retaken via camera.')
    if a.liveSelfie and a.selfieCaptureMode!='live_camera':
        raise HTTPException(422,'Live Selfie must be captured using the camera (gallery uploads are not permitted).')

    pan_masked=mask_pan(a.panNumber) if a.panNumber else ''
    aadhaar_masked=mask_aadhaar(a.aadhaarNumber) if a.aadhaarNumber else ''

    id_meta=await asyncio.to_thread(store_document,a.document,allow_pdf=True) if a.document else None
    photo_meta=await asyncio.to_thread(store_document,a.profilePhoto,allow_pdf=False) if a.profilePhoto else None
    pan_meta=await asyncio.to_thread(store_document,a.panCard,allow_pdf=True) if a.panCard else None
    aadhaar_front_meta=await asyncio.to_thread(store_document,a.aadhaarFront,allow_pdf=True) if a.aadhaarFront else None
    aadhaar_back_meta=await asyncio.to_thread(store_document,a.aadhaarBack,allow_pdf=True) if a.aadhaarBack else None
    alt_id_meta=await asyncio.to_thread(store_document,a.altIdentity,allow_pdf=True) if a.altIdentity else None
    addr_meta=await asyncio.to_thread(store_document,a.addressProof,allow_pdf=True) if a.addressProof else None
    selfie_meta=await asyncio.to_thread(store_document,a.liveSelfie,allow_pdf=False) if a.liveSelfie else None
    cert_metas=[await asyncio.to_thread(store_document,c,allow_pdf=True) for c in a.certificates if c]

    async def save(s):
        stamp=now()
        w=await db.workers.find_one({'_id':key},session=s)
        require(w,404)
        app_doc=await db.verification_requests.find_one({'kind':'application','worker':key},session=s)
        doc_status=(app_doc or {}).get('documentStatus') or w.get('documentStatus') or 'Pending'
        phys_status=(app_doc or {}).get('physicalStatus') or w.get('physicalStatus') or 'Pending'
        if checks.is_locked(w,app_doc):checks.refuse(checks.LOCKED,worker=key,actor=key)
        in_correction=(w.get('application')=='Correction' or doc_status=='Correction Required')
        if w.get('verified') or w.get('application') not in ('Pending','Correction') or (not in_correction and (doc_status=='Verified' or phys_status!='Pending')):
            raise HTTPException(409,'Verification has already started or completed. Request a correction instead.')

        # Optimistic concurrency lock on worker + application so concurrent agent verification conflicts cleanly
        lock_filter={'kind':'application','worker':key,'closed':{'$ne':True},'locked':{'$ne':True}}
        if not in_correction:
            lock_filter.update({'documentStatus':{'$in':['Pending','Correction Required']},'physicalStatus':'Pending'})
        locked_app=await db.verification_requests.find_one_and_update(
            lock_filter,
            {'$set':{'updatedAt':stamp,'at':stamp}},
            session=s,
        )
        if app_doc and not locked_app:
            raise HTTPException(409,'Verification has already started or completed. Request a correction instead.')

        new_area=await db.localities.find_one({'_id':a.area,'active':{'$ne':False}},session=s)
        if not new_area:raise HTTPException(409,'This locality is no longer available. Choose another.')
        area_city=new_area.get('city','')
        if not fits_city(new_area,a.city):
                raise HTTPException(422,'Selected locality does not belong to selected city.')
        if not await shop.known_profession(a.service,s,primary=True):
            raise HTTPException(422,'Selected primary profession is invalid or unavailable.')

        extra_areas=[]
        for p_area in a.preferredAreas:
            if p_area and p_area!=a.area:
                if not await db.localities.find_one({'_id':p_area,'active':{'$ne':False}},session=s):
                    raise HTTPException(422,f'Preferred service area "{p_area}" is invalid or inactive.')
                extra_areas.append(p_area)
        extra_skills=[]
        for svc in a.additionalServices:
            if svc and svc!=a.service:
                if not await shop.known_profession(svc,s):
                    raise HTTPException(422,f'Additional profession "{svc}" is invalid or unavailable.')
                extra_skills.append(svc)

        clean_name=a.name.strip()
        clean_email=a.email.strip().lower()
        clean_city=area_city or a.city.strip()
        clean_address=a.address.strip()
        pref_areas=sorted(set([a.area,*extra_areas]))
        coord_point=a.point()
        await db.users.update_one(
            {'_id':key},
            {'$set':{'name':clean_name,'phone':a.phone,**({'email':clean_email} if clean_email else {})},**({} if clean_email else {'$unset':{'email':''}})},
            session=s,
        )

        # Document archive/remove/replace preserving historical revisions
        for rem in a.removeDocuments:
            if rem in ('profile','profilePhoto'):
                await db.verification_documents.update_many({'owner':key,'kind':'profile','archived':{'$ne':True}},{'$set':{'archived':True,'archivedAt':stamp,'archivedBy':key}},session=s)
            elif rem=='aadhaar_back':
                await db.verification_documents.update_many({'owner':key,'kind':'aadhaar_back','archived':{'$ne':True}},{'$set':{'archived':True,'archivedAt':stamp,'archivedBy':key}},session=s)
            elif rem in ('address','addressProof') and not w.get('hasTypedDocs'):
                await db.verification_documents.update_many({'owner':key,'kind':'address','archived':{'$ne':True}},{'$set':{'archived':True,'archivedAt':stamp,'archivedBy':key}},session=s)
            elif rem.startswith('certificate:') or await db.verification_documents.find_one({'_id':rem,'owner':key,'kind':{'$in':['profile','certificate','aadhaar_back']}},session=s):
                doc_id=rem.split(':',1)[1] if rem.startswith('certificate:') else rem
                await db.verification_documents.update_one({'_id':doc_id,'owner':key},{'$set':{'archived':True,'archivedAt':stamp,'archivedBy':key}},session=s)

        async def replace_typed(kind_key,meta,label,mandatory=False,subtype='',capture=''):
            if not meta:return
            await db.verification_documents.update_many({'owner':key,'kind':kind_key,'archived':{'$ne':True}},{'$set':{'archived':True,'archivedAt':stamp,'archivedBy':key}},session=s)
            await db.verification_documents.insert_one(
                dict(_id=uid(),kind=kind_key,owner=key,actor=key,archived=False,mandatory=mandatory,docLabel=label,docSubtype=subtype,captureMode=capture,verificationStatus='Pending',verificationRemarks='',**meta),
                session=s,
            )

        if id_meta:
            previous=await db.verification_documents.find_one_and_update({'_id':key},{'$set':id_meta},session=s)
            if previous and 'file' in previous:
                await db.verification_documents.insert_one({**previous,'_id':uid(),'kind':'identity','owner':key,'archived':True,'archivedAt':stamp,'archivedBy':key},session=s)
        if not await db.verification_documents.find_one({'_id':key,'kind':{'$exists':False}},session=s):
            raise HTTPException(422,'Identity proof document is required.')

        if photo_meta:
            await replace_typed('profile',photo_meta,'Profile Photograph',mandatory=False)
        if pan_meta:
            await replace_typed('pan',pan_meta,'PAN Card',mandatory=True)
        if aadhaar_front_meta:
            await replace_typed('aadhaar_front',aadhaar_front_meta,'Aadhaar Card (Front)',mandatory=True)
        if aadhaar_back_meta:
            await replace_typed('aadhaar_back',aadhaar_back_meta,'Aadhaar Card (Back)',mandatory=False)
        if alt_id_meta:
            alt_lbl=a.altIdentityType or w.get('altIdentityType') or 'Other ID'
            await replace_typed('alt_identity',alt_id_meta,f'Alternative Identity ({alt_lbl})',mandatory=True,subtype=alt_lbl)
        if addr_meta:
            addr_lbl=a.addressProofType or w.get('addressProofType') or 'Address Proof'
            await replace_typed('address',addr_meta,f'Address Proof ({addr_lbl})',mandatory=bool(w.get('hasTypedDocs')),subtype=addr_lbl)
        if selfie_meta:
            await replace_typed('selfie',selfie_meta,'Live Selfie',mandatory=True,capture='live_camera')
        for idx,cm in enumerate(cert_metas,1):
            await db.verification_documents.insert_one(dict(_id=uid(),kind='certificate',owner=key,actor=key,archived=False,mandatory=False,docLabel=f'Business / Professional Licence #{idx}',verificationStatus='Pending',verificationRemarks='',**cm),session=s)

        if w.get('hasTypedDocs'):
            eff_alt=a.aadhaarAlternative if a.aadhaarAlternative is not None else w.get('aadhaarAlternative',False)
            if not await db.verification_documents.find_one({'owner':key,'kind':'pan','archived':{'$ne':True}},session=s):
                raise HTTPException(422,'PAN Card is mandatory.')
            id_k='alt_identity' if eff_alt else 'aadhaar_front'
            if not await db.verification_documents.find_one({'owner':key,'kind':id_k,'archived':{'$ne':True}},session=s):
                raise HTTPException(422,'Aadhaar Card (Front) or Alternative Identity Document is mandatory.')
            if not await db.verification_documents.find_one({'owner':key,'kind':'address','archived':{'$ne':True}},session=s):
                raise HTTPException(422,'Address Proof is mandatory.')
            if not await db.verification_documents.find_one({'owner':key,'kind':'selfie','archived':{'$ne':True}},session=s):
                raise HTTPException(422,'Live Selfie is mandatory.')

        has_profile=bool(await db.verification_documents.find_one({'owner':key,'kind':'profile','archived':{'$ne':True}},session=s))
        old_area=w.get('area')
        old_agent=w.get('agent')
        next_app='Pending' if (a.resubmit and w.get('application')=='Correction') else w.get('application','Pending')
        next_stage='Resubmitted' if (a.resubmit and w.get('application')=='Correction') else w.get('verificationStage','Agent Allocated')
        hist_item=dict(status=next_stage,stage='Application edited' if not (a.resubmit and w.get('application')=='Correction') else 'Resubmitted',actor=key,agent=old_agent,at=stamp,remarks='Worker updated application details and documents')

        worker_fields=dict(
            name=clean_name,phone=a.phone,email=clean_email,city=clean_city,area=a.area,
            address=clean_address,experience=a.experience.strip(),
            requested=a.service,requestedAdditional=sorted(set(extra_skills)),
            **({'qualifications':a.qualifications.strip()} if a.qualifications is not None else {}),
            preferredAreas=pref_areas,hasProfilePhoto=has_profile,
            application=next_app,verificationStage=next_stage,
            documentStatus='Pending' if next_app=='Pending' else doc_status,
            editedAt=stamp,
        )
        if a.addressProofType and a.addressProofType in ADDRESS_PROOF_TYPES:
            worker_fields['addressProofType']=a.addressProofType
        if a.altIdentityType and a.altIdentityType in ALT_IDENTITY_TYPES:
            worker_fields['altIdentityType']=a.altIdentityType
        if a.aadhaarAlternative is not None:
            worker_fields['aadhaarAlternative']=a.aadhaarAlternative
        if pan_masked:
            worker_fields['panMasked']=pan_masked
        if aadhaar_masked:
            worker_fields['aadhaarMasked']=aadhaar_masked
        doc_summary=await compute_doc_checklist(key,{**w,**worker_fields},s=s)
        worker_fields['documentChecklist']=doc_summary
        if coord_point is not None:
            worker_fields['location']=coord_point
            await db.worker_locations.replace_one(
                {'_id':key},dict(_id=key,worker=key,location=coord_point,area=a.area,seen=w.get('seen',0),updatedAt=stamp),
                upsert=True,session=s,
            )

        await db.workers.update_one(
            {'_id':key},
            {
                '$set':worker_fields,
                '$inc':{'revision':1},
                '$push':{'verificationHistory':hist_item},
            },
            session=s,
        )

        # Ensure application document exists in verification_requests before updating/reallocating
        if not app_doc:
            app_id='app:'+key
            await db.verification_requests.insert_one(
                dict(
                    _id=app_id,kind='application',worker=key,workerName=clean_name,
                    city=clean_city,locality=old_area or a.area,workerAddress=clean_address,preferredAreas=pref_areas,
                    **(dict(location=coord_point) if coord_point is not None else {}),
                    agent=old_agent,agentName=w.get('agentName',''),
                    status=next_stage if old_agent else 'Awaiting Agent Allocation',
                    documentStatus='Pending' if next_app=='Pending' else doc_status,
                    physicalStatus=phys_status,closed=False,
                    submittedAt=w.get('submittedAt') or stamp,allocatedAt=w.get('allocatedAt'),
                    allocationMethod='migration' if old_agent else None,
                    history=w.get('verificationHistory',[]),updatedAt=stamp,at=stamp,
                ),
                session=s,
            )

        # Sync pending additional skills without altering already approved/rejected rows
        keep_keys=[key+':'+svc for svc in extra_skills]
        await db.skill_approval_requests.delete_many({'worker':key,'status':'Pending','_id':{'$nin':keep_keys}},session=s)
        for svc in sorted(set(extra_skills)):
            k=key+':'+svc
            await db.skill_approval_requests.update_one(
                {'_id':k},
                {'$setOnInsert':dict(_id=k,worker=key,service=svc,evidence='Updated during application edit',status='Pending'),'$set':{'name':clean_name}},
                upsert=True,session=s,
            )

        app_sync_fields=dict(
            workerName=clean_name,city=clean_city,workerAddress=clean_address,preferredAreas=pref_areas,
            documentChecklist=doc_summary,
            status=next_stage,documentStatus='Pending' if next_app=='Pending' else doc_status,updatedAt=stamp,at=stamp,
        )
        if coord_point is not None:
            app_sync_fields['location']=coord_point

        reallocated=False
        assigned_agent=old_agent
        if a.area!=old_area:
            keep_existing=False
            if old_agent:
                old_user=await db.users.find_one({'_id':old_agent,'role':'agent','active':True},session=s)
                old_assign=await db.agent_assignments.find_one({'agent':old_agent,'locality':a.area,'active':True},session=s)
                keep_existing=bool(old_user and old_assign)
            if keep_existing:
                await db.verification_requests.update_one(
                    {'kind':'application','worker':key},
                    {'$set':{**app_sync_fields,'locality':a.area},'$push':{'history':hist_item}},
                    session=s,
                )
                await db.allocation_history.insert_one(dict(_id=uid(),worker=key,workerName=clean_name,locality=a.area,agent=old_agent,agentName=w.get('agentName',''),previousAgent=old_agent,method='retained',reason=f'Worker changed locality ({old_area} -> {a.area}); existing agent authorized',candidates=[],actor=key,at=stamp),session=s)
                await notify(s,old_agent,'Application updated (locality changed to '+a.area+') · '+clean_name,title='Application updated',body=clean_name+', '+a.area,category='verification',ref=dict(type='application',id=key))
            else:
                reallocated=True
                await db.verification_requests.update_one(
                    {'kind':'application','worker':key},
                    {'$set':{**app_sync_fields,'locality':a.area},'$push':{'history':hist_item}},
                    session=s,
                )
                assigned_agent=await allocate_verification_application(
                    key,a.area,s,method='reallocated',actor=key,
                    reason=f'Worker changed locality from {old_area} to {a.area}',
                )
        else:
            await db.verification_requests.update_one(
                {'kind':'application','worker':key},
                {'$set':app_sync_fields,'$push':{'history':hist_item}},
                session=s,
            )
            await notify(s,old_agent or 'admin','Worker updated application · '+clean_name,category='verification',ref=dict(type='application',id=key))

        await db.area_approval_requests.update_many({'worker':key,'status':'Pending'},{'$set':{'areas':pref_areas,'name':clean_name,'agent':assigned_agent}},session=s)
        await db.audit_logs.insert_one(dict(_id=uid(),actor=key,worker=key,locality=a.area,city=clean_city,action='Edit worker application',reallocated=reallocated,at=stamp),session=s)
        return dict(ok=True,locality=a.area,city=clean_city,agent=assigned_agent,reallocated=reallocated)
    return await run(save)

@app.post('/api/worker/request-correction')
async def request_correction(a:CorrectionRequest,u=me):
    require(u['role']=='worker',403)
    key=u['_id']
    async def save(s):
        stamp=now()
        w=await db.workers.find_one({'_id':key,'verified':False,'application':{'$in':['Pending','Correction']}},session=s)
        require(w,409)
        if checks.is_locked(w,await db.verification_requests.find_one({'kind':'application','worker':key},session=s)):checks.refuse(checks.LOCKED,worker=key,actor=key)
        remarks='Worker requested edit/correction: '+a.reason.strip()
        hist_item=dict(status='Correction Requested',stage='Correction Requested',actor=key,agent=w.get('agent'),at=stamp,remarks=remarks)
        await db.workers.update_one({'_id':key},{'$push':{'verificationHistory':hist_item}},session=s)
        await db.verification_requests.update_one({'kind':'application','worker':key},{'$set':{'updatedAt':stamp,'at':stamp},'$push':{'history':hist_item}},session=s)
        await db.verification_requests.insert_one(dict(_id=uid(),worker=key,actor=key,action='Correction Requested',remarks=remarks,at=stamp),session=s)
        await notify(s,w.get('agent') or 'admin',f'Edit correction requested · {w["name"]}: {a.reason.strip()}',category='verification',ref=dict(type='application',id=key))
        await db.audit_logs.insert_one(dict(_id=uid(),actor=key,worker=key,action='Request correction',remarks=a.reason.strip(),at=stamp),session=s)
    await run(save)

@app.get('/api/document/{key}')
async def document(key:str,u=me):
    owner=await db.workers.find_one({'_id':key},{'area':1,'agent':1}) or {}
    require(u['_id']==key or scope.covers(u,owner.get('area')) or owner.get('agent')==u['_id'],403)
    document=await db.verification_documents.find_one({'_id':key,'kind':{'$exists':False}})
    require(document,404)
    await checks.openable(document,key,u)
    await db.audit_logs.insert_one(dict(_id=uid(),actor=u['_id'],target=key,action='View identity',at=now()))
    if 'file' not in document:return document['image']
    return base64.b64encode(await read_file(document)).decode()

async def read_file(document):
    file=document['file']
    require(len(file)==24 and all(c in '0123456789abcdef' for c in file),404)
    raw=await asyncio.to_thread(files.read,'private',file)
    require(raw is not None,404)
    require(hashlib.sha256(raw).hexdigest()==document['sha256'],409)
    return raw

@app.get('/api/verify/{key}')
async def verification_record(key:str,u=me):
    require(u['role'] in ('agent','admin'),403)
    w=await db.workers.find_one({'_id':key})
    require(w,404 if u['role']=='admin' else 403)
    if u['role']=='admin':scope.need_area(u,w.get('area'))
    if u['role']=='agent' and w.get('agent')!=u['_id']:checks.refuse(checks.OTHER_AGENT,403,actor=u['_id'],worker=key)
    app_doc=await db.verification_requests.find_one({'kind':'application','worker':key}) or {}
    return await checks.record(w,app_doc,await compute_doc_checklist(key,w))

@app.post('/api/verify/{key}/document/{doc_id}')
async def verify_document(key:str,doc_id:str,a:DocumentVerificationAction,u=me):
    async def change(s):
        w,app_doc=await checks.reviewer(key,u,s)
        if checks.is_locked(w,app_doc):checks.refuse(checks.LOCKED,worker=key,doc=doc_id,actor=u['_id'])
        if w.get('application') not in ('Pending','Correction'):checks.refuse(checks.DECIDED,worker=key,application=w.get('application'))
        doc=await db.verification_documents.find_one({'_id':doc_id,'owner':key},session=s)
        require(doc,404)
        if doc.get('archived'):checks.refuse(checks.REPLACED,worker=key,doc=doc_id)
        stamp=now()
        clean_remarks=a.remarks.strip()
        before=doc.get('verificationStatus') or 'Pending'
        if before==a.status and (doc.get('verificationRemarks') or '')==clean_remarks:
            return dict(ok=True,already=True,documentStatus=w.get('documentStatus','Pending'),documentChecklist=w.get('documentChecklist'))
        await db.verification_documents.update_one(
            {'_id':doc_id,'locked':{'$ne':True}},
            {'$set':{'verificationStatus':a.status,'verificationRemarks':clean_remarks,'verifiedBy':u['_id'],'verifiedAt':stamp}},
            session=s,
        )
        summary=await compute_doc_checklist(key,w,s=s)
        if summary['anyRejected'] or summary['anyCorrection']:
            # A refused document goes back to the worker, who corrects it in the application form.
            agg_doc='Rejected' if summary['anyRejected'] else 'Correction Required'
            stage_label=app_status='Correction Required'
            app_val='Correction'
        else:
            agg_doc='Verified' if checks.documents_ready(w,app_doc,summary) else 'Pending'
            stage_label=app_status='Document Verification'
            app_val='Pending'
        doc_label=doc.get('docLabel') or DOC_LABELS.get(doc.get('kind',''),doc.get('kind','Document'))
        hist_remarks=f'{doc_label}: {a.status}'+(f' ({clean_remarks})' if clean_remarks else '')
        hist_entry=dict(status=app_status,stage=stage_label,actor=u['_id'],agent=w.get('agent'),at=stamp,remarks=hist_remarks)
        # Every decision touches the application record, so it can never run beside the completion of the site visit.
        saved=await db.verification_requests.update_one(
            {'kind':'application','worker':key,'locked':{'$ne':True}},
            {'$set':{'documentStatus':agg_doc,'documentChecklist':summary,'status':app_status,'closed':False,'updatedAt':stamp,'at':stamp},'$push':{'history':hist_entry}},
            session=s,
        )
        if not saved.matched_count:checks.refuse(checks.LOCKED,worker=key,doc=doc_id,actor=u['_id'])
        await db.workers.update_one(
            {'_id':key},
            {'$set':{'documentStatus':agg_doc,'documentChecklist':summary,'application':app_val,'verificationStage':stage_label,'remarks':clean_remarks or w.get('remarks','')},'$push':{'verificationHistory':hist_entry}},
            session=s,
        )
        await db.verification_requests.insert_one(dict(_id=uid(),worker=key,actor=u['_id'],action=f'Document {a.status}',docId=doc_id,docKind=doc.get('kind'),previous=before,remarks=hist_remarks,at=stamp),session=s)
        await notify(s,key,hist_remarks,title='Verification update' if a.status=='Verified' else 'Document needs correction',body=hist_remarks,category='verification',ref=dict(type='verification',id=key))
        await db.audit_logs.insert_one(dict(_id=uid(),actor=u['_id'],worker=key,docId=doc_id,action='Verify document '+a.status,previous=before,at=stamp),session=s)
        return dict(ok=True,documentStatus=agg_doc,documentChecklist=summary)
    return await run(change)

@app.post('/api/verify/{key}')
async def verify(key:str,a:Action,u=me):
    """The agent's steps after the documents: schedule, change or cancel the visit, complete it, and decide."""
    text=a.text.strip()
    async def change(s):
        w,app_doc=await checks.reviewer(key,u,s)
        if a.action not in ('Visit','CancelVisit','Observation','Documents verified','Correction','Approved','Rejected','Cancelled'):
            checks.refuse(checks.UNKNOWN,422,worker=key,action=a.action)
        stamp=now()
        locked=checks.is_locked(w,app_doc)
        closed=w.get('application') in checks.CLOSED
        # The same step sent twice, or by two windows at once, is answered as done and recorded once.
        if a.action==w.get('application') and closed:return dict(ok=True,already=True)
        if a.action=='Observation' and locked and not closed and app_doc.get('observation')==text:return dict(ok=True,already=True)
        if a.action=='Visit' and not locked and text and str(app_doc.get('visit') or '')==text:return dict(ok=True,already=True)
        if closed:checks.refuse(checks.DECIDED,worker=key,application=w['application'],action=a.action)
        if locked and a.action not in ('Approved','Rejected','Cancelled'):checks.refuse(checks.LOCKED,worker=key,action=a.action,actor=u['_id'])
        if w.get('application')=='Correction' and a.action not in ('Correction','Rejected','Cancelled','CancelVisit'):
            checks.refuse(checks.WAITING,worker=key,action=a.action,documentStatus=w.get('documentStatus'))
        if a.action in ('Rejected','Cancelled','Correction') and not text:checks.refuse(checks.NO_REASON,422)
        summary=await compute_doc_checklist(key,w,s=s)
        ready=checks.documents_ready(w,app_doc,summary)

        async def save(worker_set,app_set,stage,remarks,status):
            entry=dict(status=status,stage=stage,actor=u['_id'],agent=w.get('agent'),at=stamp,remarks=remarks)
            await db.workers.update_one({'_id':key},{'$set':{'verificationStage':stage,**worker_set},'$push':{'verificationHistory':entry}},session=s)
            await db.verification_requests.update_one({'kind':'application','worker':key},{'$set':{'status':status,'updatedAt':stamp,'at':stamp,**app_set},'$push':{'history':entry}},session=s)
            await db.verification_requests.insert_one(dict(_id=uid(),worker=key,actor=u['_id'],action=a.action,remarks=remarks,at=stamp),session=s)
            await db.audit_logs.insert_one(dict(_id=uid(),actor=u['_id'],worker=key,action=a.action,at=stamp),session=s)
        async def tell(message,**kw):
            await notify(s,key,message,category='verification',ref=dict(type='verification',id=key),**kw)

        if a.action=='Documents verified':
            # Only applications from before separate documents existed have one identity file without its own decision.
            if w.get('hasTypedDocs') and not ready:checks.refuse(checks.DOCS_FIRST,worker=key,checklist=summary['missingMandatory'])
            done=dict(documentStatus='Verified',documentChecklist=summary)
            await save(done,done,'Document Verification','Documents verified','Document Verification')
            await tell('Verification · Document Verification',title='Verification update',body='Document Verification')
        elif a.action=='Visit':
            if not (text.isascii() and text.isdigit() and len(text)<=10 and int(text)>stamp):checks.refuse(checks.PAST,422,worker=key,given=text[:20])
            if not ready:checks.refuse(checks.DOCS_FIRST,worker=key,missing=summary['missingMandatory'],pending=summary['pending'])
            if not checks.has_details(w):checks.refuse(checks.NO_DETAILS,worker=key)
            planned=dict(visit=int(text),physicalStatus='Scheduled')
            await save({**planned,'observation':''},planned,'Physical Verification',text,'Physical Verification')
            await tell('Site visit scheduled. Check application details.')
        elif a.action=='CancelVisit':
            if not (app_doc.get('visit') or w.get('visit')):checks.refuse(checks.NO_VISIT,worker=key)
            planned=dict(visit=None,physicalStatus='Pending')
            waiting=w.get('application')=='Correction'
            await save(planned,planned,w.get('verificationStage','') if waiting else 'Document Verification','Site visit cancelled',app_doc.get('status','') if waiting else 'Document Verification')
            await tell('Site visit cancelled')
        elif a.action=='Observation':
            if not ready:checks.refuse(checks.DOCS_FIRST,worker=key,missing=summary['missingMandatory'],pending=summary['pending'])
            if not checks.has_details(w):checks.refuse(checks.NO_DETAILS,worker=key)
            visit=app_doc.get('visit') or w.get('visit')
            if not visit:checks.refuse(checks.NO_VISIT,worker=key)
            if visit>stamp:checks.refuse(checks.TOO_EARLY,worker=key,visit=visit,now=stamp)
            if not text:checks.refuse(checks.NO_NOTES,422,worker=key)
            await checks.lock(w,app_doc,u,s,observation=text,visit=visit,documentChecklist=summary)
            await save({},{},'Final Approval',text,'Physical Verification')
            await tell('Physical verification completed')
        else:
            if a.action=='Approved':
                missing=[x for x in await checks.requirements(w,app_doc,summary,s) if not x['done']]
                if missing:checks.refuse(missing[0]['missing'],worker=key,missing=[x['id'] for x in missing])
            ok=a.action=='Approved'
            final_stage='Approved' if ok else 'Correction Required' if a.action=='Correction' else a.action
            updates=dict(application='Rejected' if a.action=='Cancelled' else a.action,verified=ok,remarks=text,skills=[w['requested']] if ok else [])
            app_final=dict(closed=a.action!='Correction',remarks=text)
            if ok:
                updates['areas']=w.get('areas') or [w['area']]
                app_final['approvedAt']=stamp
            if a.action=='Correction':updates['documentStatus']=app_final['documentStatus']='Correction Required'
            else:app_final.update(decidedAt=stamp,decidedBy=u['_id'],decisionRemarks=text)
            await save(updates,app_final,final_stage,text or a.action,final_stage)
            await tell('Verification · '+final_stage,title='Verification decision',body=final_stage)
            await notify(s,'admin','Verification decision · '+w['name']+', '+final_stage,category='verification',ref=dict(type='application',id=key))
        return dict(ok=True)
    return await run(change)

@app.post('/api/settings')
async def settings(data:Settings,u=me):
    require(u['role']=='admin',403)
    scope.need_super(u)
    require(sum(data.weights)==100 and data.radii==sorted(set(data.radii)),422)
    async def update(s):
        # The commission percentage is kept with the versioned prices, never changed here.
        before=await db.system_settings.find_one_and_update({'_id':'dispatch'},{'$set':data.model_dump(exclude={'commission'})},session=s)
        await db.audit_logs.insert_one(dict(_id=uid(),actor=u['_id'],action='Update dispatch settings',platform=True,before=Settings(**before).model_dump(),after=data.model_dump(),at=now()),session=s)
    await run(update)
    await signal_change()

@app.post('/api/windows')
async def availability(windows:list[tuple[int,int]],u=me):
    require(u['role']=='worker',403)
    ordered=sorted(windows)
    require(len(ordered)<=30 and all(0<a<b for a,b in ordered),422)
    require(all(prev[1]<=nxt[0] for prev,nxt in zip(ordered,ordered[1:])))
    require(await db.workers.find_one_and_update({'_id':u['_id'],'verified':True},{'$set':{'windows':ordered}}))
    await signal_change()

@app.post('/api/worker/activate')
async def activate_worker(u=me):
    require(u['role']=='worker',403)
    async def enable(s):
        require(await db.workers.find_one_and_update({'_id':u['_id'],'verified':True,'application':'Approved','activated':False},{'$set':{'activated':True}},session=s))
        await db.audit_logs.insert_one(dict(_id=uid(),actor=u['_id'],action='Activated',worker=u['_id'],at=now()),session=s)
    await run(enable)

@app.post('/api/profile')
async def update_profile(p:ProfileUpdate,u=me):
    who,role=u['_id'],u['role']
    async def save(s):
        user_set={}
        worker_set={}
        if p.phone.strip():
            user_set['phone']=p.phone.strip()
        if p.email.strip():
            user_set['email']=p.email.strip().lower()
        if user_set:
            await db.users.update_one({'_id':who},{'$set':user_set},session=s)
        if role=='worker':
            w_cur=await db.workers.find_one({'_id':who},session=s)
            app_cur=await db.verification_requests.find_one({'kind':'application','worker':who},session=s)
            if w_cur and not w_cur.get('verified'):
                doc_st=(app_cur or {}).get('documentStatus') or w_cur.get('documentStatus') or 'Pending'
                phys_st=(app_cur or {}).get('physicalStatus') or w_cur.get('physicalStatus') or 'Pending'
                if (p.address.strip() and p.address.strip()!=w_cur.get('address','')) or (p.city.strip() and p.city.strip()!=w_cur.get('city','')):
                    if w_cur.get('application') not in ('Pending','Correction') or doc_st=='Verified' or phys_st!='Pending':
                        raise HTTPException(409,'Verification has already started. Request a correction instead.')
            if p.address.strip():worker_set['address']=p.address.strip()
            if p.experience.strip():worker_set['experience']=p.experience.strip()
            if p.city.strip():worker_set['city']=p.city.strip()
            if worker_set:
                await db.workers.update_one({'_id':who},{'$set':worker_set},session=s)
                app_profile_set={}
                if 'address' in worker_set:app_profile_set['workerAddress']=worker_set['address']
                if 'city' in worker_set:app_profile_set['city']=worker_set['city']
                if app_profile_set:
                    app_profile_set['updatedAt']=now()
                    await db.verification_requests.update_one({'kind':'application','worker':who,'closed':{'$ne':True}},{'$set':app_profile_set},session=s)
        await db.audit_logs.insert_one(dict(_id=uid(),actor=who,action='Update profile',at=now()),session=s)
    await run(save)

@app.post('/api/location')
async def locate(p:Availability|None=None,u=me):
    require(u['role']=='worker',403)
    who=u['_id']
    stamp=now()
    point=p.point() if p else None
    # Without GPS a worker can still go online for locality-based dispatch; no position is stored or shown then.
    by_locality=bool(p and p.source=='locality' and not point)
    want_state=p.state if (p and p.state) else ('online' if (point or by_locality) else 'offline')
    if want_state in ('offline','unavailable') or not (point or by_locality):
        new_pref='unavailable' if want_state=='unavailable' else 'offline'
        pause_until=stamp+p.minutes*60 if (new_pref=='unavailable' and p and p.minutes>0) else 0
        note=p.note.strip() if (new_pref=='unavailable' and p) else ''
        row=await db.workers.find_one_and_update(
            {'_id':who,'verified':True,'activated':{'$ne':False}},
            [{'$set':{'preferredState':new_pref,'pauseUntil':pause_until,'unavailableNote':note,
                      'state':{'$cond':[{'$eq':['$state','busy']},'busy',new_pref]}}}],
            return_document=True
        )
        require(row)
        await db.dispatch_offers.delete_many({'worker':who})
        await db.worker_availability.replace_one({'_id':who},dict(_id=who,worker=who,state=row['state'],preferredState=new_pref,pauseUntil=pause_until,note=note,at=stamp),upsert=True)
    else:
        w=await db.workers.find_one({'_id':who,'verified':True,'activated':{'$ne':False}})
        require(w and len(w.get('skills',[]))>0 and len(w.get('areas') or ([w['area']] if w.get('area') else []))>0)
        row=await db.workers.find_one_and_update(
            {'_id':who,'verified':True,'activated':{'$ne':False}},
            [{'$set':{'location':point if point else '$$REMOVE','accuracy':round(p.accuracy) if point and p.accuracy else '$$REMOVE','locationSource':'gps' if point else 'locality',
                      'seen':stamp,'preferredState':'online','pauseUntil':0,'unavailableNote':'',
                      'state':{'$cond':[{'$eq':['$state','busy']},'busy','online']}}}],
            return_document=True
        )
        require(row)
        if point:
            await db.worker_locations.replace_one({'_id':who},dict(_id=who,worker=who,location=point,source='gps',seen=stamp),upsert=True)
        else:
            await db.worker_locations.update_one({'_id':who},{'$set':{'worker':who,'source':'locality','seen':stamp},'$unset':{'location':''}},upsert=True)
        await db.worker_availability.replace_one({'_id':who},dict(_id=who,worker=who,state=row['state'],preferredState='online',pauseUntil=0,note='',at=stamp),upsert=True)
    await signal_change()

@app.post('/api/book')
async def book(b:Booking,u=me):
    require(u['role']=='customer',403)
    fingerprint=digest(b.model_dump_json(exclude={'requestId','saveAddress'}))
    async def replay(session=None):
        if b.requestId:
            existing=await db.service_requests.find_one({'customer':u['_id'],'requestId':b.requestId},session=session)
            if existing:
                if existing.get('fingerprint')!=fingerprint:
                    raise HTTPException(409,'Booking reference already used with different details.')
                return existing['_id']
        return None
    previous=await replay()
    if previous:return previous
    saved_addr=None
    if b.addressId.strip():
        saved_addr=await db.saved_addresses.find_one({'_id':b.addressId.strip()})
        if not saved_addr:
            raise HTTPException(404,'Selected address not found.')
        if saved_addr['user']!=u['_id']:
            raise HTTPException(403,'You do not have permission to use this address.')
    effective_phone=(u.get('phone') or '').strip() or b.phone.strip()
    if not re.fullmatch(r'[0-9]{10}',effective_phone):
        raise HTTPException(422,'Please provide a valid 10-digit mobile number before confirming your booking.')
    if saved_addr is not None:
        avail=await check_address_availability(saved_addr,b.serviceId)
        if not avail['serviceAvailable']:
            raise HTTPException(422,avail['message'])
        area=avail['area'] or saved_addr['area']
        city=(saved_addr.get('city') or '').strip()
        state=(saved_addr.get('state') or '').strip()
        district=(saved_addr.get('district') or '').strip()
        house_no=(saved_addr.get('houseNo') or '').strip()
        street=(saved_addr.get('street') or '').strip()
        landmark=(saved_addr.get('landmark') or '').strip()
        pin_code=(saved_addr.get('pinCode') or '').strip()
        raw_address=(saved_addr.get('address') or '').strip()
        addr_label=saved_addr.get('label') or 'Home'
        pt=dict(type='Point',coordinates=[saved_addr['lng'],saved_addr['lat']]) if saved_addr.get('lng') is not None and saved_addr.get('lat') is not None else None
        loc=await active_locality(area,refusal=SORRY)
    else:
        if not await db.saved_addresses.find_one({'user':u['_id']},{'_id':1}):
            raise HTTPException(422,'Please add a service address before booking.')
        if not b.point():raise HTTPException(422,'Mark and confirm the exact service location on the map.')
        area=b.area
        city=b.city.strip()
        state=''
        district=''
        house_no=b.houseNo.strip()
        street=b.street.strip()
        landmark=b.landmark.strip()
        pin_code=b.pinCode.strip()
        raw_address=b.address.strip()
        addr_label='Home'
        pt=b.point()
        loc=await active_locality(area,refusal=SORRY)
        if not fits_city(loc,city):
            raise HTTPException(422,'Selected locality does not belong to selected city.')
        await check_destination(loc,pt,pin_code)
    item,service=await shop.bookable(b.serviceId,area)
    price,commission,used=await pricing.quote(item,loc)
    require(b.service in ('',service['_id']),422)
    if b.fee is not None and b.fee!=price['inspection']:
        raise HTTPException(409,'The price of this service has just changed. Check the new price and book again.')
    config=dict(await db.system_settings.find_one({'_id':'dispatch'}),commission=commission)
    key=uid()
    require(not b.scheduled or b.scheduled>now(),422)
    require(not b.problem or b.problem in [item['name'],service.get('problem'),*service.get('problems',[])],422)
    require(not b.subcategory or b.subcategory in service.get('subcategories',[]),422)
    photo_metas=[await asyncio.to_thread(store_document,p,allow_pdf=True) for p in b.photos if p]
    parts=[house_no,street,landmark,pin_code]
    formatted_addr=raw_address or ', '.join(p for p in parts if p) or ', '.join(p for p in (area,city or loc.get('city',''),district or loc.get('district',''),state or loc.get('state','')) if p)
    if parts[0] and raw_address and parts[0] not in raw_address:
        formatted_addr=', '.join([*[p for p in parts if p],raw_address])
    resolved_city=city or loc.get('city','')
    resolved_district=district or loc.get('district','')
    resolved_state=state or loc.get('state','')
    created_at=now()
    try:
        loc_text=await localize_booking_text(b.text.strip(),b.textLang)
    except Exception:
        loc_text={'original':b.text.strip(),'sourceLang':'','translations':{},'status':'unavailable','error':'Translation service unavailable.'}
    try:
        loc_inst=await localize_booking_text(b.instructions.strip(),b.instructionsLang) if b.instructions.strip() else None
    except Exception:
        loc_inst={'original':b.instructions.strip(),'sourceLang':'','translations':{},'status':'unavailable','error':'Translation service unavailable.'}
    snapshot=dict(
        addressId=saved_addr['_id'] if saved_addr else '',
        label=addr_label,
        houseNo=house_no,
        street=street,
        landmark=landmark,
        area=area,
        city=resolved_city,
        district=resolved_district,
        state=resolved_state,
        pinCode=pin_code,
        address=formatted_addr,
        location=pt,
        capturedAt=created_at,
    )
    j=dict(
        _id=key,customer=u['_id'],service=service['_id'],serviceId=item['_id'],serviceName=item['name'],serviceTe=item.get('te',''),
        professions=item['professions'],skillsRequired=item.get('skills',[]),pricing=dict(price),duration=item.get('duration',0),city=resolved_city,
        state=resolved_state,district=resolved_district,addressLabel=addr_label,addressId=snapshot['addressId'],addressSnapshot=snapshot,
        houseNo=house_no,street=street,landmark=landmark,pinCode=pin_code,
        address=formatted_addr,text=b.text.strip(),instructions=b.instructions.strip(),
        textLang=loc_text['sourceLang'],textTranslations=loc_text['translations'],textTranslationStatus=loc_text['status'],textTranslationError=loc_text['error'],
        **(dict(instructionsLang=loc_inst['sourceLang'],instructionsTranslations=loc_inst['translations'],instructionsTranslationStatus=loc_inst['status'],instructionsTranslationError=loc_inst['error']) if loc_inst else {}),
        problem=b.problem or item['name'],subcategory=b.subcategory,fee=price['inspection'],
        area=area,locationId=loc.get('lid'),priceRules=used,location=pt,created=created_at,due=max(created_at,b.scheduled),
        stage=-1,skip=[],config=config,scheduled=b.scheduled,photoCount=len(photo_metas),
        status='Scheduled' if b.scheduled>created_at else 'Requested',
    )
    j.update(fingerprint=fingerprint)
    if b.scheduled>now():
        # Future bookings are dispatched immediately in rounds; see app/services/scheduling.py
        j.update(kind='scheduled',assignmentHistory=[],**scheduling.restart(j))
    if b.requestId:j['requestId']=b.requestId
    async def save(s):
        # The locality or address coverage may have changed since the form was opened.
        await active_locality(area,s,SORRY)
        current,_=await shop.bookable(b.serviceId,area,s)
        if saved_addr:
            rechecked=await check_address_availability(saved_addr,b.serviceId,s)
            if not rechecked['serviceAvailable']:
                raise HTTPException(422,rechecked['message'])
        if (await pricing.quote(current,loc,s))[0]!=price:raise HTTPException(409,'The price of this service has just changed. Check the new price and book again.')
        # Serialize submissions from this customer, including concurrent retries.
        user_updates={'$inc':{'scheduleVersion':1}}
        if not (u.get('phone') or '').strip() and effective_phone:
            user_updates['$set']={'phone':effective_phone}
        await db.users.update_one({'_id':u['_id']},user_updates,session=s)
        previous=await replay(s)
        if previous:return previous
        if not b.scheduled:
            prior=await db.service_requests.find_one({'customer':u['_id'],'fingerprint':fingerprint,
                'status':{'$nin':['Cancelled','Completed']},'created':{'$gte':now()-60}},session=s)
            if prior:return prior['_id']
        if b.scheduled:
            require(not await db.service_requests.find_one({'customer':u['_id'],'scheduled':{'$gt':b.scheduled-3600,'$lt':b.scheduled+3600},'status':{'$nin':['Cancelled','Completed','Unassigned']}},session=s))
        await db.service_requests.insert_one(j.copy(),session=s)
        for pm in photo_metas:
            await db.verification_documents.insert_one(dict(_id=uid(),kind='problem',owner=key,actor=u['_id'],**pm),session=s)
        await history(j,s,u["_id"])
        if b.saveAddress and not saved_addr:
            place=dict(user=u['_id'],area=area,address=(raw_address or formatted_addr)[:300])
            details=dict(city=j['city'],state=resolved_state,district=resolved_district,label='Home',houseNo=j['houseNo'],street=j['street'],landmark=j['landmark'],pinCode=j['pinCode'],lng=b.lng,lat=b.lat)
            await db.saved_addresses.update_one(place,{'$set':details,'$setOnInsert':{'_id':uid(),'createdAt':created_at}},upsert=True,session=s)
        return key
    saved=await run(save)
    if saved==key:await dispatch(key)
    return saved

async def scope_job(key,u):
    row=await db.service_requests.find_one({'_id':key},{'locationId':1})
    require(row,404)
    scope.need_job(u,row)

@app.post('/api/job/{key}')
async def job(key:str,a:Action,u=me):
    if a.action=='Manual offer':
        scope.need(u,'bookings')
        await scope_job(key,u)
        await manual_offer(key,a.text,u['_id'])
    elif a.action in ('Accept','Decline'):
        require(u['role']=='worker',403)
        await accept(key,u['_id'],a.action=='Decline')
    elif a.action=='Confirm availability':
        require(u['role']=='worker',403)
        await scheduling.confirm(key,u['_id'],run)
    elif a.action=='Worker cancel':
        require(u['role']=='worker',403)
        await scheduling.worker_cancel(key,u['_id'],a.text,run)
        await dispatch(key)
    elif a.action=='No-show':
        scope.need(u,'bookings')
        await scope_job(key,u)
        await scheduling.no_show(key,u['_id'],a.text,run)
    else:
        if u['role']=='admin':
            scope.need(u,'bookings')
            await scope_job(key,u)
        await advance(key,u,a)
        if a.action=='Reschedule':await dispatch(key)

async def merit_events(worker,limit=100):
    return await db.merit_events.find({'worker':worker}).sort('at',-1).limit(limit).to_list()

@app.get('/api/merit/{worker}')
async def merit_view(worker:str,u=me):
    if u['role']=='agent':
        require(await db.workers.find_one({'_id':worker,'agent':u['_id']},{'_id':1}),403)
    else:
        require(u['role']=='admin' or (u['role']=='worker' and u['_id']==worker),403)
    w=await db.workers.find_one({'_id':worker},{'meritPoints':1,'name':1,'area':1,'areas':1})
    require(w,404)
    if u['role']=='admin' and not scope.sees_worker(u,w):scope.deny()
    return dict(worker=worker,name=w.get('name',''),points=w.get('meritPoints',merit.START),events=await merit_events(worker),policy=await merit.policy())

@app.post('/api/merit/{event_id}/reverse')
async def merit_reverse(event_id:str,data:MeritReversal,u=me):
    scope.need(u,'workers')
    async def go(s):
        entry=await db.merit_events.find_one({'_id':event_id},session=s)
        require(entry,404)
        scope.need_area(u,(await db.workers.find_one({'_id':entry['worker']},{'area':1},session=s) or {}).get('area'))
        require(await merit.reverse(event_id,u['_id'],data.reason.strip(),s))
        await db.audit_logs.insert_one(dict(_id=uid(),actor=u['_id'],action='Reverse merit change',target=event_id,reason=data.reason.strip(),at=now()),session=s)
    await run(go)

@app.post('/api/merit-policy')
async def merit_policy(data:MeritPolicy,u=me):
    require(u['role']=='admin',403)
    scope.need_super(u)
    async def go(s):
        await db.system_settings.update_one({'_id':'dispatch'},{'$set':{'meritPolicy':data.model_dump()}},session=s)
        await db.audit_logs.insert_one(dict(_id=uid(),actor=u['_id'],action='Update merit policy',platform=True,after=data.model_dump(),at=now()),session=s)
    await run(go)

@app.get('/api/state')
async def state(u=me,location:str=''):
    every=u.get('scope')
    u=await scope.narrow(u,location[:60])
    role,key=u['role'],u['_id']
    u={**u,'email':u.get('email',''),'username':u.get('username',''),'name':u.get('name',''),'phone':u.get('phone',''),'mustChange':bool(u.get('mustChange',False))}
    shown_user={**u,'role':scope.real_role(u)}
    if u.get('mustChange'):return {'user':shown_user}
    if config.BY_REQUESTS:await upkeep.catch_up()
    result=dict(user=shown_user,time=now(),workers=[],jobs=[],offers=[])
    dispatch_cfg=await db.system_settings.find_one({'_id':'dispatch'})
    freshness=dispatch_cfg['fresh']
    if role!='customer':
        cursor=db.workers.find({'agent':key} if role=='agent' else {'_id':key} if role=='worker' else scope.workers(u))
        if role=='agent':
            cursor=cursor.sort('submittedAt',1)
        result['workers']=await cursor.to_list()
        if role=='agent':
            result['assignedAreas']=await db.agent_assignments.distinct('locality',{'agent':key,'active':True})
            # The distance within which bookings reach the workers of a locality, as the administrator set it.
            result['coverage']=dict(
                radiusKm=max(dispatch_cfg.get('radii') or [0]) or None,
                localities=await db.localities.find({'_id':{'$in':result['assignedAreas']}},{'city':1,'mandal':1,'district':1,'state':1,'te':1,'location':1}).sort('_id',1).to_list(),
            )
        if role=='worker' and result['workers']:
            # The same distance for the Worker's own map, around the localities they serve.
            own=result['workers'][0]
            result['coverage']=dict(
                radiusKm=max(dispatch_cfg.get('radii') or [0]) or None,
                localities=await db.localities.find({'_id':{'$in':own.get('areas') or [own.get('area')]}},{'city':1,'mandal':1,'district':1,'state':1,'te':1,'location':1}).sort('_id',1).to_list(),
            )
        for worker in result['workers']:
            if not worker.get('phone'):
                wu=await db.users.find_one({'_id':worker['_id']},{'phone':1,'email':1})
                if wu:
                    worker['phone']=wu.get('phone','')
                    worker['email']=wu.get('email','')
            if worker.get('agent') and not worker.get('agentName'):
                ag=await db.users.find_one({'_id':worker['agent']},{'name':1})
                if ag:worker['agentName']=ag.get('name','')
            live_gps=worker.get('locationSource','gps')!='locality' and worker['state'] in ('online','busy') and worker.get('seen',0)>=now()-freshness
            # Agents see the live GPS position of their own approved workers in their assigned localities only.
            agent_ok=role=='agent' and live_gps and worker.get('application')=='Approved' and (
                set(worker.get('areas') or [worker.get('area')])&set(result.get('assignedAreas',[])))
            if (role=='agent' and not agent_ok) or (role!='worker' and worker['state']=='offline'):worker.pop('location',None)
            if worker['state']=='online' and worker.get('seen',0)<now()-freshness:
                worker['state']='offline'
                if role!='worker':worker.pop('location',None)
    if role=='admin' and every is not None:
        # Every location the Admin has, also while looking at one of them.
        result['myLocations']=[dict(id=x['lid'],name=x['_id'],active=x.get('active') is not False) async for x in db.localities.find({'lid':{'$in':every['ids']}},{'lid':1,'active':1}).sort('_id',1)]
        result['myDistricts']=[dict(code=x['code'],name=x['name'],te=x.get('te',''),state=x['state'],stateCode=x['stateCode'],active=x.get('active') is not False) async for x in db.location_divisions.find({'_id':{'$in':[scope.DISTRICT+c for c in every['districts']]}}).sort('name',1)]
    if role=='admin':
        result['settings']=Settings(**await db.system_settings.find_one({'_id':'dispatch'})).model_dump()
        result['meritPolicy']=await merit.policy()
        mine=[w['_id'] for w in result['workers'] if scope.covers(u,w.get('area'))]
        result['audit']=await db.audit_logs.find({} if u.get('super') and u['scope'] is None else {'platform':{'$ne':True},'$or':[
            {'actor':key},{'locality':{'$in':u['scope']['areas']}},{'worker':{'$in':mine}},{'target':{'$in':mine+await db.service_requests.distinct('_id',scope.jobs(u))}}]}).sort('at',-1).limit(100).to_list()
        result['workers']=[w if scope.everything(u) is None or scope.covers(u,w.get('area')) else scope.trimmed(w) for w in result['workers']]
    if role=='worker':
        result['meritHistory']=await db.merit_score_history.find({'worker':key}).sort('at',-1).limit(50).to_list()
        result['meritEvents']=await merit_events(key,50)
        result['offers']=await db.dispatch_offers.find({'worker':key,'until':{'$gt':now()}}).to_list()
        for offer in result['offers']:
            # The catalog service behind the request and the length of its acceptance window, for the request window.
            asked=await db.service_requests.find_one({'_id':offer['job']},{'serviceId':1,'config':1,'text':1,'textLang':1,'textTranslations':1,'textTranslationStatus':1,'textTranslationError':1,'instructions':1,'instructionsLang':1,'instructionsTranslations':1,'instructionsTranslationStatus':1,'instructionsTranslationError':1}) or {}
            offer['serviceId']=asked.get('serviceId','')
            offer['seconds']=(asked.get('config') or {}).get('seconds',30)
            for k in ('text','textLang','textTranslations','textTranslationStatus','textTranslationError','instructions','instructionsLang','instructionsTranslations','instructionsTranslationStatus','instructionsTranslationError'):
                if k in asked:offer[k]=asked[k]
    job_query=scope.jobs(u) if role=='admin' else ({'area':{'$in':result.get('assignedAreas',[])}} if role=='agent' else {role:key})
    user_cache={}
    async def user_name(uid_val):
        if not uid_val:return ''
        if uid_val not in user_cache:
            row=await db.users.find_one({'_id':uid_val},{'name':1,'phone':1})
            user_cache[uid_val]=row or {}
        return user_cache[uid_val].get('name',uid_val)
    async for j in db.service_requests.find(job_query).sort('created',-1):
        if role!='customer' or j['status']!='Quotation approved':j.pop('otp',None)
        if role in ('customer','agent'):
            j.pop('earningsPaise',None)
            j.pop('earnings',None)
            j.pop('adjustments',None)
        if role in ('admin','agent'):
            j['bookingType']='Scheduled' if j.get('scheduled') else 'Immediate'
            j['dispatchAttempts']=max(0,j.get('stage',-1)+1)
            j['customerName']=await user_name(j.get('customer'))
            j['workerName']=await user_name(j.get('worker'))
            skipped_ids=j.get('skip',[])
            declined_ids=j.get('declined',[])
            j['excluded']=declined_ids
            j['offeredWorkers']=[{'_id':wid,'name':await user_name(wid)} for wid in skipped_ids]
            j['declinedWorkers']=[{'_id':wid,'name':await user_name(wid)} for wid in declined_ids]
            j['failureReason']=j.get('cancelReason') or (j.get('sched') or {}).get('failReason') or ('No eligible online worker available' if j.get('status')=='Unassigned' else '')
            if j.get('kind')=='scheduled':
                sc=j.get('sched') or {}
                j['dispatchAttempts']=sc.get('rounds',0)
                j['replacementAttempts']=sc.get('replacementRounds',0)
                for entry in j.get('assignmentHistory',[]):entry['workerName']=await user_name(entry.get('worker'))
            if role=='admin':
                cust_u=user_cache.get(j.get('customer')) or {}
                j['customerPhone']=cust_u.get('phone','')
        for field in ('config','skip','declined','fingerprint','requestId'):j.pop(field,None)
        if role in ('customer','worker'):
            for field in ('cancelledWorkers','assignmentHistory','lastCancellation'):j.pop(field,None)
        open_disp=await db.disputes.find_one({'job':j['_id'],'status':'Open'},{'_id':1})
        j['disputed']=bool(open_disp)
        if j.get('worker') and (j['status'] not in ('Completed','Cancelled') or role=='customer'):
            other=j['customer'] if role=='worker' else j['worker']
            if j['status'] not in ('Completed','Cancelled'):
                j['contact']=await db.users.find_one({'_id':other},{'name':1,'phone':1})
            elif role=='customer':
                j['contact']=await db.users.find_one({'_id':other},{'name':1,'phone':1})
            professional=await db.workers.find_one({'_id':j['worker']})
            if professional:
                # The position is shared only while the professional travels to this booking; afterwards it is private again.
                if j['status'] in maps.JOURNEY and professional['state']=='busy' and maps.is_gps(professional) and professional.get('seen',0)>=now()-maps.LAST_KNOWN:
                    j['tracking']=professional.get('location')
                    j['trackedAt']=professional['seen']
                    j['trackingStale']=professional['seen']<now()-freshness
                    if professional.get('accuracy'):j['trackingAccuracy']=professional['accuracy']
                if role=='customer' and j['contact']:
                    j['contact']['rating']=professional.get('rating')
                    j['contact']['ratingCount']=await db.reviews.count_documents({'worker':j['worker']})
                    j['contact']['profession']=next((x for x in j.get('professions') or [] if x in professional.get('skills',[])),j['service'])
                    photo_doc=await db.verification_documents.find_one({'owner':j['worker'],'kind':{'$in':['profile','selfie']},'archived':{'$ne':True}},{'_id':1},sort=[('kind',1),('uploaded',-1)])
                    if photo_doc:
                        j['contact']['photoDocId']=photo_doc['_id']
        elif role=='worker':
            for field in ('address','location','customer','text'):j.pop(field,None)
        result['jobs'].append(j)
    await extras(result,u)
    if role=='customer':
        setup=result['user'].get('addressSetupStatus')
        if setup not in ('completed','skipped'):
            result['user']['addressSetupStatus']='completed' if result.get('addresses') else 'pending'
        if result['user'].get('languageSetupStatus')!='pending':
            result['user']['languageSetupStatus']='completed'
    return result

@app.post('/api/live/ticket')
async def live_ticket(req:Request,u=me):
    """Opens the live connection when it has another address than the website, where the sign-in cookies are not sent."""
    require(not config.BY_REQUESTS,503)
    return {'ticket':jwt.encode(dict(sub=u['_id'],sid=req.state.sid,aud='live',exp=now()+45),secret,algorithm='HS256')}

@app.websocket('/api/live')
async def live(ws:WebSocket):
    # A testing host without permanent processes cannot keep connections open; its pages ask for news themselves.
    if config.BY_REQUESTS or not config.same_origin(ws.headers.get('origin',''),ws.headers['host']):return await ws.close()
    if ws.query_params.get('ticket'):
        try:pass_=jwt.decode(ws.query_params['ticket'],secret,algorithms=['HS256'],audience='live')
        except jwt.InvalidTokenError:return await ws.close()
        # As long as an access cookie would last; the page then asks for a new ticket.
        ws.state.live=dict(sub=pass_['sub'],sid=pass_['sid'],until=now()+900)
    try:await stream(ws,identify)
    except Exception:
        try:await ws.close()
        except RuntimeError:pass

@app.get('/api/invoice/{key}')
async def invoice(key:str,u=me):
    from reportlab.pdfgen.canvas import Canvas
    from datetime import datetime,timezone,timedelta
    job=await db.service_requests.find_one({'_id':key,'status':'Completed'})
    require(job and (scope.sees_job(u,job) or u['_id'] in (job['customer'],job['worker'])),403)
    row=await db.invoices.find_one({'_id':key})
    payment=await db.payments.find_one({'_id':key})
    require(row and payment and row['amount']==payment['amount']==job['total'],409)
    buf=io.BytesIO()
    pdf=Canvas(buf,pagesize=(595,842))
    pdf.setTitle('EasyFIX invoice '+key)
    pdf.setFillColorRGB(.18,.12,.32)
    pdf.rect(0,720,595,122,fill=1,stroke=0)
    pdf.setFillColorRGB(1,1,1)
    pdf.setFont('Helvetica-Bold',26)
    pdf.drawString(44,774,'EasyFIX')
    pdf.drawRightString(551,774,'INVOICE')
    pdf.setFillColorRGB(.18,.12,.32)
    pdf.setFont('Helvetica',11)
    date=datetime.fromtimestamp(row['at'],timezone(timedelta(hours=5,minutes=30)))
    for i,line in enumerate([f'Invoice / booking   {key}',date.strftime('%d %b %Y  %H:%M IST'),job['service']+(': '+job['serviceName'] if job.get('serviceName') else ''),'Customer ID  '+job['customer'],'Worker ID  '+job['worker']]):
        pdf.drawString(44,680-i*22,line)
    pdf.line(44,560,551,560)
    for i,(label,value) in enumerate({'Visit':job['fee'],**job['items']}.items()):
        pdf.drawString(44,530-i*28,label.title())
        pdf.drawRightString(551,530-i*28,f'INR {value:,.2f}')
    pdf.line(44,380,551,380)
    pdf.setFont('Helvetica-Bold',15)
    pdf.drawString(44,345,'Paid by '+payment['method'])
    pdf.drawRightString(551,345,"INR {:,.2f}".format(row['amount']))
    pdf.save()
    return Response(buf.getvalue(),media_type='application/pdf',headers={'Content-Disposition':f'attachment; filename="EasyFIX-{key}.pdf"'})

from app.services import payments

@app.post('/api/order/{key}')
async def order(key:str,u=me):
    return await payments.start_order(key,u)

@app.post('/api/payment/webhook')
async def callback(req:Request):
    require(payments.gateway is not None,503)
    signature=req.headers.get('x-payment-signature')
    require(signature,403)
    event=await payments.gateway.verify(await req.body(),signature)
    require(event,403)
    await payments.reconcile(event)
