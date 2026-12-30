# Local Shop validation

## Shop photos and online products, 30 December 2026

The full Android debug app used a temporary Metro configuration to route only directory reads to the local API. The Google Places and merchant images were live. The local registered seller service on port 4000 was unavailable, so registered seller behavior was checked in component tests. The normal Metro connection was restored afterward. This run did not deploy any changes.

- Checked the Karur and Madurai location picker, online products filter, listing cards, details, map marker selection and an external handoff to the Pothys Madurai listing in Google Maps. The shop name, saved location and pin are used to avoid selecting the wrong branch.
- Reconciled 7,517 OSM records across 38 districts plus six historical TringoBiz records. The local directory contains 7,523 listings and 189 categories. Live Google matching was sampled on Android and admin. There is no directory-wide Google coverage estimate.
- Verified 14 merchant product images and 13 priced products. All 54 catalog listings across five categories had a price for at least one product. Reapplying the local refresh changed zero rows.
- The opt-in admin browser test used a simulated session and real local PostgreSQL. It checked both Madurai sellers, four decoded images, prices, filter and permission handling. The browser test limits live media checks to the two matching shops. Run the existing admin browser test with `SHOP_LIVE_MEDIA_QA=1` and the configured API environment to exercise those live reads.

[Karur listing](media-android/karur-list.png) · [A2B profile](media-android/karur-profile.png) · [A2B products](media-android/karur-details.png) · [Madurai listings](media-android/madurai-check.png) · [Rajmahal Silks](media-android/madurai-details.png) · [Pothys](media-android/pothys-final.png) · [Selected marker](media-android/marker-final.png) · [Admin](../../../output/playwright/shop-media/admin-shop-photos.png)

## Earlier directory checks

Testing used a local PostgreSQL database, the installed debug app on emulator-5554, and the local Next.js admin. No production data, credentials, deployments or external orders were involved.

- **Import and SQL.** 7,523 inserts, then zero inserts and 7,523 skips on the second pass. The read-only test reconciled 7,517 OSM IDs, source URLs, names, district matches, visibility and license with the [snapshot](../../data/tn-shops/README.md). Each [district total](../../data/tn-shops/district-coverage.csv) matched the listing API. Six TringoBiz entries were counted separately. The admin endpoints require an active admin session and catalog read access.
- **Mobile.** A temporary Metro entry mounted the actual Shop screen with its hooks, navigation container and isolated storage in the installed debug APK. The public directory route read local PostgreSQL. Native seller discovery and its locality suggestions returned empty lists in this harness. Login, live reverse geocoding and transactions were outside this check. No APK was installed.
- **Android flow.** The emulator position returned 3,569 listings within 25 km with the reverse geocoder offline. The map grew from 20 to 40 entries. Madurai had 228 OSM entries, including 32 clothing results. Tapping a marker showed the shop card. The Google Maps handoff opened an external Madurai shop search. The online-products filter plus “saree” returned Rajmahal Silks, with its Tamil name, location, hours, address and merchant product link. The display removes a repeated postal code while retaining the original data.
- **Admin.** The browser test used installed Chrome via Playwright. Its in-memory session harness invokes the actual Hono directory routes and role lookup with local PostgreSQL. No login token was issued. The test checked attribution, pagination, district and source filters, catalog and product search, a merchant URL, zero matches and denied access. It blocked non-loopback browser requests.
- **Results.** 3 Python checks, 6 API tests, 21 React Native tests and the browser flow passed. TypeScript passed for contracts, API, admin and mobile. The repository whitespace check passed.

## Screenshots

[Statewide list](android-directory.png) · [Nearby shops](android-location.png) · [Nearby map](android-nearby-map.png) · [Madurai clothing](android-madurai.png) · [Map view](android-map.png) · [Selected marker](android-pin.png) · [Product search](android-saree.png) · [Merchant profile](android-merchant.png)

[Admin directory](../../../output/playwright/admin-directory.png) · [Filtered merchant and product](../../../output/playwright/admin-merchant.png)

## Repeat the automated checks

Use the [snapshot instructions](../../data/tn-shops/README.md) for import and API tests. Run mobile checks from the workspace root.

```sh
(cd apps/mobile && ../../node_modules/.bin/jest --watchman=false --runInBand src/features/shop/ src/features/needs/components/ServiceDirectorySection.test.tsx src/features/needs/screens/DirectoryServiceProfileScreen.test.tsx)
```

For the browser check, the local database needs an existing active super admin and the bundled snapshot. Run the admin server and test in separate terminals.

```sh
(cd apps/admin && NEXT_TELEMETRY_DISABLED=1 NEXT_PUBLIC_API_URL=http://127.0.0.1:4107 ../../node_modules/.bin/next dev --hostname 127.0.0.1 --port 3107)
node --import tsx apps/admin/tests/shop-directory.browser.mjs
```
