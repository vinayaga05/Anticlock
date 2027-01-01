"""Offline checks for the reviewed Puducherry export and its attribution."""
import collections
import hashlib
import json
import unittest

from puducherry import ROOT, REGIONS, QUERY, associations, reject, distinct
from verify_puducherry import SNAPSHOT, COVERAGE


class Puducherry(unittest.TestCase):
    def test_coverage_and_provenance(self):
        manifest = json.loads((COVERAGE / 'fetch-manifest.json').read_text())
        source = next(item for item in manifest if item['file'] == 'services.json')
        self.assertEqual(source['querySha256'], hashlib.sha256(QUERY.read_bytes()).hexdigest())
        rows = [json.loads(line) for line in SNAPSHOT.read_text().splitlines()]
        summary = json.loads((COVERAGE / 'summary.json').read_text())
        self.assertEqual(len(rows), summary['records'])
        self.assertEqual(summary['districts'], collections.Counter(r['district'] for r in rows))
        self.assertEqual(set(REGIONS), set(summary['districts']))
        self.assertEqual(summary['rawUniqueObjects'], len(rows) + sum(summary['rejected'].values()))
        tn = {json.loads(line)['sourceUrl'] for line in
              (ROOT / 'docs/data/tn-needs-release/records.jsonl').read_text().splitlines()}
        self.assertFalse(tn.intersection(r['sourceUrl'] for r in rows))
        self.assertEqual(len(rows), len({r['sourceUrl'] for r in rows}))
        for row in rows:
            self.assertEqual(str(REGIONS[row['district']]), row['districtCode'])
            self.assertEqual(row['externalKey'], 'py-needs-osm:' + row['sourceUrl'].split('.org/')[1])
            self.assertEqual(row['license'], 'ODbL-1.0')
            self.assertEqual(row['observedAt'], source['retrievedAt'])
            self.assertEqual(row['details']['availability'], 'unknown')
            self.assertTrue(row['details']['classificationEvidence'])
            self.assertTrue(any(c.startswith('tree:') for c in row['serviceCategoryIds']))
            self.assertEqual(row['kind'] == 'practice', 'health.doctors' in row['serviceCategoryIds'])
            self.assertIsNone(row.get('registrationNumber'))
            self.assertIsNone(row.get('rating'))
            self.assertIsNone(row.get('reviewCount'))
            self.assertEqual(row['ward'], row['details']['sourceAddressTags'].get('addr:ward'))

    def test_ambiguous_tags_cannot_create_medical_specialties(self):
        self.assertEqual(associations({'healthcare': 'centre', 'name': 'Clinic'}), [])
        self.assertTrue(reject({'amenity': 'hospital', 'name': 'Pet hospital'}, 'Puducherry'))
        self.assertTrue(reject({'name': 'Hotel', 'addr:state': 'Tamil Nadu'}, 'Puducherry'))
        self.assertTrue(reject({'name': 'Hotel', 'addr:district': 'Yanam'}, 'Karaikal'))
        self.assertTrue(reject({'name': 'Hotel', 'access': 'private'}, 'Mahe'))
        self.assertIn('health.doctors.dentist', associations({'amenity': 'dentist'}))
        self.assertNotIn('health.doctors.pediatrician', associations({'amenity': 'hospital'}))

    def test_matching_branches_require_close_coordinates_and_compatible_contact(self):
        base = dict(name='Local cafe', district='Puducherry', category='Cafe',
                    details={'sourceUpdatedAt': '2026-01-01'}, latitude=11.9, longitude=79.8,
                    phone=None, email=None, address=None, searchArea=None)
        rows = [dict(base, externalKey='a'), dict(base, externalKey='b', phone='1'),
                dict(base, externalKey='c', phone='2'), dict(base, externalKey='d', latitude=11.92)]
        self.assertEqual([r['externalKey'] for r in distinct(rows, collections.Counter())], ['b', 'c', 'd'])


if __name__ == '__main__':
    unittest.main()
