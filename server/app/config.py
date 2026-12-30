"""Settings from the environment, in one place. server/.env fills in what the environment does not set.

EASYFIX_ENV=production turns on the checks below: the backend then refuses to start with a missing or weak setting
instead of running with a development default. .env.production.example lists the settings.
"""
import logging
import os
import sys
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from dotenv import load_dotenv
from pymongo.uri_parser import parse_uri

BACKEND = Path(__file__).resolve().parents[1]
load_dotenv(BACKEND / '.env')

MODE = os.getenv('EASYFIX_ENV', os.getenv('APP_ENV', os.getenv('ENVIRONMENT', 'development'))).strip().lower()
PRODUCTION = MODE in ('production', 'prod')
LOCAL_HOSTS = ('localhost', '127.0.0.1', '::1')
PLACEHOLDERS = ('change', 'replace', 'example', 'your-', 'your_', 'secret-here', 'placeholder', '<')

MONGODB_URI = os.getenv('MONGODB_URI', '' if PRODUCTION else 'mongodb://127.0.0.1:27017').strip()
MONGODB_DATABASE = os.getenv('MONGODB_DATABASE', '' if PRODUCTION else 'easyfix_dev').strip()
JWT_SECRET = os.getenv('JWT_SECRET', '')


def redis_address():
    """The Redis address. Celery needs the certificate rule written out for rediss:// addresses."""
    url = os.getenv('REDIS_URL', '' if PRODUCTION else 'redis://127.0.0.1:6379/0').strip()
    parts = urlsplit(url)
    query = dict(parse_qsl(parts.query))
    if parts.scheme != 'rediss' or 'ssl_cert_reqs' in query:
        return url
    return urlunsplit(parts._replace(path=parts.path or '/0', query=urlencode({**query, 'ssl_cert_reqs': 'required'})))


# Who does the work that no person starts: "services" is Redis with Celery Worker and Beat. "requests" is a testing mode for hosts
# without them: signed-in requests do due work in short passes (app/services/upkeep.py), pages ask for news themselves, and nothing
# happens while nobody uses EasyFIX.
BACKGROUND = os.getenv('EASYFIX_BACKGROUND', '').strip().lower() or 'services'
BY_REQUESTS = BACKGROUND == 'requests'
# Redis carries live updates between processes and the background tasks.
WITHOUT_REDIS = BY_REQUESTS and not os.getenv('REDIS_URL', '').strip()
REDIS_URL = 'redis://127.0.0.1:1/0' if WITHOUT_REDIS else redis_address()
# A Redis on this computer answers at once. One elsewhere gets more time before EasyFIX goes on without it.
REDIS_WAIT = .3 if urlsplit(REDIS_URL).hostname in LOCAL_HOSTS else 3

# The addresses of the website, for example https://easyfix.example. Needed when the website and the backend have different addresses.
ORIGINS = [x.strip().rstrip('/').lower() for x in os.getenv('FRONTEND_ORIGINS', '').split(',') if x.strip()]
# The browser returns the sign-in cookies only over HTTPS. Browsers also accept them on localhost.
SECURE_COOKIES = PRODUCTION or os.getenv('HTTPS') == '1'
# Verification documents, profile photos and catalog pictures. In production this folder has to be a persistent volume.
FILES = os.getenv('EASYFIX_FILES', 'folder').strip().lower() or 'folder'
STORAGE = Path(os.getenv('EASYFIX_STORAGE_DIR', '').strip() or BACKEND.parent / '.local')


def same_origin(origin, host):
    """Whether a request comes from the EasyFIX website: the backend's own address or one of FRONTEND_ORIGINS."""
    return origin.split('//')[-1] == host or origin.rstrip('/').lower() in ORIGINS


def mongo_hosts():
    if MONGODB_URI.startswith('mongodb+srv://'):
        return [urlsplit(MONGODB_URI).hostname or '']
    return [host for host, _ in parse_uri(MONGODB_URI)['nodelist']]


def wrong_settings():
    """What has to be corrected before EasyFIX may run in production. Values are never repeated here."""
    wrong = []
    low = JWT_SECRET.lower()
    if len(JWT_SECRET) < 32 or len(set(JWT_SECRET)) < 12 or any(x in low for x in PLACEHOLDERS):
        wrong.append('JWT_SECRET needs at least 32 random characters')
    if not MONGODB_URI:
        wrong.append('MONGODB_URI is missing')
    if not MONGODB_DATABASE or MONGODB_DATABASE.startswith(('easyfix_dev', 'easyfix_test')):
        wrong.append('MONGODB_DATABASE needs the name of the production database, not a development or test one')
    if urlsplit(REDIS_URL).scheme not in ('redis', 'rediss'):
        wrong.append('REDIS_URL is missing')
    if BACKGROUND not in ('services', 'requests'):
        wrong.append('EASYFIX_BACKGROUND accepts services or requests')
    if FILES not in ('folder', 'mongodb'):
        wrong.append('EASYFIX_FILES accepts folder or mongodb')
    if FILES == 'folder' and not os.getenv('EASYFIX_STORAGE_DIR', '').strip():
        wrong.append('EASYFIX_STORAGE_DIR needs the folder of a persistent volume, or set EASYFIX_FILES=mongodb')
    if FILES == 'folder' and os.getenv('VERCEL'):
        wrong.append('Vercel has no permanent disk: set EASYFIX_FILES=mongodb')
    if not ORIGINS:
        wrong.append('FRONTEND_ORIGINS needs the address of the website')
    for x in ORIGINS:
        url = urlsplit(x)
        if not url.hostname or url.path or '*' in x or url.scheme != 'https' and not (url.scheme == 'http' and url.hostname in LOCAL_HOSTS):
            wrong.append('FRONTEND_ORIGINS accepts only full https:// addresses without a path')
            break
    for name in ('VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY', 'VAPID_SUBJECT'):
        if any(os.getenv(k) for k in ('VAPID_PUBLIC_KEY', 'VAPID_PRIVATE_KEY')) and not os.getenv(name):
            wrong.append(f'{name} is missing; set all three VAPID values or none')
    return wrong


def check():
    if PRODUCTION:
        wrong = wrong_settings()
        if wrong:
            raise RuntimeError('EasyFIX does not start in production with these settings:\n  ' + '\n  '.join(wrong))
        if 'uvicorn' in sys.modules and (os.getenv('SUPER_ADMIN_PASSWORD') or os.getenv('ADMIN_PASSWORD')):
            logging.getLogger('uvicorn.error').warning('Remove SUPER_ADMIN_PASSWORD and ADMIN_PASSWORD from the settings; a running backend does not need them.')
    elif any(x not in LOCAL_HOSTS for x in mongo_hosts()) or not MONGODB_DATABASE.startswith(('easyfix_dev', 'easyfix_test')):
        raise ValueError('Outside production, EasyFIX uses only a development or test database on this computer. Set EASYFIX_ENV=production for a hosted one.')


check()
