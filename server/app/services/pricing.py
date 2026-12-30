"""Prices and commission. Rules are only ever added, each with the moment it starts to apply; the newest one that has started counts.

For one service in one location the first rule found decides, in this order:
  1. the service in the location   2. its category in the location   3. the location
  4. the service everywhere        5. its category everywhere        6. the platform default
Without any rule the catalog price and the commission of the dispatch settings apply. The result is copied into each booking,
so a later change never touches bookings, earnings or settlements that already exist.
"""
import time
from decimal import Decimal, ROUND_HALF_UP

from app.database.store import db, now, uid

KINDS = ('commission', 'inspection', 'fixed', 'cancellation', 'discount')
PERCENT = ('commission', 'discount')


async def table(s=None, at=None):
    """Rules in force at a moment: {(kind, location, category, service): rule}."""
    found = {}
    async for x in db.pricing_rules.find({'from': {'$lte': at or now()}}, session=s).sort([('from', 1), ('seq', 1)]):
        found[x['kind'], x['locationId'], x['category'], x['service']] = x
    return found


def pick(rules, kind, location, item):
    for key in ((location, '', item['_id']), (location, item['category'], ''), (location, '', ''), ('', '', item['_id']), ('', item['category'], ''), ('', '', '')):
        row = rules.get((kind, *key))
        if row and row['value'] is not None:
            return row
    return None


def resolve(rules, item, location, default):
    """The price of a service in a location, the commission on it, and the ids of the rules that decided."""
    chosen = {k: pick(rules, k, location or '', item) for k in KINDS}
    price = dict(item['pricing'])
    if chosen['inspection']:
        price['inspection'] = int(chosen['inspection']['value'])
    if chosen['fixed']:
        price.update(type='fixed', base=int(chosen['fixed']['value']))
    if chosen['cancellation']:
        price['cancellation'] = int(chosen['cancellation']['value'])
    if chosen['discount'] and chosen['discount']['value']:
        price.update(listed=price['inspection'], discount=chosen['discount']['value'])
        price['inspection'] = int((Decimal(price['listed']) * (100 - Decimal(str(price['discount']))) / 100).quantize(Decimal(1), rounding=ROUND_HALF_UP))
    commission = chosen['commission']['value'] if chosen['commission'] else default
    return price, commission, {k: v['_id'] for k, v in chosen.items() if v}


async def default_commission(s=None):
    return ((await db.system_settings.find_one({'_id': 'dispatch'}, session=s)) or {}).get('commission', 10)


async def quote(item, loc, s=None):
    return resolve(await table(s), item, loc.get('lid'), await default_commission(s))


async def add(s, u, kind, value, location='', category='', service='', start=0):
    row = dict(_id=uid(), kind=kind, locationId=location, category=category, service=service, value=value,
               at=now(), by=u['_id'], byName=u.get('name', ''), seq=time.time_ns(), **{'from': max(now(), start)})
    await db.pricing_rules.insert_one(row, session=s)
    return row
