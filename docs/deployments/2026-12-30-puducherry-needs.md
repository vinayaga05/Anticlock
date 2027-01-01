# Puducherry Needs production release

On 30 December 2026 the production API and admin moved to the `py-needs-20261230` images. The database received an insert-only import. No schema migration, general seed, Shop import or Play Store upload ran. Android verification used the updated debug bundle in the emulator.

## Published coverage

| Region | Businesses | Mapped practices | Total |
| --- | ---: | ---: | ---: |
| Puducherry (Pondicherry) | 945 | 105 | 1,050 |
| Karaikal | 37 | 13 | 50 |
| Mahe | 25 | 7 | 32 |
| Yanam | 7 | 7 | 14 |
| Total | 1,014 | 132 | 1,146 |

The [reviewed snapshot](../data/py-needs/README.md) contains 1,147 objects from [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under ODbL 1.0. The same [OSM node](https://www.openstreetmap.org/node/11070596856) already existed under Viluppuram. The importer skipped that source URL without moving or changing it. The [download](https://admin.anticlock.online/directory-data/py-needs/records.jsonl) retains the original snapshot.

All 1,146 imported rows are published, have distinct source URLs and include coordinates. Specific source tags match 29 of the 90 published categories. Another 550 rows have only broad group tags. Four draft categories have source matches and remain disabled. No ward numbers or codes were available. The locality picker uses sourced names and streets. The practices are unverified facility or provider records. No inferred registrations, products, ratings or prices were imported. Google ratings, review counts and photos depend on live branch matches.

## Verification

- Both services passed health checks with zero restarts. The public HTTPS API returned every expected new key, name, category list, source URL and region. Each region's service and practice counts and detail source URLs were checked using the deployed admin queries.
- Signed-in [Service directory](https://admin.anticlock.online/service-directory?district=Puducherry) showed 11,143 service records in 42 districts and regions, 1,050 in Puducherry and 82 hotels there. [Doctors](https://admin.anticlock.online/doctors?district=Puducherry) showed 105 Puducherry records. The hospital detail page showed the mapped location and source.
- The emulator connected directly to production HTTPS with no ADB reverse or API tunnel. Searching Pondicherry resolved to Puducherry. Anna Salai returned one exact hotel and 64 nearby within 2 km. Tapping Ginger's marker showed the branch, Google photo, rating and review count. The Maps link and provider profile opened the same branch. Dentist and Paediatrics produced distinct lists. The paediatric hospital profile showed a map and review count.
- A previous local marketplace search returned 401. The original log did not identify which session check failed. Session database errors now produce a retryable 503. Invalid and expired credentials still produce 401. The mobile client confirms the session before retrying a rejected provider search once with the same session. Five captured emulator provider searches returned 200. Anonymous checks of the protected admin endpoints and mobile session endpoint correctly returned 401.
- Local checks passed for 19 API tests, 165 mobile tests, 3 data tests, type checks and the scoped admin production build. The local snapshot check covered 520 category and region combinations on each of the public and admin routes.

## Recovery

The restricted release directory on the production server is `/root/knock-py-needs-20261230`. It holds the original Compose file lists, new overrides, image configuration, verified pre-import archive `before.dump`, archive index, SHA-256 checksums, import totals and `inserted.tsv` with IDs, keys and row fingerprints. Fingerprints of the existing 248,289 business and 31,332 practice rows were unchanged. The Shop count remained 7,523.

For a scoped application rollback, first check whether any subsequent releases have superseded these images. If the deployed pair is still current, run the following from the release directory in Bash.

```sh
source ./config.sh
switch_service admin old
switch_service api old
assert_previous
```

This restores `anticlock-admin:provider-media-20261230` and `anticlock-api:provider-media-20261230-v2`. A data rollback needs separate review. Compare IDs, keys and current fingerprints against `inserted.tsv`, check for new references, and exclude changed rows. Restoring the whole archive could discard subsequent production activity.
