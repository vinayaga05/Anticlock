# Mobile environments

Production is the default. Do not edit an API boolean to switch environments.

| Environment | Metro | API | Saved data |
| --- | --- | --- | --- |
| Production | 8081 (or any ordinary debug/release launch) | https://api.anticlock.online | Original production store |
| Development | 8082, debug builds only | Local Docker API on port 4000 | Separate development store |

Start the desired Metro server from the repository root:

```sh
pnpm --filter @anticlock/mobile start:production
# In a second terminal, launch the production-connected debug app:
pnpm --filter @anticlock/mobile ios:production
```

For local development:

```sh
docker compose up -d
pnpm --filter @anticlock/mobile start:development
# In a second terminal:
pnpm --filter @anticlock/mobile ios:development
```

Android has matching `android:production` and `android:development` scripts. Android emulator requests use `10.0.2.2:4000`; iOS simulator requests use `localhost:4000`. A physical development device uses the host from its Metro URL on port 4000. Production API selection never follows a developer's LAN address.

The dedicated development Metro port is an explicit debug-only selector. Release bundles always resolve to production, even if built using a development server. Switch by fully relaunching through the matching command, rather than Fast Refresh or editing source. The environment stays fixed for the entire JS runtime, so React Query and in-memory feed state are recreated on a switch. Each environment requires its own backend account/session.

The production MMKV ID is unchanged, preserving existing production data. Development uses separate MMKV files for sessions, drafts, cart, profile choice and pending links. New sessions also record their API origin, preventing an accidentally copied development session from being sent as a production login. Existing production sessions retain the normal server revalidation flow. A local test login saved before separation may need to be replaced with a normal production sign-in; that does not imply production posts were removed.

Docker development services remain local. This change does not deploy, migrate or seed the hosted production backend, or copy local influencer fixtures into it.

## Verification on 2026-12-11

- 143 regression tests passed across authentication, session storage, cart, Clips and Flash; five additional runtime-environment wiring tests passed. The focused environment/storage suite has 19 tests, overlapping those totals.
- Mobile TypeScript and `git diff --check` passed.
- Both Metro servers answered independently on 8081 and 8082. Local Docker was stopped during the final production check; production health still returned 200.
- The simulator was opened against production and reached sign-in. The user cannot sign in right now, so authenticated Clips playback and Flash loading remain unverified.
- Production `/v1/content/feeds/clip` and `/v1/content/posts?format=flash` returned 401 without a token, as expected. The separate legacy anonymous `/v1/content/feeds/flash` endpoint returned 500 on two checks. That route is not the Flash screen's authenticated query; server logs and signed-in feed verification are required before declaring production healthy end to end. No production configuration, schema or content was modified.

## Physical iPhone 16 follow-up on 2026-12-11

- iPhone Use reproduced the Clips SQL failure and Flash's bundled Ravi Kumar sample posts in an existing signed-in production session.
- Production API logs and database inspection confirmed schema drift: the deployed API expected missing `content_posts.headline`, `content_containers.headline`, and `providers.listing_review_status` columns.
- Before repair, a production custom-format database backup was saved as `/root/anticlock-before-feed-repair-20261211.dump` (2,106,173 bytes); `pg_restore --list` successfully parsed its 1,030-line archive listing. This validates the archive structure, not a full restore drill.
- Applied only those additive column definitions from the existing News and business referral migrations, inside transactions with a five-second lock timeout. No content rows were removed, no session was replaced, and no general deployment or full migration batch ran.
- After refreshing on the iPhone, Clips loaded Sharmila's production post and played its four-second video; Flash loaded Alex Santha Kumar A's production post. Other production features have not been certified: logs also contained missing `fulfillment_type`, `payment_hold_until`, and `referrer_id` errors outside this feed repair.
- The Flash source now restricts every API feed tab to the current API result and shows a generic failure plus retry action on API errors, including failed revalidation with cached data. This client change requires an updated mobile build; it was not installed as part of the production database repair.

## Influencer and Add Business recovery on 2026-12-11

- The iPhone 16 reproduced an Influencer `Unexpected server error`. Production had no `influencer_applications` table, no business referral columns on `provider_applications`, and no `provider_application_documents.applicant_id`. These were deployment/schema omissions, independent of the mobile environment selector.
- Compared SHA-256 hashes of the running API's `razorpay.sql`, `influencer-applications.sql`, and `business-referrals.sql` with this checkout before applying them. Applied those existing migrations in a single transaction, then the existing ownership-transfer and publication-checkout migrations in a second transaction. Both used `ON_ERROR_STOP` and a five-second lock timeout. The previously verified production database backup preceded these repairs. The referral migration preserved visibility for 26 already-approved active businesses.
- The active API release is `/opt/apps/Anticlock-release-a275161`, using `/opt/apps/Anticlock/.env.production`. The older `/opt/apps/Anticlock` checkout is not the running release. Before container recreation, compared resolved Compose environment with the running API; the identity encryption key was the only application environment change.
- Configured the previously absent 32-byte `INFLUENCER_IDENTITY_ENCRYPTION_KEY` in the existing production environment file, retained mode 0600, and recreated only `api` using the existing image with `--no-deps --no-build`. No existing identity evidence existed. Keep this key stable and include it in the normal protected environment backup process; never replace it during deployments. Pre-change environment and Compose backups are under `/root/knock-*-before-identity-repair-20261211*`.
- API became healthy and public `/health` returned 200. iPhone verification: Influencer application loaded, selecting Passport enabled the image chooser; Add Business created a draft, loaded service categories, saved Home Cleaning & Cooking, and opened the eight-step business form. No identity document was uploaded, application submitted, business published, account approved, or payment attempted. The empty business draft remains available for the user.
- Ten focused mobile tests passed across business draft creation, service selection, and influencer business referrals. Local Docker was stopped, so database integration suites were not rerun during this recovery. Payment processing, review decisions, and approved influencer earnings were not certified by these entry-flow checks.
- Deployments must run the migrations from the same newly built API revision before recreating the API. A public health response alone does not establish schema compatibility; verify signed-in application reads and draft writes after deployment.
