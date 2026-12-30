"""Starts the whole EasyFIX backend with one command: python run.py

Reuses MongoDB, Redis, Celery and road routing when they already run, starts what is missing, and on
Ctrl+C stops only what it started itself. Ports come from the .env file in the project folder.
"""
import ctypes
import datetime
import json
import os
import shutil
import signal
import socket
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

BACKEND = Path(__file__).resolve().parent
ROOT = BACKEND.parent
LOCAL = ROOT / '.local'
PYTHON = ROOT / '.venv' / 'Scripts' / 'python.exe'
HOST = '127.0.0.1'
HIDDEN = subprocess.CREATE_NO_WINDOW


class Problem(Exception):
    """Something the person has to fix. The text says what to do."""


def say(text):
    print('[EasyFIX] ' + text, flush=True)


def listening(port, host=HOST):
    with socket.socket() as s:
        s.settimeout(1)
        return s.connect_ex((host, port)) == 0


def wait(check, seconds):
    end = time.time() + seconds
    while time.time() < end:
        if check():
            return True
        time.sleep(.5)
    return False


def child(argv):
    """Runs one service in its own hidden console, and presses Ctrl+C there when run.py closes the pipe or ends."""
    pipe = os.fdopen(os.dup(0), 'rb')
    os.dup2(os.open(os.devnull, os.O_RDONLY), 0)  # a process started from here would hang on a pipe that is being read
    sys.stdin = None
    ctypes.windll.kernel32.SetConsoleCtrlHandler(None, False)

    def follow():
        pipe.read()
        os.kill(0, signal.CTRL_C_EVENT)
        while argv[0] == 'uvicorn':  # after a reload, Uvicorn ignores the first one
            time.sleep(4)
            os.kill(0, signal.CTRL_C_EVENT)
    threading.Thread(target=follow, daemon=True).start()
    sys.path.insert(0, str(BACKEND))
    sys.argv = argv
    if argv[0] == 'celery':
        from celery.__main__ import main
    else:
        from uvicorn import main
        from uvicorn.supervisors import basereload

        def restart(self):
            """Uvicorn waits without limit for the old server, which then keeps answering with the old code."""
            self.is_restarting = True
            os.kill(0, signal.CTRL_C_EVENT)
            self.process.join(10)
            if self.process.is_alive():
                self.process.kill()
                self.process.join()
            self.is_restarting = False
            self.process = basereload.get_subprocess(config=self.config, target=self.target, sockets=self.sockets)
            self.process.start()
        basereload.BaseReload.restart = restart
    main()


class Backend:
    def __init__(self):
        from dotenv import load_dotenv
        load_dotenv(ROOT / '.env')
        load_dotenv(BACKEND / '.env')
        if not (BACKEND / '.env').exists():
            raise Problem('server/.env is missing. Copy server/.env.example to server/.env and fill it in.')
        missing = [k for k in ('MONGODB_URI', 'JWT_SECRET') if not os.getenv(k)]
        if missing:
            raise Problem('server/.env has no value for: ' + ', '.join(missing))
        self.port = int(os.getenv('EASYFIX_API_PORT', '8100'))
        self.web = int(os.getenv('EASYFIX_WEB_PORT', '5273'))
        self.children = {}
        self.trees = {}
        self.containers = []
        self.mongo = None

    # What is already there

    def ready(self):
        try:
            opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
            with opener.open(f'http://{HOST}:{self.port}/api/ready', timeout=2) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            try:
                return json.load(e)
            except ValueError:
                return None
        except (OSError, ValueError):
            return None

    def owner(self, port):
        import psutil
        try:
            pid = next(c.pid for c in psutil.net_connections('tcp') if c.status == 'LISTEN' and c.laddr.port == port)
            p = psutil.Process(pid)
            try:
                return f'{p.name()}, process {pid}, folder {p.cwd()}'
            except psutil.Error:
                return f'{p.name()}, process {pid}'
        except (StopIteration, psutil.Error):
            return 'an unknown program'

    def running(self, role):
        """An EasyFIX Celery process of this folder that already runs, for example from start.cmd."""
        import psutil
        for p in psutil.process_iter(['cmdline']):
            line = p.info['cmdline'] or []
            if 'app.tasks.jobs:app' in line and role in line:
                try:
                    if os.path.normcase(p.cwd()) == os.path.normcase(str(BACKEND)):
                        return p.pid
                except psutil.Error:
                    pass

    # Starting

    def database(self):
        from pymongo import MongoClient
        from pymongo.errors import PyMongoError
        from pymongo.uri_parser import parse_uri
        host, port = parse_uri(os.environ['MONGODB_URI'])['nodelist'][0]
        client = MongoClient(os.environ['MONGODB_URI'], serverSelectionTimeoutMS=2000)
        name = os.getenv('MONGODB_DATABASE', 'easyfix_dev')

        def state():
            try:
                hello = client.admin.command('hello')
                if hello.get('setName') != 'easyfix':
                    raise Problem(f'Port {port} belongs to another MongoDB ({self.owner(port)}). EasyFIX needs its own database there.')
                return hello.get('isWritablePrimary') and client[name].system_settings.find_one({'_id': 'dispatch'}, {'_id': 1})
            except PyMongoError:
                return None

        reused = listening(port, host)
        if not reused:
            if host not in ('127.0.0.1', 'localhost'):
                raise Problem(f'MongoDB at {host}:{port} does not answer.')
            if not (LOCAL / 'mongo' / 'WiredTiger').exists():
                raise Problem('The EasyFIX database folder .local/mongo was not found, so nothing was started.')
            tool = shutil.which('mongod') or next(iter(sorted(Path(os.environ['ProgramFiles']).glob('MongoDB/Server/*/bin/mongod.exe'), reverse=True)), None)
            if not tool:
                raise Problem('mongod was not found. Install MongoDB Community Server 8.2 or add its bin folder to PATH.')
            say(f'Starting MongoDB on port {port}')
            self.mongo = subprocess.Popen(
                [str(tool), '--dbpath', '.local/mongo', '--replSet', 'easyfix', '--bind_ip', HOST, '--port', str(port), '--logpath', '.local/mongo.log', '--logappend'],
                cwd=ROOT, creationflags=HIDDEN, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            self.record('store', self.mongo)
        if not wait(lambda: state() or (self.mongo and self.mongo.poll() is not None), 45) or (self.mongo and self.mongo.poll() is not None):
            raise Problem(f'MongoDB on port {port} is not ready. The reason is at the end of .local/mongo.log.')
        self.client = client
        say(f'MongoDB is ready on port {port}' + (' (already running)' if reused else ''))

    def docker(self, *args, seconds=150):
        try:
            return subprocess.run(['docker', *args], cwd=ROOT, creationflags=HIDDEN, capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=seconds)
        except FileNotFoundError:
            raise Problem('Docker Desktop is not installed or not on PATH. EasyFIX runs Redis in it.') from None
        except subprocess.TimeoutExpired:
            return subprocess.CompletedProcess(args, 1, '', 'Docker did not answer in time.')

    def container(self, service, port):
        if listening(port):
            return True
        if self.docker('info', seconds=30).returncode:
            say('Starting Docker Desktop, this can take a minute')
            if self.docker('desktop', 'start', '--timeout', '120').returncode:
                raise Problem('Docker Desktop did not start. Open it yourself, wait until it says it is running, then run this command again.')
        say(f'Starting {service}')
        result = self.docker('compose', 'up', '-d', '--no-recreate', service)
        if result.returncode or not wait(lambda: listening(port), 30):
            say(f'Docker could not start {service}: ' + (result.stderr.strip().splitlines() or ['no reason given'])[-1])
            return False
        self.containers.append(service)
        return True

    def cache(self):
        import redis
        from urllib.parse import urlsplit
        url = os.getenv('REDIS_URL', f'redis://{HOST}:6379/0')
        port = urlsplit(url).port or 6379
        reused = listening(port)
        client = redis.Redis.from_url(url, socket_connect_timeout=2, socket_timeout=2)

        def answers():
            try:
                return client.ping()
            except redis.RedisError:
                return False
        if not self.container('redis', port) or not wait(answers, 20):
            raise Problem(f'Redis on port {port} is not ready. Check Docker Desktop, then run this command again.')
        say(f'Redis is ready on port {port}' + (' (already running)' if reused else ''))

    def record(self, name, proc):
        """The same process files that start.ps1, status.ps1 and stop.ps1 use."""
        times = [ctypes.c_ulonglong() for _ in range(4)]
        ctypes.windll.kernel32.GetProcessTimes(ctypes.c_void_p(int(proc._handle)), *map(ctypes.byref, times))
        offset = int(datetime.datetime.now().astimezone().utcoffset().total_seconds())
        ticks = times[0].value + 504911232000000000 + offset * 10_000_000
        (LOCAL / f'{name}.pid.json').write_text(json.dumps({'id': proc.pid, 'ticks': ticks}))

    def service(self, name, argv, log=None):
        env = {**os.environ, 'EASYFIX_SCHEMA_READY': '1', 'PYTHONUTF8': '1', 'PYTHONUNBUFFERED': '1'}
        out = open(LOCAL / log, 'wb') if log else subprocess.PIPE
        proc = subprocess.Popen([str(PYTHON), 'run.py', 'child', *argv], cwd=BACKEND, env=env, creationflags=HIDDEN,
                                stdin=subprocess.PIPE, stdout=out, stderr=subprocess.STDOUT)
        if log:
            out.close()
        else:
            threading.Thread(target=self.show, args=(proc.stdout,), daemon=True).start()
        self.children[name] = proc
        self.record(name, proc)

    @staticmethod
    def show(pipe):
        for line in pipe:
            print(line.decode('utf-8', 'replace').rstrip(), flush=True)

    def celery(self, role, options):
        pid = self.running(role)
        if pid:
            return say(f'Celery {role} is already running (process {pid})')
        self.service(role, ['celery', '-A', 'app.tasks.jobs:app', role, *options, '-l', 'info'], f'{role}.stderr')
        say(f'Celery {role} started, its log is .local/{role}.stderr')

    def start(self):
        if listening(self.port):
            state = self.ready()
            if state and 'dispatch' in state:
                raise Problem(f'The EasyFIX backend is already running on port {self.port}. Use that one, or stop it first.')
            raise Problem(f'Port {self.port} is used by {self.owner(self.port)}. Close that program, or change EASYFIX_API_PORT in the .env file of the project folder.')
        self.database()
        self.cache()
        if not self.container('routing', 5500):
            say('Road routes are unavailable. Everything else still works.')
        self.celery('worker', ['-P', 'solo', '-n', 'easyfix@%h'])
        self.celery('beat', ['-s', '../.local/easyfix-schedule'])
        self.service('api', ['uvicorn', 'app.main:app', '--host', HOST, '--port', str(self.port),
                             '--reload', '--reload-dir', 'app', '--timeout-graceful-shutdown', '3'])
        if wait(lambda: all((self.ready() or {'': 0}).values()) or self.ended(), 60) and not self.ended():
            say(f'Ready: http://{HOST}:{self.port}   API pages: http://{HOST}:{self.port}/docs')
            say(f'Now run "npm run dev" in the client folder and open http://{HOST}:{self.web}')
            say('Press Ctrl+C here to stop.')
        elif not self.ended():
            say('The backend is not ready yet. Check the messages above; it reloads by itself when a file is corrected.')

    # Running and stopping

    def ended(self):
        return next((n for n, p in self.children.items() if p.poll() is not None), None)

    def watch(self):
        import psutil
        while not self.ended():
            for name, proc in self.children.items():
                try:
                    self.trees[name] = psutil.Process(proc.pid).children(recursive=True)
                except psutil.Error:
                    pass
            time.sleep(1)
        name = self.ended()
        log = LOCAL / f'{name}.stderr'
        tail = '' if name == 'api' else '\n' + '\n'.join(log.read_text('utf-8', 'replace').splitlines()[-8:])
        raise Problem(f'{name} stopped unexpectedly, so the rest is stopped too.{tail}')

    def stop(self):
        import psutil
        if self.children or self.containers or self.mongo:
            say('Stopping what this command started')
        for proc in self.children.values():
            try:
                proc.stdin.close()
            except OSError:
                pass
        for name, proc in self.children.items():
            try:
                proc.wait(15)
            except subprocess.TimeoutExpired:
                say(f'{name} did not stop in time and was ended')
                self.trees[name] = psutil.Process(proc.pid).children(recursive=True)
                proc.kill()
            for p in self.trees.get(name, []):
                try:
                    p.kill()  # psutil checks the start time, so a reused process number is never touched
                except psutil.Error:
                    pass
        for service in self.containers:
            self.docker('compose', 'stop', service, seconds=40)
        if self.mongo and self.mongo.poll() is None:
            try:
                self.client.admin.command('shutdown')
            except Exception:
                pass  # the connection closes while MongoDB shuts down
            try:
                self.mongo.wait(40)
            except subprocess.TimeoutExpired:
                say('MongoDB is still closing its files and will end by itself')
        say('Stopped')


def main():
    import msvcrt
    LOCAL.mkdir(exist_ok=True)
    lock = open(LOCAL / 'run.lock', 'a+b')
    lock.seek(0)
    try:
        msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
    except OSError:
        say('python run.py is already running in another terminal. Use that one, or press Ctrl+C there first.')
        return 1
    backend, code = None, 0
    try:
        backend = Backend()
        backend.start()
        backend.watch()
    except Problem as e:
        say(str(e))
        code = 1
    except KeyboardInterrupt:
        pass
    finally:
        signal.signal(signal.SIGINT, signal.SIG_IGN)
        if backend:
            backend.stop()
    return code


if __name__ == '__main__':
    if sys.argv[1:2] == ['child']:
        child(sys.argv[2:])
    elif not PYTHON.exists():
        sys.exit('[EasyFIX] The .venv folder is missing. Run setup.cmd in the project folder once.')
    elif os.path.normcase(sys.prefix) != os.path.normcase(str(ROOT / '.venv')):
        # Any python may start this file. The project's own one has the packages.
        inner = subprocess.Popen([str(PYTHON), str(BACKEND / 'run.py')], cwd=BACKEND, env={**os.environ, 'PYTHONUTF8': '1'})
        while True:
            try:
                sys.exit(inner.wait())
            except KeyboardInterrupt:
                pass
    else:
        sys.exit(main())
