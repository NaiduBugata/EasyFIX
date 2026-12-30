import hashlib,hmac,os,secrets,asyncio
from typing import Literal,Protocol
from fastapi import APIRouter,HTTPException
from pydantic import BaseModel,Field
from app import config
from app.database.store import db,now,hasher
from app.schemas.forms import Phone
from app.services.engine import require,run

class SMS(Protocol):
    async def deliver(self,phone:str,code:str): ...

class LocalTestSMS:
    def __init__(self):
        self.inbox={}
    async def deliver(self,phone,code):
        if db.name!='easyfix_test':raise RuntimeError('Test provider disabled')
        self.inbox[phone]=code

provider:SMS|None=LocalTestSMS() if db.name=='easyfix_test' and os.getenv('SMS_PROVIDER')=='local-test' else None
router=APIRouter(prefix='/api/mobile')

class Request(BaseModel):
    phone:Phone
    purpose:Literal['verify','recover']

class Confirmation(Request):
    code:str=Field(pattern=r'^[0-9]{6}$')
    password:str=Field(default='',max_length=128)

def key(a):return 'sms:'+a.purpose+':'+a.phone
def sign(a,code):return hmac.new(config.JWT_SECRET.encode(),(key(a)+code).encode(),hashlib.sha256).hexdigest()

@router.post('/request')
async def request(a:Request):
    if not provider:raise HTTPException(503,'SMS provider unavailable')
    code=str(secrets.randbelow(900000)+100000)
    async def create(s):
        old=await db.sessions.find_one({'_id':key(a)},session=s)
        stamp=now()
        require(not old or old['resend']<=stamp,429)
        bucket=stamp//3600
        count=old['count']+1 if old and old['bucket']==bucket else 1
        require(count<=5,429)
        await db.sessions.replace_one({'_id':key(a)},dict(_id=key(a),proof=sign(a,code),until=stamp+300,resend=stamp+60,attempts=0,count=count,bucket=bucket),upsert=True,session=s)
    await run(create)
    if await db.users.find_one({'phone':a.phone,'active':True}):
        await provider.deliver(a.phone,code)
    return {'status':'requested'}

@router.post('/confirm')
async def confirm(a:Confirmation):
    require(provider,503)
    if a.purpose=='recover':require(len(a.password)>=12,422)
    async def consume(s):
        row=await db.sessions.find_one_and_update({'_id':key(a),'until':{'$gt':now()},'attempts':{'$lt':5}}, {'$inc':{'attempts':1}},session=s)
        if not row or not hmac.compare_digest(row['proof'],sign(a,a.code)):return False
        fields={'mobileVerified':True}
        if a.purpose=='recover':fields['password']=await asyncio.to_thread(hasher.hash,a.password)
        user=await db.users.find_one_and_update({'phone':a.phone,'active':True},{'$set':fields},session=s)
        if not user:return False
        await db.sessions.update_one({'_id':key(a)},{'$set':{'until':0}},session=s)
        if a.purpose=='recover':await db.sessions.delete_many({'user':user['_id']},session=s)
        return True
    require(await run(consume),403)
