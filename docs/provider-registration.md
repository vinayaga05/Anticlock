# Knock provider registration

## Consolidated implementation requirements

Everyone registering as a service provider is a Business. “Become a Service Provider” opens service selection directly, with no Individual/Business step in navigation, progress, or back navigation. The API assigns the type. Resume older drafts with their entered values and selected services intact, including drafts previously marked Individual.

Keep the public listing name and the fields necessary to publish the selected service. Legal business name, registration number, GSTIN, and business registration documents are optional. Label them Optional, offer Skip for now on their section, and allow submission and admin approval when blank. Validate supplied values beside the field. Missing legal values are absent or null; voluntary details remain visible in private admin review.

Provide a Business Location section with address search, manual map placement, and Use my current location. Request device permission only after that action. Permission denial and GPS failure must leave manual search and placement available. Selecting an address moves the pin; moving the pin requests a suggested address. Allow address correction and separate shop number, floor, or landmark details without moving a confirmed pin.

Require Confirm location before accepting coordinates. Never save the default map position as the business location. Persist the address, latitude, longitude, and confirmation state through the API, and restore them when revisiting a draft or saved business. Physical venues and services offered at the provider's location require an address and confirmed pin; home visits and online services may skip location. Legal registration remains optional in either case.

Map and address-search failures must preserve the draft and offer Retry. Explain any missing required pin beside the field. Apply the same flow on iOS and Android.

## Implementation notes

- `packages/contracts/src/provider-registration.ts` applies the same policy to mobile, API readiness, and stored CMS schemas. It preserves service-specific professional qualifications.
- New applications, updates, submissions, reopens, and approvals use Business. Legacy provider-kind inputs are ignored. Existing accounts and application payloads are not reset.
- The registration screen hydrates old payload fields and service selections. Explicit confirmation is required for legacy coordinates that have no confirmation state.
- Legal fields stay in the application for admin review and are excluded from the approved public profile. Public listing name is separate.
- The location editor commits only a confirmed selection. Search/reverse-search requests ignore stale responses, and map retry retains its selection. Shop/floor/landmark is stored separately.
- `apps/api/src/db/migrations/provider-business.sql` sets Business defaults and aligns the existing source-application unique index. Registration values use existing JSON payloads, which have no non-null legal-field constraints. These changes were applied to the disposable local test database and through the production migration runner on 2026-11-26.

## Verification on 2026-11-26

- 80 mobile tests passed across 11 suites. Coverage includes both platform rendering paths, direct service-selection entry, legacy drafts, pin confirmation, manual selection after permission denial, Android approximate location, retry without lost state, and location hydration. Native map and geocoding responses are mocked in these tests.
- 30 API tests passed. Integration coverage includes submission and approval with blank legal fields, conversion of an Individual draft to Business, voluntary legal details in admin review, online services without a pin, rejection of unconfirmed required pins, and reopening an approved business with the saved address and coordinates.
- Contracts build and API/admin type checks passed. Mobile type checking still reports the same 23 pre-existing errors, with no new diagnostics in this change.
- Android release APK and iOS simulator Release compilation passed. These checks are separate from live map operation.

## Remaining native acceptance checks

The initial live check was blocked by automatic approval review. On 2026-11-29, the user requested verification again and live diagnostics were authorized. Android logs reported Google Maps authorization failure. A public Chennai geocoding probe returned `REQUEST_DENIED` for both configured keys: the native map key's project requires billing, while the separate JavaScript address-search key's project has Geocoding API disabled. Native Android and iOS use the same key; address search uses a different key. No working live map acceptance result is claimed.

Google Cloud must have billing and the required Maps SDK for Android, Maps SDK for iOS, and Geocoding API enabled in the respective projects. Keep platform SDK keys and web-service credentials appropriately restricted; verify Android package/signing identities (including Play App Signing) and the iOS bundle identifier. Do not put an unrestricted server key in the app.

The user supplied the Android Firebase configuration for `gen-lang-client-0632349067`, under `anticlocksathish@gmail.com`. The old Android `google-services.json` was replaced exactly, and generated release resources were checked against its project ID and app ID. iOS Firebase configuration was not replaced by the Android-only file.

The user then identified the separate Maps project `project-098521cd-4965-4c86-991` and approved connecting its existing Maps Platform API Key. Its billing account is linked, and Maps SDK for Android, Maps SDK for iOS, and Geocoding were already enabled when work resumed. Existing key permissions were preserved. Native Android uses `google_maps_api_key`, iOS uses `GMSApiKey`, and shared address lookup uses the matching Maps key, independently of Firebase. Cross-platform key consistency was checked without printing the key.

Live public Chennai forward and reverse geocoding probes returned `OK` (one address-search result and fifteen reverse results). These replace the earlier `REQUEST_DENIED` findings for the old projects. The new Android Firebase JSON remains unchanged.

App-side corrections on 2026-11-29 preserve the selected center until native map readiness, retain the user's zoom when panning, cancel debounced reverse lookups after newer edits/searches, release GPS busy state after selection, and restore a confirmed address embedded in saved location data when separate address fields are blank. All 53 onboarding tests passed across 9 suites; they mock the native map and geocoding and complement the live API probes.

On both iOS and Android, after resolving the map provider configuration:

1. Tap Become a Service Provider, select a service, and verify there is no provider-type screen when continuing or going back.
2. Leave all legal registration details blank, confirm a physical venue entrance, and submit. Approve and reopen it; compare its address and coordinates.
3. Search an address, select a result, pan/tap to the entrance, and confirm. Add a shop/floor/landmark and verify the pin is unchanged after reopening.
4. Deny location permission and complete the same flow with manual selection. Also exercise unavailable GPS.
5. Interrupt map/search connectivity, retry, and verify other form values and the selected location survive.
6. Resume a legacy Individual draft and verify its entered fields survive and it submits as Business.
7. Enter voluntary valid legal details and verify them in admin review. Enter invalid details and verify adjacent errors.
8. Select an online/home-only service and skip location. Verify a physical venue cannot submit with the default or an unconfirmed pin.

## Production deployment on 2026-11-26

Deployed API/admin from `16b50816a36dc7a649ceff4c12bbeda9f8656dbd` to Hostinger, plus the Dockerfile fix that copies workspace patches before dependency installation. The same Dockerfile fix is present locally. Database migrations completed with `RUN_SEED=false`. API and admin containers became healthy; public API health and admin login returned successfully. Read-only checks in the deployed API verified ignored client provider-type input, optional legal fields/documents, and service-based location requirements. Database defaults for both provider tables are Business.

Database/environment backups and prior image tags are retained under `/root/anticlock-backups/provider-20261126-1630` and `anticlock-{api,admin}:before-provider-20261126`. Previous server edits are preserved in Git stash `before-provider-deploy-20261126`.

This deploy updates the backend and admin. The mobile onboarding/map changes still require a new mobile app release. Live Google Maps/Geocoding acceptance checks remain pending authorization.
