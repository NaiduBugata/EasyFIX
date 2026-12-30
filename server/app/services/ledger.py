from decimal import Decimal, ROUND_HALF_UP

from app.database.store import db


def paise(row):
    if 'amountPaise' in row:
        return row['amountPaise']
    return int((Decimal(str(row['amount'])) * 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))


def balance(job, payment, earnings, commission):
    gross = paise(payment)
    base = paise(earnings)
    cut = paise(commission)
    net = base + sum(item['amountPaise'] for item in job.get('adjustments', []))
    held = gross if payment['method'] == 'cash' else 0
    due = held - net
    return dict(grossPaise=gross, commissionPaise=cut, netPaise=net, workerHeldPaise=held,
                balanced=base + cut == gross and net >= 0,
                direction='Worker to platform' if due > 0 else 'Platform to worker' if due < 0 else 'No transfer',
                duePaise=abs(due))


async def enrich(result, role):
    # Project old records without writing inferred flags or balances back to MongoDB.
    jobs = result['jobs']
    query = {'_id': {'$in': [j['_id'] for j in jobs]}}
    async def index(table):
        return {x['_id']: x async for x in db[table].find(query)}
    payments = await index('payments')
    if role != 'customer':
        earnings = await index('worker_earnings')
        cuts = await index('commissions')
        settled = {x['_id']: x for x in result['settlements']}
    for job in jobs:
        key = job['_id']
        payment = payments.get(key)
        if not payment:
            job.pop('paymentStatus', None)
            continue
        job.update(paymentStatus='Paid', paymentMethod=payment['method'], paidPaise=paise(payment))
        if role == 'customer' or job['status'] != 'Completed':
            continue
        if key not in earnings or key not in cuts:
            job['settlementStatus']='Needs reconciliation'
            continue
        amounts = balance(job, payment, earnings[key], cuts[key])
        job['ledger'] = amounts
        job['legacyFinance'] = job.get('ledgerVersion') != 2
        job['settlementStatus'] = ('Reference recorded' if key in settled else 'Pending'
                                   if amounts['balanced'] else 'Needs reconciliation')
        if key in settled and 'direction' not in settled[key]:
            job['settlementStatus']='Needs reconciliation'
    if role == 'admin':
        result['revenuePaise'] = sum(paise(p) for p in payments.values())
        result['pendingSettlements'] = sum(j.get('settlementStatus') == 'Pending' for j in jobs)
