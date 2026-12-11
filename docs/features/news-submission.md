# Explore News submission

News uses the shared content publishing system (`format: news`). Active personal profiles and active, approved businesses with owner, admin, or content_creator membership can publish. Analyst memberships and foreign profiles cannot publish. The existing `CONTENT_REQUIRE_REVIEW` setting determines whether submission returns `published` or `pending_review`; pending posts enter the existing content moderation queue and stay out of the public News list until approval. Profile privacy and blocking still apply.

## Rollout

Run the normal API migration command before deploying the API: `pnpm --filter @anticlock/api db:migrate`. The idempotent `content-news.sql` migration adds a nullable headline to content containers/posts and extends their format constraints. Deploy the API and contracts before the mobile client. No new environment setting is required. The shared model supports images and video; it has no general source-link field, so the form does not add one.

## Behavior

Nexus → Explore → Create → Add News and the News header plus action open the same composer. A headline (maximum 200 characters) and content (maximum 2,200 characters) are required. An image or video is optional. The shared uploader validates ownership/readiness. Each account's local draft retains text, selected publisher, media and server draft ID across failures and remounts. Retrying reuses the server draft; the existing atomic publishing transaction prevents duplicate posts. A successful response clears the local draft and opens Nexus → Explore → News with the actual status. Public posts appear in the News feed; posts in review appear after approval.

## Verification

Automated checks include both iOS and Android platform settings for menu discovery, eligible/ineligible submission and both server statuses. Composer tests cover required fields, duplicate taps, image/video uploads, failed submissions and retained drafts after remount. Shared publishing protocol tests cover a lost publish response and retry acknowledgment. Real Postgres integration tests exercise submission, headline/body validation, media, repeated and concurrent publication, review approval, anonymous access, impersonation, foreign drafts, inactive accounts and revoked business membership. The complete existing publisher integration suite also runs against the isolated database.

Native acceptance steps (require updated API and signed-in device):

1. As an eligible personal or business profile, open Nexus → Explore → Create. Confirm Add News opens the composer; confirm the News header action opens the same form.
2. Submit blank and whitespace-only fields. Confirm validation, then enter a headline and content. Attach an image or video, or submit text only.
3. Tap Submit repeatedly. Confirm one post. With review disabled, confirm published status, News tab return and the new item. With review enabled, confirm submitted-for-review status and absence from other viewers' feed; approve through the existing moderation endpoint and refresh News.
4. Interrupt connectivity during upload or publish. Confirm text/media remain, relaunch the form and retry. Confirm one post even if the first publish response was lost.
5. Switch to an ineligible profile. Confirm Add News is unavailable. API integration checks must also reject attempts to create/publish as an unowned profile and a business whose membership was revoked.

The production mobile configuration points to the hosted API. Local test results do not prove the production backend has been migrated/deployed.

## Latest local results

- Contracts build and API/mobile TypeScript checks passed.
- 54 targeted mobile tests passed, including iOS/Android platform cases and the News feed.
- All 34 content publisher Postgres integration tests passed, including the four News scenarios.
- Targeted ESLint reported no errors (existing inline-style conventions produce warnings).
- No production API deployment or production migration was performed.

## Local simulator run (2026-12-11)

Started the API, Admin, Postgres and Redis with Docker Compose; all four passed their health checks. Applied migrations successfully, including News. Switched mobile `USE_PRODUCTION_ENVIRONMENT` to false: the iOS simulator uses `http://localhost:4000`, Android emulator uses `http://10.0.2.2:4000`. Metro runs on port 8081 on the host.

On iPhone 17 Pro Max / iOS 26.3, signed in through the local development whitelist account, opened Add News from the Explore creation menu, verified required-field errors, submitted a text News post and observed the published confirmation and the actual post under Nexus → Explore → News. The retained local test post is titled `Local News verification`.

The local API's optional Stream Chat credentials are absent, so messaging/calls are unavailable in this setup. News publishing works independently.
