"""One place that creates, describes and categorises notifications.

Every event becomes a single document in `notifications`. The inbox, the live refresh and Web Push all read that
document, so an event is never recorded twice. `message` is the original text; `title` and `body` are its short form.
"""
import hashlib
import re
from datetime import datetime, timedelta, timezone
from app.services import scope
from app.database.store import db, now, uid

IST = timezone(timedelta(hours=5, minutes=30))
CATEGORIES = ('booking', 'verification', 'payment', 'account')  # 'offer' is operational and is always delivered
PRIVATE = ('pushDue', 'pushTries', 'pushSent', 'pushState', 'offer', 'offerClosed')

# Booking status as staff see it (English, Telugu)
STATUS = {
    'Requested': ('New booking', 'కొత్త బుకింగ్'),
    'Scheduled': ('New scheduled booking', 'కొత్త షెడ్యూల్ బుకింగ్'),
    'Searching': ('Finding a professional', 'నిపుణుడిని వెతుకుతున్నాము'),
    'Acknowledgement required': ('Waiting for a professional to accept', 'నిపుణుడి అంగీకారం కోసం వేచి ఉంది'),
    'Unassigned': ('Booking not assigned', 'బుకింగ్ కేటాయించబడలేదు'),
    'Assigned': ('Professional assigned', 'నిపుణుడు కేటాయించబడ్డారు'),
    'On the way': ('Professional on the way', 'నిపుణుడు దారిలో ఉన్నారు'),
    'Arrived': ('Professional arrived', 'నిపుణుడు చేరుకున్నారు'),
    'Inspection': ('Inspection started', 'తనిఖీ ప్రారంభమైంది'),
    'Quotation pending': ('Quotation sent', 'కొటేషన్ పంపబడింది'),
    'Quotation approved': ('Quotation approved', 'కొటేషన్ ఆమోదించబడింది'),
    'OTP verified': ('Service OTP verified', 'సర్వీస్ OTP ధృవీకరించబడింది'),
    'In progress': ('Work in progress', 'పని జరుగుతోంది'),
    'Supplement pending': ('Additional work requested', 'అదనపు పని అభ్యర్థించబడింది'),
    'Awaiting payment': ('Payment pending', 'చెల్లింపు పెండింగ్‌లో ఉంది'),
    'Cash received': ('Cash payment recorded', 'నగదు చెల్లింపు నమోదు చేయబడింది'),
    'Paid': ('Payment confirmed', 'చెల్లింపు నిర్ధారించబడింది'),
    'Completed': ('Booking completed', 'బుకింగ్ పూర్తయింది'),
    'Cancelled': ('Booking cancelled', 'బుకింగ్ రద్దు చేయబడింది'),
}
# Which status changes are worth a browser notification; every change is still kept in the inbox.
PUSH = {
    'admin': {'Requested', 'Scheduled', 'Unassigned', 'Cancelled'},
    'worker': {'Assigned', 'Quotation approved', 'Quotation rejected', 'Work resumed', 'Paid', 'Cancelled'},
}
PAYMENT_STATUS = {'Awaiting payment', 'Cash received', 'Paid'}

TITLES_TE = {
    'New job offer': 'కొత్త పని అభ్యర్థన',
    'New scheduled job offer': 'కొత్త షెడ్యూల్ పని అభ్యర్థన',
    'Job assigned to you': 'పని మీకు కేటాయించబడింది',
    'Quotation rejected': 'కొటేషన్ తిరస్కరించబడింది',
    'New review': 'కొత్త సమీక్ష',
    'Application resubmitted': 'దరఖాస్తు మళ్ళీ సమర్పించబడింది',
    'Application updated': 'దరఖాస్తు నవీకరించబడింది',
    'Worker updated application': 'కార్మికుడు దరఖాస్తును నవీకరించారు',
    'Edit correction requested': 'సవరణ అభ్యర్థించబడింది',
    'New worker application': 'కొత్త కార్మికుడి దరఖాస్తు',
    'Worker application reassigned': 'కార్మికుడి దరఖాస్తు మళ్ళీ కేటాయించబడింది',
    'Unassigned worker application': 'కేటాయించని కార్మికుడి దరఖాస్తు',
    'Application assigned to an agent': 'దరఖాస్తు ఏజెంట్‌కు కేటాయించబడింది',
    'Verification update': 'ధృవీకరణ నవీకరణ',
    'Verification decision': 'ధృవీకరణ నిర్ణయం',
    'Site visit scheduled': 'స్థల సందర్శన షెడ్యూల్ చేయబడింది',
    'Site visit cancelled': 'స్థల సందర్శన రద్దు చేయబడింది',
    'Document needs correction': 'పత్రానికి సవరణ అవసరం',
    'Physical verification completed': 'భౌతిక ధృవీకరణ పూర్తయింది',
    'New skill request': 'కొత్త నైపుణ్య అభ్యర్థన',
    'Skill request approved': 'నైపుణ్య అభ్యర్థన ఆమోదించబడింది',
    'Skill request rejected': 'నైపుణ్య అభ్యర్థన తిరస్కరించబడింది',
    'Service area request': 'సేవా ప్రాంత అభ్యర్థన',
    'Service areas updated': 'సేవా ప్రాంతాలు నవీకరించబడ్డాయి',
    'Locality assigned': 'ప్రాంతం కేటాయించబడింది',
    'Locality assignment removed': 'ప్రాంత కేటాయింపు తొలగించబడింది',
    'Coverage assigned': 'కవరేజ్ కేటాయించబడింది',
    'Refund requested': 'రీఫండ్ అభ్యర్థించబడింది',
    'Refund update': 'రీఫండ్ నవీకరణ',
    'Dispute resolved': 'వివాదం పరిష్కరించబడింది',
    'Dispute opened': 'వివాదం తెరవబడింది',
    'New dispute': 'కొత్త వివాదం',
    'Settlement recorded': 'సెటిల్‌మెంట్ నమోదు చేయబడింది',
    'Settlement adjustment recorded': 'సెటిల్‌మెంట్ సవరణ నమోదు చేయబడింది',
    'Assignment withdrawn': 'కేటాయింపు ఉపసంహరించబడింది',
    'Worker concern': 'కార్మికుడిపై ఆందోళన',
    'Upcoming service within 15 minutes': '15 నిమిషాల్లో సేవ ప్రారంభం',
    'Upcoming assigned service within 15 minutes': '15 నిమిషాల్లో మీ కేటాయించిన సేవ',
    'Arrival overdue': 'చేరుకోవడం ఆలస్యమైంది',
    **{en: te for en, te in STATUS.values()},
}
_ID = re.compile(r'\b[0-9a-f]{24}\b')


def title_of(job):
    """The booked service; older bookings only name its category."""
    return job.get('serviceName') or job['service']


def ref_no(key):
    return '#' + str(key)[-6:].upper()


def clock(ts):
    return datetime.fromtimestamp(ts, IST).strftime('%I:%M:%S %p').lstrip('0')


def split(message):
    """Short title and remaining text of a stored message, without repeating one inside the other."""
    text = _ID.sub(lambda m: ref_no(m.group()), str(message or '')).strip()
    for mark in (' · ', ': '):
        if mark in text:
            title, body = text.split(mark, 1)
            return title.strip(), body.replace(' · ', ', ').strip()
    parts = re.split(r'(?<=[.!?])\s+', text, maxsplit=1)
    return parts[0], parts[1] if len(parts) > 1 else ''


def categorise(message, kind=''):
    text = str(message or '').lower()
    if kind == 'offer' or 'service offer' in text or 'scheduled service request' == text[-25:]:
        return 'offer'
    if any(x in text for x in ('payment', 'refund', 'settlement', 'invoice', ' · paid', 'cash received')):
        return 'payment'
    if any(x in text for x in ('verif', 'application', 'skill request', 'site visit', 'document', ' · approve', ' · reject')):
        return 'verification'
    if any(x in text for x in ('locality', 'coverage', 'service area', 'review', 'worker concern', 'merit')):
        return 'account'
    return 'booking'


def build(user, message, *, te=None, title=None, title_te=None, body=None, body_te=None, category=None, job=None, ref=None,
          event=None, push=True, offer=None, **extra):
    if title is None:
        title, rest = split(message)
        body = rest if body is None else body
    if te and title_te is None:
        title_te, rest_te = split(te)
        body_te = rest_te if body_te is None else body_te
    row = dict(
        _id=hashlib.sha256(f'{user}|{event}'.encode()).hexdigest()[:24] if event else uid(),
        user=user, message=message, title=title, body=body or '', category=category or categorise(message, extra.get('kind', '')),
        at=now(), read=False, **extra)
    title_te = title_te or TITLES_TE.get(title)
    if te:
        row['te'] = te
    if title_te:
        row['titleTe'] = title_te
    if body_te:
        row['bodyTe'] = body_te
    if job:
        row['job'] = job
        ref = ref or dict(type='booking', id=job)
    if ref:
        row['ref'] = ref
    if offer:
        row['offer'] = offer
    if event:
        row['event'] = event
    if push:
        row['pushDue'] = now()
    return row


async def post(s, user, message, **kw):
    """Store one notification. With `event`, repeating the same event for the same person stores nothing new.
    Written to 'admin', it goes to the Super Admins and to the Admins of the location it belongs to."""
    if user == 'admin':
        place = await scope.location_of(s, kw.pop('area', ''), kw.get('job'), kw.get('ref'))
        for person in await scope.recipients(place, s):
            await store(s, person, message, locationId=place, **kw)
        return
    return await store(s, user, message, **kw)


async def store(s, user, message, **kw):
    row = build(user, message, **kw)
    if kw.get('event'):
        key = row.pop('_id')
        await db.notifications.update_one({'_id': key}, {'$setOnInsert': row}, upsert=True, session=s)
        return key
    await db.notifications.insert_one(row, session=s)
    return row['_id']


async def offer(s, worker, job, until, scheduled=0, message='New service offer', te=None):
    """A job offer. It names the service and locality only: the address and customer stay private until assignment."""
    key = job['_id'] + worker
    where = f"{title_of(job)}, {job['area']}"
    when = datetime.fromtimestamp(scheduled, IST).strftime('%d %b, %I:%M %p').replace(', 0', ', ') if scheduled else ''
    await post(s, worker, message, te=te, title='New scheduled job offer' if scheduled else 'New job offer',
               title_te=TITLES_TE['New scheduled job offer' if scheduled else 'New job offer'],
               body=where + (f'. {when}' if when else '') + f'. Respond by {clock(until)}.',
               body_te=where + (f'. {when}' if when else '') + f'. {clock(until)} లోపు స్పందించండి.',
               category='offer', kind='offer', offer=key, until=until, ref=dict(type='offer', id=key))


async def status(s, person, role, j, texts=None, actor='system'):
    """Status change of a booking for one person: the customer's own wording, or the short staff wording."""
    st, key = j['status'], j['_id']
    place = f"{title_of(j)}, {ref_no(key)}" if role == 'customer' else f"{title_of(j)}, {j['area']}, {ref_no(key)}"
    category = 'payment' if st in PAYMENT_STATUS else 'booking'
    if texts:
        for en, te in texts:
            await post(s, person, en, te=te, title=en.rstrip('.'), title_te=te.rstrip('.'), body=place,
                       category='payment' if 'invoice' in en else category, job=key)
        return
    en, te = STATUS.get(st, (st, None))
    push = role == 'customer' and st not in ('Searching', 'Acknowledgement required', 'Inspection', 'Quotation approved', 'OTP verified')
    if role != 'customer':
        label = st
        if role == 'worker':
            if st == 'Assigned':
                en, te = 'Job assigned to you', TITLES_TE['Job assigned to you']
            elif st == 'Inspection' and actor == j['customer']:
                label, en, te = 'Quotation rejected', 'Quotation rejected', TITLES_TE['Quotation rejected']
            elif st == 'In progress' and actor == j['customer']:
                label = 'Work resumed'
        push = label in PUSH[role]
    await post(s, person, title_of(j) + ' · ' + st, title=en, title_te=te, body=place, category=category, job=key, push=push,
               # Search rounds repeat; one search is one event.
               event=f'{key}:searching' if st == 'Searching' else None)


def present(row, open_offers=()):
    """Inbox form of a stored notification, including ones saved before titles and categories existed."""
    out = {k: v for k, v in row.items() if k not in PRIVATE}
    message = row.get('message', '')
    if not out.get('title'):
        first, _, rest = message.partition(' · ')
        if rest in STATUS:
            (out['title'], te), out['body'] = STATUS[rest], first
            out['titleTe'] = te
        else:
            out['title'], out['body'] = split(message)
            if row.get('te'):
                out['titleTe'], out['bodyTe'] = split(row['te'])
            elif out['title'] in TITLES_TE:
                out['titleTe'] = TITLES_TE[out['title']]
    out['category'] = row.get('category') or categorise(message, row.get('kind', ''))
    if not out.get('ref'):
        found = _ID.search(message)
        if row.get('job'):
            out['ref'] = dict(type='booking', id=row['job'])
        elif found and any(x in message for x in ('ispute', 'ettlement', 'overdue')):
            out['ref'] = dict(type='booking', id=found.group())
    if row.get('offer'):
        out['open'] = row['offer'] in open_offers
        out['ref'] = dict(type='offer', id=row['offer'])
    return out
