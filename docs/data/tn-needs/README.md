# Tamil Nadu Needs directory: local collection and display

Actual fetch completed 29 December 2026. **9,970 source records with unique OSM object IDs across 38 district polygons; 70 of 130 category IDs have matches. This is partial coverage, not a census of Tamil Nadu businesses.**

Separate OSM nodes/ways can represent the same business, so business duplicates may remain. Same-name branches are not merged without evidence.

All code, schema changes and imports were local. Production data, deployment and releases were untouched. No billable APIs, new credentials, packages, software or APKs were installed. Prior doctor code and data files remain intact.

## Data and audit files

- [Full JSONL export](records.jsonl): permanent OSM keys, service associations, actual record type, coordinates, source links, license, retrieval date, source edit date and published address/contact tags.
- [Every category and sub-tab](category-coverage.csv): all 130 categories, including zero matches and draft status.
- [Every district](district-coverage.csv): all 38 district counts and source-published district LGD codes.
- [Category by district matrix](category-by-district.csv): 130 categories × 38 districts; [structured coverage](coverage.json) includes category-specific gaps.
- [Field completeness and record types](summary.json), [fetch request hashes and outcomes](fetch-manifest.json), saved `*.query` files, [image/rating audit](enrichment-audit.json) and [Commons metadata](commons-metadata.json).
- [Local taxonomy](taxonomy.json) and [read-only live taxonomy snapshot](taxonomy-live.json). The 90 published category IDs and names agree; the remaining 40 are draft. No draft tab was published.

## Coverage by requested service

Counts below count associations and overlap. They must not be added to estimate unique businesses.

| Existing Needs service tree | Records |
| --- | ---: |
| Hotels & Restaurants | 5,642 |
| Health | 721 |
| Fitness & Beauty Spa | 332 |
| Sports | 649 |
| Indian Medicine & Wellness | 16 |
| Travel & Event | 614 |
| Coaching & Training | 357 |
| Needs | 501 |
| Services | 765 |
| Entertainment | 390 |

Specific examples: Rent & Properties **21 property businesses**; Job Opportunities **1 employment agency**; Mobile & Laptop **456 shops**; Electrician, AC & Appliance Repair **21 providers**. The category matrix supplies the actual district coverage for each.

These counts do not establish property adverts, job vacancies, product inventory, scheduled classes, current events, booking slots or available rooms. There are **zero genuine vacancies and zero available rentals** from this fetch. Employment and property contacts carry their actual provider labels and explicit warnings in both mobile and admin. Schools, education offices, grounds and venues remain provider/facility records.

**1,869 restaurants** lack explicit qualifying dietary tags. They appear only in the generic Hotels & Restaurants directory, not Veg or Non-Veg sub-tabs. Cuisine and diet are displayed only as explicitly sourced. Food courts and ice-cream businesses stay generic. Sports/outdoor retailers are shown as shops in the generic Sports tree, never invented sports bookings or Shop product inventory.

There are no eligible new records for 60 category IDs in this snapshot; this includes some draft tabs, content-oriented entertainment topics, specialist services and the existing doctor parent that this fetch intentionally does not replace. See every zero row and its gap in the category report. No placeholder businesses were created.

## Field coverage and location limits

| Field | Actual records |
| --- | ---: |
| Address or address fragment | 1,806 |
| Published work phone | 852 |
| Published email | 191 |
| Safe HTTP(S) business website | 511 |
| Coordinates | 9,970 |
| Ward value | 0 |
| Ward LGD code | 0 |
| Licensed rating aggregate / review count | 0 |
| Reviewed relevant image link with license | 1 |

Address fragments are not claimed to be complete street addresses. Contacts are public source tags, not independently checked. There are 7,986 OSM node locations and 1,984 approximate way/relation bounding-box centers. The latter are not surveyed clinic entrances.

District attribution uses a unique point-in-polygon match against an [MIT-licensed boundary dataset](https://github.com/datta07/INDIAN-SHAPEFILES); its [license is retained](boundary-LICENSE.txt). The file contains mixed 2011 / 2019–20 metadata. District codes and boundaries require current LGD verification before official use; four candidate records with no unique district match were excluded. No wards were reverse-geocoded or inferred from PIN codes, neighbourhoods or district names. As a result, ward filters currently return no real matches from this dataset. Ward-filter behavior was tested with clearly isolated QA fixtures, separately from actual coverage.

## Provenance, freshness, rights and gaps

Businesses come from anonymous, rate-limited public Overpass queries of [OpenStreetMap](https://www.openstreetmap.org/copyright). Each record retains its OSM object URL and **© OpenStreetMap contributors** attribution. The adapted directory database and JSONL export are offered under [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/). Images have their own licenses. Original raw responses were held in a task-specific temporary directory; request hashes, source timestamps, queries and normalized records are retained for audit.

Retrieval timestamps reflect this run, not a fresh business survey. OSM last-edit dates range from **2008-07-17T14:26:41Z to 2026-12-29T09:32:38Z**. 1,247 records also preserve explicit source check/survey/date tags. An edit date does not prove the business is still open, offers the named service today, or has stock. Every record is Unverified and availability is Unknown. Confirm directly before visiting or transacting.

The single approved image is the Kaliyikkavila Vegetable Market image, by **Manukrishnan80**, **CC BY-SA 4.0**. Its Commons page, image URL, author and license link are displayed. Another candidate was a traffic bollard photo attached to a chips shop; it was rejected as unrelated. Only image metadata and URLs were fetched; no remote photo binaries were downloaded.

The bounded anonymous [Mangrove open-reviews export](https://open-reviews.net/about/open-data/) request yielded no usable export. No ratings or review counts were invented or borrowed from a different provider. There is no claim that these businesses have zero reviews; the rating fields are null because no eligible aggregate was retrieved.

Google ratings/photos were not fetched: the task permits no spending or new credentials, and [Places policies](https://developers.google.com/maps/documentation/places/web-service/policies) restrict bulk storage/caching and require attribution. A compliant live Places integration would need separate authorization, suitable access/budget and retention design; a key alone would not license an unrestricted bulk export. A licensed bulk feed would need explicit redistribution rights, stable matching IDs, freshness and removal terms. No vendor was contacted and no export permission was invented.

## Implementation

- Additive `local-directory-services.sql` adds indexed service-category associations and a details JSON object to the existing directory table. Existing IDs and doctor records are retained.
- The existing importer validates the new details and upserts by external key. Omitted fields in legacy doctor batches preserve service metadata. A mixed batch is partitioned before upsert so one record cannot clear another record's optional associations. Explicit null rating values still support removal; omitted ratings preserve prior authorized aggregates.
- `/v1/service-directory` exposes only publishable business records with service associations, plus detail and options endpoints. Search, category/ancestor/tree, district aliases and exact ward/code filters operate in SQL. Nearest order uses source points across the full filtered set before pagination and requires a supplied origin.
- `/admin/service-directory` uses the same IDs and fields, guarded by active admin sessions and live `provider.read` permissions. Admin provides totals, filters, pagination, details, classification evidence, links and dates. Existing `/admin/doctors` remains separate and unchanged in purpose.
- Mobile integrates directory providers into Needs root search, tree screens and category screens. Cards reuse `ProviderCardLayout`; details reuse `BusinessProfileHeader` and profile sections, contacts, directions and source components. The current record is fetched by ID so withdrawn records are not opened from stale navigation payloads. Directory providers have no fabricated booking or purchase actions. No directory records are added to Shop.
- Existing draft child categories remain draft; records may appear under an appropriate published ancestor or generic tree without inventing a subtype. Draft category mappings remain inspectable in admin and the reports.

## Reproduce locally with existing tools

Run from the repository root. `fetch.py` performs anonymous public-data requests only and uses Python's standard library. Check the public endpoint's usage limits before repeating a state-wide fetch.

```sh
python3 scripts/tn-needs/fetch.py /private/tmp/knock-tn-needs-fetch
python3 scripts/tn-needs/normalize.py /private/tmp/knock-tn-needs-fetch docs/data/tn-needs
# enrich.py consumes the reviewed Commons imageinfo JSON in the raw directory;
# refresh that metadata and review subject/license matches before attaching images.
python3 scripts/tn-needs/enrich.py /private/tmp/knock-tn-needs-fetch docs/data/tn-needs
python3 scripts/tn-needs/report.py docs/data/tn-needs
python3 scripts/tn-needs/test_classify.py
node --import tsx apps/api/src/seed/importLocalDirectory.ts --file docs/data/tn-needs/records.jsonl
```

The last command is a dry run. Applying requires an explicit local `DATABASE_URL`, both directory migrations, and `--apply`. Never point these QA instructions at production. No credentials are embedded in the dataset or source code. The isolated API helper rejects a non-loopback database or database name other than `needs_directory_test`.

Refresh is an explicit operation. This task does not create a scheduler. Upserts do not delete records missing from a partial fetch. Before refreshing a released directory, reconcile removed/closed source objects, licensed-review removals and image changes; withhold stale/withdrawn records by stable key rather than keeping a missing record indefinitely or deleting unrelated listings.

## Verification and cleanup

See [local QA evidence](../../qa/needs-directory/README.md). Data, API, browser and mobile component checks were performed locally. **Native emulator verification is blocked**: the already installed app is not debuggable and cannot load local changes; installing a test APK would conflict with the no-install instruction. No emulator or APK was installed, replaced, reset or released.

Cleanup status is recorded in the QA report after final verification. Durable JSONL data, reports, scripts and screenshots remain in the workspace; the disposable QA database is removed afterward as requested.
