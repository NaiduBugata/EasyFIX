import httpx, pymongo, redis, asyncio, websockets
from dotenv import dotenv_values

env=dotenv_values('server/.env')
ports=dotenv_values('.env')
web,api=ports.get('EASYFIX_WEB_PORT') or '5273',ports.get('EASYFIX_API_PORT') or '8100'
for path in (web,api+'/api/health',api+'/api/ready',web+'/api/catalog'):
    url='http://127.0.0.1:'+path
    try:
        response=httpx.get(url,timeout=6,trust_env=False)
        print(url,'Healthy' if response.is_success else 'Unhealthy',response.status_code,
              response.json() if path.endswith('ready') else '')
    except Exception:print(url,'Offline')
try:
    c=pymongo.MongoClient('mongodb://127.0.0.1:27018/?directConnection=true',serverSelectionTimeoutMS=1500)
    h=c.admin.command('hello')
    print('MongoDB 27018',h.get('setName'),'Healthy' if h.get('setName')=='easyfix' and h['isWritablePrimary'] and c.easyfix_dev.system_settings.find_one({'_id':'dispatch'}) else 'Unhealthy')
except Exception:print('MongoDB 27018 Offline')
try:
    r=redis.Redis(socket_connect_timeout=1,socket_timeout=1)
    if r.ping():print('Redis Healthy')
    print('Celery Beat to worker tick','Healthy' if r.get('easyfix:tick:easyfix_dev') else 'Unverified')
except Exception: print('Redis Offline, Celery Unverified')
async def probe():
    try:
        async with websockets.connect(f'ws://127.0.0.1:{web}/api/live',origin=f'http://127.0.0.1:{web}',open_timeout=3):
            print('WebSocket Unhealthy: anonymous connection accepted')
    except Exception as exc:
        code=getattr(getattr(exc,'response',None),'status_code',None)
        print('WebSocket', 'Running - anonymous denial confirmed' if code==403 else 'Unverified')
asyncio.run(probe())
browser={**dotenv_values('client/.env'),**dotenv_values('client/.env.local')}
for name in ['MONGODB_URI','MONGODB_DATABASE','JWT_SECRET','SMS_PROVIDER','VAPID_PRIVATE_KEY','PAYMENT_PROVIDER','GOOGLE_MAPS_SERVER_API_KEY','VITE_GOOGLE_MAPS_API_KEY']:
    if not (browser if name.startswith('VITE') else env).get(name):print('Not configured:',name)
