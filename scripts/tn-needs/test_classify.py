"""Source-semantic regressions and invariants on the real fetched export."""
import unittest,json,pathlib
from classify import categories,record_type
ROOT=pathlib.Path(__file__).resolve().parents[2]
class Semantics(unittest.TestCase):
 def test_restaurant_diet_never_inferred_from_name_or_cuisine(self):
  for t in [{'amenity':'restaurant','name':'Pure Veg Hotel'},{'amenity':'restaurant','cuisine':'chicken;seafood'}]:
   self.assertNotIn('rooms.veg_restaurant',categories(t));self.assertNotIn('rooms.non_veg_restaurant',categories(t))
  self.assertIn('rooms.veg_restaurant',categories({'amenity':'restaurant','diet:vegetarian':'only'}))
 def test_provider_is_not_available_inventory(self):
  self.assertEqual(record_type({'office':'employment_agency'}),'employment_agency')
  self.assertEqual(record_type({'office':'estate_agent'}),'property_business')
  self.assertEqual(record_type({'shop':'mobile_phone'}),'shop')
 def test_actual_records_have_unique_source_ids_freshness_and_attribution(self):
  rows=[json.loads(s) for s in (ROOT/'docs/data/tn-needs/records.jsonl').read_text().splitlines()]
  self.assertEqual(len(rows),len({r['externalKey'] for r in rows}));self.assertEqual(len({r['district'] for r in rows}),38)
  for r in rows:
   self.assertEqual(r['details']['availability'],'unknown');self.assertTrue(r['details']['retrievedAt']);self.assertTrue(r['sourceUrl'].startswith('https://www.openstreetmap.org/'));self.assertEqual(r['license'],'ODbL-1.0')
   self.assertIsNone(r.get('rating'));self.assertIsNone(r.get('reviewCount'))
   ids=r['serviceCategoryIds'];e=r['details']['classificationEvidence']
   if 'rooms.veg_restaurant' in ids:self.assertEqual(e.get('diet:vegetarian'),'only')
   if 'rooms.non_veg_restaurant' in ids:self.assertIn(e.get('diet:non-vegetarian'),('yes','only'))
   if 'dietary type unspecified' in r['category']:
    self.assertNotIn('rooms.veg_restaurant',ids);self.assertNotIn('rooms.non_veg_restaurant',ids)
   if r['details'].get('image'):
    self.assertEqual(r['externalKey'],'tn-needs-osm:node/13914069422');self.assertTrue(r['details']['image']['author']);self.assertTrue(r['details']['image']['licenseUrl'])
if __name__=='__main__':unittest.main()
