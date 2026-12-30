from service_areas import shape
import os
import secrets
import subprocess
import sys
import tempfile
import time

from fastapi.testclient import TestClient
from pymongo import MongoClient


def test_access():
    # The async application owns its event loop and Mongo client per process.
    subprocess.run([sys.executable, __file__], check=True)


def check_access(client):
    password = secrets.token_urlsafe(20)
    account = dict(username='TestCustomer', password=password)
    admin = dict(username='admin', password=os.environ['ADMIN_PASSWORD'])

    def post(path, status=200, **data):
        path, data = shape(path, data)
        response = client.post('/api/' + path, json=data)
        assert response.status_code == status, (path, response.status_code)

    post('register', **account, role='customer', area='Madhapur', address='12 Test Street', name='Test', phone='1111111111')
    post('login', **account)
    customer = client.get('/api/state').json()['user']['_id']
    previous = dict(client.cookies)
    client.cookies.clear()
    post('login', **admin)
    post('action/' + customer, action='Suspend')
    post('login', 401, **account)
    post('action/' + customer, action='Reactivate')
    client.cookies.clear()
    client.cookies.update(previous)
    assert client.get('/api/state').status_code == 401
    post('refresh', 401)
    client.cookies.clear()
    post('login', **account)
    for _ in range(2):
        with client.websocket_connect('/api/live',headers={'origin':'http://testserver'}) as ws:
            assert ws.receive_json()['sync'] == customer
    for _ in range(8):
        post('login', 401, username='missing', password=password)
    post('login', 429, username='MISSING', password=password)


if __name__ == '__main__':
    sys.path.insert(0, os.getcwd())
    with tempfile.TemporaryDirectory() as path:
        proc = subprocess.Popen(['mongod','--dbpath',path,'--port','27199','--replSet','access',
                                 '--bind_ip','127.0.0.1','--logpath',path+'/log'])
        try:
            with MongoClient('mongodb://127.0.0.1:27199/?directConnection=true',serverSelectionTimeoutMS=8000) as mongo:
                assert mongo.admin.command('serverStatus')['pid'] == proc.pid
                mongo.admin.command('replSetInitiate',{'_id':'access','members':[{'_id':0,'host':'127.0.0.1:27199'}]})
                for _ in range(80):
                    if mongo.admin.command('hello')['isWritablePrimary']:
                        break
                    time.sleep(.2)
                os.environ.update(MONGODB_URI='mongodb://127.0.0.1:27199/?replicaSet=access',
                                  MONGODB_DATABASE='easyfix_test_access',JWT_SECRET=secrets.token_hex(32),
                                  ADMIN_PASSWORD=secrets.token_urlsafe(20),ADMIN_PHONE='1000000000',
                                  REDIS_URL='redis://127.0.0.1:27196',EASYFIX_MANUAL_TICK='1')
                from app.main import app
                from app.database.store import seed
                with TestClient(app) as client:
                    client.portal.call(seed)
                    check_access(client)
        finally:
            proc.terminate()
            proc.wait()
