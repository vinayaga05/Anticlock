# Knock Analytics and Crashlytics

Knock uses separate, off-by-default installation preferences for usage analytics and crash reports. Find the switches under **Data sharing** in Account Settings or **Data sharing options** at sign-in. Opting in before requesting a code makes the complete OTP flow eligible for measurement. Firebase supplies automatic first-open and session events. Knock reports the visible navigation destination through React Navigation. The app uses an internal UUID for signed-in analytics and crash identity and clears it on session loss, logout, or a switch to an anonymous session.

The client registry validates every outgoing event and strips fields outside the event schema, including nested item fields. Screen names come from fixed labels, with coarse names for health and private conversation routes. The SDK receives no route parameters, search terms, phone numbers, codes, private captions or messages, exact locations, addresses, credentials, provider or specialty identifiers, or raw error messages. Ad storage, ad personalization, ad user data, and ad identifiers are disabled. Crash context contains `app_build`, `app_version` and `visible_screen`. Application diagnostics use fixed error codes. The pinned Crashlytics patch replaces its raw JavaScript handlers with the app's sanitized fatal path. JavaScript frames retain release bundle positions for source-map lookup. Keep each build's Hermes source map alongside its native symbols.

Native Crashlytics automatic upload stays off. Cold launch sends cached reports only when Crash reports was already enabled. Turning it off clears identity and requests deletion of cached reports. A transmission the SDK already started can complete. Consent-gated manual reporting limits the accuracy of crash-free metrics. [Firebase crash-free metrics](https://firebase.google.com/docs/crashlytics/crash-free-metrics)

## Event schema

Required parameters are listed before optional parameters. All money reported to GA4 is in rupees. The app uses confirmed results, active impressions, or explicit UI boundaries to emit the events.

| Event | Parameters | Boundary |
| --- | --- | --- |
| `screen_view` | `screen_name`, `screen_class` | Initial visible route and each new visible route key, including tab switches, deep links and back navigation |
| `otp_requested` | `method=phone_otp` | Accepted backend challenge. An explicit resend can create another challenge |
| `sign_up`, `login` | `method=phone_otp` | Accepted OTP verification classified by the backend insert result |
| `otp_failed` | `phase=request\|verify`, `reason_code` | Terminal request or verification error. Canceled and superseded operations are ignored |
| `clip_impression`, `clip_complete` | `entry_point`, optional `content_id` | Committed visible Clips page and qualified end of playback |
| `clip_start` | `entry_point`, optional `content_id` and `time_to_first_frame_ms` | First visible frame. Latency is available on qualifying in-feed swipes |
| `clip_watch_summary` | `entry_point`, `watch_ms`, optional `content_id` | One per ended impression while the app can report it |
| `post_view` | `surface` | Visible Flash feed row or opened Flash post |
| `content_engagement` | `content_type=clip\|post`, `surface`, `action=like\|comment\|save\|follow\|share` | Confirmed interaction, including successful sends from the Knock share sheet |
| `search_performed` | `surface`, `outcome=results\|empty\|failed`, `result_count_bucket` | First settled results for the current debounced query and filters on Search, Needs or Shop |
| `service_detail_view`, `booking_start` | `surface` | Available marketplace service detail or entry to an eligible booking form |
| `view_item`, `add_to_cart`, `begin_checkout` | `commerce_type=shop`, `currency=INR`, `value`, `items[]` with `item_id`, `price`, `quantity` | Eligible product detail, cart addition, and nonempty eligible checkout. Demo products are excluded |
| `payment_canceled`, `payment_failed` | `commerce_type=shop\|paid_booking`, `reason_code` | Classified Razorpay SDK callback. An unresolved callback remains subject to backend verification |
| `purchase` | `transaction_id`, `commerce_type`, `currency=INR`, `value`, `items[]`, applicable `tax` and `shipping` | Backend observes a committed, fulfilled, verified paid transition for a physical Shop order or in-person booking |
| `refund` | Original `transaction_id`, `commerce_type`, `currency=INR`, confirmed amount or allocated item/value details | Backend observes a processed Razorpay refund on a previously dispatched purchase |
| `referral_share` | `channel=more\|copy_link\|copy_code` | Confirmed iOS share sheet activity or successful clipboard action. External WhatsApp/SMS handoffs and Android share sheet dismissal have no delivery confirmation |
| `referral_qualified` | No custom parameters | Reward issued for a claim tied to an attributable qualifying booking |
| `business_submission` | `entry_point=provider_onboarding` | Successful provider application submission, including an assigned owner submitting a referred application |
| `business_approved` | No custom parameters | Committed admin approval audit on a consented submission |

`surface` values are `clips`, `flash`, `search`, `profile`, `share`, `needs`, and `shop`, according to the event. Clip entry points are `clips_feed`, `flash`, `profile`, `search`, `share`, and `other`. Search buckets are `zero`, `1_5`, `6_20`, `21_plus`, and `unknown` for failures. OTP reason codes are `invalid_input`, `invalid_code`, `expired`, `rate_limited`, `disabled`, `timeout`, `network`, `unavailable`, and `unknown`. Payment reason codes are `user_canceled`, `network`, `declined`, `sdk_error`, and `unknown`.

Each Clips impression uses an internal clip ID and page instance. Playback samples must belong to the active instance and advance while the native player is playing. Pausing, buffering, seeking, swiping away and backgrounding break continuity. Completion requires an end callback and coverage of at least 95% of the distinct media timeline. Loops can add active watch time and still produce at most one completion per impression. First-frame latency measures JavaScript-observed gesture start to the visible video surface reveal, using AVPlayerLayer readiness on iOS and Media3 render completion on Android. Initial launches and interrupted swipes lack a swipe latency sample. An OS termination can end the process before it sends a summary.

## Server setup and delivery

1. Apply the standard API migrations with `pnpm db:migrate` in the target environment. The migration creates Firebase attribution, revocation, and outbox tables.
2. Register the Staging and Debug Firebase apps and provision their project files. Enable Analytics and Crashlytics and download refreshed configs for the existing production apps. Follow [Knock Firebase builds](knock-firebase-builds.md) for file paths, API origins, build and signing commands, DebugView, and symbol uploads.
3. For each Staging Firebase app stream, open **GA4 Admin → Data streams → app stream → Measurement Protocol API secrets** and create a secret. Configure `KNOCK_GA4_STAGING_IOS_FIREBASE_APP_ID`, `KNOCK_GA4_STAGING_IOS_API_SECRET`, `KNOCK_GA4_STAGING_ANDROID_FIREBASE_APP_ID` and `KNOCK_GA4_STAGING_ANDROID_API_SECRET` on the staging API. Supply the matching four `KNOCK_GA4_PRODUCTION_*` variables for production when ready. Keep the secrets in backend configuration. [Google Measurement Protocol setup](https://developers.google.com/analytics/devguides/collection/protocol/ga4/reference?client_type=firebase)
4. Set `KNOCK_GA4_MODE=validate` on staging and complete fresh, consented Razorpay test checkouts. The worker sends to Google's validation endpoint and records `validated` when it receives no validation messages. Validation checks payload structure. Confirm configured credentials and reporting separately. [Google validation guide](https://developers.google.com/analytics/devguides/collection/protocol/ga4/validating-events?client_type=firebase)
5. Set staging to `KNOCK_GA4_MODE=collect`, use ordinary device launches and fresh transactions, and verify the events in GA4. Previously validated rows are terminal. Razorpay test checkouts use staging streams, and live checkouts use production streams. Wait for staged verification before enabling production delivery. `off` is the default. [Google reporting verification](https://developers.google.com/analytics/devguides/collection/protocol/ga4/verify-implementation?client_type=firebase)

The app attaches the Firebase app ID, app instance ID and available SDK session ID while Analytics is enabled. Checkout proceeds when attribution is unavailable. Opt-out revokes pending attribution for the authenticated account and installation, with retries on foreground or a later authenticated launch when necessary. A request already handed to Google cannot be recalled. An offline opt-out takes effect on the server when the API receives it.

The worker polls committed state every 15 seconds and claims outbox work with a two-minute lease. A unique event-name and source key prevents a second dispatch row for the same purchase, processed refund, referral claim, or approval. Shop and booking purchases use the opaque checkout ID as `transaction_id`. For Shop, `value` is the sum of persisted unit price × quantity and tax and shipping are separate. A paid booking uses a coarse `in_person_booking` item ID. A partial Shop refund without a verified line allocation reports `refund_amount`. Configure that custom metric for reporting such refunds.

HTTP requests time out after eight seconds. Network errors, 429 and 5xx retry with backoff for up to eight failures and within the event's 71-hour window. An interrupted response can cause another delivery attempt with the same transaction ID. An `accepted` row confirms a successful HTTP response. GA4 reporting must be checked in the property. The order and payment records remain the source of financial totals.

Inspect counts without reading customer or installation identifiers.

```sql
SELECT event_name, status, count(*)
FROM firebase_analytics_outbox
GROUP BY event_name, status
ORDER BY event_name, status;
```

## GA4 Explorations

In **Admin → Custom definitions**, register the event-scoped dimensions `surface`, `entry_point`, `content_type`, `action`, `outcome`, `result_count_bucket`, `phase`, `reason_code`, `commerce_type` and `channel` as needed. Register `time_to_first_frame_ms` and `watch_ms` as millisecond metrics and `refund_amount` as a currency metric. Keep transaction IDs and content IDs out of custom dimensions.

| Exploration | Steps and denominator |
| --- | --- |
| OTP conversion | Closed funnel from `otp_requested` to either `login` or `sign_up`, filtered to `method=phone_otp`. Use unique opted-in users entering the request step as denominator. Break out verified login versus signup and review `otp_failed` by phase and reason in a separate table |
| Clips start and completion | Free-form event counts for `clip_impression`, `clip_start`, and `clip_complete`. Calculate starts ÷ impressions and completions ÷ starts for the same period and entry point. Use event counts to account for users viewing multiple clips |
| Clips first-frame latency | Break down `clip_start` with recorded latency by Platform and App version. Compare average latency and sample counts. Use event export for p50 and p95 if needed |
| Service discovery | Closed funnel from `service_detail_view` to `booking_start`, with unique opted-in service-detail viewers as denominator. Break down by discovery surface |
| Shop conversion | Closed funnel from `begin_checkout` to verified `purchase` with `commerce_type=shop`, using opted-in users who reached the checkout step as denominator. Keep the date window long enough for delayed verification |
| Commerce revenue | Filter `purchase` and `refund` by `commerce_type=shop` or `paid_booking`. Include the custom partial refund amount when reporting Shop refunds without allocation |

Exploration funnels are user-based. The Clips ratios count impressions, starts and completions. If the production app streams use different GA4 properties, build the same Exploration in each property and compare the platform results. [GA4 funnel explorations](https://support.google.com/analytics/answer/9327974)

## Device acceptance checklist

- Run DebugView with a nonproduction Firebase build on each platform. Verify a clean launch, tab changes, nested navigation, deep links and Back. Confirm one manual event per destination transition and inspect allowed payloads.
- For OTP, test cold launch with both switches off, enable Analytics before requesting a code, request and resend, verify an invalid then a correct code, and test a returning user and a new account. Change accounts, sign out, relaunch, and switch each preference independently. Confirm the SDK identity and server attribution follow the corresponding setting.
- For Clips, test slow, rapid and reverse swipes, preloaded and cold media, pause, seek near the end, replay/loop, buffer and background. Compare starts, single completions, summary watch time, and swipe latency samples to what was actually visible. Check Flash and confirm a canceled share or failed send creates no engagement event.
- For commerce, test new and used products plus paid in-person booking, SDK cancellation/failure, app exit before verification, delayed callbacks, duplicate callbacks and replayed webhooks. Check one purchase row per verified checkout and separate validated and collected transactions. Test processed refunds and opt-out before dispatch.
- On each staging release build, enable Crash reports, trigger the staging crash, relaunch, and inspect native and JavaScript stacks. Verify the iOS archive dSYM UUID and Android R8 mapping are associated with the exact tested build. [Build and symbol instructions](knock-firebase-builds.md#crashlytics-validation-and-symbols)

## Local verification

- The focused mobile run passed 278 tests across 26 suites. The mobile TypeScript check, API and contracts builds, and both production-mode Metro bundle checks passed.
- Android arm64 Debug and iOS arm64 simulator Debug builds passed. The Android merged manifest and iOS Debug bundle have default-off Analytics and Crashlytics settings and omit a Firebase configuration when one is absent.
- The Pixel 10 Pro emulator and iPhone 17 Pro simulator reached the sign-in screen with **Data sharing options**. On Android, both switches started off, Analytics opt-in persisted through a cold launch, and each setting could be revoked while the other stayed enabled. These Debug installs had no Firebase project files.
- Four Google Measurement Protocol unit tests and both disposable PostgreSQL Razorpay integration tests passed. Simulated gateway captures covered new and used Shop lines, paid bookings, replays, partial refunds, a transient dispatch error, concurrent outbox workers, approval and installation revocation. These tests used a mocked Google transport.
- The complete API suite reported 351 passes, 23 skips and two existing nutrition qualification fixture failures, also reproduced at committed HEAD.

Staging Firebase files and API secrets are required to verify actual DebugView events, Google validation, GA4 reports, and symbolicated native and JavaScript crashes.

## Changed files

| Area | Files |
| --- | --- |
| Mobile telemetry and preferences | `apps/mobile/src/shared/analytics/` (registry, SDK integration, screen names, data sharing controls, Shop and search helpers, tests), `App.tsx`, `index.js`, `src/shared/context/{AuthProvider.tsx,AuthProvider.profile.test.tsx}`, `src/shared/services/auth/types.ts`, `src/features/auth/screens/LoginScreen.tsx`, `src/features/settings/screens/AccountSettingsScreen.tsx` |
| Navigation and discovery | `apps/mobile/src/shared/navigation/{RootNavigator.tsx,businessNavigation.ts,types.ts}`, `src/features/booking/screens/{SearchScreen.tsx,SearchScreen.test.tsx,ScheduleScreen.tsx}`, `src/features/needs/screens/NeedsScreen.tsx`, `src/features/services/components/ServiceCatalogSearchResults.tsx`, `src/features/services/screens/ServiceCategoryScreen.tsx`, `src/features/shop/screens/ShopScreen.tsx`, `src/features/business-profile/screens/{BusinessProfileScreen.tsx,BusinessBookingScreen.tsx}` |
| Playback and engagement | `apps/mobile/src/features/reels/feed/clipPlaybackTelemetry*.ts`, `src/features/reels/screens/{ReelFeedScreen.tsx,ReelFeedScreen.test.tsx,ReelViewerScreens.tsx}`, `src/features/video/components/VideoPlayer*.tsx`, `src/features/flash/components/{FlashPostCard.tsx,FlashPostCard.test.tsx,FlashShareSheet.tsx}`, `src/features/flash/screens/{FlashFeedScreen.tsx,FlashCommentsScreen.tsx,SharedFlashPostScreen.tsx}`, `src/features/flash/flashVideoHandoff.ts`, `src/features/profile/{components/PublisherProfileView.tsx,screens/UserProfileScreen.tsx}`, `src/features/messages/components/KnockShareSheet*.tsx`, `src/shared/{components/CommentsBottomSheet.tsx,navigation/CommentsBottomSheetHost.tsx,services/contentLikeCoordinator.ts,services/engagementRepository.ts,store/commentsSheetStore.ts}` |
| Checkout, referrals and submission | `apps/mobile/src/shared/{api/providerHooks.ts,store/cartStore.ts}`, `src/features/payments/{PaymentCheckoutScreen.tsx,paymentApi.ts,paymentTelemetry.ts,paymentTelemetry.test.ts}`, `src/features/services/screens/{CheckoutScreen.tsx,ProductDetailScreen.tsx}`, `src/features/referrals/{InviteFriendsSheet.tsx,ReferralScreens.tsx}` |
| Backend and contracts | `apps/api/src/analytics/{analyticsOutbox.ts,measurementProtocol.ts}`, `src/config/measurementProtocol.test.ts`, `src/db/{migrate.ts,migrations/firebase-analytics.sql}`, `src/index.ts`, `src/payments/PaymentService.ts`, `src/routes/{auth.ts,mobile-otp-flow.integration.test.ts,payments.ts,provider.ts,razorpay.integration.test.ts}`, `packages/contracts/src/{analytics.ts,index.ts,provider.ts,razorpay.ts}`, `.env.production.example`, `docker-compose.yml`, `docker-compose.production.yml` |
| Firebase builds and dependencies | `apps/mobile/{.gitignore,firebase.json,package.json,react-native.config.js}`, `android/{build.gradle,app/build.gradle,app/src/main/AndroidManifest.xml,app/src/main/java/com/anticlock/app/KnockBuildInfoPackage.kt,app/src/main/java/com/anticlock/app/MainApplication.kt}`, `ios/{Podfile,Podfile.lock,AnticlockTemp.xcodeproj/project.pbxproj,AnticlockTemp.xcodeproj/xcshareddata/xcschemes/Knock-Staging.xcscheme,AnticlockTemp/AppDelegate.swift,AnticlockTemp/Info.plist,AnticlockTemp/KnockBuildInfo.m,Crashlytics-Debug.xcfilelist,Crashlytics-Release.xcfilelist,select-firebase-config.sh}`, `src/shared/config/{appEnvironment.ts,runtimeEnvironment.ts,runtimeEnvironment.test.ts}`, `src/shared/services/notificationService.ts`, root `package.json`, `pnpm-lock.yaml` and the two pinned dependency patches |
