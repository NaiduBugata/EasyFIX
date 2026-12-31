import asyncio, os, re, secrets, time
from pathlib import Path
from pymongo import AsyncMongoClient
from argon2 import PasswordHasher

from app import config

root=Path(__file__).parents[2]/'database'
name=config.MONGODB_DATABASE
redis_url=config.REDIS_URL
client=AsyncMongoClient(config.MONGODB_URI,serverSelectionTimeoutMS=4000)
db=client[name]
hasher=PasswordHasher()
def uid(): return secrets.token_hex(12)
def clock_offset():
    # Controlled test clock: only honoured for isolated easyfix_test databases.
    if not name.startswith('easyfix_test'):return 0
    path=os.getenv('EASYFIX_TEST_CLOCK_FILE')
    if not path:return 0
    try:return int(Path(path).read_text().strip() or 0)
    except (OSError,ValueError):return 0
def now(): return int(time.time())+clock_offset()

async def identities():
    await db.users.create_index('email',unique=True,partialFilterExpression={'email':{'$type':'string','$gt':''}})
    await db.users.create_index('username',unique=True,sparse=True)
    user_indexes=await db.users.index_information()
    if 'phone_1' in user_indexes and 'partialFilterExpression' not in user_indexes['phone_1']:
        await db.users.drop_index('phone_1')
    await db.users.create_index('phone',unique=True,partialFilterExpression={'phone':{'$type':'string','$gt':''}})
    async for user in db.users.find({'username':{'$exists':False}},{'_id':1}):
        key=user['_id']
        await db.users.update_one({'_id':key,'username':{'$exists':False}},
                                  {'$set':{'username':'admin' if key=='admin' else 'user_'+key}})
    await db.sessions.create_index('hash',unique=True,sparse=True)
    await db.sessions.create_index('user')
    await db.service_requests.create_index([('customer',1),('requestId',1)],unique=True,partialFilterExpression={'requestId':{'$type':'string'}})
    await db.service_requests.create_index([('customer',1),('fingerprint',1),('created',-1)])
    await db.service_requests.create_index([('worker',1),('created',-1)])
    await db.dispatch_offers.create_index('job')
    await db.notifications.create_index([('user',1),('at',-1)])
    await db.notifications.create_index('pushDue',sparse=True)
    await db.notifications.create_index([('offer',1),('at',-1)],sparse=True)
    await db.push_subscriptions.create_index('user')
    await db.push_subscriptions.create_index('family')
    await db.verification_documents.create_index([('owner',1),('kind',1),('uploaded',-1)])
    await db.service_status_history.create_index([('job',1),('at',1)])
    await db.disputes.create_index([('job',1),('status',1)])
    await db.workers.create_index([('agent',1),('application',1)])
    await db.agent_assignments.create_index([('agent',1),('locality',1)],unique=True)
    await db.agent_assignments.create_index([('locality',1),('active',1)])
    await db.verification_requests.create_index('worker',unique=True,partialFilterExpression={'kind':'application'})
    await db.verification_requests.create_index([('agent',1),('closed',1),('submittedAt',1)])
    await db.allocation_history.create_index([('worker',1),('at',-1)])
    await db.localities.create_index('master',unique=True,partialFilterExpression={'master':{'$type':'string'}})
    await db.localities.create_index([('active',1),('state',1),('district',1)])
    for field in ('pins','keys','sounds','officeKeys','areaKeys'):
        await db.location_directory.create_index(field)
    await db.location_directory.create_index([('stateCode',1),('districtCode',1),('mandalCode',1),('name',1)])
    await db.location_directory.create_index([('name',1)],name='name_plain',collation={'locale':'en','strength':2})
    await db.location_directory.create_index('districtCode')
    await db.location_directory.create_index('mandalCode')
    await db.location_directory.create_index('municipalityCode')
    await db.location_boundaries.create_index([('bbox.0',1),('bbox.2',1)])
    await db.location_divisions.create_index([('kind',1),('stateCode',1),('districtCode',1)])
    await db.post_offices.create_index('pin')
    await db.post_offices.create_index('keys')
    await db.users.create_index([('role',1),('area',1)])
    await db.audit_logs.create_index([('locality',1),('at',-1)],sparse=True)
    await db.limits.create_index('expires',expireAfterSeconds=0)
    await db.maps_cache.create_index('expires',expireAfterSeconds=0)
    # Sync legacy locality.agent assignments into agent_assignments without restricting shared localities.
    async for loc in db.localities.find({'agent':{'$type':'string','$gt':''}},{'_id':1,'agent':1}):
        aid,lid=loc['agent'],loc['_id']
        await db.agent_assignments.update_one(
            {'agent':aid,'locality':lid},
            {'$setOnInsert':{'_id':aid+':'+lid,'agent':aid,'locality':lid,'active':True,'assignedBy':'migration','assignedAt':now(),'updatedAt':now()}},
            upsert=True
        )
    async for w in db.workers.find({}):
        wid=w['_id']
        if await db.verification_requests.find_one({'kind':'application','worker':wid}):continue
        app_status='Approved' if w.get('verified') else ('Rejected' if w.get('application')=='Rejected' else ('Correction Required' if w.get('application')=='Correction' else ('Agent Allocated' if w.get('agent') else 'Awaiting Agent Allocation')))
        closed=app_status in ('Approved','Rejected','Cancelled')
        await db.verification_requests.insert_one(dict(
            _id='app:'+wid,kind='application',worker=wid,workerName=w.get('name',''),
            locality=w.get('area',''),agent=w.get('agent'),agentName=w.get('agentName',''),
            status=app_status,documentStatus='Verified' if w.get('verified') else 'Pending',
            physicalStatus='Verified' if (w.get('verified') or w.get('observation')) else ('Scheduled' if w.get('visit') else 'Pending'),
            closed=closed,submittedAt=w.get('submittedAt') or now(),
            allocatedAt=w.get('allocatedAt') or (now() if w.get('agent') else None),
            allocationMethod='migration' if w.get('agent') else None,
            history=w.get('verificationHistory',[]),updatedAt=now(),at=now()
        ))

    await upgrade()
    await sync_super_admin()
    from app.services.checks import RULES,seal_completed
    await seal_completed()
    # Normal starts skip migrate(), so the lock on completed verifications is put in place here every time.
    for c in RULES:await db.command('collMod',c,validator=validator_for(c))
    await db.command('collMod','users',validator=validator_for('users'))


def _is_local_dev():
    return name == 'easyfix_dev' and config.MODE in ('dev', 'development', 'local') and all(x in config.LOCAL_HOSTS for x in config.mongo_hosts())


async def sync_super_admin():
    """Synchronize the designated Super Admin account with server/.env in local development only."""
    if not _is_local_dev():
        return
    sa_username = os.getenv('SUPER_ADMIN_USERNAME', '').strip().lower()
    sa_password = os.getenv('SUPER_ADMIN_PASSWORD', '')
    if not sa_username or not sa_password:
        return
    sa_name = os.getenv('SUPER_ADMIN_NAME', '').strip() or 'Super Admin'
    sa_phone = os.getenv('SUPER_ADMIN_PHONE', '').strip()
    sa_email = os.getenv('SUPER_ADMIN_EMAIL', '').strip().lower()
    if not sa_email and '@' in sa_username and re.fullmatch(r'[^@\s]+@[^@\s]+\.[a-z]{2,}', sa_username):
        sa_email = sa_username
    if len(sa_username) < 3 or len(sa_password) < 8 or not re.fullmatch(r'\d{10}', sa_phone):
        return

    existing_list = await db.users.find({'role': 'super_admin'}).sort('created', 1).to_list()
    existing = existing_list[0] if existing_list else None
    conflict_filters = [{'username': sa_username}, {'phone': sa_phone}]
    if sa_email:
        conflict_filters.append({'email': sa_email})
    other_query = {'$or': conflict_filters}
    if existing:
        other_query['_id'] = {'$ne': existing['_id']}
    if await db.users.find_one(other_query, {'_id': 1}):
        return

    if existing:
        pw_ok = False
        try:
            pw_ok = await asyncio.to_thread(hasher.verify, existing['password'], sa_password)
        except Exception:
            pw_ok = False
        updates = {}
        if existing.get('name') != sa_name:
            updates['name'] = sa_name
        if existing.get('username') != sa_username:
            updates['username'] = sa_username
        if existing.get('phone') != sa_phone:
            updates['phone'] = sa_phone
        if sa_email and existing.get('email') != sa_email:
            updates['email'] = sa_email
        if not existing.get('active', False):
            updates['active'] = True
        if existing.get('mustChange', False):
            updates['mustChange'] = False
        if not pw_ok:
            updates['password'] = await asyncio.to_thread(hasher.hash, sa_password)
        extra_ids = [x['_id'] for x in existing_list[1:] if x.get('active', False)]
        if not updates and not extra_ids:
            return
        async with client.start_session() as s:
            async def save(s):
                if updates:
                    op = {'$set': updates}
                    if not pw_ok:
                        op['$inc'] = {'version': 1}
                    await db.users.update_one({'_id': existing['_id']}, op, session=s)
                    if not pw_ok:
                        await db.sessions.delete_many({'user': existing['_id']}, session=s)
                if extra_ids:
                    await db.users.update_many({'_id': {'$in': extra_ids}}, {'$set': {'active': False}, '$inc': {'version': 1}}, session=s)
                    await db.sessions.delete_many({'user': {'$in': extra_ids}}, session=s)
                await db.audit_logs.insert_one(
                    dict(_id=uid(), actor=existing['_id'], actorName=sa_name, action='Super Admin synchronized', target=existing['_id'], platform=True, at=now()),
                    session=s,
                )
            await s.with_transaction(save)
        return

    key = uid()
    doc = dict(
        _id=key,
        role='super_admin',
        name=sa_name,
        username=sa_username,
        phone=sa_phone,
        password=await asyncio.to_thread(hasher.hash, sa_password),
        active=True,
        mustChange=False,
        version=0,
        created=now(),
    )
    if sa_email:
        doc['email'] = sa_email
    async with client.start_session() as s:
        async def create(s):
            await db.users.insert_one(doc, session=s)
            await db.audit_logs.insert_one(
                dict(_id=uid(), actor=key, actorName=sa_name, action='Super Admin initialized', target=key, platform=True, at=now()),
                session=s,
            )
        await s.with_transaction(create)

SCHEMA = 1
PLATFORM = {'admin_assignments': ['admin', 'location', 'active'], 'pricing_rules': ['kind', 'locationId', 'category', 'service', 'value', 'from'], 'system_events': ['task', 'at']}

async def upgrade():
    """Additions for the Super Admin and location-based Admins. It only fills in what is missing, so repeating it changes nothing."""
    existing=await db.list_collection_names()
    for c in PLATFORM:
        if c not in existing:await db.create_collection(c,validator=validator_for(c))
        else:await db.command('collMod',c,validator=validator_for(c))
    await db.roles.update_one({'_id':'super_admin'},{'$setOnInsert':{'name':'super_admin'}},upsert=True)
    async for loc in db.localities.find({'lid':{'$exists':False}},{'_id':1}):
        await db.localities.update_one({'_id':loc['_id'],'lid':{'$exists':False}},{'$set':{'lid':uid()}})
    await db.localities.create_index('lid',unique=True)
    await db.admin_assignments.create_index([('admin',1),('location',1)],unique=True)
    await db.admin_assignments.create_index([('location',1),('active',1)])
    await db.pricing_rules.create_index([('from',1),('seq',1)])
    await db.pricing_rules.create_index([('locationId',1),('kind',1)])
    await db.audit_logs.create_index([('platform',1),('at',-1)],sparse=True)
    await db.system_events.create_index([('at',-1)])
    money=('payments','commissions','worker_earnings','invoices','settlements','refunds')
    for c in ('service_requests',*money,'disputes'):await db[c].create_index([('locationId',1)],sparse=True)
    # Every booking keeps the location it was made in, whatever later happens to the people in it.
    places={x['_id']:x['lid'] async for x in db.localities.find({},{'lid':1})}
    async for j in db.service_requests.find({'locationId':{'$exists':False},'area':{'$in':list(places)}},{'area':1}):
        await db.service_requests.update_one({'_id':j['_id']},{'$set':{'locationId':places[j['area']]}})
    async def booked(key):return (await db.service_requests.find_one({'_id':key},{'locationId':1}) or {}).get('locationId')
    for c in (*money,'disputes'):
        async for row in db[c].find({'locationId':{'$exists':False}},{'job':1}):
            place=await booked(row.get('job') or row['_id'])
            if place:await db[c].update_one({'_id':row['_id']},{'$set':{'locationId':place}})
    from app.services import regions,scope
    await regions.prepare()
    admins=await db.users.distinct('_id',{'role':'admin'})
    async for row in db.notifications.find({'user':{'$in':admins},'locationId':{'$exists':False}},{'job':1,'ref':1}):
        await db.notifications.update_one({'_id':row['_id']},{'$set':{'locationId':await scope.location_of(job=row.get('job'),ref=row.get('ref'))}})
    # An existing Admin keeps the usual tasks but sees no location until a Super Admin assigns one.
    await db.users.update_many({'role':'admin','permissions':{'$exists':False}},{'$set':{'permissions':list(scope.DEFAULT)}})
    await db.system_settings.update_one({'_id':'schema'},{'$set':{'version':SCHEMA},'$setOnInsert':{'at':now()}},upsert=True)

async def prepare_catalog():
    from app.services.catalog import prepare
    await prepare()

def validator_for(c):
    from app.services.checks import RULES
    required={'users':['role','password'],'service_requests':['customer','status','location','service'],'workers':['agent','skills','state'],**PLATFORM}.get(c,[])
    return {'$jsonSchema':{'bsonType':'object','required':['_id',*required],'properties':{'_id':{'bsonType':'string'}}},**RULES.get(c,{})}

async def migrate():
    if not (await client.admin.command('hello')).get('setName'):
        raise RuntimeError('EasyFIX requires a replica set')
    existing=await db.list_collection_names()
    for c in (root/'migrations/001.txt').read_text().split():
        validator=validator_for(c)
        if c not in existing: await db.create_collection(c,validator=validator)
        else: await db.command('collMod',c,validator=validator)
    await db.users.create_index('phone',unique=True,partialFilterExpression={'phone':{'$type':'string','$gt':''}})
    for c in (db.workers,db.service_requests,db.worker_locations):
        await c.create_index([('location','2dsphere')])
    for field in ('worker','job'):
        await db.service_assignments.create_index(field,unique=True,partialFilterExpression={'active':True})
    await db.service_requests.create_index([('status',1),('due',1)])
    await db.dispatch_offers.create_index([('worker',1),('until',1)])
    await db.service_requests.create_index('reminderDue',sparse=True)
    await db.merit_events.create_index([('worker',1),('at',-1)])
    await db.system_settings.update_one({'_id':'dispatch'},{'$setOnInsert':{'radii':[2,5,10],'seconds':30,'fresh':90,'commission':10}},upsert=True)

async def seed():
    """Prepare the database. It only adds what is missing, so it can run before every start.
    In production the first Super Admin comes from scripts/create_super_admin.py, and no sample location is added."""
    await migrate()
    async def add(c,k,**fields):
        await db[c].update_one({'_id':k},{'$setOnInsert':fields},upsert=True)
    for role in ('admin','customer','worker','agent'): await add('roles',role,name=role)
    if not config.PRODUCTION:await add('localities','Madhapur',city='Hyderabad',lid=uid())
    for row in (root/'seeds/services.txt').read_text(encoding='utf8').splitlines():
        service,problem,te=row.split('|')
        await add('service_categories',service,problem=problem,te=te,fee=199)
    if config.PRODUCTION:
        await identities()
        return await prepare_catalog()
    password=os.environ['ADMIN_PASSWORD']
    assert len(password)>=12 and os.environ['ADMIN_PHONE'].isdigit()
    await add('users','admin',username='admin',phone=os.environ['ADMIN_PHONE'],password=hasher.hash(password),role='admin',name='Administrator',active=True)
    await prepare_catalog()

if __name__=='__main__':
    asyncio.run(seed())
