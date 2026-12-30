"""Worker verification: its three stages, what each one still needs, and the permanent lock after the site visit.

Documents and site visit are corrected only before the visit is completed. Completing the visit locks them for everybody.
The final decision about the account is stored separately and never unlocks them.
"""
import logging
from fastapi import HTTPException
from app.database.store import db, now, uid
from app.services import catalog


log = logging.getLogger('uvicorn.error')
KINDS = ['pan', 'aadhaar_front', 'aadhaar_back', 'alt_identity', 'address', 'certificate', 'selfie', 'identity', 'verification']
CLOSED = ('Approved', 'Rejected', 'Cancelled')

LOCKED = 'Verification completed. These records are locked and cannot be modified.'
READ_ONLY = 'Administrators can view verification records but cannot change them.'
FINAL = 'This document was finalized. Only the administrator can open it.'
OTHER_AGENT = 'This worker is now assigned to another agent.'
NO_AREA = 'You are no longer assigned to this locality. Contact the administrator.'
DECIDED = 'A final decision was already made for this worker.'
WAITING = 'The worker still has to send the requested corrections.'
DOCS_FIRST = 'Verify all required documents before the site visit.'
REPLACED = 'The worker has replaced this document. Check the new one.'
NO_VISIT = 'Schedule the site visit first.'
TOO_EARLY = 'You can complete the visit after its scheduled time.'
PAST = 'Choose a visit date and time in the future.'
NO_NOTES = 'Write what you observed during the visit.'
NO_REASON = 'Write a reason so the worker knows what to do.'
UNKNOWN = 'This action is not available for worker verification.'


def refuse(message, code=409, **why):
    """A plain sentence for the person; the exact circumstances go to the server log."""
    log.warning('verification refused (%s) %s %s', code, message, why)
    raise HTTPException(code, message)


def is_locked(w, app):
    return bool((app or {}).get('locked') or (w or {}).get('locked') or (w or {}).get('verified'))


def is_final(w, app, doc):
    """Whether agents may no longer open this document: it was locked, or the verification it belongs to has ended.
    A document that arrived after the end and still waits for its review can be opened."""
    if doc.get('locked'):
        return True
    if not (is_locked(w, app) or (w or {}).get('application') in CLOSED):
        return False
    app = app or {}
    ended = app.get('lockedAt') or app.get('decidedAt') or app.get('approvedAt')
    waiting = (doc.get('verificationStatus') or 'Pending') == 'Pending' and not doc.get('archived')
    return not (waiting and ended and (doc.get('uploaded') or 0) > ended)


async def openable(doc, owner, u):
    """Refuses a finalized verification document to an agent. The profile photo is the worker's public picture and stays visible."""
    if u['role'] != 'agent' or doc.get('kind') == 'profile' or doc.get('kind', 'identity') not in KINDS:
        return
    w = await db.workers.find_one({'_id': owner})
    app = await db.verification_requests.find_one({'kind': 'application', 'worker': owner})
    if is_final(w, app, doc):
        await db.audit_logs.insert_one(dict(_id=uid(), actor=u['_id'], target=doc['_id'], worker=owner, action='Finalized document refused', at=now()))
        refuse(FINAL, 403, actor=u['_id'], worker=owner, document=doc['_id'])


def documents_ready(w, app, summary):
    if is_locked(w, app):
        return True
    if w.get('hasTypedDocs'):
        return bool(summary['allApplicableVerified'])
    return ((app or w).get('documentStatus') or 'Pending') == 'Verified' and not summary['anyRejected'] and not summary['anyCorrection']


async def reviewer(key, u, s):
    """The worker and application, if this person may change the verification: only the assigned agent may."""
    if u['role'] == 'admin':
        refuse(READ_ONLY, 403, actor=u['_id'], worker=key)
    if u['role'] != 'agent':
        raise HTTPException(403, 'Action unavailable')
    w = await db.workers.find_one({'_id': key}, session=s)
    if not w or w.get('agent') != u['_id']:
        refuse(OTHER_AGENT, 403, actor=u['_id'], worker=key, agent=(w or {}).get('agent'))
    if not await db.agent_assignments.find_one({'agent': u['_id'], 'locality': w['area'], 'active': True}, session=s):
        refuse(NO_AREA, 403, actor=u['_id'], worker=key, locality=w['area'])
    app = await db.verification_requests.find_one({'kind': 'application', 'worker': key}, session=s)
    return w, app or {}


NO_DETAILS = 'The name, mobile number or address is missing. Ask the worker for corrected details.'


def has_details(w):
    """Checked before the visit is completed, because the lock would otherwise make approval impossible."""
    return all(str(w.get(k) or '').strip() for k in ('name', 'phone', 'address'))


async def requirements(w, app, summary, s=None):
    """The final approval checklist, from stored records only."""
    locked = is_locked(w, app)
    ready = documents_ready(w, app, summary)
    typed = bool(w.get('hasTypedDocs'))
    who = [x for x in summary['items'] if x['kind'] in ('pan', 'aadhaar_front', 'alt_identity', 'selfie')]
    details = has_details(w)
    identified = ready or (typed and len(who) >= 3 and all(x['status'] == 'Verified' for x in who))
    trade = await catalog.known_profession(w.get('requested'), s, primary=True)
    place = await db.localities.find_one({'_id': w.get('area'), 'active': {'$ne': False}}, session=s)
    waiting = [x['label'] for x in summary['items'] if x['status'] != 'Verified'] if typed and not locked else []
    return [
        dict(id='personal', label='Personal information verified', done=bool(details and identified), stage='documents',
             missing=NO_DETAILS if not details else 'Verify the identity documents and the selfie.'),
        dict(id='documents', label='Required documents verified', done=ready, stage='documents',
             missing='Some required documents are not verified yet.', items=waiting),
        dict(id='visit', label='Physical site visit completed', done=locked, stage='visit',
             missing='Complete the site visit and write your observations.'),
        dict(id='work', label='Profession and locality confirmed', done=bool(trade and place), stage='',
             missing='The profession is not active in the catalog. Contact the administrator.' if not trade
             else 'This locality is not active now. Contact the administrator.'),
    ]


def stage_of(w, app, ready):
    if w.get('application') in CLOSED:
        return 'done'
    if is_locked(w, app):
        return 'approval'
    return 'visit' if ready and w.get('application') == 'Pending' else 'documents'


async def record(w, app, summary):
    """Everything about one verification, for the assigned agent and for the administrator to read."""
    ready = documents_ready(w, app, summary)
    rows = await db.verification_requests.find({'worker': w['_id'], 'kind': {'$ne': 'application'}}).sort('$natural', -1).to_list()
    rows.sort(key=lambda x: -x['at'])  # steps from the same second keep the order they were saved in
    ids = {x.get('actor') for x in rows} | {app.get('lockedBy'), app.get('decidedBy'), w.get('agent')}
    names = {x['_id']: x.get('name', '') async for x in db.users.find({'_id': {'$in': [x for x in ids if x]}}, {'name': 1})}
    return dict(
        worker=w['_id'], stage=stage_of(w, app, ready), documentsReady=ready, locked=is_locked(w, app),
        waiting=w.get('application') == 'Correction',
        requirements=await requirements(w, app, summary),
        visit=app.get('visit') or w.get('visit'), observation=app.get('observation') or w.get('observation') or '',
        completedAt=app.get('lockedAt'), completedBy=names.get(app.get('lockedBy'), ''),
        agent=names.get(w.get('agent'), w.get('agentName', '')),
        decision=w.get('application') if w.get('application') in CLOSED else '',
        decidedAt=app.get('decidedAt') or app.get('approvedAt'), decidedBy=names.get(app.get('decidedBy'), ''),
        decisionRemarks=app.get('decisionRemarks', ''),
        history=[dict(_id=x['_id'], at=x['at'], action=x.get('action', ''), remarks=x.get('remarks', ''), previous=x.get('previous', ''),
                      by=names.get(x.get('actor'), '')) for x in rows],
    )


async def lock(w, app, u, s, **fields):
    """Closes the verification for good. A change that arrives at the same moment either finishes before this or is refused."""
    stamp = now()
    seal = dict(locked=True, lockedAt=stamp, lockedBy=u['_id'], documentStatus='Verified', physicalStatus='Verified', **fields)
    done = await db.verification_requests.find_one_and_update(
        {'kind': 'application', 'worker': w['_id'], 'locked': {'$ne': True}}, {'$set': seal}, session=s)
    if not done:
        refuse(LOCKED, worker=w['_id'], actor=u['_id'])
    await db.workers.update_one({'_id': w['_id']}, {'$set': seal}, session=s)
    await db.verification_documents.update_many(
        {'owner': w['_id'], 'kind': {'$in': KINDS}, 'archived': {'$ne': True}}, {'$set': {'locked': True, 'lockedAt': stamp}}, session=s)


async def seal_completed():
    """Verifications completed before locking existed are locked once, with their own completion time."""
    async for app in db.verification_requests.find({'kind': 'application', 'documentStatus': 'Verified', 'physicalStatus': 'Verified', 'locked': {'$exists': False}}):
        w = await db.workers.find_one({'_id': app['worker']})
        if not w or w.get('application') == 'Correction':
            continue
        if w.get('hasTypedDocs') and not w.get('verified') and not (app.get('documentChecklist') or {}).get('allApplicableVerified'):
            continue
        last = await db.verification_requests.find_one(
            {'worker': w['_id'], 'action': {'$in': ['Physical verification completed', 'Observation']}}, sort=[('at', -1)]) or {}
        seal = dict(locked=True, lockedAt=last.get('at') or app.get('approvedAt') or app.get('updatedAt'), lockedBy=last.get('actor') or app.get('agent'))
        await db.verification_requests.update_one({'_id': app['_id']}, {'$set': seal})
        await db.workers.update_one({'_id': w['_id']}, {'$set': seal})
        await db.verification_documents.update_many(
            {'owner': w['_id'], 'kind': {'$in': KINDS}, 'archived': {'$ne': True}, '$or': [{'verificationStatus': 'Verified'}, {'verificationStatus': {'$exists': False}}]},
            {'$set': {'locked': True, 'lockedAt': seal['lockedAt']}})


# MongoDB itself refuses to move a locked record away from its verified state.
RULES = {
    'verification_requests': {'$or': [{'locked': {'$ne': True}}, {'documentStatus': 'Verified', 'physicalStatus': 'Verified'}]},
    'verification_documents': {'$or': [{'locked': {'$ne': True}}, {'verificationStatus': {'$in': ['Verified', None]}, 'archived': {'$ne': True}}]},
}
