import os,subprocess,tempfile,time,io,base64,secrets
from concurrent.futures import ThreadPoolExecutor
from pymongo import MongoClient
from PIL import Image
from fastapi.testclient import TestClient

def test_browser():
    import sys
    subprocess.run([sys.executable,__file__],check=True)

if __name__=='__main__':
    import sys
    sys.path.insert(0,os.getcwd())
    os.environ['EASYFIX_MANUAL_TICK']='1'
    with tempfile.TemporaryDirectory() as path:
        proc=subprocess.Popen(['mongod','--dbpath',path,'--port','27198','--replSet','test','--bind_ip','127.0.0.1','--logpath',path+'/log'])
        try:
            mongo=MongoClient('mongodb://127.0.0.1:27198/?directConnection=true',serverSelectionTimeoutMS=8000)
            assert mongo.admin.command('serverStatus')['pid']==proc.pid
            mongo.admin.command('replSetInitiate',{'_id':'test','members':[{'_id':0,'host':'127.0.0.1:27198'}]})
            for _ in range(80):
                if mongo.admin.command('hello')['isWritablePrimary']:break
                time.sleep(.2)
            os.environ.update(MONGODB_URI='mongodb://127.0.0.1:27198',MONGODB_DATABASE='easyfix_test',JWT_SECRET=secrets.token_hex(32),ADMIN_PASSWORD='local-test-pass',ADMIN_PHONE='1000000000',REDIS_URL='redis://127.0.0.1:27196')
            import sys,contextlib,socket,urllib.request
            os.environ['EASYFIX_API']='http://127.0.0.1:8029'
            os.environ.pop('EASYFIX_SCHEMA_READY',None)
            for port in [8029,5181]:
                with socket.socket() as check:check.bind(('127.0.0.1',port))
            subprocess.run([sys.executable,'-m','app.database.store'],check=True)
            processes=[]
            try:
                import uvicorn,threading
                server=uvicorn.Server(uvicorn.Config('app.main:app',host='127.0.0.1',port=8029,log_level='warning'))
                thread=threading.Thread(target=server.run,daemon=True)
                thread.start()
                processes.append(subprocess.Popen(['node','node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5181','--strictPort','--bypass-lock'],cwd='../client'))
                for port in [8029,5181]:
                    for i in range(15):
                        assert all(p.poll() is None for p in processes)
                        try:
                            with urllib.request.urlopen(f'http://127.0.0.1:{port}/api/catalog',timeout=2) as r:
                                if r.status==200:break
                        except OSError:time.sleep(.25)
                    else:raise RuntimeError('Test server unavailable')
                assert all(p.poll() is None for p in processes)
                subprocess.run([sys.executable,'scripts/browser_flow.py'],check=True)
                d=mongo.easyfix_test
                completed=d.service_requests.find_one({'status':'Completed','review':5})
                assert completed and d.invoices.find_one({'_id':completed['_id']})
                server.should_exit=True
                thread.join(18)
                assert not thread.is_alive()
                verify='import httpx,os;from app.main import app;from fastapi.testclient import TestClient;'+chr(10)+'''with TestClient(app) as client:
    assert client.post('/api/login',json={'username':'admin','password':os.environ['ADMIN_PASSWORD'],'portal':'admin'}).status_code==200
    assert client.get('/api/state').json()['jobs'][0]['review']==5
'''
                subprocess.run([sys.executable,'-c',verify],check=True)
                print('Completed review retained after application restart')
                subprocess.run([sys.executable,'-m','scripts.scope_checks'],check=True)
            finally:
                server.should_exit=True
                thread.join(8)
                for p in processes:p.terminate();p.wait()
        finally:
            proc.terminate()
            proc.wait()
