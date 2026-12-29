"""Regenerate the location-only index from TN Mapped Offices CSV and TN Wards rows.json.

The latter is the Step 4 output (sheet column order, no header). Preserve the
OpenStreetMap object and original point so moving or removed listings don't
inherit stale ward matches. No names, contacts or unpublished listings are used.
"""
import csv
import json
from pathlib import Path
import re
import sys

DISTRICTS = {"Tirupattur": "Tirupathur", "Tiruvarur": "Thiruvarur",
             "Pudukkottai": "Pudukottai", "Tiruvallur": "Thiruvallur"}
BODIES = {"Chennai": "Greater Chennai Corporation", "Adirampattinam": "Adiramapattinam",
          "Pattukkottai L": "Pattukkottai", "Tirupathur": "Thirupathur",
          "Tiruvannamalai": "Thiruvannamalai", "Thiruvarur": "Tiruvarur",
          "Vellore (M.Cop)": "Vellore", "Viluppuram": "Villupuram"}

def build(offices, wards):
    by_ward = {}
    for district, _, kind, body, _, _, _, number, _, _, code, _, url, *_ in wards:
        if kind != 'Village panchayat' and number and code:
            by_ward.setdefault((district, body, str(number)), []).append((str(code), url))
    points = {}
    sources = {}
    for row in offices:
        if not row['Doctor name in map label']:
            continue
        key = row['OpenStreetMap object'].removeprefix('https://www.openstreetmap.org/')
        if not re.fullmatch(r'(node|way|relation)/\d+', key) or key in points:
            raise ValueError(f'Invalid or duplicate object: {key}')
        district, body, ward = row['District'], row['City / town / village'], row['Ward']
        point = {'lat': float(row['Latitude']), 'lng': float(row['Longitude'])}
        if re.fullmatch('[1-9][0-9]{5}', row['Postal code']):
            point['pin'] = row['Postal code']
        matches = by_ward.get((DISTRICTS.get(district,district), BODIES.get(body,body), ward), [])
        boundary = row['Ward boundary source']
        if len(matches) == 1 and boundary.startswith('https://'):
            code, url = matches[0]
            for source in [boundary, url]:
                sources.setdefault(source, len(sources))
            point.update(ward=ward, code=code, boundary=sources[boundary], lgd=sources[url])
        elif ward:
            print(f'Unresolved ward for {key}, {district}, {body}, {ward}')
        if len(point) > 2:
            points[key] = point
    return {'sources':list(sources), 'points':dict(sorted(points.items()))}

if __name__ == '__main__':
    with open(sys.argv[1], encoding='utf-8-sig') as offices:
        data = build(csv.DictReader(offices), json.loads(Path(sys.argv[2]).read_text()))
    output = Path(__file__).resolve().parent.parent / 'src/features/needs/doctorGeography.json'
    output.write_text(json.dumps(data, indent=2)+'\n')
    print('Ward matches:',sum('code' in p for p in data['points'].values()))
