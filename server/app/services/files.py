"""Where uploaded files are kept: verification documents, profile photos, booking photos and catalog pictures.

EASYFIX_FILES=folder (the default) keeps them in EASYFIX_STORAGE_DIR, which has to be a persistent volume in production.
EASYFIX_FILES=mongodb keeps them in the collection stored_files. It is for hosts without a disk of their own, such as Vercel.
Private files are only read through the checks of the routes; nothing here is reachable by an address.
These functions wait for the disk or the database, so call them with asyncio.to_thread.
"""
import os
import time
from functools import lru_cache
from pathlib import Path

from bson import Binary
from pymongo import MongoClient

from app import config
from app.database.store import name as database

folders = {'private': config.STORAGE / 'private' / database, 'media': config.STORAGE / 'media' / database}
if database.startswith('easyfix_test') and os.getenv('EASYFIX_TEST_STORAGE'):
    test = Path(os.environ['EASYFIX_TEST_STORAGE'])
    folders = {'private': test / database, 'media': test / 'media' / database}


@lru_cache(1)
def stored():
    return MongoClient(config.MONGODB_URI, serverSelectionTimeoutMS=4000, maxPoolSize=4)[database]['stored_files']


def write(kind, name, raw):
    if config.FILES == 'mongodb':
        stored().insert_one({'_id': f'{kind}/{name}', 'data': Binary(raw), 'size': len(raw), 'at': int(time.time())})
        return
    folders[kind].mkdir(parents=True, exist_ok=True)
    with (folders[kind] / name).open('xb') as f:
        f.write(raw)


def read(kind, name):
    """The bytes, or None when there is no such file."""
    if config.FILES == 'mongodb':
        row = stored().find_one({'_id': f'{kind}/{name}'}, {'data': 1})
        return bytes(row['data']) if row else None
    try:
        return (folders[kind] / name).read_bytes()
    except OSError:
        return None


def remove(kind, name):
    if config.FILES == 'mongodb':
        stored().delete_one({'_id': f'{kind}/{name}'})
    else:
        (folders[kind] / name).unlink(missing_ok=True)
