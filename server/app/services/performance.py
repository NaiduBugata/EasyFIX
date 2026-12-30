from math import radians,sin,cos,asin,sqrt,ceil
from app.database.store import db,now,uid

def distance(a,b):
    x,y=map(radians,a['coordinates'])
    u,v=map(radians,b['coordinates'])
    h=sin((v-y)/2)**2+cos(y)*cos(v)*sin((u-x)/2)**2
    return 12742*asin(sqrt(min(1,h)))

def estimate(a,b,speed):
    km=distance(a,b)
    return {'km':max(.5,ceil(km*2)/2),'minutes':max(1,ceil(km*60/speed))}

async def recalculate(worker,s):
    config=await db.system_settings.find_one({'_id':'dispatch'},session=s) or {}
    worker_doc=await db.workers.find_one({'_id':worker},session=s) or {}
    jobs=await db.service_requests.find({'worker':worker,'status':'Completed'},session=s).to_list()
    assignments=await db.service_assignments.find({'worker':worker,'active':False},session=s).to_list()
    cancelled=sum(x.get('reason')=='worker' for x in assignments)
    sample=len(jobs)+cancelled
    reviews=[j['review'] for j in jobs if 'review' in j]
    punctual=[int(j['arrived']<=j['expected']) for j in jobs if 'arrived' in j and 'expected' in j]
    timely=[int(a['response']<=a['window']) for a in assignments if 'response' in a and a.get('reason')!='customer']
    issued=worker_doc.get('offersIssued',0)
    accepted=worker_doc.get('offersAccepted',0)
    declined=worker_doc.get('offersDeclined',0)
    complaints=await db.disputes.distinct('job',{'job':{'$in':[j['_id'] for j in jobs]},'upheld':True},session=s)
    conduct=[x['conduct'] for x in jobs if x.get('conduct')]
    def average(values,scale=1):
        return round(sum(values)*100/len(values)/scale,1) if values else None
    metrics=dict(ratings=average(reviews,5),completion=round(100*len(jobs)/sample,1) if sample else None,
        arrival=average(punctual),response=average(timely),cancellation=round(100*(1-cancelled/sample),1) if sample else None,
        complaints=round(100*(1-len(complaints)/len(jobs)),1) if jobs else None,conduct=average(conduct,5),
        acceptance=round(100*accepted/issued,1) if issued else None)
    weights=config.get('weights',[30,25,15,10,10,5,5])
    observed=[(v,w) for v,w in zip(list(metrics.values())[:7],weights) if v is not None and w]
    score=round(sum(v*w for v,w in observed)/sum(w for v,w in observed),1) if observed else None
    provisional=sample<config.get('minimum',5) or score is None
    level='Provisional' if provisional else next(name for threshold,name in [(90,'Platinum'),(80,'Gold'),(65,'Silver'),(50,'Bronze'),(0,'Performance review')] if score>=threshold)
    record=dict(worker=worker,score=score,level=level,metrics=metrics,sample=sample,offersIssued=issued,offersAccepted=accepted,offersDeclined=declined,at=now())
    await db.merit_scores.replace_one({'_id':worker},dict(_id=worker,**record),upsert=True,session=s)
    await db.merit_score_history.insert_one(dict(_id=uid(),**record),session=s)
    await db.workers.update_one({'_id':worker},{'$set':{'merit':record}},session=s)
