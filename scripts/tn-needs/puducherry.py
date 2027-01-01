"""Collect the Puducherry Needs snapshot with the same public sources as Tamil Nadu."""
import datetime
import hashlib
import json
import math
import pathlib
import re
import urllib.parse

ROOT = pathlib.Path(__file__).resolve().parents[2]
QUERY = ROOT / 'docs/data/py-needs/services.query'
BOUNDARY = 'datta07/INDIAN-SHAPEFILES/master/STATES/PUDUCHERRY/PUDUCHERRY_DISTRICTS.geojson'
SOURCES = {
    'districts.geojson': 'https://raw.githubusercontent.com/' + BOUNDARY,
    'taxonomy-live.json': 'https://api.anticlock.online/v1/catalog/categories',
    'services.json': 'https://overpass-api.de/api/interpreter',
}
REGIONS = {'Karaikal': 598, 'Mahe': 599, 'Puducherry': 600, 'Yanam': 601}


def collect(folder, fetch):
    query_hash = hashlib.sha256(QUERY.read_bytes()).hexdigest()
    if (folder / 'services.json').exists():
        saved = json.loads((folder / 'fetch-manifest.json').read_text())
        if not any(item.get('querySha256') == query_hash for item in saved):
            raise ValueError('Overpass query changed. Use a fresh download folder.')
    manifest = []
    for name, url in SOURCES.items():
        file = folder / name
        if not file.exists():
            data = None
            if name == 'services.json':
                data = urllib.parse.urlencode({'data': QUERY.read_text()}).encode()
            result = fetch(url, name, data)
            if not result['ok']:
                raise RuntimeError(result)
        raw = file.read_bytes()
        fetched = datetime.datetime.fromtimestamp(file.stat().st_mtime, datetime.timezone.utc)
        manifest.append(dict(url=url, file=name, retrievedAt=fetched.isoformat(),
                             sha256=hashlib.sha256(raw).hexdigest(), bytes=len(raw), ok=True))
    manifest[-1]['querySha256'] = query_hash
    (folder / 'fetch-manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')


def validate(folder, manifest, districts, catalog):
    for name in SOURCES:
        item = next(row for row in manifest if row['file'] == name and row['ok'])
        if hashlib.sha256((folder / name).read_bytes()).hexdigest() != item['sha256']:
            raise ValueError('Source hash mismatch: ' + name)
        if name == 'services.json' and item['querySha256'] != hashlib.sha256(QUERY.read_bytes()).hexdigest():
            raise ValueError('Overpass query changed. Use a fresh download folder.')
    if {f['properties']['dtname']: f['properties']['Dist_LGD'] for f in districts} != REGIONS:
        raise ValueError('Unexpected regional boundaries')
    live = json.loads((folder / 'taxonomy-live.json').read_text())['data']
    if {c['id']: c['treeId'] for c in live} != {k: c['treeId'] for k, c in catalog.items() if c['status'] == 'published'}:
        raise ValueError('Needs taxonomy changed. Review the category rules before publishing.')
    data = json.loads((folder / 'services.json').read_text())
    if data.get('remark') or not data.get('elements'):
        raise ValueError('Incomplete Overpass response')


def reject(tags, district):
    name = tags.get('name') or tags.get('name:en', '')
    if len(name.strip()) < 2 or not any(c.isalpha() for c in name) or name.strip().lower() in {
        'pharmacy', 'biriyani shops', 'mechanic shop', 'genral medicine', 'auto stand', 'rickshaw stand',
    }:
        return 'no identifiable provider'
    if tags.get('tourism') == 'hostel' or (tags.get('tourism') and
            (tags.get('amenity') == 'fire_station' or re.search(r'\b(quarters|dispensary)\b', name, re.I))):
        return 'uncertain public accommodation'
    if tags.get('access') in ('private', 'no') or tags.get('operational_status') == 'closed':
        return 'private or closed'
    if tags.get('addr:state', 'Puducherry').lower() not in ('puducherry', 'pondicherry'):
        return 'conflicting address'
    for key in ('addr:district', 'addr:city'):
        value = tags.get(key, '').strip().lower()
        if value in ('new mahe', 'thanjavur', 'viluppuram'):
            return 'conflicting address'
        if value == 'pondicherry':
            value = 'puducherry'
        if value in {d.lower() for d in REGIONS} and value != district.lower():
            return 'conflicting address'
    if practice(tags) and re.search(r'\b(pet|pets|veterinary|animal|vet|spa)\b|கால்நடை', name, re.I):
        return 'conflicting practice type'


def distinct(rows, rejected):
    """Hold close, equivalent listings for review. Never combine contact details."""
    groups = {}
    def quality(r):
        return (sum(bool(r[k]) for k in ['address', 'phone', 'email', 'searchArea']),
                bool(r['details'].get('website')), r['details']['sourceUpdatedAt'])
    for row in sorted(rows, key=quality, reverse=True):
        key = (row['district'], re.sub(r'\W', '', row['name'].casefold()), row['category'])
        matches = groups.setdefault(key, [])
        if any(math.hypot(row['latitude']-r['latitude'], row['longitude']-r['longitude']) < .00030
               and (not row['phone'] or not r['phone'] or row['phone'] == r['phone']) for r in matches):
            rejected['possible nearby duplicate'] += 1
        else:
            matches.append(row)
    return sorted((r for group in groups.values() for r in group), key=lambda r: r['externalKey'])


def practice(tags):
    # Only explicit human practice tags qualify. A generic healthcare centre is
    # ambiguous, and a mapped facility does not prove any doctor's registration.
    types = {tags.get('healthcare'), tags.get('amenity')}
    if 'dentist' in types:
        return 'Dentist', 'health.doctors.dentist'
    if 'hospital' in types:
        return 'Hospital', 'health.hospitals'
    if 'clinic' in types:
        return 'Clinic', 'health.clinic'
    if types.intersection({'doctor', 'doctors'}):
        return 'Doctor', 'health.doctors'


def associations(tags):
    ids = []
    medical = practice(tags)
    if medical:
        ids.extend(['health.doctors', medical[1]])
        specials = {s.strip() for s in tags.get('healthcare:speciality', '').split(';')}
        if 'paediatrics' in specials:
            ids.append('health.doctors.pediatrician')
        if 'dermatology' in specials:
            ids.append('health.doctors.dermatologist')
    if tags.get('healthcare') == 'pharmacy':
        ids.append('health.pharmacy')
    if tags.get('shop') in ('chocolate', 'pastry'):
        ids.append('rooms.cake_sweet_stall')
    if tags.get('shop') in ('motorcycle', 'motorcycle_repair'):
        ids.append('home.automotive')
    return ids


def enrich(row, tags):
    row['externalKey'] = row['externalKey'].replace('tn-needs-', 'py-needs-')
    row['locationEvidence'] = row['locationEvidence'].split(' Boundary')[0] + (
        ' Puducherry region boundaries (2011 Census). Area from OSM address tags only. '
        'No ward, registration or current availability inferred.')
    row['searchArea'] = next((tags[k].strip() for k in
        ('addr:suburb', 'addr:neighbourhood', 'addr:village', 'addr:place', 'addr:street')
        if tags.get(k, '').strip() and len(tags[k]) <= 100), None)
    if (row['localBody'] or '').lower() in ('pondicherry', 'pondichery', 'puducherry'):
        row['localBody'] = 'Puducherry'
    medical = practice(tags)
    if medical:
        row.update(kind='practice', category='Doctors', subcategory=medical[0])
        if 'health.doctors.pediatrician' in row['serviceCategoryIds']:
            row['subcategory'] = 'Paediatrics'
        elif 'health.doctors.dermatologist' in row['serviceCategoryIds']:
            row['subcategory'] = 'Dermatology'


if __name__ == '__main__':
    from fetch import OUT, fetch
    collect(OUT, fetch)
