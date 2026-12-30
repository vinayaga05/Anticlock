"""Run against the pinned release copy and the original Overpass responses."""
import collections
import hashlib
import json
import pathlib
import sys
import unittest

from classify import RULES, GENERIC, categories, generic, record_type

root = pathlib.Path(__file__).resolve().parents[2]
release = root / 'docs/data/tn-needs-release'
raw = pathlib.Path(sys.argv.pop(1)) if len(sys.argv) > 1 else pathlib.Path('/private/tmp/knock-tn-needs-fetch')

class Release(unittest.TestCase):
    def test_broad_tags_cannot_imply_specialties(self):
        examples = [
            ({'office':'educational_institution'},'course.career_guidance'),
            ({'amenity':'driving_school'},'course.career_guidance'),
            ({'sport':'fitness'},'fitness.crossfit'),
            ({'leisure':'dance'},'fitness.aerobics_zumba'),
            ({'healthcare':'psychotherapist'},'wellness.psychologist'),
            ({'healthcare:speciality':'radiology'},'health.scan'),
            ({'shop':'electronics'},'services.devices'),
            ({'shop':'stationery'},'services.documents'),
            ({'craft':'printer'},'services.banner_printing'),
            ({'office':'financial_advisor'},'services.insurance'),
            ({'craft':'hvac'},'home.ac'),
            ({'shop':'catering'},'home.cleaning'),
            ({'shop':'farm'},'home.agriculture'),
            ({'sport':'cricket'},'sports.outdoor'),
            ({'sport':'badminton'},'sports.indoor'),
            ({'leisure':'pitch'},'sports.facility_booking'),
            ({'amenity':'events_venue'},'tours.venues'),
            ({'shop':'travel_agency'},'tours.india'),
            ({'craft':'photographer'},'tours.photography'),
            ({'tourism':'guest_house'},'rooms.lodge'),
            ({'amenity':'restaurant','delivery':'only'},'rooms.cloud_kitchen'),
            ({'amenity':'fast_food','mobile':'yes'},'rooms.food_truck'),
            ({'amenity':'restaurant','cuisine':'chicken','name':'Veg'},'rooms.non_veg_restaurant'),
            ({'amenity':'restaurant','diet:vegetarian':'yes'},'rooms.veg_restaurant'),
            ({'amenity':'restaurant','diet:vegetarian':'only','diet:non-vegetarian':'yes'},'rooms.veg_restaurant'),
        ]
        for tags, category in examples:
            with self.subTest(tags=tags):
                self.assertNotIn(category, categories(tags))
        self.assertIn('fitness.crossfit',categories({'sport':'crossfit'}))
        self.assertIn('sports.facility_booking',categories({'leisure':'pitch','reservation':'yes'}))
        self.assertIn('rooms.veg_restaurant',categories({'amenity':'restaurant','diet:vegetarian':'only'}))

    def test_release_against_sources(self):
        manifest = json.loads((release/'fetch-manifest.json').read_text())
        objects = {}
        for item in manifest:
            data = (raw/item['file']).read_bytes()
            self.assertEqual(hashlib.sha256(data).hexdigest(),item['sha256'])
            if 'overpass' in item['url']:
                for element in json.loads(data)['elements']:
                    key = element['type']+'/'+str(element['id'])
                    objects[key] = (element,item['retrievedAt'])
        catalog = {c['id']:c for c in json.loads((root/'docs/data/tn-needs/taxonomy.json').read_text())['categories']}
        rows = [json.loads(line) for line in (release/'records.jsonl').read_text().splitlines()]
        summary = json.loads((release/'summary.json').read_text())
        counts = collections.Counter()
        keys = set()
        for row in rows:
            key = row['externalKey'].removeprefix('tn-needs-osm:')
            self.assertNotIn(key,keys)
            keys.add(key)
            element, retrieved = objects[key]
            tags = element['tags']
            details = row['details']
            self.assertEqual(details['retrievedAt'],retrieved)
            self.assertEqual(row['observedAt'],retrieved)
            self.assertEqual(details['sourceUpdatedAt'],element['timestamp'])
            self.assertEqual(details['recordType'],record_type(tags))
            self.assertEqual(details['availability'],'unknown')
            self.assertEqual(row['sourceUrl'],'https://www.openstreetmap.org/'+key)
            self.assertEqual(row['license'],'ODbL-1.0')
            self.assertIn('https://www.openstreetmap.org/copyright',row['sourceLinks'])
            self.assertEqual(row['sourceName'],'OpenStreetMap contributors')
            self.assertTrue(row['publishable'])
            self.assertIsNone(row.get('rating'))
            self.assertIsNone(row.get('reviewCount'))
            evidence = details['classificationEvidence']
            self.assertTrue(all(tags[k]==v for k,v in evidence.items()))
            expected = set(categories(tags))
            self.assertEqual(expected,set(categories(evidence)))
            self.assertEqual(generic(tags),generic(evidence))
            if 'home.jobs' in expected:self.assertEqual(details['recordType'],'employment_agency')
            if 'ecom.property' in expected:self.assertEqual(details['recordType'],'property_business')
            if tags.get('amenity')=='restaurant' and not expected.intersection({'rooms.veg_restaurant','rooms.non_veg_restaurant'}):
                self.assertEqual(row['category'],'Restaurant (dietary type unspecified)')
            for category in tuple(expected):
                entry = catalog[category]
                expected.add('tree:'+entry['treeId'])
                while entry.get('parentId'):
                    expected.add(entry['parentId'])
                    entry = catalog[entry['parentId']]
            expected.update('tree:'+tree for tree,label in generic(tags))
            self.assertEqual(set(row['serviceCategoryIds']),expected)
            self.assertTrue(expected)
            counts.update(expected)
            if details.get('image'):
                self.assertEqual(key,'node/13914069422')
                self.assertEqual(details['image']['author'],'Manukrishnan80')
                self.assertEqual(details['image']['license'],'CC BY-SA 4.0')
        self.assertEqual(len(rows),summary['records'])
        self.assertEqual(len({r['district'] for r in rows}),38)
        self.assertEqual(sum(bool(r['details']['image']) for r in rows),1)
        for category in json.loads((release/'coverage.json').read_text()):
            self.assertEqual(category['records'],counts[category['id']])

if __name__ == '__main__':
    unittest.main()
