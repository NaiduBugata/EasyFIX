"""Centralized locality-based, workload-balanced agent allocation & verification lifecycle service."""
from app.database.store import db, now, uid
from app.services import notices
from fastapi import HTTPException
from app.services.engine import require, run

UNRESOLVED_STATUSES = (
    'Submitted',
    'Agent Allocated',
    'Awaiting Agent Allocation',
    'Document Verification',
    'Physical Verification',
    'Correction Required',
    'Resubmitted',
)
ACTIVE_AGENT_WORK_STATUSES = (
    'Submitted',
    'Agent Allocated',
    'Document Verification',
    'Physical Verification',
    'Correction Required',
    'Resubmitted',
)


async def add_notification(s, person, message, worker_id=None, **kw):
    kind = 'verification' if person == worker_id else 'application'
    await notices.post(s, person, message, category='verification', ref=dict(type=kind, id=worker_id) if worker_id else None, **kw)


async def get_locality_agents(locality_id: str, s=None, exclude_agent: str | None = None):
    """Return active, non-suspended verification-authorized agents assigned to locality_id."""
    assigned_ids = await db.agent_assignments.distinct(
        'agent', {'locality': locality_id, 'active': True}, session=s
    )
    if exclude_agent:
        assigned_ids = [aid for aid in assigned_ids if aid != exclude_agent]
    if not assigned_ids:
        return []
    return await db.users.find(
        {
            '_id': {'$in': assigned_ids},
            'role': 'agent',
            'active': True,
            'verificationAuthorized': {'$ne': False},
        },
        {'_id': 1, 'name': 1, 'lastAllocatedAt': 1},
        session=s,
    ).to_list()


async def compute_agent_workload(agent_id: str, s=None) -> int:
    """Count unresolved verification applications assigned to agent_id across all localities."""
    return await db.verification_requests.count_documents(
        {
            'kind': 'application',
            'agent': agent_id,
            'closed': {'$ne': True},
            'status': {'$in': list(ACTIVE_AGENT_WORK_STATUSES)},
        },
        session=s,
    )


async def last_allocation_timestamp(agent_doc: dict, s=None) -> int:
    """Return agent's latest allocation timestamp (0 if never allocated)."""
    if agent_doc.get('lastAllocatedAt'):
        return int(agent_doc['lastAllocatedAt'])
    row = await db.verification_requests.find_one(
        {'kind': 'application', 'agent': agent_doc['_id'], 'allocatedAt': {'$gt': 0}},
        {'allocatedAt': 1},
        sort=[('allocatedAt', -1)],
        session=s,
    )
    return int(row['allocatedAt']) if row and row.get('allocatedAt') else 0


async def evaluate_candidates(locality_id: str, s=None, exclude_agent: str | None = None):
    """Evaluate and sort active eligible agents for locality_id with snapshot metrics."""
    agents = await get_locality_agents(locality_id, s=s, exclude_agent=exclude_agent)
    scored = []
    for ag in agents:
        pending = await compute_agent_workload(ag['_id'], s=s)
        last_ts = await last_allocation_timestamp(ag, s=s)
        scored.append(dict(
            agent=ag['_id'],
            name=ag.get('name', ''),
            unresolvedCount=pending,
            lastAllocatedAt=last_ts,
            doc=ag,
        ))
    scored.sort(key=lambda item: (item['unresolvedCount'], item['lastAllocatedAt'], item['agent']))
    return scored


async def allocate_verification_application(
    worker_id: str,
    locality_id: str,
    s,
    *,
    method: str = 'auto',
    actor: str = 'system',
    target_agent_id: str | None = None,
    exclude_agent: str | None = None,
    reason: str = '',
):
    """
    Concurrency-safe allocation/reallocation of a worker verification request inside transaction session `s`.
    Acquires a document write-lock on `localities[locality_id]` and `users[chosen_agent]` to prevent stale reads.
    """
    stamp = now()
    # Serialize concurrent allocations in the same locality via WiredTiger document write lock
    loc = await db.localities.find_one_and_update(
        {'_id': locality_id, 'active': {'$ne': False}},
        {'$inc': {'allocationSeq': 1}},
        return_document=True,
        session=s,
    )
    require(loc, 409)

    all_candidates = await evaluate_candidates(locality_id, s=s, exclude_agent=exclude_agent if not target_agent_id else None)
    candidate_snapshot = [
        dict(agent=c['agent'], name=c['name'], unresolvedCount=c['unresolvedCount'], lastAllocatedAt=c['lastAllocatedAt'])
        for c in all_candidates
    ]

    chosen = None
    if target_agent_id:
        match = next((c for c in all_candidates if c['agent'] == target_agent_id), None)
        if not match:
            raise HTTPException(409, "This agent is not active in the worker's locality. Choose another agent.")
        chosen = match['doc']
    elif all_candidates:
        chosen = all_candidates[0]['doc']

    app_doc = await db.verification_requests.find_one(
        {'kind': 'application', 'worker': worker_id}, session=s
    )
    w_doc = await db.workers.find_one({'_id': worker_id}, session=s)
    require(w_doc, 404)

    if chosen:
        if target_agent_id:
            if app_doc and app_doc.get('agent') and app_doc.get('agent') != target_agent_id:
                decision_reason = 'Manual reassignment by administrator' + (f': {reason}' if reason else '')
            elif method == 'assisted':
                decision_reason = 'Agent-assisted registration'
            else:
                decision_reason = 'Manual allocation by administrator' + (f': {reason}' if reason else '')
        elif len(all_candidates) == 1:
            decision_reason = 'Only eligible agent in the locality'
        elif all_candidates[0]['unresolvedCount'] == 0:
            decision_reason = 'Agent has zero pending verifications'
        elif all_candidates[0]['unresolvedCount'] < all_candidates[1]['unresolvedCount']:
            decision_reason = 'Agent has the lowest pending verification count'
        else:
            decision_reason = 'Equal workload resolved using the earliest previous allocation timestamp'
        # Lock and stamp chosen agent atomically across multi-locality contention
        agent_row = await db.users.find_one_and_update(
            {'_id': chosen['_id'], 'role': 'agent', 'active': True},
            {'$set': {'lastAllocatedAt': stamp}},
            return_document=True,
            session=s,
        )
        require(agent_row, 409)
        assigned_id = agent_row['_id']
        assigned_name = agent_row.get('name', assigned_id)
        prev_agent = app_doc.get('agent') if app_doc else w_doc.get('agent')
        if app_doc:
            # Preserve existing verification progress when reallocating or recovering
            prev_status = app_doc.get('status')
            new_status = (
                'Agent Allocated'
                if prev_status in ('Submitted', 'Awaiting Agent Allocation', None)
                else prev_status
            )
            stage_label = (
                'Agent Allocated'
                if w_doc.get('verificationStage') in ('Awaiting Agent Allocation', 'Application submitted', None)
                else w_doc.get('verificationStage')
            )
        else:
            new_status = 'Agent Allocated'
            stage_label = 'Agent Allocated'

        hist_entry = dict(
            status=new_status,
            stage=stage_label,
            actor=actor,
            agent=assigned_id,
            at=stamp,
            remarks=decision_reason,
        )
        await db.workers.update_one(
            {'_id': worker_id},
            {
                '$set': {
                    'agent': assigned_id,
                    'agentName': assigned_name,
                    'allocatedAt': stamp,
                    'allocationMethod': method,
                    'allocationReason': decision_reason,
                    'verificationStage': stage_label,
                },
                '$push': {'verificationHistory': hist_entry},
            },
            session=s,
        )
        if app_doc:
            await db.verification_requests.update_one(
                {'_id': app_doc['_id']},
                {
                    '$set': {
                        'workerName': w_doc.get('name', ''),
                        'locality': locality_id,
                        'agent': assigned_id,
                        'agentName': assigned_name,
                        'status': new_status,
                        'allocatedAt': stamp,
                        'allocationMethod': method,
                        'allocationReason': decision_reason,
                        'allocationCandidates': candidate_snapshot,
                        'updatedAt': stamp,
                        'at': stamp,
                    },
                    '$push': {'history': hist_entry},
                },
                session=s,
            )
        else:
            extra_app_fields = {
                k: w_doc[k]
                for k in (
                    'city', 'preferredAreas', 'location', 'hasTypedDocs', 'documentChecklist',
                    'panMasked', 'aadhaarMasked', 'consent', 'aadhaarAlternative',
                    'addressProofType', 'altIdentityType',
                )
                if k in w_doc
            }
            if 'address' in w_doc:
                extra_app_fields['workerAddress'] = w_doc['address']
            await db.verification_requests.insert_one(
                dict(
                    _id='app:' + worker_id,
                    kind='application',
                    worker=worker_id,
                    workerName=w_doc.get('name', ''),
                    locality=locality_id,
                    agent=assigned_id,
                    agentName=assigned_name,
                    status=new_status,
                    documentStatus='Pending',
                    physicalStatus='Pending',
                    closed=False,
                    submittedAt=w_doc.get('submittedAt') or stamp,
                    allocatedAt=stamp,
                    allocationMethod=method,
                    allocationReason=decision_reason,
                    allocationCandidates=candidate_snapshot,
                    history=[hist_entry],
                    updatedAt=stamp,
                    at=stamp,
                    **extra_app_fields,
                ),
                session=s,
            )
        await db.allocation_history.insert_one(
            dict(
                _id=uid(),
                worker=worker_id,
                workerName=w_doc.get('name', ''),
                locality=locality_id,
                agent=assigned_id,
                agentName=assigned_name,
                previousAgent=prev_agent,
                method=method,
                reason=decision_reason,
                candidates=candidate_snapshot,
                actor=actor,
                at=stamp,
            ),
            session=s,
        )
        await db.audit_logs.insert_one(
            dict(
                _id=uid(),
                actor=actor,
                worker=worker_id,
                agent=assigned_id,
                previousAgent=prev_agent,
                locality=locality_id,
                action='Allocate agent' if method != 'manual' else ('Manual reassign agent' if prev_agent else 'Manual allocate agent'),
                reason=decision_reason,
                at=stamp,
            ),
            session=s,
        )
        await add_notification(s, assigned_id, 'New worker application · ' + w_doc.get('name', worker_id), worker_id)
        if method not in ('manual', 'reallocated', 'recovery'):
            await add_notification(s, 'admin', 'New worker application · ' + w_doc.get('name', worker_id), worker_id)
        if prev_agent and prev_agent != assigned_id:
            await add_notification(s, prev_agent, 'Worker application reassigned · ' + w_doc.get('name', worker_id), worker_id)
        if method in ('manual', 'reallocated', 'recovery') and app_doc:
            await add_notification(s, worker_id, 'Application assigned to agent ' + assigned_name, worker_id,
                                   title='Application assigned to an agent', body=assigned_name)
        return assigned_id

    # No eligible agent available in this locality -> preserve registration as Awaiting Agent Allocation
    no_agent_reason = 'No eligible agent available' + (f' ({reason})' if reason and method in ('reallocated', 'manual') else '')
    hist_entry = dict(
        status='Awaiting Agent Allocation',
        stage='Awaiting Agent Allocation',
        actor=actor,
        agent=None,
        at=stamp,
        remarks=no_agent_reason,
    )
    await db.workers.update_one(
        {'_id': worker_id},
        {
            '$set': {
                'agent': None,
                'agentName': '',
                'allocatedAt': None,
                'allocationMethod': 'unassigned',
                'allocationReason': no_agent_reason,
                'verificationStage': 'Awaiting Agent Allocation',
            },
            '$push': {'verificationHistory': hist_entry},
        },
        session=s,
    )
    if app_doc:
        await db.verification_requests.update_one(
            {'_id': app_doc['_id']},
            {
                '$set': {
                    'workerName': w_doc.get('name', ''),
                    'locality': locality_id,
                    'agent': None,
                    'agentName': '',
                    'status': 'Awaiting Agent Allocation',
                    'allocatedAt': None,
                    'allocationMethod': None,
                    'allocationReason': no_agent_reason,
                    'allocationCandidates': [],
                    'updatedAt': stamp,
                    'at': stamp,
                },
                '$push': {'history': hist_entry},
            },
            session=s,
        )
    else:
        extra_app_fields = {
            k: w_doc[k]
            for k in (
                'city', 'preferredAreas', 'location', 'hasTypedDocs', 'documentChecklist',
                'panMasked', 'aadhaarMasked', 'consent', 'aadhaarAlternative',
                'addressProofType', 'altIdentityType',
            )
            if k in w_doc
        }
        if 'address' in w_doc:
            extra_app_fields['workerAddress'] = w_doc['address']
        await db.verification_requests.insert_one(
            dict(
                _id='app:' + worker_id,
                kind='application',
                worker=worker_id,
                workerName=w_doc.get('name', ''),
                locality=locality_id,
                agent=None,
                agentName='',
                status='Awaiting Agent Allocation',
                documentStatus='Pending',
                physicalStatus='Pending',
                closed=False,
                submittedAt=w_doc.get('submittedAt') or stamp,
                allocatedAt=None,
                allocationMethod=None,
                allocationReason=no_agent_reason,
                allocationCandidates=[],
                history=[hist_entry],
                updatedAt=stamp,
                at=stamp,
                **extra_app_fields,
            ),
            session=s,
        )
    await db.allocation_history.insert_one(
        dict(
            _id=uid(),
            worker=worker_id,
            workerName=w_doc.get('name', ''),
            locality=locality_id,
            agent=None,
            agentName='',
            previousAgent=app_doc.get('agent') if app_doc else None,
            method='unassigned',
            reason=no_agent_reason,
            candidates=[],
            actor=actor,
            at=stamp,
        ),
        session=s,
    )
    await add_notification(s, 'admin', f'Unassigned worker application ({locality_id}) · ' + w_doc.get('name', worker_id), worker_id,
                           title='Unassigned worker application', body=f"{w_doc.get('name', '')}, {locality_id}")
    return None


async def recover_unassigned_allocations(locality_id: str | None = None, actor: str = 'system') -> int:
    """Idempotently allocate unresolved Awaiting Agent Allocation applications when eligible agents exist."""
    query = {'kind': 'application', 'agent': None, 'closed': {'$ne': True}, 'status': 'Awaiting Agent Allocation'}
    if locality_id:
        query['locality'] = locality_id
    pending_apps = await db.verification_requests.find(query).sort('submittedAt', 1).to_list()
    allocated = 0
    for app_row in pending_apps:
        lid = app_row['locality']
        if not await get_locality_agents(lid):
            continue
        async def attempt(s):
            fresh = await db.verification_requests.find_one(
                {'_id': app_row['_id'], 'agent': None, 'closed': {'$ne': True}}, session=s
            )
            if not fresh:
                return False
            assigned = await allocate_verification_application(
                fresh['worker'], lid, s, method='recovery', actor=actor,
                reason='Recovered unassigned application once eligible agent became available'
            )
            return bool(assigned)
        if await run(attempt):
            allocated += 1
    return allocated


async def reallocate_agent_applications(
    agent_id: str,
    locality_id: str | None = None,
    *,
    actor: str = 'system',
    reason: str = 'Agent unavailable',
) -> int:
    """Reallocate all unresolved applications held by `agent_id` (optionally scoped to `locality_id`)."""
    query = {'kind': 'application', 'agent': agent_id, 'closed': {'$ne': True}}
    if locality_id:
        query['locality'] = locality_id
    rows = await db.verification_requests.find(query).sort('submittedAt', 1).to_list()
    moved = 0
    for row in rows:
        async def move(s):
            fresh = await db.verification_requests.find_one(
                {'_id': row['_id'], 'agent': agent_id, 'closed': {'$ne': True}}, session=s
            )
            if not fresh:
                return False
            await allocate_verification_application(
                fresh['worker'], fresh['locality'], s,
                method='reallocated', actor=actor, exclude_agent=agent_id, reason=reason,
            )
            return True
        if await run(move):
            moved += 1
    return moved
