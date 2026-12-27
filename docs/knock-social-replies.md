# Knock Social Inbox replies · Phase 5

Open a comment in **Knock Messages → Social Inbox** or in **Studio → Social Inbox**. An active business owner or admin can review the original comment and choose the delivery routes available for that comment.

| Action | Destination |
| --- | --- |
| Public reply | The original provider conversation, under the connected business account |
| Send in Knock | A private Knock conversation between the business and a selected Knock user |
| Send both | Two independently reviewed messages, with their own audience, delivery state and retry |

In Social Studio on the web, staff can search for a Knock user by name or username and explicitly select the recipient. This selection does not establish that the Knock user is the social commenter; staff should check the recipient shown on the review screen. No social-account verification or contact opt-in is required for this selected-user route. Knock messaging availability, privacy, blocks, and business staff access still apply. Existing queued replies created with the earlier verified-consent workflow retain their original checks. The native mobile reply screen does not yet provide recipient search.

Public reply text has a Knock limit of 1,000 characters. Private message text has a 4,000-character limit. Put any personal contact or order details in the **Private · Knock** message. Verify both previews and their audience labels before approving a combined send.

In the web public reply editor, an owner or admin can request an AI suggestion, choose whether to use it, edit it, and then review and confirm the reply through the normal delivery flow. Requesting a suggestion sends the selected comment text and platform to the configured AI provider; it does not send a reply. Suggestions are not persisted by this feature. Only enable it after reviewing the provider's data handling and the business's privacy notice. The feature is for public comment replies; it does not generate private messages or live-chat replies. Mobile has no suggestion control yet.

## Deploy and configure

Build the shared contracts and run `pnpm db:migrate` before starting the updated API. Deploy the web app and the matching mobile build. Start with all reply flags off and use the normal [OAuth setup](knock-social-studio-oauth.md) and [Social Inbox setup](knock-social-inbox.md) to connect each test business and sync its comments.

| API setting | Default | Purpose |
| --- | --- | --- |
| `SOCIAL_STUDIO_FACEBOOK_REPLY_ENABLED` | `false` | Public Facebook Page replies |
| `SOCIAL_STUDIO_INSTAGRAM_REPLY_ENABLED` | `false` | Public Instagram professional account replies |
| `SOCIAL_STUDIO_YOUTUBE_REPLY_ENABLED` | `false` | Public YouTube channel replies |
| `SOCIAL_STUDIO_PRIVATE_REPLY_ENABLED` | `false` | Private Knock replies and the contact link option in Social Inbox |
| `SOCIAL_STUDIO_INBOX_AI_ENABLED` | `false` | Allow AI public-reply suggestions; also requires `SOCIAL_STUDIO_AI_ENABLED=true` and a configured AI provider |
| `SOCIAL_STUDIO_YOUTUBE_REPLY_DAILY_QUOTA` | `1500` | YouTube Data API quota units reserved by the reply worker and its provider eligibility checks |
| `SOCIAL_STUDIO_YOUTUBE_CONTACT_ENABLED` | `false` | Customer verification by YouTube channel |
| `SOCIAL_STUDIO_CONTACT_GOOGLE_CLIENT_ID` | Empty | Dedicated web OAuth client for customer verification |
| `SOCIAL_STUDIO_CONTACT_GOOGLE_CLIENT_SECRET` | Empty | Verification client secret, stored in the API secret store |

Both master Studio and Social Inbox flags, the relevant inbox flag and a valid provider connection are required. To send privately, configure the workspace's existing Stream Chat credentials and confirm that regular Knock DM privacy and block rules work for the test business and customer.

AI reply suggestions share the existing `SOCIAL_STUDIO_AI_DAILY_LIMIT` per-business UTC budget with Studio metadata suggestions. They require an eligible public reply and active owner or admin access. The server rechecks access and the comment after generation. Test provider availability, revoked access, edited comments, the shared quota, and the review and send flow in staging before enabling the feature.

### Public provider permissions

| Provider | Connection and write checks |
| --- | --- |
| Facebook | Add `pages_manage_engagement` to the existing inbox scopes. Reconnect the Page with a user who has **MODERATE** or full control. Knock checks `can_comment` and sends with the Page access token using the selected comment's `/comments` edge. [Graph Page reply permissions](https://developers.facebook.com/docs/graph-api/reference/v27.0/object/comments/) |
| Instagram | Reuse the Unified Login system user token with `instagram_basic` and `instagram_manage_comments`. Knock checks the original media ID, its owner and comment availability before using `/replies`. Select the original top-level comment. [Instagram comment moderation](https://developers.facebook.com/documentation/instagram-platform/comment-moderation/) |
| YouTube | Enable YouTube Data API v3 and `SOCIAL_STUDIO_YOUTUBE_COMMENT_SCOPE=true`. Reconnect with the channel owner to grant `youtube.force-ssl`. Knock checks `canReply` on the tracked video and inserts under its exact top-level comment ID. [Comment thread eligibility](https://developers.google.com/youtube/data/reference/rest/v3/commentThreads) · [Reply method](https://developers.google.com/youtube/data/reference/rest/v3/comments/insert) |

Obtain the applicable provider review and access for each project. Confirm the grants in a live staging account after reconnecting. Google charges 50 units for a reply write and 1 unit for each comment read. The reply budget is separate from the inbox poller's budget. Set both budgets within the available project quota after accounting for publication, channel verification, and other integrations. The daily budget resets at midnight Pacific time. [YouTube quota costs](https://developers.google.com/youtube/data/determine_quota_cost)

### Customer verification and consent

Create a Google OAuth client of type **Web application** for customer verification. Use a client ID distinct from `SOCIAL_STUDIO_GOOGLE_CLIENT_ID`, add the redirect URI below, and give test customers access to the OAuth app while it is in testing. Configure the consent screen and obtain any applicable Google OAuth verification. Publish a privacy policy that describes the YouTube channel match, purpose, retention and the customer's removal options. [Google web server OAuth](https://developers.google.com/identity/protocols/oauth2/web-server) · [YouTube Developer Policies](https://developers.google.com/youtube/terms/developer-policies)

```text
${SOCIAL_STUDIO_WEB_ORIGIN}/api/studio/social-contact/callback
```

For example, with `SOCIAL_STUDIO_WEB_ORIGIN=https://site.anticlock.online`, register `https://site.anticlock.online/api/studio/social-contact/callback`. The browser contact page is `/social-contact` on that same origin.

1. From the original Social Inbox comment, create a contact link and share it with the commenter. The link is valid for three days and opens a voluntary Knock entry point. It carries no read access to the imported thread and establishes no verified association on its own.
2. For a YouTube comment with a verifiable channel, the customer signs in to their own Knock account and chooses **Verify my YouTube channel**. The browser requests the customer's `youtube.readonly` scope. Knock uses `channels.list(mine=true)` to match the exact author channel on the comment, then discards the access token. [Owned channels lookup](https://developers.google.com/youtube/data/reference/rest/v3/channels/list)
3. After verification, the customer checks the explicit consent box for that business and chooses **Allow private contact**. Verification state and proof are short-lived and bound to the current Knock session. The private-contact permission is scoped to that business, provider connection, and author channel. It expires after 29 days. The customer can sign in at `/social-contact` and remove it under **Manage contact permissions**.
4. For Facebook and Instagram, the link lets the recipient voluntarily open the business in Knock. Native private Social Inbox replies to those commenters stay unavailable until there is a provider-permitted way to verify the exact account in that comment scope.

Delivery rechecks the actual comment author, current consent, provider connection, staff role, session and the Knock conversation's privacy and block rules. Disconnecting the provider removes the connection-scoped private entitlement. Previously delivered Knock messages remain subject to normal Knock chat rules.

## Delivery and recovery

- Review approval is valid for ten minutes. Knock durably queues the approved routes together, with one delivery per route and an idempotency key for submission. Each worker rechecks its route before sending.
- **Send both** can produce separate outcomes. Review them by audience. Retry a confirmed **Failed** delivery from the same staff account while the approval is still usable. The successful route stays sent. Provider rate limits use bounded background backoff.
- **Needs review** is an uncertain receipt. Check the original platform or Knock conversation. If the provider supplied a reply ID, the worker can attempt exact receipt verification. An interrupted private write can be checked against its deterministic Stream message ID. When a receipt cannot be proven, the app holds the delivery for review.
- The encrypted queued copy expires within one day of approval. Delivered and canceled records can retain routing and result metadata. Keep callback queries, request bodies, message text, invitation tokens and OAuth tokens out of logs. Monitor `studio_reply_delivery_status` for failed and overdue deliveries and `studio_reply_worker_failed` for worker errors.
- Disable the relevant reply flag and restart the API to pause that route. Keep the additive migration and inspect pending or uncertain deliveries before re-enabling. A request the provider already accepted may still complete.

## Verify staging

1. Run the adapter and dispatch fixtures. Confirm that the same approval submitted twice produces one delivery per route, including across worker restart. Verify edited or removed comments, revoked staff access, disabled provider permissions, and lost provider responses.
2. Publish marked test posts and verify public replies on real Facebook Page feed posts, photos, videos and Reels, Instagram feed posts and Reels, and YouTube video comments. Check source and sender identities, stored IDs, imported echoes, hidden comments, and exhausted quota.
3. Test YouTube contact verification with the correct and a different channel, then test consent refusal, expiry, removal from the contact page, customer privacy, and a block. Confirm a Meta contact link opens the business without granting inbox or private reply access.
4. Test both partial-success directions. Confirm that only the failed route retries, text stays with its approved audience, and web and mobile show matching results. On staging iOS and Android builds, check the resulting Knock chat, permissions and notification behavior.

The local tests use provider fixtures. Live third-party writes, Google customer verification with a real account, and physical-device acceptance still need staging validation.

```sh
node --import tsx --test apps/api/src/social-studio/replies/public.test.ts apps/api/src/social-studio/inbox/youtube.test.ts
# Point TEST_DATABASE_URL at an isolated migrated PostgreSQL database.
node --import tsx --test apps/api/src/social-studio/replies/dispatch.integration.test.ts apps/api/src/social-studio/replies/identity.test.ts
```
