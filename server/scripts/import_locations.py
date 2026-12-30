"""Import or update the Andhra Pradesh and Telangana location directory.

    python scripts/import_locations.py [--folder DIR] [--dry]

Downloads what is missing in --folder (default: the system's temporary folder), builds every place and
writes only what is new or changed. It can be repeated at any time: ids come from the sources, so nothing
is duplicated, service locations keep their ids and status, and places that left the sources are marked
as retired, never deleted. Changes that touch a service location are listed for the Admin to review.

Sources
  Local Government Directory (Ministry of Panchayati Raj): districts, mandals, villages, towns, wards, PIN codes
  India Post, data.gov.in (GODL-India): post offices and PIN code boundaries
  OpenStreetMap (ODbL), Geofabrik extract: suburbs, colonies, hamlets, Telugu names, coordinates, mandal boundaries
"""
import argparse
import csv
import hashlib
import json
import re
import sys
import tempfile
import time
import urllib.request
from collections import Counter, defaultdict
from difflib import SequenceMatcher
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app.services.places import KINDS, STATES, plain, sound, words  # noqa: E402

LGD = 'https://api.github.com/repos/ramSeraph/opendata/releases/tags/lgd-parquet-latest'
TABLES = ('districts', 'subdistricts', 'villages', 'pincode_villages', 'pincode_urban', 'urban_local_bodies',
          'statewise_ulbs_coverage', 'urban_local_body_wards')
FILES = {
    'pincode.csv': 'https://raw.githubusercontent.com/dropdevrahul/pincodes-india/main/pincode.csv',
    'pinpoly.parquet': 'https://github.com/ramSeraph/indian_admin_boundaries/releases/download/postal/Datagov_Pincode_Boundaries.parquet',
    'south.osm.pbf': 'https://download.geofabrik.de/asia/india/southern-zone-latest.osm.pbf',
}
PLACES = {'city': 'Town', 'town': 'Town', 'suburb': 'Suburb', 'quarter': 'Neighbourhood', 'neighbourhood': 'Neighbourhood',
          'locality': 'Locality', 'village': 'Village', 'hamlet': 'Hamlet', 'isolated_dwelling': 'Hamlet'}
# PIN codes of the two states start with 50 (Telangana) to 53; a few published rows carry placeholders such as 999999.
PIN = r'5[0-3]\d{4}'
BODIES = {'4': 'Municipal Corporation', '5': 'Municipality', '7': 'Nagar Panchayat'}
TELUGU = re.compile('[\u0c00-\u0c7f]')
started = time.time()


def say(*a):
    print(f'[{time.time() - started:4.0f}s]', *a, flush=True)


def fetch(url, path):
    if path.exists():
        return
    say('downloading', path.name)
    part = path.with_suffix(path.suffix + '.part')
    with urllib.request.urlopen(url, timeout=120) as src, part.open('wb') as out:
        size = int(src.headers.get('Content-Length') or 0)
        while chunk := src.read(1 << 20):
            out.write(chunk)
    if size and part.stat().st_size != size:
        part.unlink()
        raise SystemExit(f'{path.name} was not downloaded completely. Run the import again.')
    part.replace(path)


def download(folder):
    dates = {}
    marker = folder / 'lgd.json'
    if not marker.exists():
        with urllib.request.urlopen(LGD, timeout=60) as r:
            found = {}
            for a in json.load(r)['assets']:
                name, date, *_ = a['name'].split('.')
                if name in TABLES and a['name'].endswith('.parquet'):
                    found[name] = [date, a['browser_download_url']]
        marker.write_text(json.dumps(found))
    for name, (date, url) in json.loads(marker.read_text()).items():
        dates[name] = date
        fetch(url, folder / f'{name}.parquet')
    for name, url in FILES.items():
        fetch(url, folder / name)
    small = folder / 'small.osm.pbf'
    if not small.exists():
        import osmium
        say('extracting places and boundaries from OpenStreetMap')
        part = folder / 'part.osm.pbf'
        with osmium.BackReferenceWriter(str(part), ref_src=str(folder / 'south.osm.pbf'), overwrite=True) as w:
            for o in osmium.FileProcessor(str(folder / 'south.osm.pbf')).with_filter(osmium.filter.KeyFilter('place', 'boundary')):
                if 'place' in o.tags or (not o.is_node() and o.tags.get('boundary') == 'administrative'):
                    w.add(o)
        part.replace(small)
    return dates


def title(name):
    name = ' '.join((name or '').replace('/', '-').split())
    return 'NTR' if name.upper() == 'NTR' else name.title() if name.isupper() else name


def ward_name(town, number, name):
    """The government lists wards as "Ongole (M) - Ward No.20", "Madhira Ward-Seven" or just a number."""
    found = re.search(r'\bward\b[\s.:-]*(?:no\b)?[\s.:-]*(\w+)?', name, flags=re.I)
    label = (found and found[1]) or number
    return f'{town} Ward {label}' if label else f'{town} {name}'.strip()


def build(folder):
    """Return (places, boundaries, post offices, counts, notes) made from the source files."""
    import osmium
    import pyarrow.parquet as pq
    import shapely
    import shapely.wkb as wkb

    def table(name):
        return [x for x in pq.read_table(folder / f'{name}.parquet').to_pylist() if x.get('state_code') in STATES or x.get('state_name') in STATES.values()]

    districts = {x['district_code']: dict(name=title(x['district_name']), state=x['state_code']) for x in table('districts')}
    mandals = {x['subdistrict_code']: dict(name=title(re.sub(r'\s+H/O.*$', '', x['subdistrict_name'], flags=re.I)), district=x['district_code'], state=x['state_code']) for x in table('subdistricts')}
    say(len(districts), 'districts,', len(mandals), 'mandals')

    # ---- India Post: offices and PIN boundaries
    offices, pin_state = {}, {}
    for x in csv.DictReader((folder / 'pincode.csv').open(encoding='utf-8', errors='replace')):
        state = {'ANDHRA PRADESH': '28', 'TELANGANA': '36'}.get(x['StateName'])
        if not state or not re.fullmatch(PIN, x['Pincode']):
            continue
        name = title(re.sub(r'\s*\b(B\.?O|S\.?O|H\.?O|G\.?P\.?O|P\.?O)\.?\s*$', '', x['OfficeName'].strip(), flags=re.I))
        if len(name) < 2:
            continue
        kind = {'BO': 'Branch office', 'HO': 'Head office'}.get(x['OfficeType'], 'Sub office')
        row = dict(_id=f"{x['Pincode']}:{plain(name).replace(' ', '-')}", pin=x['Pincode'], name=name, type=kind,
                   delivery=x['Delivery'] == 'Delivery', postalDistrict=title(x['District']), stateCode=state)
        try:
            row['point'] = (float(x['Longitude']), float(x['Latitude']))
        except ValueError:
            pass
        pin_state.setdefault(x['Pincode'], state)
        if row['delivery'] or row['_id'] not in offices:
            offices[row['_id']] = row
    pin_shapes = defaultdict(list)
    for x in pq.read_table(folder / 'pinpoly.parquet', columns=['Pincode', 'Circle', 'geometry']).to_pylist():
        if (x['Circle'] or '').strip() in STATES.values() and re.fullmatch(PIN, str(x['Pincode'] or '')):
            pin_shapes[x['Pincode']].append(shapely.make_valid(wkb.loads(x['geometry'])))
    pin_shapes = {k: shapely.union_all(v) for k, v in pin_shapes.items()}
    pins = set(pin_shapes) | {o['pin'] for o in offices.values()}
    say(len(offices), 'post offices,', len(pins), 'PIN codes,', len(pin_shapes), 'with a boundary')

    # ---- OpenStreetMap: district and mandal boundaries, places
    factory = osmium.geom.WKBFactory()
    area_of = {'5': [], '6': []}
    nodes = []
    land = shapely.union_all(list(pin_shapes.values())).buffer(.02).simplify(.005)
    shapely.prepare(land)
    for o in osmium.FileProcessor(str(folder / 'small.osm.pbf')).with_areas().with_filter(osmium.filter.KeyFilter('place', 'boundary')):
        tags = {t.k: t.v for t in o.tags}
        level = tags.get('admin_level')
        if o.is_area() and tags.get('boundary') == 'administrative' and level in area_of:
            try:
                shape = shapely.make_valid(wkb.loads(factory.create_multipolygon(o), hex=True))
            except RuntimeError:
                continue
            if land.contains(shape.representative_point()):
                area_of[level].append((tags, shape))
        elif tags.get('place') in PLACES:
            if o.is_node():
                point = shapely.Point(o.location.lon, o.location.lat)
                ref = f'n{o.id}'
            elif o.is_area():
                try:
                    point = wkb.loads(factory.create_multipolygon(o), hex=True).representative_point()
                except RuntimeError:
                    continue
                ref = ('w' if o.from_way() else 'r') + str(o.orig_id())
            else:
                continue
            name = tags.get('name:en') or tags.get('name') or ''
            if TELUGU.search(name) or not re.search('[A-Za-z]{2}', name) or len(name) > 80:
                continue
            if not land.contains(point):
                continue
            nodes.append(dict(ref=ref, name=title(re.sub(r'\s*\(.*?\)\s*$', '', name) or name), full=name, te=tags.get('name:te') or (tags['name'] if TELUGU.search(tags.get('name', '')) else ''),
                              alt=[x.strip() for k in ('alt_name', 'old_name', 'official_name', 'name') for x in tags.get(k, '').split(';') if x.strip()],
                              place=tags['place'], point=point, tag_pin=re.sub(r'\D', '', tags.get('postal_code', ''))))
    say(len(area_of['5']), 'district and', len(area_of['6']), 'mandal outlines,', len(nodes), 'places from OpenStreetMap')

    def best(name, options):
        s = sound(name)
        scored = sorted(((SequenceMatcher(None, s, sound(n)).ratio(), c) for c, n in options), reverse=True)
        return scored[0] if scored else (0, None)

    district_shape = {}
    for tags, shape in area_of['5']:
        code = tags.get('ref:LGD:district') or tags.get('ref:LGD')
        if code not in districts:
            score, code = best(tags.get('name:en') or tags.get('name', ''), [(c, d['name']) for c, d in districts.items()])
            if score < .8:
                continue
        district_shape[code] = shape
    d_codes, d_shapes = list(district_shape), list(district_shape.values())
    d_tree = shapely.STRtree(d_shapes)

    def at(tree, codes, point):
        hit = tree.query(point, predicate='intersects')
        return codes[hit[0]] if len(hit) else None

    mandal_shape, unmatched_mandals = {}, []
    for tags, shape in area_of['6']:
        code = next((tags[k] for k in ('ref:LGD:subdistrict', 'ref:LGD:sub_district', 'ref:LGD:mandal', 'ref:LGD') if tags.get(k) in mandals), None)
        if not code:
            d = at(d_tree, d_codes, shape.representative_point())
            score, code = best(tags.get('name:en') or tags.get('name', ''), [(c, m['name']) for c, m in mandals.items() if m['district'] == d])
            if score < .8 or code in mandal_shape:
                unmatched_mandals.append(tags.get('name'))
                continue
        mandal_shape[code] = shape
    m_codes, m_shapes = list(mandal_shape), list(mandal_shape.values())
    m_tree = shapely.STRtree(m_shapes)
    p_codes, p_shapes = list(pin_shapes), list(pin_shapes.values())
    p_tree = shapely.STRtree(p_shapes)
    say(len(district_shape), 'districts and', len(mandal_shape), 'mandals have an outline')

    # ---- Local Government Directory: villages, towns, wards
    places = {}

    def add(key, kind, name, state, district, mandal=None, **extra):
        doc = dict(_id=key, type=kind, name=name, te='', alt=[], pins=[], stateCode=state, districtCode=district, mandalCode=mandal,
                   municipality=None, municipalityCode=None, location=None, sources=[], **extra)
        places[key] = doc
        return doc

    village_pin = {x['village_code']: x['pincode'] for x in table('pincode_villages') if re.fullmatch(PIN, x['pincode'] or '')}
    for x in table('villages'):
        name = title(x['village_name'])
        base = re.sub(r'\s*\((?:ct|r|part|p)\)\s*$', '', name, flags=re.I) or name
        doc = add('lgd-v-' + x['village_code'], 'Village', base, x['state_code'], x['district_code'], x['subdistrict_code'] if x['subdistrict_code'] in mandals else None)
        if x['village_status'] != 'Inhabitant':
            doc['uninhabited'] = True
        if TELUGU.search(x['village_name_local'] or ''):
            doc['te'] = ' '.join(x['village_name_local'].split())
        inner = re.search(r'\(([^)]{4,})\)', name)
        if inner:
            doc['alt'] += [inner[1], re.sub(r'\s*\(.*?\)\s*', ' ', name).strip()]
        if x['village_code'] in village_pin:
            doc['pins'].append(village_pin[x['village_code']])
        doc['sources'].append(['lgd', x['village_code']])
    town_pins = defaultdict(set)
    for x in table('pincode_urban'):
        if re.fullmatch(PIN, x['pincode'] or ''):
            town_pins[x['local_body_code']].add(x['pincode'])
    cover = defaultdict(lambda: dict(district=Counter(), mandals=set(), villages=set()))
    for x in table('statewise_ulbs_coverage'):
        c = cover[x['local_body_code']]
        if x['district_code'] in districts:
            c['district'][x['district_code']] += 1
        if x['subdistrict_code'] in mandals:
            c['mandals'].add(x['subdistrict_code'])
        if x['village_code'] != '0':
            c['villages'].add(x['village_code'])
    towns, notes = {}, Counter()
    for x in table('urban_local_bodies'):
        code = x['local_body_code']
        c = cover[code]
        if not c['district']:
            notes['Towns without a district in the government directory'] += 1
            continue
        doc = add('lgd-t-' + code, BODIES.get(x['local_body_type_code'], 'Municipality'), title(x['local_body_name']), x['state_code'],
                  c['district'].most_common(1)[0][0], next(iter(c['mandals'])) if len(c['mandals']) == 1 else None)
        if TELUGU.search(x['local_body_name_local'] or ''):
            doc['te'] = x['local_body_name_local'].strip()
        doc['pins'] = sorted(town_pins[code])
        doc['sources'].append(['lgd', code])
        towns[code] = doc
        for v in c['villages']:
            if 'lgd-v-' + v in places:
                places['lgd-v-' + v].update(municipality=doc['name'], municipalityCode=code)
    for x in table('urban_local_body_wards'):
        town = towns.get(x['local_body_code'])
        if not town:
            continue
        name = ward_name(town['name'], (x['ward_number'] or '').strip(), ' '.join((x['ward_name'] or '').split()))
        doc = add('lgd-w-' + x['ward_code'], 'Ward', name, town['stateCode'], town['districtCode'], town['mandalCode'])
        doc.update(municipality=town['name'], municipalityCode=x['local_body_code'], pins=town['pins'][:] if len(town['pins']) == 1 else [])
        doc['sources'].append(['lgd', x['ward_code']])
    say(len(places), 'places from the Local Government Directory')

    # ---- Match OpenStreetMap places to them, or add them
    in_mandal, in_district = defaultdict(list), defaultdict(list)
    for doc in list(places.values()):
        if doc['type'] == 'Village':
            for s in {sound(n) for n in [doc['name'], *doc['alt']]}:
                in_mandal[doc['mandalCode'], s].append(doc)
                in_district[doc['districtCode'], s].append(doc)
    town_names = defaultdict(list)
    for t in towns.values():
        town_names[t['districtCode'], sound(re.sub(r'\b(municipal corporation|municipality|greater)\b', '', t['name'], flags=re.I))].append(t)
    by_mandal = defaultdict(list)
    for doc in places.values():
        if doc['type'] == 'Village':
            by_mandal[doc['mandalCode']].append(doc)
    town_by_pin = defaultdict(set)
    for t in towns.values():
        for p in t['pins']:
            town_by_pin[p].add(t['_id'][6:])

    def enrich(doc, o):
        doc['location'] = [round(o['point'].x, 6), round(o['point'].y, 6)]
        doc['te'] = doc['te'] or o['te']
        doc['alt'] += [o['name'], *o['alt']]
        doc['pins'] += o['pins']
        doc['sources'].append(['osm', o['ref']])

    order = {'city': 0, 'town': 1, 'village': 2, 'suburb': 3}
    seen_near = defaultdict(list)
    for o in sorted(nodes, key=lambda o: (order.get(o['place'], 4), o['ref'])):
        m = at(m_tree, m_codes, o['point'])
        d = mandals[m]['district'] if m else at(d_tree, d_codes, o['point'])
        if not d:
            continue
        pin = at(p_tree, p_codes, o['point'])
        o['pins'] = [p for p in dict.fromkeys([pin, o['tag_pin']]) if p in pins]
        s = sound(o['name'])
        if not s:
            continue
        if o['place'] in ('city', 'town'):
            hit = [t for t in town_names[d, s] if not t['location']]
            if hit:
                enrich(hit[0], dict(o, pins=[]))
                continue
        found = None
        if o['place'] in ('village', 'hamlet', 'town', 'suburb', 'neighbourhood'):
            same = [x for x in in_mandal[m, s] if m and not x['location']]
            near = same or [x for x in in_district[d, s] if not x['location'] and set(x['pins']) & set(o['pins'])]
            if near:
                found = next((x for x in near if set(x['pins']) & set(o['pins'])), near[0] if len(near) == 1 or same else None)
            elif o['place'] == 'village' and m and len(s) > 4:
                close = [(SequenceMatcher(None, s, sound(x['name'])).ratio(), x['_id'], x) for x in by_mandal[m] if not x['location'] and set(x['pins']) & set(o['pins'])]
                if close and max(close)[0] >= .87:
                    found = max(close)[2]
        if found:
            enrich(found, o)
            seen_near[m, s].append((o['point'], found))
            continue
        # The same place drawn twice in OpenStreetMap, or already matched, within about two kilometres.
        twin = next((x for p, x in seen_near[m, s] if p.distance(o['point']) < .02), None)
        if twin:
            twin['alt'] += [o['name'], *o['alt']]
            twin['te'] = twin['te'] or o['te']
            continue
        doc = add('osm-' + o['ref'], PLACES[o['place']], title(o['name']), districts[d]['state'], d, m)
        enrich(doc, o)
        body = set.intersection(*(town_by_pin[p] for p in o['pins'])) if o['pins'] else set()
        body = {b for b in body if not m or m in cover[b]['mandals']}
        if o['place'] not in ('village', 'hamlet', 'isolated_dwelling') and len(body) == 1:
            code = body.pop()
            doc.update(municipality=towns[code]['name'], municipalityCode=code)
        seen_near[m, s].append((o['point'], doc))
    for t in towns.values():
        if t['location'] and not t['mandalCode']:
            t['mandalCode'] = at(m_tree, m_codes, shapely.Point(t['location']))
    say(len(places), 'places after OpenStreetMap')

    # ---- Post offices: link to places of the same name, add the ones no other source knows
    known, pin_mandals = defaultdict(list), defaultdict(Counter)
    for doc in places.values():
        for p in doc['pins']:
            if doc['mandalCode'] and doc['type'] != 'Ward':
                pin_mandals[p][doc['mandalCode']] += 1
            for s in {sound(n) for n in [doc['name'], *doc['alt']]}:
                known[p, s].append(doc)
    for o in offices.values():
        point = shapely.Point(o.pop('point')) if 'point' in o else None
        shape = pin_shapes.get(o['pin'])
        # Many published office coordinates are wrong; only those inside their own PIN boundary are kept.
        if point is not None and shape is not None and shape.contains(point):
            o['location'] = [round(point.x, 6), round(point.y, 6)]
        hits = [x for x in known[o['pin'], sound(o['name'])] if x['type'] != 'Ward']
        if not hits:
            m = at(m_tree, m_codes, shapely.Point(o['location'])) if o.get('location') else None
            same = [x for x in in_mandal[m, sound(o['name'])]] if m else []
            if not m and len(pin_mandals[o['pin']]) == 1:
                m = next(iter(pin_mandals[o['pin']]))
                same = in_mandal[m, sound(o['name'])]
            if len(same) == 1:
                same[0]['pins'].append(o['pin'])
                hits = same
            elif o['delivery']:
                d = mandals[m]['district'] if m else None
                if not d and pin_mandals[o['pin']]:
                    options = {mandals[c]['district'] for c in pin_mandals[o['pin']]}
                    d = options.pop() if len(options) == 1 else None
                if not d and shape is not None:
                    d = at(d_tree, d_codes, shape.representative_point())
                if not d:
                    notes['Post offices whose current district could not be confirmed'] += 1
                    continue
                doc = add(f"post-{o['_id'].replace(':', '-')}", 'Post office area', o['name'], districts[d]['state'], d, m)
                doc.update(pins=[o['pin']], location=o.get('location'))
                doc['sources'].append(['post', o['_id']])
                hits = [doc]
        if hits:
            o['places'] = sorted({x['_id'] for x in hits})
            for x in hits:
                x.setdefault('offices', []).append(o['name'])

    # ---- Final fields
    kind_rank = {k: i for i, k in enumerate(KINDS)}
    twins = Counter((d['districtCode'], sound(d['name'])) for d in places.values() if d['type'] != 'Ward')
    result = []
    for doc in places.values():
        m, d = mandals.get(doc['mandalCode'] or ''), districts[doc['districtCode']]
        names = {plain(doc['name'])}
        alt = []
        for n in doc['alt']:
            if n and plain(n) not in names:
                names.add(plain(n))
                alt.append(n)
        pin_list = sorted(set(doc['pins']))
        bad = [p for p in pin_list if p not in pins]
        out = dict(_id=doc['_id'], type=doc['type'], rank=kind_rank[doc['type']], name=doc['name'], order=re.sub(r'\d+', lambda n: n[0].zfill(4), plain(doc['name'])), te=doc['te'], alt=alt[:8],
                   stateCode=doc['stateCode'], state=STATES[doc['stateCode']], districtCode=doc['districtCode'], district=d['name'],
                   mandalCode=doc['mandalCode'], mandal=m['name'] if m else '', municipalityCode=doc['municipalityCode'], municipality=doc['municipality'] or '',
                   pins=pin_list, offices=sorted(set(doc.get('offices', []))), sources=sorted(doc['sources']),
                   keys=words(doc['name'], *alt, doc['te']), sounds=sorted({sound(n) for n in [doc['name'], *alt]} - {''}),
                   officeKeys=sorted({k for n in doc.get('offices', []) for k in words(n)}),
                   areaKeys=[plain(x) for x in (m['name'] if m else '', doc['municipality'] or '') if x])
        if doc['location']:
            out['location'] = dict(type='Point', coordinates=doc['location'])
        if doc.get('uninhabited'):
            out['uninhabited'] = True
        if twins[doc['districtCode'], sound(doc['name'])] > 1:
            out['repeated'] = True
        if bad:
            out['check'] = 'PIN code not in the India Post directory: ' + ', '.join(bad)
        result.append(out)

    shapes = []
    def outline(key, kind, code, name, shape):
        shape = shapely.set_precision(shape.simplify(.0006), .00001)
        if shape.geom_type == 'GeometryCollection':
            shape = shapely.union_all([g for g in shape.geoms if 'Polygon' in g.geom_type])
        if shape.is_empty or 'Polygon' not in shape.geom_type:
            return
        geo = json.loads(shapely.to_geojson(shape))
        shapes.append(dict(_id=key, kind=kind, code=code, name=name, bbox=[round(v, 5) for v in shape.bounds], shape=dict(type=geo['type'], coordinates=geo['coordinates']),
                           source='India Post' if kind == 'pin' else 'OpenStreetMap'))
    for c, g in district_shape.items():
        outline('district:' + c, 'district', c, districts[c]['name'], g)
    for c, g in mandal_shape.items():
        outline('mandal:' + c, 'mandal', c, mandals[c]['name'], g)
    for c, g in pin_shapes.items():
        outline('pin:' + c, 'pin', c, c, g)
    posts = [dict(o, keys=words(o['name']), **({'location': dict(type='Point', coordinates=o['location'])} if o.get('location') else {})) for o in offices.values()]
    # Mandals that contain no listed place still belong in the filters.
    divisions = [dict(_id='district:' + c, kind='district', code=c, name=x['name'], stateCode=x['state'], state=STATES[x['state']]) for c, x in districts.items()]
    divisions += [dict(_id='mandal:' + c, kind='mandal', code=c, name=x['name'], districtCode=x['district'], district=districts[x['district']]['name'],
                       stateCode=x['state'], state=STATES[x['state']]) for c, x in mandals.items() if x['district'] in districts]
    counts = dict(places=len(result), types=dict(Counter(x['type'] for x in result)), states=dict(Counter(x['state'] for x in result)),
                  districts=len(districts), mandals=len(mandals), postOffices=len(posts), pins=len(pins),
                  withPin=sum(bool(x['pins']) for x in result), withLocation=sum('location' in x for x in result), withTelugu=sum(bool(x['te']) for x in result),
                  mandalOutlines=len(mandal_shape), pinOutlines=len(pin_shapes), mandalsWithoutOutline=len(mandals) - len(mandal_shape),
                  districtsWithoutSuburbs=len(set(districts) - {x['districtCode'] for x in result if x['type'] in ('Suburb', 'Neighbourhood', 'Locality')}))
    return result, shapes, posts, divisions, counts, dict(notes)


def digest(doc):
    return hashlib.sha1(json.dumps(doc, sort_keys=True, ensure_ascii=False).encode()).hexdigest()


def kept(row, old):
    """What EasyFIX itself records about a district."""
    if row.get('kind') != 'district':
        return {}
    # A new district is only in the master list until a Super Admin adds it.
    return dict({k: old[k] for k in ('te', 'enabled', 'active', 'added') if k in old} if old else {'added': False}, key=plain(row['name']), parent=row['stateCode'])


def store(db, name, rows, stamp):
    """Write new and changed rows only. Rows that are gone are marked as retired."""
    from pymongo import ReplaceOne, UpdateMany
    # States, and what a Super Admin added or changed, are not part of the source and are kept.
    own = {'custom': {'$ne': True}, 'kind': {'$ne': 'state'}} if name == 'location_divisions' else {}
    have = {x['_id']: x for x in db[name].find(own, {'digest': 1, 'retired': 1, 'te': 1, 'parent': 1, 'enabled': 1, 'active': 1, 'added': 1} if own else {'digest': 1, 'retired': 1})}
    todo, new = [], 0
    for row in rows:
        h = digest(row)
        old = have.pop(row['_id'], None)
        if old and old.get('digest') == h and not old.get('retired'):
            continue
        new += old is None
        todo.append(ReplaceOne({'_id': row['_id']}, dict(row, digest=h, updatedAt=stamp, **kept(row, old)), upsert=True))
    gone = [k for k, x in have.items() if not x.get('retired')]
    changed = len(todo) - new
    for i in range(0, len(todo), 1000):
        db[name].bulk_write(todo[i:i + 1000], ordered=False)
    if gone:
        db[name].bulk_write([UpdateMany({'_id': {'$in': gone[i:i + 1000]}}, {'$set': {'retired': True, 'updatedAt': stamp}}) for i in range(0, len(gone), 1000)])
    return dict(added=new, changed=changed, retired=len(gone))


GEO = ('stateCode', 'state', 'districtCode', 'district', 'mandalCode', 'mandal', 'municipalityCode', 'municipality', 'pins', 'type', 'te')


def follow(db, stamp):
    """Bring linked service locations up to date without touching their id, status or assignments, and list what needs a person."""
    def review(loc, kind, text, **extra):
        key = f"{loc['_id']}:{kind}"
        if not db.location_reviews.find_one({'_id': key, 'text': text}):
            db.location_reviews.replace_one({'_id': key}, dict(_id=key, locality=loc['_id'], kind=kind, text=text, status='Open', at=stamp, **extra), upsert=True)
    linked = 0
    for loc in db.localities.find():
        if not loc.get('master'):
            city = plain(loc.get('city', ''))

            def now_in(x):
                return {plain(x['district']), plain(x['municipality']), plain(x['mandal'])}

            def around(x):
                """The older district and the towns that share its PIN codes."""
                names = {plain(n) for n in db.post_offices.distinct('postalDistrict', {'pin': {'$in': x['pins']}})}
                return names | {plain(n) for n in db.location_directory.distinct('name', {'pins': {'$in': x['pins']}, 'type': {'$in': list(BODIES.values())}})}
            alike = list(db.location_directory.find({'sounds': sound(loc['_id']), 'retired': {'$ne': True}, 'type': {'$ne': 'Ward'}}))
            hits = [x for x in alike if city in now_in(x)] or [x for x in alike if city in around(x)]
            top = [x for x in hits if x['rank'] == min(h['rank'] for h in hits)]
            if len(top) == 1 and not db.localities.find_one({'master': top[0]['_id']}):
                loc['master'] = top[0]['_id']
            else:
                review(loc, 'unlinked', f"{loc['_id']} ({loc.get('city', '')}) could not be matched to one place in the location directory.")
                continue
        place = db.location_directory.find_one({'_id': loc['master']})
        if not place or place.get('retired'):
            review(loc, 'gone', f"{loc['_id']} is no longer listed by its source. The service location was left as it is.")
            continue
        fields = {k: place[k] for k in GEO if loc.get(k) != place[k]}
        if place.get('location') and not loc.get('location'):
            fields['location'] = place['location']
        moved = [k for k in ('district', 'mandal') if k in fields and loc.get(k)]
        if moved:
            review(loc, 'moved', ' '.join(f"{k.title()} changed from {loc[k]} to {place[k]}." for k in moved))
        db.localities.update_one({'_id': loc['_id']}, {'$set': dict(fields, master=loc['master'])})
        db.location_reviews.update_one({'_id': f"{loc['_id']}:unlinked", 'status': 'Open'}, {'$set': {'status': 'Resolved', 'resolvedAt': stamp}})
        linked += 1
    return linked


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('--folder', default=str(Path(tempfile.gettempdir()) / 'easyfix-locations'))
    ap.add_argument('--dry', action='store_true', help='build and count, write nothing')
    a = ap.parse_args()
    folder = Path(a.folder)
    folder.mkdir(parents=True, exist_ok=True)
    dates = download(folder)
    places, shapes, posts, divisions, counts, notes = build(folder)
    say(json.dumps(counts, ensure_ascii=False), notes)
    if a.dry:
        return
    if len(places) < 30000 or counts['districts'] < 55:
        raise SystemExit('The sources look incomplete. Nothing was changed.')
    from pymongo import MongoClient
    from app.database.store import name, now, uri
    db = MongoClient(uri)[name]
    stamp = now()
    result = {t: store(db, t, rows, stamp) for t, rows in
              (('location_directory', places), ('location_boundaries', shapes), ('post_offices', posts), ('location_divisions', divisions))}
    linked = follow(db, stamp)
    db.location_imports.insert_one(dict(_id=str(stamp), at=stamp, counts=counts, notes=notes, result=result, linked=linked, sources=[
        dict(name='Local Government Directory', date=dates.get('villages', ''), licence='Government open data'),
        dict(name='India Post offices and PIN boundaries (data.gov.in)', date=time.strftime('%Y-%m-%d', time.gmtime((folder / 'pincode.csv').stat().st_mtime)), licence='GODL-India'),
        dict(name='OpenStreetMap contributors', date=time.strftime('%Y-%m-%d', time.gmtime((folder / 'south.osm.pbf').stat().st_mtime)), licence='ODbL')]))
    say('stored', json.dumps(result), linked, 'service locations linked')


if __name__ == '__main__':
    main()
