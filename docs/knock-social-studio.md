# Knock Social Studio implementation plan

Phases 1 through 6 are implemented locally. Use the [OAuth configuration guide](knock-social-studio-oauth.md) to connect Facebook Pages, Instagram professional accounts and YouTube channels. The [publishing and scheduling guide](knock-social-studio-publishing.md) covers write permissions and delivery. The [Social Inbox guide](knock-social-inbox.md) covers comment sync and Knock Messages. The [reply guide](knock-social-replies.md) covers public replies, private contact consent and independent delivery. The [AI suggestions guide](knock-social-studio-suggestions.md) covers the English and Tamil composer flow, activation and data handling. Live provider verification is pending.

## Repository map and boundaries

| Area | Reuse | New work |
| --- | --- | --- |
| Business identity | `apps/api/src/publishing/publisher.ts` resolves active, eligible businesses and `provider_memberships`. Owner, admin and content_creator can publish. Analyst cannot. | `/v1/social-studio` requires a mobile session, rechecks the business on each operation and uses business-scoped database keys. Reserve account management and replies for owner/admin initially. Confirm staff reply policy before enabling it. |
| Sign-in | The Next.js marketing site has no member session. The admin cookie is for staff. Hono `/auth/mobile/otp/{send,verify}`, `/auth/mobile/logout`, `requireAuth`, `mobile_auth_sessions` and the username gate already handle Knock members. | `apps/web/src/app/studio` and a same-origin, allowlisted Next.js API route. Keep bearer tokens in an HttpOnly cookie scoped to the proxy. |
| Storage | `createStorage`, private-documents R2 bucket, local development provider, byte checks, FFmpeg in API image and `storedMediaResponse` for range reads. | Store originals under random business-specific keys. Serve only through authorized endpoints. Do not create public feed or Clip records. |
| Persistence | PostgreSQL, `apps/api/src/db/migrate.ts` and SQL files in `migrations`, `audit_logs`. Existing payments and analytics workers use database rows and leases. | `social-studio.sql` and `apps/api/src/social-studio`. Use the transactional outbox pattern from `analytics/analyticsOutbox.ts`, with separate destination jobs and attempt records. |
| Web UI | Next App Router, Inter, Knock logo, navy, aqua and coral tokens, Lucide. | Responsive composer, publishing history, account capability status and Social Inbox. Share request, preview and validation contracts in `packages/contracts`. |
| Knock inbox | Both mobile platforms use React Native `InboxScreen` → `KnockChatList`, Stream direct chat, group inbox, `useKnockUnreadCounts`, `realtime/contentEvents.ts`, NotificationService, FCM and authenticated tap handling in `useNotificationSetup`. | Keep imported social threads separate from Stream chats. Use one business-scoped thread/read API for web and mobile. Resolve push record, membership and thread again on cold/warm open. Send only generic notifications to currently authorized staff. For eligible private replies reuse `messages/directChatAccess.ts` and StreamChatService. |
| Operations | API starts workers from `apps/api/src/index.ts`, production Compose injects environment, API image contains migrations. | Default off. Keep operational counters and correlation IDs separate from user text, private links and tokens. |

## Delivery sequence

1. **Private drafts** — sign in, select an eligible business, upload and reuse original media, preview shared copy and field overrides, validate planned formats, save and reopen drafts. Test tenant isolation, concurrent edits, incomplete drafts, corrupt media, session revocation and keyboard/mobile layouts.
2. **Connect accounts** — add provider connections, encrypted credentials, single-use OAuth state bound to member and business, PKCE where supported, server-side exchange, consent history, scoped discovery, disconnect and revocation. Distinguish planned platform previews from verified account destinations. Require owner/admin. Gate each operation per provider and project.
3. **Approve and dispatch** — freeze a revision with exact media, effective metadata, posting account, format, visibility and explicit scheduling consent. Record local zone and UTC instant. Atomically enqueue one unique target per revision/account. Cancel pending targets on edit or disconnect, require fresh confirmation. Recheck role, scopes, capability and consent before dispatch. Use bounded rate-aware retry, distinguish upload, submission, processing and publication, preserve remote IDs and alternate mappings. Reconcile ambiguous acceptance before any resend, otherwise show Needs review. Add resumable uploads and explicit compatible renditions.
4. **Social Inbox** — route by unique platform/account/post IDs. Verify webhook challenges and raw signatures, durably deduplicate receipts before acknowledgement, expire unmatched events and reconcile edits, deletions and echoes. Add checkpointed polling, per-staff read cursors, sync health, web and native list/detail, unread updates and authenticated push navigation. Verify same-post and same-author cases across businesses.
5. **Replies** — compute routes per comment at read and send. Require a verified scoped external identity, explicit consent, privacy and block checks for private contact. Contact links never prove identity. Review independent public/private text and track each delivery idempotently, including partial failure. No provider DMs.
6. **Suggestions and rollout** — the optional [AI metadata suggestions](knock-social-studio-suggestions.md) use authorized composer inputs for English and Tamil. Business budgets, editor expiry, and field-by-field review are in place. Studio keeps Social Inbox data outside the suggestion path. Validate live staging accounts, screen readers, and both mobile platforms before enabling operations.

## Provider acceptance gates

No real-account operation has been verified. Keep all provider writes and imports off until the corresponding developer project, grant and staging flows pass.

| Platform | Required checks before enabling |
| --- | --- |
| Facebook Pages | Verify selected Graph API version, Page identity/tasks and Page token. Check pages_manage_posts, read scopes, pages_manage_metadata, pages_manage_engagement and App Review. Test [feed and photo posts](https://developers.facebook.com/documentation/pages-api/posts), video and Reels separately, feed webhooks, alternate IDs, can_comment, public reply and revocation. |
| Instagram professional | Confirm Unified Login provisioning, portfolio identity, instagram_basic, instagram_content_publish, instagram_manage_comments and required access level independently of Page login. Test [container publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing), signed fetch expiry, single image, carousel, Reel status, comment events and replies. |
| YouTube | Verify channel OAuth, youtube.upload and youtube.force-ssl, upload notice, audience and visibility, [resumable insert](https://developers.google.com/youtube/data/reference/rest/v3/videos/insert), processing and native link. Exercise commentThreads and comments pagination, older replies, disabled comments, write quota, revocation and deletion. |
| X | Later rollout. Verify project credits, user OAuth, media/read/write/offline grants, scheduling opt-in, [post and reply eligibility](https://docs.x.com/x-api/posts/manage-tweets/introduction), mention or quote proof, Activity access, search checkpoints and fallback to Open on X. |
| Snapchat | Later rollout. Obtain [Public Profile allowlisting](https://developers.snap.com/marketing-api/Public-Profile-API/GetStarted), test Story and Spotlight moderation separately. Manual handoff needs device testing and must never count as publication. Keep comments and replies disabled. |

## Running the draft workflow

The draft workflow supports private media, one planning preview per network, and the current saved version of each draft. The Publishing view also shows approved revisions and destination progress when using Phase 3. Connected Accounts and publishing have separate provider flags. These milestones run in the web app.

### Configuration

| Where | Variable or dependency | Setting |
| --- | --- | --- |
| API | `SOCIAL_STUDIO_ENABLED` | Defaults to false. Set to true to enable the protected endpoints and orphan cleanup. |
| API | `DATABASE_URL`, `JWT_SECRET`, Knock OTP, existing API prerequisites | Use the target environment's normal API configuration. Only an active, verified member session is accepted. No admin login. |
| API | `MEDIA_STORAGE`, `MEDIA_LOCAL_DIR` | Use local storage only for development. Select r2 for staging and production. |
| API | `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_PRIVATE` | Use the existing private bucket and server credentials. Verify private access and upload, range reads and cleanup in staging. Studio fails closed in production when R2 is unavailable. |
| API | `ffprobe` on PATH | Included via FFmpeg in the API Docker image. Needed for MP4 inspection. |
| Next.js runtime | `SOCIAL_STUDIO_API_URL` | Empty disables both /studio and the proxy. For development use http://localhost:4000. For staging or production use the HTTPS API origin with no path. Configure separately in deploy/web. |
| Test process only | `TEST_DATABASE_URL` | A disposable, already migrated database. Never use the primary database. |

Use the existing project setup and a development database. Run the following from the workspace root, with the database URL exported for both migration and API processes.

```sh
pnpm --filter @anticlock/contracts build
pnpm db:migrate
SOCIAL_STUDIO_ENABLED=true MEDIA_STORAGE=local pnpm dev:api
```

In a second terminal run the web application.

```sh
SOCIAL_STUDIO_API_URL=http://localhost:4000 pnpm --filter @anticlock/web dev
```

Open [Studio](http://localhost:3001/studio) and use the phone number for an existing eligible member. The business must be active and eligible under the same listing rules as Knock publishing. Confirm an analyst cannot open the business. Use a dedicated non-production OTP configuration in development.

### Draft API and operational behavior

All business routes below sit under `/v1/social-studio/businesses`. The same-origin web proxy maps these to `/api/studio/businesses`. The web server exchanges an OTP for a scoped HttpOnly session cookie and forwards the bearer only to allowlisted routes. Confirm OTP rate limits behind the staging proxy before wider access. The API may see a shared web server IP.

| Method | Relative path | Result |
| --- | --- | --- |
| GET | / | Eligible business IDs, names and membership roles |
| POST | /{business}/assets | Raw JPEG/PNG or H.264 MP4. Returns private asset metadata and ID. |
| GET | /{business}/assets/{asset} | Authenticated original, including single byte ranges |
| PUT | /{business}/drafts/{draft} | Client UUID plus version, content and ordered assetIds. Start with version 0. Replaying the same last save is safe. A concurrent edit returns HTTP 409. |
| GET | /{business}/drafts | 25 most recently edited drafts. Pass the next ID as the before query parameter for another page. |
| GET | /{business}/drafts/{draft} | Shared content, plans, overrides, current version and media metadata |

The current upload limits are project choices for this initial buffered upload path. A draft can hold up to ten attachments. Each JPEG or PNG is limited to 5 MiB. Each H.264 MP4 is limited to 32 MiB, one hour and 4096 pixels per side. Videos use a private temporary directory for inspection. Originals are never silently transformed. Preview warnings are editing guidance, not verified provider eligibility. Incompatible drafts can still be saved.

The API startup worker checks for unreferenced originals every 15 minutes in batches of 50. Unattached originals become eligible 24 hours after the most recent upload or reuse. Ready assets belonging to removed businesses are eligible on the next sweep. Failed writes leave durable cleanup metadata. References from drafts and approved revisions preserve their media. Validate the retention period, per-business storage budget and cleanup throughput before opening access to external businesses.

Monitor `studio_request_failed`, `studio_cleanup_failed` and `studio_asset_delete_failed` in API logs. The proxy passes request IDs through. A save records an audit event with business, draft, actor and version. Disabling the Studio API flag pauses new deliveries and asset cleanup. Keep the additive tables intact during rollback. See the [publishing recovery guide](knock-social-studio-publishing.md#recovery-and-operations) for delivery already in progress.

### Phase 1 checks

- Contracts and API TypeScript builds, web typecheck, production Next.js build, filtered frozen lockfile check and git diff whitespace check passed.
- The full migration ran on an isolated PostgreSQL 18 database and ran again with drafts present. The focused API suite reported 11 passing tests including subtests. Two web proxy tests passed. The test database was local, with local private storage.
- Playwright exercised local OTP sign-in, two businesses, draft save and reopen, JPEG, PNG and MP4, byte ranges, all five planning toggles, YouTube title override and reset, audience, private visibility, sign-out and gated screens. The standalone production web build used the isolated test API. Chrome layouts were checked at desktop and 390px with width checks at 320px. No real SMS or social provider requests were used.
- Still pending are Docker image execution, staging R2, real OTP delivery and proxy limits, provider app configuration and all live-account acceptance cases, native UI, push delivery, device and screen-reader testing. No deployment was performed.

To repeat the focused checks, set TEST_DATABASE_URL for the API run and use the workspace TypeScript loader.

```sh
(cd apps/api && node --import tsx --test src/routes/social-studio.test.ts)
node --import tsx --test apps/web/src/app/api/studio/proxy.test.ts
pnpm --filter @anticlock/api build
pnpm --filter @anticlock/web typecheck
pnpm --filter @anticlock/web build
```
