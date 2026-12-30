import collections
import csv
import json
import unittest
import uuid
from normalize import Districts, ROOT, website

DATA = ROOT / 'docs/data/tn-shops'


class ShopDirectoryTests(unittest.TestCase):
    def test_boundary_holes_and_ambiguous_points(self):
        def district(name, points):
            return {'properties': {'dtname': name, 'dist_lgd': '01'},
                    'geometry': {'type': 'Polygon', 'coordinates': points}}
        ring = [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]]
        hole = [[1, 1], [3, 1], [3, 3], [1, 3], [1, 1]]
        areas = Districts([district('a', [ring, hole])])
        self.assertEqual(areas.find(4, 4), 'a')
        self.assertIsNone(areas.find(2, 2))
        self.assertIsNone(areas.find(12, 2))
        overlap = Districts([district('a', [ring]), district('b', [ring])])
        self.assertIsNone(overlap.find(4, 4))

    def test_urls(self):
        for unsafe in ['javascript:alert(1)', 'file:///tmp/shop', 'https://bad@shop.com', 'http://invalid', '']:
            self.assertIsNone(website(unsafe))
        self.assertEqual(website('https://dhanyam.in/'), 'https://dhanyam.in/')

    def test_snapshot_provenance_counts_and_identity(self):
        summary = json.loads((DATA / 'summary.json').read_text())
        with (DATA / 'district-coverage.csv').open() as handle:
            areas = {r['District']: (r['Boundary LGD'], int(r['OSM records'])) for r in csv.DictReader(handle)}
        counts = collections.Counter()
        keys = set()
        locations = set()
        with (DATA / 'records.jsonl').open() as handle:
            for line in handle:
                r = json.loads(line)
                self.assertEqual(str(uuid.uuid5(uuid.NAMESPACE_URL, r['sourceUrl'])), r['sourceId'])
                self.assertEqual(r['sourceName'], 'OpenStreetMap contributors')
                self.assertEqual(r['license'], 'ODbL-1.0')
                self.assertEqual(areas[r['district']][0], r['details']['districtCode'])
                self.assertNotIn(r['sourceId'], keys)
                keys.add(r['sourceId'])
                branch = (r['name'].casefold(), r['latitude'], r['longitude'], r['details']['shopTag'])
                self.assertNotIn(branch, locations)
                locations.add(branch)
                counts[r['district']] += 1
        self.assertEqual(counts, {name: n for name, (_, n) in areas.items() if n})
        self.assertEqual(len(keys), summary['accepted'])
        self.assertEqual(summary['raw'], len(keys) + sum(summary['excluded'].values()))
        self.assertEqual(len(counts), summary['districts'])
