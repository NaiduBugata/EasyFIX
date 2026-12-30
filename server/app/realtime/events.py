import asyncio
import logging
import os
from app import config
from app.services.engine import CHANNEL, bus, listeners, db, now, process_due

async def local_scheduler():
    if config.BY_REQUESTS or os.getenv('EASYFIX_MANUAL_TICK')=='1':return
    # When Redis or the dispatch consumer is offline, recover due work from MongoDB on this process.
    while True:
        try:
            if not await bus.get('easyfix:tick:'+db.name):
                await process_due()
                from app.modules.push import deliver
                await deliver()
        except Exception:
            try:
                await process_due()
                from app.modules.push import deliver
                await deliver()
            except Exception:
                logging.exception('Dispatch retry pending')
        await asyncio.sleep(1)

async def stream(ws,identify):
    user=await identify(ws)
    await ws.accept()
    async def disconnect():
        while (await ws.receive())['type']!='websocket.disconnect':pass
    tasks=[asyncio.create_task(disconnect()),asyncio.create_task(updates(ws,user,identify))]
    try:
        done,_=await asyncio.wait(tasks,return_when=asyncio.FIRST_COMPLETED)
        for task in done:task.result()
    finally:
        for task in tasks:task.cancel()
        await asyncio.gather(*tasks,return_exceptions=True)

async def updates(ws,user,identify):
    event=asyncio.Event()
    listeners.add(event)
    try:
        async with bus.pubsub() as channel:
            try:
                await channel.subscribe(CHANNEL)
                remote=True
            except Exception:
                remote=False
            while True:
                await identify(ws)
                await ws.send_json({'sync':user['_id'],'at':now()})
                if remote:
                    await channel.get_message(timeout=12)
                else:
                    try:await asyncio.wait_for(event.wait(),12)
                    except TimeoutError:pass
                    event.clear()
    finally:
        listeners.discard(event)
