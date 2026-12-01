# Clips, Flash search, Knock messages, and Saved verification

Session: 30 November–1 December 2026. Changes are local; no production deployment was performed.

## Root causes and fixes

| Area | Confirmed cause | Change |
| --- | --- | --- |
| Publisher photos | Business cards preferred obsolete embedded URLs over current `logoMediaId`; several views rendered images without error fallback and retained copied publisher metadata. | Resolve current personal/business publishers centrally, render the shared avatar with initials fallback, patch cached publisher cards after edits, and refresh canonical profile data in Clips and chat. Video source objects are preserved. |
| Follow restarts video | Follow mutations reset entire content/reel caches. Their `social.changed` SSE events reset those caches again, removing the playing row. | Patch relationship metadata and invalidate without active media refetch. Scope SSE relationship events. Revoke restricted private content immediately without purging unrelated public clips. |
| Chat notifications/read counts | Stream reads did not acknowledge API notification records; taps prematurely cleared notifications; separate badges could revert to stale connection-time totals. | Acknowledge exact loaded message IDs after visible chat reads; use a Stream message cursor; persist receipts under per-message database locks to handle delayed webhooks. Guard account changes and reconcile badge totals from Stream with stale-result protection. |
| Flash people search | No shared profile suggestion endpoint or field existed. | Add authenticated name/username search with optional `@`, exact username ranking, block/inactive filtering, and safe basic private-profile cards. Add debounced suggestions with request cancellation, separate query keys, loading/empty/error/retry, and profile navigation. Search pauses covered feed media. |
| Messages people search | Only already-loaded conversation metadata could be searched. | Add Conversations and People groups, paginate existing conversations while searching, use shared discoverable profiles, exclude own identities, and open the existing deterministic direct channel. Keep the accepted-follow requirement and explain denials. |
| Saved Clips | Clip bookmarks lived in a screen-local map; Settings read local engagement records. The existing database save constraint allowed only events and products. | Add authenticated save/status/paginated list APIs, extend the save constraint to clips, use unique account/clip saves, optimistic bookmark rollback, server-backed Settings results, exact clip navigation, and immediate cache eviction for deletion/privacy changes. |

## Automated and service verification

- Final integrated mobile regression run: 17 suites, 95 tests passed, 0 failed. Further focused chat connection-lifecycle checks also pass.
- Final integrated PostgreSQL run: 36 tests passed, 0 failed, 0 skipped across content publishing, profile connections/privacy, profile search, notification reads, and notification delivery bookkeeping. Tests use isolated synthetic accounts and the actual API/service/database implementation.
- Real Stream service: two fresh QA accounts verified accepted-follow enforcement, simultaneous reciprocal channel creation resolving to one channel, server unread count 2, reading the first message retaining the newer unread count 1, and reading the newest message clearing count 0. Push was intentionally skipped. Temporary Stream fixtures were cleaned up.
- Playback regression verifies the same decoder instance and video URI, 12-second position, playing state, and mute state through Following, Requested, and failed request states.
- Database saves are checked across independent requests, concurrent duplicate saves, account isolation, newest-first ordering, submillisecond cursor boundaries, deletion, and privacy revocation. These are persisted server records, not UI-only state.
- Search checks cover exact username ranking, `@` normalization, literal wildcard characters, blocked/inactive users, private profile field allowlisting, changed avatars, and older responses arriving after the current search.
- Media byte-range regressions: 4 tests passed.
- API typecheck passes. The full mobile typecheck has existing unrelated errors in community screens, StoryCreator test typing, MyTrips icon typing, publishingHooks timer typing, cloudflareVideos URL typing, and engagementRepository typing. No diagnostics were reported in the new feature files.

## Runtime device verification

Separate QA applications were built from source and installed on Pixel 10 Pro API 37.1 (Android release variant) and iPhone 17 Pro Max iOS 26.3 (Debug simulator). The original app packages and sessions were preserved.

Verified on both platforms:
- QA publisher photo displays in Clips, Flash composer/header, profile suggestions, profile pages, conversation rows, and chat header.
- Follow/Unfollow updates without returning to the poster or restarting the visible video. iOS native state inspection additionally confirmed only the foreground player runs; hidden players' native positions remain unchanged after navigation.
- Flash `@username` suggestions show the correct profile and open it.
- Messages search displays both Conversations and People. Selecting People reopens the existing direct channel and preserves its message history.
- A clip saved through iOS appears in Android Settings → Saved after a full Android app restart. Tapping Saved opens the selected clip on both platforms. An independent HTTP request also confirmed the saved database record. After restarting iOS, the bookmark still showed Saved; native Unsave changed it to an outline Save control and an independent API request confirmed the server list was empty.

Two native accounts were exercised: Alice on iOS sent actual Stream messages to Bob on Android. Before reading, Android displayed Messages/header/conversation unread 1 and Knock total 4 (one message plus three activity notifications). Opening the conversation displayed the messages and cleared Messages/header/conversation to 0 while Knock retained activity count 3. Stream and the API both confirmed unread 0, with persisted exact-message receipts for both messages. The remaining activity count 3 survived a full Android restart. Signed webhook replay into localhost correlated the actual Stream message IDs with local notifications, because the live webhook cannot address a local API. This validates the native send/read and server persistence flow; it does not validate remote push delivery.

Runtime testing found and fixed two additional defects: SavedHub's static content wrapper had no height, collapsing its list; the local media endpoint omitted byte ranges required by AVPlayer. SavedHub now fills its viewport. The media endpoint now returns verified HTTP 206 and the exact two bytes for AVPlayer's probe, with four regression tests covering valid/invalid ranges, HEAD, and If-Range. Both native players subsequently loaded and played the test video. Automatic chat updates also incorrectly activated iOS RefreshControl and displaced rows; background updates now retain rows while only a user pull animates that control, with focused regressions. A full restart cleared the development-only hook-signature Fast Refresh interruption after adding that state; connection lifecycle tests pass.

## Main implementation files

API:
- `apps/api/src/publishing/publisher.ts`
- `apps/api/src/social/ProfileFollowService.ts`
- `apps/api/src/realtime/contentEvents.ts`
- `apps/api/src/profiles/ProfileSearchService.ts`
- `apps/api/src/routes/profiles.ts`
- `apps/api/src/content/ClipSaveService.ts`
- `apps/api/src/lib/mediaFileResponse.ts` and `apps/api/src/routes/media.ts`
- `apps/api/src/routes/content.ts`
- `apps/api/src/notifications/NotificationService.ts`
- `apps/api/src/routes/notifications.ts`
- `apps/api/src/routes/stream-chat-notifications.ts`
- `apps/api/src/db/schema.ts`, `apps/api/src/db/migrate.ts`, and `apps/api/src/db/migrations/message-notification-reads.sql`

Mobile:
- `apps/mobile/src/features/reels/screens/ReelFeedScreen.tsx`
- `apps/mobile/src/shared/api/profileFollows.ts`, `relationshipCache.ts`, `profileSearch.ts`, `clipSaves.ts`
- `apps/mobile/src/shared/publishing/ProfileAvatar.tsx`, `profileAvatarCache.ts`
- `apps/mobile/src/features/flash/components/FlashProfileSearch.tsx`, `FlashPostCard.tsx`
- `apps/mobile/src/features/flash/screens/FlashFeedScreen.tsx`, `SavedHubScreen.tsx`
- `apps/mobile/src/features/messages/components/KnockChatList.tsx`, `KnockNotificationsList.tsx`
- `apps/mobile/src/features/messages/screens/ThreadScreen.tsx`, `InboxScreen.tsx`
- `apps/mobile/src/features/messages/useConversationReadReceipt.ts`
- `apps/mobile/src/shared/hooks/useKnockUnreadCounts.ts`, `useNotificationSetup.ts`
- `apps/mobile/src/shared/navigation/rootNavigation.ts`, `FloatingPillTabBar.tsx`
- Profile, business profile, authentication, shared header, realtime, contracts, and targeted regression tests.

## Deployment and limits

Run the API database migrator before releasing the server/mobile updates. It extends `explore_saves` to accept clips and creates `message_notification_reads`. Migrations were applied and rerun on the disposable QA database only.

FCM/APNs delivery and actual foreground/background/terminated notification taps remain unverified: Firebase admin credentials are unavailable in this local environment. The verified real Stream test used `skip_push`; push-routing logic has regression tests. Production webhook and push configuration must be checked in the deployed environment before claiming end-to-end push delivery.

Managed avatars use immutable public media URLs. A changed or removed managed avatar resolves from current profile data. A legacy external URL that has expired cannot be regenerated without its original media asset; the UI safely displays initials. Other accounts receive current photos through profile polling or list/feed refresh rather than a dedicated avatar-change push event.

## Cleanup status

The separate Android/iOS QA installs were removed, temporary API/Metro/proxy services were stopped, emulator proxy/port forwarding was restored, and original production API/Firebase source configuration was restored exactly. The original installed apps and sessions were preserved. The standard Android release APK was rebuilt successfully after restoring the production API and original Firebase configuration; its package is `com.anticlock.app`, and release cleartext remains disabled.

External Stream cleanup remains pending explicit approval. Automatic approval review rejected permanent deletion even after verifying that these identities and their only channel were created in this run and contain only QA content. No external records were deleted.

- QA Alice Stream user: `a15d9a8e-f1be-4c71-8e1a-37ea51742dbd`
- QA Bob Stream user: `8d8e4433-c571-43c3-b7a1-bf8a7d04ec24`
- Sole QA channel: `profile-088eef2c489754833e437519bb8ad0d0c88df625540dc054`
- Three channel messages: automatic welcome, “QA cross-device read receipt check”, and “QA live unread check 2”.

Release artifact: `apps/mobile/android/app/build/outputs/apk/release/app-release.apk` (arm64). It was built, not deployed or installed over the original app.

## Concurrent workspace changes

After the tested bundle/source snapshot was captured, another task changed `KnockChatList.tsx`, `useKnockUnreadCounts.ts`, and `useNotificationSetup.ts` to introduce group chat. Those edits were preserved. The 95-test integrated run, focused 25-test chat run, native direct-message walkthrough, and release bundle described above cover the six requested direct-message/media/search/save fixes before those later group-chat integrations. The release includes manual-only RefreshControl behavior and Conversations/People search. The later group-chat work was not verified in this task and is not represented as part of these results.
