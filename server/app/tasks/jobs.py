import asyncio
import logging
import os
import threading
import time
from celery import Celery
from celery.signals import beat_init,task_failure
from app import config
from app.modules.push import deliver
from app.database.store import uid
from app.services.engine import db,now,redis_url,bus,process_due
from app.services.upkeep import maintenance
app=Celery('easyfix',broker=redis_url)
# Own queue and key names, so no other project on the same Redis can take or send EasyFIX tasks.
app.conf.task_default_queue='easyfix'
app.conf.broker_transport_options={'global_keyprefix':f'easyfix:{db.name}:'}
# A tick that waited longer than this is outdated. Without the limit they would pile up while no worker runs.
app.conf.beat_schedule={'dispatch':{'task':'easyfix.tick','schedule':1,'options':{'expires':10}}}
app.conf.beat_schedule['maintenance']={'task':'easyfix.maintenance','schedule':30,'options':{'expires':60}}
app.conf.broker_connection_retry_on_startup=True
app.conf.task_ignore_result=True
app.conf.worker_send_task_events=False


@beat_init.connect
def only_one_scheduler(**kw):
    """In production a second Beat, for example during an update, waits until the first one has ended."""
    if not config.PRODUCTION:return
    import redis
    key,mine=f'easyfix:beat:{db.name}',uid()
    store=redis.Redis.from_url(redis_url,socket_connect_timeout=5,socket_timeout=5,decode_responses=True)
    def turn():
        try:return bool(store.set(key,mine,nx=True,ex=30))
        except redis.RedisError:return False
    waiting=False
    while not turn():
        if not waiting:logging.warning('Another scheduler is active. This one waits and takes over when that one ends.')
        waiting=True
        time.sleep(5)
    def hold():
        seen=time.monotonic()
        while True:
            time.sleep(8)
            try:
                owner=store.get(key)
                if owner==mine:store.expire(key,30)
                elif owner is None:store.set(key,mine,nx=True,ex=30)
                if owner in (mine,None):seen=time.monotonic();continue
                reason='another one took its place'
            except redis.RedisError:
                # Without Redis nothing can be scheduled, by this Beat or another one.
                if time.monotonic()-seen<600:continue
                reason='Redis did not answer for ten minutes'
            logging.error('This scheduler ends: %s.',reason)
            os._exit(1)
    threading.Thread(target=hold,daemon=True).start()

loop=asyncio.new_event_loop()
async def tick():
    await process_due()
    await bus.set('easyfix:tick:'+db.name,str(now()),ex=8)
    await bus.set('easyfix:tick-last:'+db.name,str(now()))
@app.task(name='easyfix.tick',acks_late=True,autoretry_for=(Exception,),retry_backoff=True,max_retries=3)
def process():
    loop.run_until_complete(tick())
    try:
        loop.run_until_complete(deliver())
    except Exception:
        logging.exception('Web Push delivery pending')


@task_failure.connect
def remember(sender=None,exception=None,**kw):
    # Only the task and the kind of error are kept; messages could contain private details.
    try:
        loop.run_until_complete(db.system_events.insert_one(dict(_id=uid(),task=getattr(sender,'name','') or 'unknown',error=type(exception).__name__,at=now())))
    except Exception:
        logging.exception('The failed task could not be recorded')


async def upkeep():
    stamp=now()
    await maintenance()
    await bus.set('easyfix:maintenance-last:'+db.name,str(stamp))

@app.task(name='easyfix.maintenance',acks_late=True,autoretry_for=(Exception,),retry_backoff=True,max_retries=3)
def maintain():
    loop.run_until_complete(upkeep())
