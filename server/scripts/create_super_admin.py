"""Create or explicitly rotate the Super Admin account from this computer.

Put these values in server/.env (or the environment) first, and remove the password afterwards:
  SUPER_ADMIN_NAME, SUPER_ADMIN_USERNAME, SUPER_ADMIN_PHONE, SUPER_ADMIN_PASSWORD, and SUPER_ADMIN_EMAIL if wanted.
Initial setup:  python scripts/create_super_admin.py
Explicit rotation (production):  python scripts/create_super_admin.py --rotate
"""
import argparse
import asyncio
import os
import re
import sys
from pathlib import Path

from dotenv import load_dotenv

here = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(here))
load_dotenv(here / '.env')

from app.database.store import client, db, hasher, now, uid  # noqa: E402

_USER_RE = re.compile(r'[a-z][a-z0-9_.-]{2,39}')
_EMAIL_RE = re.compile(r'[a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}')


async def main(rotate=False):
    value = {k: os.getenv('SUPER_ADMIN_' + k.upper(), '').strip() for k in ('name', 'username', 'phone', 'email')}
    password = os.getenv('SUPER_ADMIN_PASSWORD', '')
    value['username'], value['email'] = value['username'].lower(), value['email'].lower()
    if not value['email'] and '@' in value['username'] and _EMAIL_RE.fullmatch(value['username']):
        value['email'] = value['username']
    valid_user = bool(_USER_RE.fullmatch(value['username']) or _EMAIL_RE.fullmatch(value['username']))
    wrong = [text for bad, text in (
        (len(value['name']) < 2, 'SUPER_ADMIN_NAME needs at least 2 letters'),
        (not valid_user, 'SUPER_ADMIN_USERNAME must be a valid username or email address'),
        (not re.fullmatch(r'\d{10}', value['phone']), 'SUPER_ADMIN_PHONE needs 10 digits'),
        (bool(value['email']) and not _EMAIL_RE.fullmatch(value['email']), 'SUPER_ADMIN_EMAIL is not an email address'),
        (len(password) < 12, 'SUPER_ADMIN_PASSWORD needs at least 12 characters')) if bad]
    if wrong:
        return 'Nothing was changed. Correct these values:\n  ' + '\n  '.join(wrong)

    existing = await db.users.find_one({'role': 'super_admin'}, sort=[('created', 1)])
    if existing and not rotate:
        return 'A Super Admin already exists. Pass --rotate to explicitly rotate credentials.'
    if rotate and not existing:
        return 'No Super Admin exists yet. Run without --rotate to create the initial account.'

    for field in ('username', 'phone', 'email'):
        if value[field]:
            q = {field: value[field]}
            if existing:
                q['_id'] = {'$ne': existing['_id']}
            if await db.users.find_one(q, {'_id': 1}):
                return f'Another account already uses this {field}. Choose a different one; existing accounts are never promoted.'

    if rotate:
        pw_ok = False
        try:
            pw_ok = await asyncio.to_thread(hasher.verify, existing['password'], password)
        except Exception:
            pw_ok = False
        updates = {
            'name': value['name'],
            'username': value['username'],
            'phone': value['phone'],
            'active': True,
            'mustChange': False,
        }
        if value['email']:
            updates['email'] = value['email']
        if not pw_ok:
            updates['password'] = await asyncio.to_thread(hasher.hash, password)
        async with client.start_session() as s:
            async def save(s):
                op = {'$set': updates}
                if not pw_ok:
                    op['$inc'] = {'version': 1}
                await db.users.update_one({'_id': existing['_id']}, op, session=s)
                if not pw_ok:
                    await db.sessions.delete_many({'user': existing['_id']}, session=s)
                await db.audit_logs.insert_one(
                    dict(_id=uid(), actor=existing['_id'], actorName=value['name'], action='Super Admin credentials rotated', target=existing['_id'], platform=True, at=now()),
                    session=s,
                )
            await s.with_transaction(save)
        return "Super Admin credentials were rotated. Active sessions were revoked. Remove SUPER_ADMIN_PASSWORD from server/.env."

    key = uid()
    if not value['email']:
        value.pop('email')
    async with client.start_session() as s:
        async def save(s):
            await db.users.insert_one(dict(_id=key, role='super_admin', password=hasher.hash(password), active=True, mustChange=True, created=now(), **value), session=s)
            await db.audit_logs.insert_one(dict(_id=uid(), actor=key, actorName=value['name'], action='Super Admin created', target=key, platform=True, at=now()), session=s)
        await s.with_transaction(save)
    return f"The Super Admin account '{value['username']}' was created. Sign in at /super-admin/login and choose a new password. Then remove SUPER_ADMIN_PASSWORD from server/.env."


async def run():
    parser = argparse.ArgumentParser(description='Initialize or rotate Super Admin credentials.')
    parser.add_argument('--rotate', action='store_true', help='Explicitly rotate credentials for the existing Super Admin.')
    args = parser.parse_args()
    try:
        print(await main(rotate=args.rotate))
    finally:
        await client.close()

asyncio.run(run())
