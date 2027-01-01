# Business plans production preflight

The three one-time prices are Starter ₹1,200, Professional ₹2,499, and Enterprise ₹4,999. The payment gate covers direct service businesses, shop sellers, and influencer-referred businesses. The mobile plan picker uses the supplied artwork.

## Current state

- The API candidate `anticlock-api:business-plans-candidate-20261230` was built on the production host from the running API image `sha256:5788b4d745fe49c296c96943cfca33c2fa8bd7e042d27f5b307c4b826b5a70de`. Its image ID is `sha256:836ccda177a3e56617f822302236a1d9876ea23cc3b172a6a5951681c2ba2e6e`. The compiled payment and provider modules import, and the packaged prices are `120000`, `249900`, and `499900` paise.
- The protected payload and additive SQL migration are in `/root/knock-business-plans-release-20261230` on the server. `payload.sha256` verifies all files. The running API has **not** been switched; the database migration has **not** been applied.
- The staging database was backed up to `staging-before-business-plans.dump` in that protected server folder. Its archive listing was verified, and the two nullable business-plan columns were added to staging. The running staging API was not switched.
- Razorpay test credentials are not yet configured. Production currently defaults to test mode with business payments disabled. Do **not** enable test-mode business payments on the public API: successful test payments would grant real business access without a charge. Use an isolated test API and database, or restrict the test checkout to named test accounts before any public exposure. Keep credential values out of source control.
- Android release signing is not configured for the CLI build. `apps/mobile/android/app/build.gradle` falls back to the debug key without the four `MYAPP_UPLOAD_*` properties. A signed AAB must be checked against the Play upload certificate before upload. No new app was published.

## Release sequence once credentials and signing are ready

1. Configure the Razorpay test key ID, key secret, and webhook secret in an isolated test environment. Confirm the test webhook reaches that environment and uses the same secret. Keep the public production business payment flag disabled.
2. Build an Android app containing the plan picker and point a test build at the isolated API. Complete three separate Razorpay test-mode purchases. For each, verify gateway order amount and currency, successful payment capture, webhook/backend verification, recorded plan, application submission, admin review, and resulting business access. Confirm a canceled or failed checkout grants no access.
3. For the public rollout, configure and verify Razorpay **live** credentials and a matching live webhook. Check the current API image ID, healthy containers and database free space without printing secrets. Back up the production database with `pg_dump -Fc` and verify the archive listing. Apply only `/root/knock-business-plans-release-20261230/business-plans.sql` in one transaction; do not run the full migration and catalog seed for this scoped change.
4. Build and upload an Android AAB with a new Play version code, signed by the established upload key. Test via the internal track. Coordinate app availability with the API switch so older installed clients cannot begin an unsupported paid flow.
5. Switch the API service with an image override using `anticlock-api:business-plans-candidate-20261230`, retaining the previous image tag `anticlock-api:before-business-plans-20261230`. Set `KNOCK_RAZORPAY_MODE=live` and enable business publication payments in the Compose environment. Verify `/health`, `/v1/payments/config`, and a controlled live checkout before opening onboarding broadly.
6. Roll back by switching the API image override to `anticlock-api:before-business-plans-20261230` and disabling new business checkout. The new nullable columns can remain. Do not roll back the database with a full restore after user activity.

Test-mode payments are not live charges. A test-mode pass establishes gateway integration behavior, but it does not prove that live credentials, webhook configuration, or settlement work.
