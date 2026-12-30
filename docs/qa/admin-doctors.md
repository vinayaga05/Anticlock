# Admin doctor directory

Implemented locally. No deployment, release, migration or production database write was performed.

## Access and data

People & Providers → Doctors opens `/doctors`. Provider Discovery also links to it through Mobile doctor records. The existing `provider.read` permission controls navigation and data access.

The page reads `local_directory_listings` where `kind = 'practice'`, the same records returned to the mobile directory. It includes published and withheld records, preserves record IDs and displays Unverified. Counts represent stored listing records, which can overlap across sources. No second doctor store or reimport is required.

List search, district, ward number/LGD, source, GPS/ward coverage and mobile visibility filters execute on the server. Results use deterministic name/ID order with 25 rows per page. Filter values and pagination stay in the URL, and the detail page restores them through Back to doctors.

Details display the stored registration, qualification/specialty, address, geography, coordinates, work contact, rating/count, source links, license/reuse basis, location evidence, source date, update date, visibility and permanent source key. Missing fields are shown as Not recorded. Historical registered districts and hospital affiliations retain their qualifications. Source links accept HTTP(S) URLs without embedded credentials. The underlying table currently has no doctor-photo field.

## Read-only API

- `GET /admin/doctors` returns rows, filtered total and next offset.
- `GET /admin/doctors/options` returns database-derived districts, sources and whole-directory counts.
- `GET /admin/doctors/:id` returns one practice record by its existing UUID.

Every endpoint uses the existing authenticated active-admin session and live `provider.read` permission. Responses use private, no-store caching. Query inputs are validated and bound as SQL parameters. No write endpoint is added.

## Verification completed

- Shared contracts build, API/admin TypeScript checks and the Next.js production build passed.
- Seven API integration tests ran against an isolated local PostgreSQL 16 database. These checked live role authorization, mobile-session rejection, published/withheld practices, business exclusion, combined name/district/ward search, TNMC number search, SQL input safety, empty and later pages, coverage filters, options, detail provenance, missing records, invalid inputs and absence of write routes.
- Browser acceptance checks passed using the installed cached Chromium executable and existing Playwright package. The local database contained the repository's 206 collected doctor records plus two clearly named synthetic fixtures. Browser tests covered pagination, combined filters, details, back navigation, GPS coverage, withheld records, missing registration data, no results, simulated error/retry, 390px responsive layout and the permission gate.
- Browser QA found that wrapping select labels included option text. Explicit accessible labels were added. The test also now waits for Clear filters navigation and the empty Search field before applying another filter. Result assertions were preserved. The synthetic registration fixture uses the actual Gazette source label to exercise the historical-registration notice.
- No full production snapshot or live production admin session was used for browser testing. All directory sizes and filters come from SQL at runtime.

## Repeating tests with existing tools

The integration test requires a dedicated local database whose name ends in `doctors_admin_test`. Set `DOCTOR_DIRECTORY_TEST_DATABASE_URL` to that loopback database and run from `apps/api`.

```sh
node --import tsx --test src/routes/admin-doctors.integration.test.ts
```

The browser script is `apps/admin/tests/doctors.browser.cjs`. Its header describes the local fixture/API setup. Set `DOCTORS_QA_WEB`, `DOCTORS_QA_API`, `DOCTORS_QA_TOKEN_FILE` and, when the cached browser differs from Playwright's default revision, `DOCTORS_QA_CHROMIUM`. The script never downloads browsers and rejects non-loopback QA server URLs. Its simulated API error and denied-user response are local test behavior only.

## Cleanup

The temporary QA admin server, QA API and Playwright browser were stopped. The `knock-admin-doctors-qa` container and its anonymous PostgreSQL volume were removed. The temporary admin token was deleted. Docker Desktop’s normal quit/stop timed out. Its built-in force-stop command then completed to restore the prior stopped state. No software or Docker update was downloaded or installed. Source, tests, logs and screenshots were retained.
