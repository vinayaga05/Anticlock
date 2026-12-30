# Tamil Nadu Shop directory

The 30 December 2026 local import added 7,523 directory entries to PostgreSQL. The second pass added zero. No rows were overwritten. Imported entries do not have seller privileges. Search and display use the same shop directory table in admin and mobile.

## What was collected

| Source | Stored listings | Coverage |
| --- | ---: | --- |
| [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright) | 7,517 | 38 represented district polygons, 183 categories |
| [Existing TringoBiz snapshot](../../../apps/api/src/seed/tringobiz-directory.json) | 6 | Chennai city entries from 13 December 2026. No district assignment was added. |
| Google Maps | 0 | Live Places data for matching branches plus external map links |

The source directory remains independent of Google. Mobile and admin can display live Google Maps photos with author attribution, ratings and review counts for a visible shop. This requires the existing Places key, directory permission and automatic lookup setting. A unique name and location match within 150 metres is required. Absent, conflicting and ambiguous matches leave the original directory information available. Only the matched place ID or a failed match deadline is retained in the server's bounded process memory. No Google photo, rating or review count is imported. The live endpoint is separate from list pagination and responds with `private, no-store`. See [Google Maps Platform terms](https://cloud.google.com/maps-platform/terms) and [Places policies](https://developers.google.com/maps/documentation/places/web-service/policies). The [Google Maps search handoff](https://developers.google.com/maps/documentation/urls/get-started) opens a user-selected search outside the app. Google map tiles and search results do not establish the source of the shop pins. The [TringoBiz category](https://tringobiz.com/all-cities/shops/textiles-and-garments) was unavailable during collection. No new bulk TringoBiz import was performed.

### Coverage and attribution

- [OSM export](records.jsonl), [Overpass query](shops.query), [district counts](district-coverage.csv) and [source timestamps, hashes and exclusions](summary.json). The OSM-derived directory and export are available under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Attribution is © OpenStreetMap contributors. Merchant links and the legacy import are separate from that export.
- The existing Needs [boundary source](https://github.com/datta07/INDIAN-SHAPEFILES/blob/master/STATES/TAMIL%20NADU/TAMIL%20NADU_DISTRICTS.geojson) was reused. See the [MIT license](../tn-needs/boundary-LICENSE.txt) and [retrieval manifest](../tn-needs/fetch-manifest.json). Its mixed 2011 and 2019–20 metadata limits administrative accuracy. District codes reflect this boundary file. Treat them as provisional.
- Overpass returned 7,533 named features with a shop tag. Exclusions were six invalid or inactive shop tags, six without a unique district match, two placeholder names and two exact duplicates. Identical case-folded name, shop tag and coordinates retained the latest source edit. UUIDs are deterministic from OSM object URLs. Same-name branches with different coordinates remain distinct. Multiple map objects may still describe one business.
- The largest district count was Chennai with 2,711. Ariyalur and Perambalur each had three. Coverage varies with mapping activity. These are unverified listings, including service outlets tagged as shops. This is a partial snapshot. Closed businesses, omissions and outdated details are possible.
- All OSM entries have a map point. Of these, 682 use approximate way or relation centers. There are 1,363 address fragments, 782 opening-hour tags, 587 phones, 308 websites, 103 emails and zero published wards. No ward, rating, review, photo, current opening status, inventory or price was inferred.

### Products and sales

[Product sources](merchant-products.json) list 14 distinct merchant product pages from six businesses. Their names and website domains match 43 Adyar Ananda Bhavan, five Dhanyam, two Green Shop, two Pothys, one PSR Silks and one Rajmahal Silks listing. The 54 matches span Clothing, Confectionery, Supermarket, Fair trade and Shop. Product presentation and branch lookup have no category restriction.

The 30 December 2026 local review checked each product page and its image, using the merchant's product photo or official CDN thumbnail. Thirteen prices are in INR, with the observed pack size where applicable. The merchant marked regular Mysore pak unavailable online and provided no current price. Pothys displayed a ₹3,163.50 sale price. The correction identifies the earlier rounded ₹3,164 observation by exact product URL, amount and date. Prices and availability are dated online observations. Confirm current pricing and branch stock on the merchant site. Native checkout remains limited to approved sellers.

### Local workflow

From the workspace root with existing dependencies and local PostgreSQL running, run the validation pass first. The importer enforces a loopback destination for writes. The default apply mode inserts only missing records. The optional product refresh updates reviewed catalog fields on matching visible OSM listings. Existing IDs, source URLs, visibility and manual edits are preserved. A future refresh needs an explicit review of changed and removed shops.

```sh
node --import tsx apps/api/src/seed/importShopDirectory.ts
node --import tsx apps/api/src/seed/importShopDirectory.ts --apply
# For an existing local snapshot with older product records
node --import tsx apps/api/src/seed/importShopDirectory.ts --apply --refresh-products
python3 -B -m unittest discover -s scripts/tn-shops
SHOP_SNAPSHOT_QA=1 node --import tsx --test apps/api/src/routes/shop-directory.integration.test.ts
```

For a future fetch, stage the new files separately and compare the reports before replacing any snapshot.

```sh
stage=$(mktemp -d)
python3 scripts/tn-shops/fetch_shops.py "$stage/raw"
python3 scripts/tn-shops/normalize.py "$stage/raw" "$stage/review"
```

See [local verification and screenshots](../../qa/shop-directory/README.md).
