import os
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import redis


def run():
    for port in (27196, 27197, 27198, 27199, 8029, 5181):
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', port))
    root = Path(__file__).resolve().parents[1]
    command = ['docker', 'run', '--pull=never', '--rm', '-d', '--tmpfs', '/data',
               '-p', '127.0.0.1:27196:6379', 'redis:7', 'redis-server', '--appendonly', 'no']
    container = subprocess.check_output(command, text=True).strip()
    try:
        broker = redis.Redis(host='127.0.0.1', port=27196, socket_timeout=2)
        for _ in range(20):
            try:
                if broker.ping():
                    break
            except redis.RedisError:
                time.sleep(.5)
        if broker.dbsize():
            raise RuntimeError('Expected empty disposable Redis')
        with tempfile.TemporaryDirectory(prefix='easyfix-tests-') as tmp:
            env = dict(os.environ, EASYFIX_TEST_STORAGE=tmp, PYTEST_DISABLE_PLUGIN_AUTOLOAD='1', PYTHONUTF8='1')
            env.pop('EASYFIX_SCHEMA_READY', None)
            cmd = [sys.executable, '-m', 'pytest', *(sys.argv[1:] or ['tests']), '-q', '-s', '--tb=short',
                   '--junitxml=../.local/tests.xml']
            return subprocess.call(cmd, cwd=root, env=env)
    finally:
        subprocess.run(['docker', 'stop', container], check=True)


if __name__ == '__main__':
    sys.exit(run())
