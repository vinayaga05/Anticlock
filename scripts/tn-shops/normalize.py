"""Produce attributed shop records from a complete Overpass response."""
import collections
import csv
import hashlib
import json
import pathlib
import re
import sys
import uuid
from urllib.parse import urlsplit

ROOT = pathlib.Path(__file__).resolve().parents[2]
REJECT = {'no', 'no working toilet', 'vacant', 'closed', 'disused', 'abandoned', 'demolished'}
LABELS = {'yes': 'Shop', 'clothes': 'Clothing', 'fabric': 'Fabrics', 'mobile_phone': 'Mobile phones',
          'jewelry': 'Jewellery', 'doityourself': 'DIY', 'hifi': 'Hi-fi', 'copyshop': 'Copy shop',
          'opticals': 'Optician', 'saloon': 'Salon', 'groceries': 'Grocery', 'mall;yes': 'Mall'}


def inside(ring, x, y):
    hit = False
    a = ring[-1]
    for b in ring:
        if (a[1] > y) != (b[1] > y) and x < (b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0]:
            hit = not hit
        a = b
    return hit


class Districts:
    """Same unique polygon match as the Tamil Nadu Needs import, including holes."""
    def __init__(self, features):
        self.shapes, self.codes = [], {}
        for f in features:
            geo, props = f['geometry'], f['properties']
            name = props['dtname']
            self.codes[name] = str(props.get('dist_lgd') or props['Dist_LGD'])
            for poly in geo['coordinates'] if geo['type'] == 'MultiPolygon' else [geo['coordinates']]:
                xs, ys = zip(*[p[:2] for p in poly[0]])
                self.shapes.append((min(xs), min(ys), max(xs), max(ys), poly, name))

    def find(self, x, y):
        hits = {name for left, bottom, right, top, poly, name in self.shapes
                if left <= x <= right and bottom <= y <= top and inside(poly[0], x, y)
                and not any(inside(hole, x, y) for hole in poly[1:])}
        return hits.pop() if len(hits) == 1 else None


def website(value):
    try:
        url = urlsplit(value or '')
        if (url.scheme in ('http', 'https') and url.hostname and '.' in url.hostname
                and not (url.username or url.password or url.port)
                and not re.search(r'[\s\\\x00-\x1f]', value)):
            return value
    except ValueError:
        pass
    return None


def build(src, out):
    out.mkdir(parents=True, exist_ok=True)
    manifest = json.loads((src / 'fetch-manifest.json').read_text())
    result = next(r for r in reversed(manifest) if r['file'] == 'shops.json' and r['ok'])
    raw = (src / 'shops.json').read_bytes()
    if hashlib.sha256(raw).hexdigest() != result['sha256']:
        raise ValueError('Unexpected source hash')
    response = json.loads(raw)
    if response.get('remark') or not response['elements']:
        raise ValueError('Incomplete Overpass response')
    boundary = (src / 'districts.geojson').read_bytes()
    districts = Districts(json.loads(boundary)['features'])
    records, rejected, seen = [], collections.Counter(), set()
    for obj in response['elements']:
        key = obj['type'] + '/' + str(obj['id'])
        tags = obj['tags']
        name = (tags.get('name') or tags.get('name:en') or tags.get('name:ta') or '').strip()
        kind = tags['shop'].strip().lower()
        if not name or name.lower() in ('no name', 'shop', 'unknown', 'n/a') or not any(c.isalnum() for c in name):
            rejected['missing or placeholder name'] += 1
            continue
        if not kind or kind in REJECT or any(tags.get(k) in REJECT - {'no'} | {'yes'}
                                             for k in ['disused', 'abandoned', 'demolished', 'closed']):
            rejected['inactive or invalid shop tag'] += 1
            continue
        coords = obj.get('center', obj)
        lat, lng = coords.get('lat'), coords.get('lon')
        district = districts.find(lng, lat) if lat is not None and lng is not None else None
        if not district:
            rejected['no unique district match'] += 1
            continue
        if key in seen:
            rejected['duplicate object ID'] += 1
            continue
        seen.add(key)
        address = tags.get('addr:full') or ', '.join(dict.fromkeys(tags['addr:'+k] for k in
            ['housenumber', 'housename', 'unit', 'street', 'place', 'neighbourhood', 'suburb',
             'village', 'town', 'city', 'postcode'] if tags.get('addr:'+k)))
        url = 'https://www.openstreetmap.org/' + key
        details = dict(website=website(tags.get('contact:website') or tags.get('website')),
                       phone=tags.get('contact:phone') or tags.get('phone') or tags.get('phone:mobile'),
                       email=tags.get('contact:email') or tags.get('email'),
                       openingHours=tags.get('opening_hours'), locality=tags.get('addr:suburb') or tags.get('addr:neighbourhood'),
                       ward=tags.get('addr:ward'), districtCode=districts.codes[district],
                       sourceUpdatedAt=obj.get('timestamp'), shopTag=kind, approximate=obj['type'] != 'node',
                       englishName=tags.get('name:en') if tags.get('name:en') != name else None)
        records.append(dict(sourceId=str(uuid.uuid5(uuid.NAMESPACE_URL, url)), name=name, tamilName=tags.get('name:ta'),
                            city=tags.get('addr:city') or tags.get('addr:town') or tags.get('addr:village'),
                            district=district, address=address or None, latitude=lat, longitude=lng,
                            category=LABELS.get(kind, kind.replace('_', ' ').replace(';', ' / ').capitalize()),
                            sourceUrl=url, sourceName='OpenStreetMap contributors', license='ODbL-1.0',
                            retrievedAt=result['retrievedAt'].replace('+00:00', 'Z'),
                            details={k: v for k, v in details.items() if v is not None}))
    # Resolve only identical names, coordinates and shop tags. Retain the most recent source.
    by_location, duplicates = {}, []
    for r in sorted(records, key=lambda row: row['details']['sourceUpdatedAt'], reverse=True):
        key = (r['name'].casefold(), r['latitude'], r['longitude'], r['details']['shopTag'])
        if key in by_location:
            rejected['same name, shop tag and exact point'] += 1
            duplicates.append(dict(retained=by_location[key]['sourceUrl'], skipped=r['sourceUrl']))
        else:
            by_location[key] = r
    records = list(by_location.values())
    counts = collections.Counter(r['district'] for r in records)
    summary = dict(raw=len(response['elements']), accepted=len(records), excluded=rejected, duplicates=duplicates,
                   districts=len(counts), categories=len(set(r['category'] for r in records)),
                   fields={k: sum(bool(r.get(k) or r['details'].get(k)) for r in records)
                           for k in ('address','phone','email','website','openingHours','ward','locality','tamilName','approximate')},
                   boundarySha256=hashlib.sha256(boundary).hexdigest(), source=response['osm3s'], requests=manifest)
    (out / 'records.jsonl').write_text(''.join(json.dumps(r, ensure_ascii=False, separators=(',', ':'))+'\n'
                                               for r in sorted(records, key=lambda x: x['sourceUrl'])))
    (out / 'summary.json').write_text(json.dumps(summary, indent=2)+'\n')
    (out / 'shops.query').write_bytes((src / 'shops.query').read_bytes())
    with (out / 'district-coverage.csv').open('w', newline='') as handle:
        writer = csv.writer(handle, lineterminator='\n')
        writer.writerow(['District', 'Boundary LGD', 'OSM records'])
        for name, code in sorted(districts.codes.items()):
            writer.writerow([name, code, counts[name]])
    print(json.dumps(summary))


if __name__ == '__main__':
    build(pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]))
