# Puducherry Needs directory

The 30 December 2026 snapshot contains 1,147 distinct OpenStreetMap objects. The local app and admin use the same directory records. The service directory includes mapped health facilities. The Doctors view reads the same practice IDs. No private discovery leads or registration records were imported.

The table below describes the source snapshot. [Production verification](../../deployments/2026-12-30-puducherry-needs.md) found 1,146 newly published listings. One source URL already existed under Viluppuram. The import preserved that row, leaving 1,050 new listings in Puducherry proper.

| Region | Businesses | Mapped practices | Total |
| --- | ---: | ---: | ---: |
| Puducherry (Pondicherry) | 946 | 105 | 1,051 |
| Karaikal | 37 | 13 | 50 |
| Mahe | 25 | 7 | 32 |
| Yanam | 7 | 7 | 14 |

## Coverage and limitations

- [Full ODbL export](../../../apps/admin/public/directory-data/py-needs/records.jsonl) and [source manifest](fetch-manifest.json). Data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), made available under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). The admin download is served at `/directory-data/py-needs/records.jsonl`.
- [Category by region](category-by-district.csv) covers all 130 catalog IDs. 29 of 90 published categories and 4 of 40 draft categories have specific matches. No draft tab was enabled. 551 listings have only broad group tags, such as restaurants without dietary information. Category totals overlap.
- The [Overpass query](services.query) returned 2,924 named objects. Matching uses the Tamil Nadu service classifier with explicit practice and other local tag rules. The [summary](summary.json) reports excluded objects, including 11 possible duplicates. A close same-name match in the same category with compatible contacts retains the more complete object. Some venues may have multiple OSM objects. Branch counts and availability are unverified.
- The district selector exposes four [regions](https://statistics.py.gov.in/sites/default/files/business-register-report-final.pdf) separately so distance searches stay local. Region assignment uses only unique polygon matches from [Indian Shapefiles](https://github.com/datta07/INDIAN-SHAPEFILES/blob/master/STATES/PUDUCHERRY/PUDUCHERRY_DISTRICTS.geojson), [MIT license](../../../apps/admin/public/directory-data/py-needs/boundary-LICENSE.txt). This historical boundary layer carries 2011 metadata. Way and relation centres are approximate.
- 462 listings have a sourced locality, named place or street. No ward codes or ward numbers were available. Nearby queries use a representative point in the selected area, never a fabricated user location. Every listing has coordinates. The snapshot includes 532 addresses, 217 opening-hour tags, 160 phone numbers, 68 websites and 20 emails.
- No Google content is stored in this export. The existing live Google match requires a permitted, configured API and a matched branch. Local checks disabled live Google enrichment. The export contains no ratings, review counts or photos. No clinical registrations, appointments, products or prices are inferred.

## Reproduce locally

Use an empty working directory for a fresh fetch. A later fetch can change the results. Compare the staged files with the reviewed export before importing. From the repository root, with existing dependencies and a local PostgreSQL database configured in `DATABASE_URL`, run the following steps.

```sh
raw=$(mktemp -d)
stage=$(mktemp -d)
python3 scripts/tn-needs/puducherry.py "$raw"
python3 scripts/tn-needs/normalize.py "$raw" "$stage" --puducherry
python3 scripts/tn-needs/report.py "$stage"
python3 scripts/tn-needs/test_puducherry.py
file=apps/admin/public/directory-data/py-needs/records.jsonl
node --import tsx apps/api/src/seed/importLocalDirectory.ts --file "$file" --insert-only
```

The database needs the existing `local-directory.sql` and `local-directory-services.sql` migrations. For a reviewed local import, add `--apply` to the last command. The insert-only mode skips both existing source URLs and existing keys, including withheld rows. A refresh does not update existing contacts or remove missing records.

For the integration check, load the snapshot in the isolated `needs_directory_test` database and start `apps/api/scripts/needs-directory-qa.ts` with that local database. Run `python3 scripts/tn-needs/verify_puducherry.py` from the repository root. It compares all 520 region/category combinations on both public and authenticated admin endpoints, checks practices and aliases, then checks street and nearby results. These assertions expect the complete source snapshot in the isolated database.
