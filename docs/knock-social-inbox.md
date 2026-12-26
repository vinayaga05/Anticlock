# Knock Social Inbox · Phase 4

Social Inbox in **Knock Messages** shows public comments and replies on posts published through Social Studio. An active business owner, admin or content creator can open the business's threads and see the source platform, account, post and comment. Read state belongs to each team member. A generic push opens the matching thread after Knock rechecks the signed-in account's access. See the [reply setup](knock-social-replies.md) for public replies, private contact consent and delivery checks.

## Configure the API

Build the contracts and run the existing database migration with `pnpm db:migrate` before starting the updated API. The migration installs the post mappings, event queue, poll checkpoints, threads, read state and quota counter used by the worker. Deploy the matching Knock app build to see the native inbox.

Use the OAuth credentials and token encryption key from the [connection setup](knock-social-studio-oauth.md). Store secrets only in the API environment. Both master flags and the relevant connection and provider inbox flags must be enabled for imports.

| Setting | Default | Purpose |
| --- | --- | --- |
| `SOCIAL_STUDIO_ENABLED` | `false` | Social Studio API and worker access |
| `SOCIAL_STUDIO_INBOX_ENABLED` | `false` | Social Inbox API, webhook receipt and comment synchronization |
| `SOCIAL_STUDIO_FACEBOOK_INBOX_ENABLED` | `false` | Facebook Page subscriptions, webhooks and reconciliation |
| `SOCIAL_STUDIO_INSTAGRAM_INBOX_ENABLED` | `false` | Instagram professional account subscriptions, webhooks and reconciliation |
| `SOCIAL_STUDIO_YOUTUBE_INBOX_ENABLED` | `false` | YouTube comment polling |
| `SOCIAL_STUDIO_META_WEBHOOK_VERIFY_TOKEN` | Empty | Independent secret shared with the Meta App Dashboard during HTTPS callback setup |
| `SOCIAL_STUDIO_YOUTUBE_COMMENT_SCOPE` | `false` | Includes `youtube.force-ssl` in Google consent for authorized comment polling |
| `SOCIAL_STUDIO_YOUTUBE_INBOX_DAILY_QUOTA` | `2500` | Daily comment API budget across worker replicas, resetting at midnight Pacific time |

Enable one provider at a time in staging. The inbox uses confirmed Studio deliveries and their provider post or media IDs. Test with a Studio-published post visible to the test commenter on the original platform.

### Facebook Pages and Instagram

Use the same Meta app and app secret as the OAuth integration. Generate a separate random verification token in the API secret store and enter it in both webhook setup screens. Register the following callback under the HTTPS **API** host. The host below is the template default.

```text
https://api.anticlock.online/webhooks/studio/meta
```

- **Facebook Pages** — choose the **Page** object and subscribe to `feed`. Enable payload values when configuring the webhook. Add `pages_manage_metadata` and `pages_read_user_content` alongside `pages_show_list` and `pages_read_engagement`. Reconnect through **Connected Accounts** with a Page user who has moderation access or full control. The worker subscribes selected Pages with their Page access tokens and checks the subscription daily. [Page webhook setup](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-pages/) · [Page comment read requirements](https://developers.facebook.com/docs/graph-api/reference/object/comments/)
- **Instagram professional accounts** — open **Configure webhooks** under **API setup with Unified login** and select `comments`. Add `instagram_manage_comments` to the login configuration alongside `instagram_basic`, then reconnect. The worker uses the portfolio's Business Integration System User Access Token to subscribe each selected Instagram account directly on Graph v27.0 and recheck it daily. [Unified Login webhook setup](https://developers.facebook.com/documentation/instagram-platform/webhooks/setup#unified-login) · [Instagram comment permissions](https://developers.facebook.com/documentation/instagram-platform/webhooks/fields)
- The callback answers Meta's GET challenge only for the configured verification token. The POST route verifies `X-Hub-Signature-256` over the exact bytes with the Meta App Secret. Permit unauthenticated GET and POST from Meta at the edge, preserve the request bytes and signature header, and bypass caches. Avoid logging callback queries, request headers, bodies, comment text, tokens or outbound request URLs with authentication values. [Meta webhook verification](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/)
- Complete the applicable Advanced Access, App Review, business verification and test-asset setup in Meta. If another feature shares your Meta app, review its existing webhook topics before modifying subscriptions in the dashboard.

The API commits normalized event IDs before acknowledging a batch. It uses the provider, connected account and tracked object ID to route each event. Photos, videos, and Reels can have alternate Facebook object IDs. Unmatched receipts expire after 48 hours, including receipts still waiting for a publish record that never matches. The queue contains IDs and ordering metadata. The worker reads current comments from Graph and reconciles visible replies and missing content separately.

### YouTube channels

1. Enable **YouTube Data API v3** in the Cloud project and complete OAuth verification as applicable. Set `SOCIAL_STUDIO_YOUTUBE_COMMENT_SCOPE=true` and reconnect with the channel owner. Keep the existing `openid` and `youtube.readonly` scopes for identity and channel checks. The Google consent screen describes `youtube.force-ssl` as a broader grant. Phase 4 uses it for comment reads. [YouTube comment thread authorization](https://developers.google.com/youtube/data/reference/rest/v3/commentThreads/list)
2. The worker polls `commentThreads.list` for each mapped video ID and uses `comments.list` for additional replies. Checkpoints and overlap review recent and older threads. Polls can back off for disabled comments, quota, or transient provider errors. [Thread reads](https://developers.google.com/youtube/data/reference/rest/v3/commentThreads/list) · [Reply reads](https://developers.google.com/youtube/data/reference/rest/v3/comments/list)
3. Keep the configured inbox quota within the Google project's quota after accounting for other consumers. The default inbox budget is 2,500 units per Pacific day for comment reads and their channel checks. Google counts even rejected requests toward quota. Check the actual project allocation before raising the budget. [YouTube quota costs](https://developers.google.com/youtube/data/determine_quota_cost)

## Retention and rollback

- Monitor `studio_social_inbox_health` for due scans, sync status counts and the oldest unprocessed webhook. `studio_social_inbox_worker_error` and `studio_social_push_retry` indicate retryable worker or push failures without logging comment content.

- The API keeps an authenticated per-business view of imported records. Disconnecting cascades deletion of that connection's local inbox posts, threads, comments, and associated notification records. Inspect Meta or Google settings to revoke the external grant as appropriate. A notification already received can remain in the device tray and requires live access to open its thread.
- The YouTube inbox discards comment records 29 days after the last observation if they cannot be refreshed. Use the project's published privacy policy to explain provider data, purpose, retention, access revocation, and deletion procedures. [YouTube API developer policies](https://developers.google.com/youtube/terms/developer-policies)
- Disable a provider inbox flag and restart the API to pause that provider. Disable the master inbox flag to pause all providers. Remove webhook topics in Meta's dashboard if retiring external delivery and confirm the effect on other integrations on the app. Inspect last sync, subscription state, queued events, daily quota use and authorization before restoring service. Keep additive database tables in place for rollback.

## Verify staging

1. Run the provider fixture tests below. Verify a Meta test challenge on the deployed API. Confirm that a tampered payload is rejected and valid retries produce a single imported record. Check the edge and API logs for sensitive values.
2. Use eligible staging accounts to publish marked test posts through Studio. Verify real Facebook Page post, photo and Reel identifiers and Instagram feed and Reel identifiers against inbound events. Create, edit and delete comments and replies on the original platforms. Confirm that each result appears under its correct post and account.
3. On YouTube, test a video with several pages, a late reply to an old comment, disabled comments and a revoked grant. Verify cursor recovery after worker restart, limited retries and quota rollover.
4. Sign into Knock as two authorized team members and a separate business. Check list, details, read counts, permission removal, and disconnect. On physical iOS and Android devices with FCM configured, verify generic notification delivery and that tapping the notification when running, backgrounded or cold-started takes the currently authorized member to the correct thread. Repeat after revoking staff access.
5. Record live results and enable production imports per provider only after staging passes. Local fixture results leave live webhooks, real polling, and device push delivery pending.

```sh
node --import tsx --test apps/api/src/social-studio/inbox/meta.test.ts apps/api/src/social-studio/inbox/youtube.test.ts
```
