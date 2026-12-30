# Audited Tamil Nadu service snapshot

**9,997 source records cover 38 districts.** The audit reviewed every one of the 130 category IDs and changed the counts for 43. Specific category coverage declined from 70 to 41 IDs. There are 5,312 records associated only with a broad service group. This count represents distinct OpenStreetMap objects. Some objects can refer to the same establishment.

The audited release retains the prior snapshot for comparison and reuses the archived Overpass responses. Each row preserves the original retrieval and edit timestamps from 29 December 2026 and earlier edits. The build of this release copy does not refresh business hours, contact validity or availability. All displayed entries carry the Unverified label.

- [All 130 category decisions and before/after counts](category-audit.csv)
- [Category by district matrix](category-by-district.csv) and [district totals](district-coverage.csv)
- [JSONL release copy](records.jsonl), [fetch checksums and source timestamps](fetch-manifest.json) and [field totals](summary.json)

| Example | Prior local export | Audited release |
| --- | ---: | ---: |
| Career Guidance | 331 | 0 |
| CrossFit | 19 | 0 |
| Sports Facility Booking | 532 | 0 |
| Event Venue Booking | 441 | 0 |
| Mobile & Laptop | 456 | 288 |
| Electrician, AC & Appliance Repair | 21 | 5 |
| Rent & Properties | 21 | 21 property businesses |
| Job Opportunities | 1 | 1 employment agency |

A general education office remains an education provider. An untagged sports ground remains a sports facility, and a venue requires explicit reservation evidence for the booking category. A generic electronics shop stays under Services. Dietary categorization requires explicit source diet tags, and conflicting tags keep the restaurant generic. Generic placements preserve broad catalog discoverability and carry no product, booking or inventory claims. Coverage includes 1,851 generic restaurant records in the release.

The snapshot has coordinates for all 9,997 records, 1,811 address fragments, 857 phone fields, 191 email fields, 514 websites and one reviewed Commons image link. No ward values, ward codes, usable ratings, genuine vacancies or available rentals were sourced. District assignment uses polygon boundaries of mixed vintages and approximately located way or relation centres. Source details remain visible in the admin and mobile profiles.

Data is credited to © OpenStreetMap contributors and offered under ODbL 1.0. The single photo remains CC BY-SA 4.0 by Manukrishnan80 with source and license links. The release procedure includes publication of the dated, machine-readable export and an attribution page. [OpenStreetMap terms](https://www.openstreetmap.org/copyright) · [District dataset license](boundary-LICENSE.txt) · [Image evidence](commons-metadata.json)

## Verification

The source audit revalidated the hashes of all seven fetch files and checked each release row against the raw object, including category rules, source, date, provenance, availability and image attribution. Regression checks include negative and positive subtype examples. The exact release passed the guarded local import, admin browser checks and the API and mobile tests. The snapshot digest and release gate are in the [deployment runbook](../../../deploy/tn-needs/README.md).

Local cleanup was verified. The rehearsal container, anonymous database volume, database receipts, processes and temporary token were removed. Docker Desktop was stopped without installing its update.
