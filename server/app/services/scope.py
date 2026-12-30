"""Who may see and change what. Every administrative request is checked here, on the server.

A Super Admin works on the whole platform. An Admin works only in the districts a Super Admin assigned, and so in all of
their service locations, also those added later. Both are read from the database on every request, so a changed assignment
also applies to people already signed in.
`localities.lid` is the permanent id of a location. Bookings and their financial records keep it as `locationId`.
"""
from fastapi import HTTPException

from app.database.store import db, now, uid

SUPER = 'super_admin'
# What a Super Admin can allow an Admin to change in the assigned locations. Seeing them needs no permission.
PERMISSIONS = ('agents', 'workers', 'customers', 'bookings', 'disputes', 'finance', 'pricing', 'availability')
DEFAULT = ('agents', 'workers', 'customers', 'bookings', 'disputes')
# An assignment names a district, or, in records made before districts were assigned, a single location by its `lid`.
DISTRICT = 'district:'
OUTSIDE = 'This record belongs to a location that is not assigned to you.'
# Left out of the record of a worker who also serves an assigned location but is registered in another one.
PRIVATE = ('phone', 'email', 'address', 'location', 'accuracy', 'panMasked', 'aadhaarMasked', 'consent', 'documentChecklist', 'documentStatus',
           'physicalStatus', 'altIdentityType', 'verificationHistory', 'observation', 'remarks', 'visit', 'pinCode')


def real_role(u):
    return SUPER if u.get('super') else u['role']


async def attach(u):
    """Inside the server a Super Admin passes the Admin checks and has no location limit."""
    if u['role'] == SUPER:
        u.update(role='admin', super=True, scope=None)
    elif u['role'] == 'admin':
        ids = await db.admin_assignments.distinct('location', {'admin': u['_id'], 'active': True})
        codes = [x[len(DISTRICT):] for x in ids if x.startswith(DISTRICT)]
        found = await db.localities.find({'$or': [{'lid': {'$in': ids}}, {'districtCode': {'$in': codes}}]}, {'lid': 1}).to_list()
        u.update(super=False, scope=dict(ids=[x['lid'] for x in found], areas=[x['_id'] for x in found], districts=codes), permissions=[x for x in u.get('permissions') or [] if x in PERMISSIONS])
    return u


async def narrow(u, location):
    """The same person looking at one location only."""
    if not location or u['role'] != 'admin':
        return u
    loc = await db.localities.find_one({'lid': location}, {'_id': 1})
    if not loc:
        raise HTTPException(404, 'Location not found.')
    need_area(u, loc['_id'])
    # `all` stays what the person may see altogether, for what does not depend on the location being looked at.
    return dict(u, all=u.get('scope'), scope=dict(ids=[location], areas=[loc['_id']]))


def deny(text=OUTSIDE):
    raise HTTPException(403, text)


def need_super(u):
    if not u.get('super'):
        deny('Only the Super Admin can do this.')


def need(u, permission):
    if u['role'] != 'admin':
        deny('Action unavailable')
    if not u.get('super') and permission not in u.get('permissions', []):
        deny('The Super Admin has not given you permission for this.')


def everything(u):
    """The locations a person has altogether, also while looking at one of them; None means the whole platform."""
    return u['all'] if 'all' in u else u.get('scope')


def covers(u, area):
    return u['role'] == 'admin' and (u.get('scope') is None or area in u['scope']['areas'])


def need_area(u, area):
    if not covers(u, area):
        deny()


def jobs(u):
    """Query for bookings and for every financial record, which carry the location they were made in."""
    return {} if u.get('scope') is None else {'locationId': {'$in': u['scope']['ids']}}


def sees_job(u, j):
    return u['role'] == 'admin' and (u.get('scope') is None or j.get('locationId') in u['scope']['ids'])


def need_job(u, j):
    if not sees_job(u, j):
        deny()


def workers(u):
    if u.get('scope') is None:
        return {}
    areas = {'$in': u['scope']['areas']}
    return {'$or': [{'area': areas}, {'areas': areas}]}


def sees_worker(u, w):
    return u['role'] == 'admin' and (u.get('scope') is None or bool({w.get('area'), *(w.get('areas') or [])} & set(u['scope']['areas'])))


def trimmed(w):
    return {**{k: v for k, v in w.items() if k not in PRIVATE}, 'limited': True}


async def agents(u, s=None):
    """Ids of the agents working in the assigned locations; None means every agent."""
    if u.get('scope') is None:
        return None
    return set(await db.agent_assignments.distinct('agent', {'locality': {'$in': u['scope']['areas']}, 'active': True}, session=s))


async def need_account(u, target, s=None):
    """Whether this account may be suspended, reactivated or given a new password."""
    role = target['role']
    if role == SUPER:
        deny('A Super Admin account cannot be changed here.')
    if u.get('super'):
        return
    if role == 'admin':
        need_super(u)
    need(u, role + 's')
    if role == 'agent':
        areas = await db.agent_assignments.distinct('locality', {'agent': target['_id'], 'active': True}, session=s) or [target.get('area')]
        if not all(covers(u, x) for x in areas):
            deny('This agent also works in locations that are not assigned to you. Ask the Super Admin.')
        return
    home = target if role == 'customer' else await db.workers.find_one({'_id': target['_id']}, {'area': 1}, session=s) or {}
    need_area(u, home.get('area'))


async def location_of(s=None, area='', job=None, ref=None):
    """The permanent id of the location a notification belongs to."""
    if job:
        row = await db.service_requests.find_one({'_id': job}, {'locationId': 1, 'area': 1}, session=s)
        if row and row.get('locationId'):
            return row['locationId']
        area = (row or {}).get('area') or area
    if not area and ref:
        if ref.get('type') == 'locality':
            area = ref['id']
        elif ref.get('type') in ('application', 'skill'):
            area = (await db.workers.find_one({'_id': str(ref['id']).split(':')[0]}, {'area': 1}, session=s) or {}).get('area')
    loc = await db.localities.find_one({'_id': area}, {'lid': 1}, session=s) if area else None
    return (loc or {}).get('lid')


async def assigned_to(lids, s=None):
    """Which administrators look after these locations: {admin: {lid, ...}}."""
    rows = await db.localities.find({'lid': {'$in': list(lids)}}, {'lid': 1, 'districtCode': 1}, session=s).to_list()
    inside = {}
    for x in rows:
        for key in (x['lid'], DISTRICT + str(x.get('districtCode'))):
            inside.setdefault(key, set()).add(x['lid'])
    out = {}
    async for x in db.admin_assignments.find({'location': {'$in': list(inside)}, 'active': True}, {'admin': 1, 'location': 1}, session=s):
        out.setdefault(x['admin'], set()).update(inside[x['location']])
    return out


async def recipients(location, s=None):
    """The administrators who are told about something in this location."""
    ids = list(await assigned_to([location], s)) if location else []
    return [x['_id'] async for x in db.users.find({'active': True, '$or': [{'role': SUPER}, {'role': 'admin', '_id': {'$in': ids}}]}, {'_id': 1}, session=s)]


async def record(s, u, action, target='', changes=(), **extra):
    """One line of the administrative history. Only a Super Admin can read it, and nothing changes or removes it."""
    await db.audit_logs.insert_one(dict(_id=uid(), actor=u['_id'], actorName=u.get('name', ''), action=action, target=target, platform=True,
                                        changes=list(changes), at=now(), **extra), session=s)
