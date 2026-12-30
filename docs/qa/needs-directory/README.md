# Needs service directory local QA

Verified locally on 29 December 2026, using the real anonymous source fetch, an isolated PostgreSQL container and the existing installed browser tooling. Production was not modified.

- **9,970 source records**, 38 district polygons, 70/130 category IDs with matches. Stable external keys use OSM object type/ID; these are not a guaranteed count of distinct businesses.
- Import validation passed. The final import inserted/updated the eligible data; a repeat changed **0** records. Reimporting the existing **206-record doctor location export** changed **0** doctor records after its initial isolated import. No production doctor import was performed.
- **6 SQL/API tests passed**: published-only public data, live admin permissions, withheld records, provider types and unknown availability, generic-vs-dietary categories, search/district/ward combinations, district aliases, nearest order before pagination, validation and absence of write endpoints. [Log](api-tests.log).
- **7 existing doctor SQL/API regressions passed** in a separate temporary database. [Log](doctor-api-tests.log).
- **127 mobile component/model tests passed** across five suites: existing category/doctor behavior, directory contacts/profiles, new service list and details, combined filters, device-location denial/recovery and navigation. [Log](mobile-component-tests.log). These are component/model tests, not native emulator execution.
- **3 data/semantic tests passed**: provider-vs-inventory types, no dietary inference from business names/cuisine, and actual-export invariants for IDs, all 38 districts, source licenses, dates, rating nulls and image attribution. [Log](data-tests.log).
- Contracts build and API/admin/mobile TypeScript checks passed; `git diff --check` passed.
- **Actual-data admin browser QA passed** at 1440×1000 and 390×844 using installed Playwright and cached Chromium: report-matched totals, 25-row pages, search with district, ward empty results, generic diet handling, agency/property labels, detail/back state restoration, image source/license metadata, error retry and permission gating. External browser requests were blocked; image URL/attribution were verified, while remote image rendering was not tested. [Log](browser-tests.log).

Browser troubleshooting retained the assertions: explicit accessible names were added to select controls, and the test now waits for Clear filters navigation and verifies empty fields before applying another filter. No application tests or access checks were weakened.

## Screenshots

- [Desktop directory](admin-services-list.png)
- [Employment agency detail](admin-agency-detail.png)
- [Responsive directory](admin-services-mobile.png)

## Native emulator limitation

The already installed `com.anticlock.app` is not debuggable (`run-as` was rejected), and the local changes are not in that installed build. Native emulator verification is **unverified**. Installing a debug APK would conflict with the user's no-software-install instruction; no APK was installed, replaced or released. The existing emulator and user app were left intact.

## Coverage limits

Real fetched data contains **no ward values or ward LGD codes**. SQL ward behavior was verified with explicit QA fixtures, and the real browser correctly shows empty results for an unmatched ward. There is no evidence of current job vacancies, available rentals or licensed rating aggregates. One reviewed Commons image is attached. Complete category/district counts, field coverage, source terms and freshness caveats are in the [data report](../../data/tn-needs/README.md).

## Cleanup

**Cleanup completed and verified.**

- Stopped this task's API and admin processes; PIDs 15380, 12878, 12877 and 12875 no longer exist.
- Removed `knock-needs-local-qa` and its anonymous PostgreSQL data volume. Direct Docker inspection confirmed both no longer exist. This removed only the task's `needs_directory_test` and `doctors_admin_test` databases.
- Restored Docker Desktop to its prior stopped state using its stop command. Direct process checks found no Docker Desktop app/backend process, and ports 3107, 4107 and 55438 have no listeners. The Desktop status probe itself did not provide a useful response after shutdown; verification used process and port checks.
- Removed the temporary local admin token. Existing stopped containers, cached images, the existing emulator, prior doctor work and production were preserved.
- No automatic Docker update was installed. No software or APK was installed or downloaded. Durable collected data, source metadata, scripts, reports and screenshots remain in the workspace.

The cached `postgres:16` image was reused with `--pull=never`; no database image was pulled.
