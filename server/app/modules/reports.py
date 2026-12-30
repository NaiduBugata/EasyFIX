from app.services.ledger import paise
from decimal import Decimal
import csv
import io
from datetime import date, datetime, time, timedelta, timezone
from fastapi import APIRouter, Depends, Response
from app.services import scope
from app.services.engine import db, require

BOOKING=('created','_id','service','area','customer','worker','status','total','paymentStatus')
REPORTS={
    'requests':('service_requests','created',BOOKING,{}),
    'cancellations':('service_requests','created',BOOKING,{'status':'Cancelled'}),
    'workers':('workers','submittedAt',('submittedAt','_id','name','area','application','rating','ratingCount'),{}),
    'verification':('audit_logs','at',('at','actor','worker','action'),{'action':{'$in':['Correction','Approved','Rejected','Visit','Observation']}}),
    'customers':('users','created',('created','_id','username','name','active'),{'role':'customer'}),
    'revenue':('payments','at',('at','_id','method','amount'),{}),
    'commissions':('commissions','at',('at','_id','worker','amount'),{}),
    'earnings':('worker_earnings','at',('at','_id','worker','amount'),{}),
    'settlements':('settlements','at',('at','_id','worker','amount','direction','reference'),{}),
    'disputes':('disputes','at',('at','job','user','reason','status','resolution'),{}),
}
IST=timezone(timedelta(hours=5,minutes=30))

def cell(value):
    if isinstance(value,str) and value.lstrip().startswith(('=','+','-','@')):
        return "'"+value
    return value

def routes(auth):
    router=APIRouter()
    @router.get('/api/reports/{kind}')
    async def report(kind:str,start:date|None=None,end:date|None=None,area:str='',service:str='',location:str='',u=Depends(auth)):
        require(u['role']=='admin',403)
        require(kind in REPORTS or kind in ('categories','localities'),404)
        require(not (start and end and start>end),422)
        table,stamp,columns,base=REPORTS.get(kind,REPORTS['requests'])
        u=await scope.narrow(u,location[:60])
        query=base.copy()
        if u.get('scope') is not None:
            areas={'$in':u['scope']['areas']}
            home=await db.workers.distinct('_id',{'area':areas}) if kind=='verification' else []
            query.update({'workers':{'area':areas},'verification':{'worker':{'$in':home}},'customers':{'area':areas}}.get(kind,scope.jobs(u)))
        bounds={}
        if start:bounds['$gte']=int(datetime.combine(start,time.min,IST).timestamp())
        if end:bounds['$lte']=int(datetime.combine(end,time.max,IST).timestamp())
        if bounds:query[stamp]=bounds
        if table=='service_requests':
            if area:query['area']=area
            if service:query['service']=service
        buf=io.StringIO()
        writer=csv.writer(buf)
        if kind in ('categories','localities'):
            key='service' if kind=='categories' else 'area'
            writer.writerow([key,'requests','completed','paid_INR'])
            totals={}
            async for job in db.service_requests.find(query,{key:1,'status':1}):
                count=totals.setdefault(job[key],[0,0,0])
                count[0]+=1
                count[1]+=int(job['status']=='Completed')
                payment=await db.payments.find_one({'_id':job['_id']})
                if payment:count[2]+=paise(payment)
            for label,(count,completed,paid) in sorted(totals.items()):
                writer.writerow([cell(label),count,completed,format(Decimal(paid)/100,'.2f')])
        else:
            writer.writerow(columns)
            async for row in db[table].find(query,{k:1 for k in (*columns,'amountPaise')}).sort(stamp,-1):
                if 'amount' in columns:row['amount']=format(Decimal(paise(row))/100,'.2f')
                if row.get('rating') is not None:row['rating']=round(row['rating'],1)
                if row.get(stamp):row[stamp]=datetime.fromtimestamp(row[stamp],IST).isoformat()
                writer.writerow([cell(row.get(k,'')) for k in columns])
        return Response(buf.getvalue().encode('utf-8-sig'),media_type='text/csv',
                        headers={'Content-Disposition':f'attachment; filename="{kind}.csv"'})
    return router
