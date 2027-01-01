# Puducherry live service search

On 31 December 2026, production API and admin moved to `py-live-services-20261231`. The updated Android client ran on the emulator against production. No Android package was published.

## Scope

The [directory snapshot](../data/py-needs/category-by-district.csv) had 61 published categories with zero stored matches. The production catalog and stored directory confirmed those gaps. Eight entertainment topics remain hidden. The [53 provider search phrases](../../apps/api/src/directory/googleServices.ts) cover the other categories.

In [Service directory](https://admin.anticlock.online/service-directory?district=Puducherry&categoryId=fitness.yoga), apply a region and category, then select **Search Google Maps**. On Android, open the category in Needs, choose the district and use the same action. The app supports Puducherry (Pondicherry), Karaikal, Mahe and Yanam. District search is unavailable for a narrower locality, ward, radius or text query.

This feature uses the deployment's permission for live directory lookup. It requires an authenticated mobile user or a signed-in admin with provider read access. Only the selected category phrase and region are sent for a user-initiated search. Listings are transient. The API requests at most ten candidates and excludes closed, incomplete, duplicate and geographically ambiguous results. It returns Google Maps links and available ratings, counts and attribution. The Android map uses the same results as the list. Refresh requires another user action.

Stored totals, downloaded snapshots and the 29 of 90 published categories with specific stored matches remain unchanged. Live search eligibility does not guarantee a match. No Google listings were imported, exported or saved as test fixtures.

## Verification

- Local tests passed for 23 API tests and 157 mobile tests. Contract, API, mobile and test type checks passed. The isolated admin production build retained all 51 existing routes.
- Production directory metadata returned 53 eligible categories and excluded all eight entertainment topics. The API required authentication on both live routes. There was no automated sweep of the Google API.
- Signed-in admin showed eight yoga results and ten home-cleaning results with place-specific Google Maps links. These counts describe the checks at release time.
- The Android emulator used Metro for the client bundle and production HTTPS directly. The signed-in search returned HTTP 200. Yoga showed eight map markers. A selected marker displayed its listing and opened Google Maps with place actions. Changing from Chennai to Puducherry in Mansion & Lodge produced live results with ratings and links.
- Both containers passed health checks with zero restarts. The pre-release fingerprints of all 1,014 businesses and 132 practices matched after deployment. No migration, seed or database import ran.

## Recovery

The production folder `/root/knock-py-live-services-20261231` holds the image overrides, checksums, original Compose file lists and health guards. If this release is still running and rollback is required, run the following from that folder in Bash.

```sh
source ./config.sh
switch_service admin old
switch_service api old
assert_previous
```

This restores the previous `py-needs-20261230` images. No database rollback is required.
