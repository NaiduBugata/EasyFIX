from typing import Protocol
from app.database.store import db,now
from app.services.engine import require,run,history

class SandboxGateway(Protocol):
    async def order(self, *, reference:str, amount_paise:int, currency:str)->str: ...
    async def verify(self, body:bytes, signature:str)->dict: ...
    async def lookup(self, reference:str)->dict: ...

# An approved sandbox adapter must authenticate the provider's raw payload.
gateway:SandboxGateway|None=None

async def start_order(key,user):
    require(user['role']=='customer',403)
    require(gateway is not None,503)
    j=await db.service_requests.find_one({'_id':key,'customer':user['_id'],'status':'Awaiting payment'})
    require(j)
    amount=j['total']*100
    reference=await gateway.order(reference=key,amount_paise=amount,currency='INR')
    require(reference,502)
    result=await db.service_requests.find_one_and_update({'_id':key,'status':'Awaiting payment','total':j['total'],'onlineOrder':{'$in':[None,reference]}},{'$set':{'onlineOrder':reference}})
    require(result)
    return dict(order=reference,amountPaise=amount,currency='INR')

async def reconcile(event):
    async def confirm(s):
        key=event['reference']
        prior=await db.payments.find_one({'_id':key},session=s)
        if prior:
            require(prior.get('providerPayment')==event['payment'] and prior.get('providerOrder')==event['order'])
            return
        job=await db.service_requests.find_one({'_id':key,'onlineOrder':event['order'],'status':'Awaiting payment'},session=s)
        require(job and event['currency']=='INR' and event['amountPaise']==100*job['total'])
        if event['status']=='failed':
            job.pop('onlineOrder')
            job['paymentStatus']='Failed'
        else:
            require(event['status']=='captured' and event['payment'])
            await db.payments.insert_one(dict(_id=key,method='online',amount=job['total'],amountPaise=event['amountPaise'],providerOrder=event['order'],providerPayment=event['payment'],at=now(),locationId=job.get('locationId')),session=s)
            job.update(status='Paid',paymentStatus='Paid')
        await history(job,s)
    await run(confirm)
