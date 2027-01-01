"""Check the real snapshot in the isolated apps/api/scripts/needs-directory-qa.ts server."""
import json
import pathlib
import urllib.parse
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parents[2]
SNAPSHOT = ROOT / 'apps/admin/public/directory-data/py-needs/records.jsonl'
COVERAGE = ROOT / 'docs/data/py-needs'
PUBLIC = '/v1/service-directory'
ADMIN = '/admin/service-directory'


def get(path, **params):
    request = urllib.request.Request('http://127.0.0.1:4107' + path + '?' + urllib.parse.urlencode(params))
    if path.startswith('/admin/'):
        request.add_header('Authorization', 'Bearer ' + pathlib.Path('/private/tmp/knock-needs-admin-token').read_text().strip())
    with urllib.request.urlopen(request, timeout=15) as response:
        return json.load(response)


def pages(path, **params):
    offset = 0
    while True:
        page = get(path, limit=50, offset=offset, **params)
        yield from page['data']
        if page['nextOffset'] is None:
            return
        assert page['nextOffset'] > offset
        offset = page['nextOffset']


def verify():
    snapshot = [json.loads(line) for line in SNAPSHOT.read_text().splitlines()]
    categories = json.loads((COVERAGE / 'coverage.json').read_text())
    districts = json.loads((COVERAGE / 'summary.json').read_text())['districts']
    for district, total in districts.items():
        local = [r for r in snapshot if r['district'] == district]
        expected = {r['externalKey'] for r in local}
        assert len(expected) == total
        for path in (PUBLIC, ADMIN):
            results = list(pages(path, district=district))
            assert len(results) == total and {r['externalKey'] for r in results} == expected
            detail = get(path + '/' + results[0]['id'])
            assert detail['sourceUrl'] == results[0]['sourceUrl']
            for category in categories:
                cid = category['id']
                count = sum(cid in row['serviceCategoryIds'] for row in local)
                page = get(path, district=district, categoryId=cid, limit=1)
                assert page['total'] == count == category['districts'].get(district, 0), (path, district, cid)
        practices = {r['sourceUrl'] for r in local if r['kind'] == 'practice'}
        assert {r['sourceUrl'] for r in pages('/admin/doctors', district=district)} == practices
        assert {r['sourceUrl'] for r in pages('/v1/local-directory', district=district)} == practices
        print(district, total, 'including', len(practices), 'mapped practices', flush=True)
    assert get(PUBLIC, district='Pondicherry')['total'] == districts['Puducherry']
    for path in (PUBLIC, ADMIN):
        assert get(path, q='Pondicherry Ajantha Beach View')['data'][0]['district'] == 'Puducherry'
    areas = get(PUBLIC + '/areas', district='Pondicherry')
    point = next(a for a in areas if a['searchArea'] == 'Anna Salai')
    matches = get(PUBLIC, district='Pondicherry', locality='Anna Salai', categoryId='rooms.hotel',
                  lat=point['latitude'], lng=point['longitude'], radiusKm=2, sort='nearest', limit=100)
    assert matches['data'][0]['searchArea'] == 'Anna Salai'
    nearby = [r for r in matches['data'] if (r['searchArea'] or '').lower() != 'anna salai']
    assert nearby and all(r['district'] == 'Puducherry' and r['distanceKm'] <= 2 for r in nearby)
    print(len(categories) * len(districts), 'category/region combinations per API and', len(nearby), 'nearby hotels verified')


if __name__ == '__main__':
    verify()
