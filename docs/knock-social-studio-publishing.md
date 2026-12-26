# Knock Social Studio publishing and scheduling

Phase 3 adds approved revisions, a delivery queue, and per-account publishing history for Facebook Pages, Instagram professional accounts and YouTube channels. Provider write flags default to false. Confirmed published deliveries provide the post IDs used by [Social Inbox comment sync](knock-social-inbox.md). Live provider verification and deployment are pending.

## Prepare staging

1. Verify a staging business and the member who will authorize each provider account. Owners and admins configure connections. Owners, admins and content creators can approve deliveries for eligible businesses. Follow the [OAuth setup guide](knock-social-studio-oauth.md) for credentials and redirect URIs.
2. Run `pnpm db:migrate` against the target database before starting the updated API. The migration adds approval, frozen media, target and attempt records. The API starts the delivery worker when Studio is enabled.
3. Configure `MEDIA_STORAGE=r2` with credentials for the existing private R2 bucket. Instagram media containers fetch originals from short-lived HTTPS URLs signed for the individual objects. Verify that Meta can fetch those URLs in staging. Keep URL query parameters out of logs and traces. Studio can use local storage for draft and delivery fixture tests.
4. Keep `SOCIAL_STUDIO_ENABLED=true` and the relevant OAuth flag enabled when testing publishing. Configure the provider-specific grants below, reconnect, and enable the matching publish flag in the API environment. The production Compose template passes these settings to the API.

| Destination | Grant and account setup | API write flag |
| --- | --- | --- |
| Facebook Pages | Add `pages_manage_posts` to the Facebook Login for Business configuration with the existing `pages_show_list` and `pages_read_engagement`. Reconnect a Page with content creation or full control. [Page Feed reference](https://developers.facebook.com/docs/graph-api/reference/page/feed/) | `SOCIAL_STUDIO_FACEBOOK_PUBLISH_ENABLED` |
| Instagram | Add `instagram_content_publish` to the Unified Login configuration and reconnect the professional account. Verify the existing `instagram_basic` grant and any required Meta App Review or publishing authorization. [Instagram content publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing) | `SOCIAL_STUDIO_INSTAGRAM_PUBLISH_ENABLED` |
| YouTube | Set `SOCIAL_STUDIO_YOUTUBE_UPLOAD_SCOPE=true`, reconnect and grant `https://www.googleapis.com/auth/youtube.upload` alongside the existing OpenID and channel read scopes. Confirm YouTube Data API access, applicable OAuth verification and project compliance requirements. [Upload authorization](https://developers.google.com/youtube/data/reference/rest/v3/videos/insert) | `SOCIAL_STUDIO_YOUTUBE_PUBLISH_ENABLED` |

YouTube visibility is part of approval. Begin staging with private videos and verify actual visibility in YouTube Studio. Google removed the former private-only restriction on uploads from unverified API projects on November 2, 2026. Confirm each supported visibility setting on a staging channel. [YouTube Data API revision history](https://developers.google.com/youtube/data/revision_history#november-2-2026)

## Approve a post

1. Open the Studio composer, add text or media, choose each platform format and set the overrides. Prepare a square copy of a photo when needed. FFmpeg creates a separate padded JPEG for selection and preview. The original stays in private storage.
2. Save the draft, select the connected accounts, and review the exact version, metadata and media for each destination. For YouTube, approve the title, description, category, visibility and Made for Kids designation and accept the upload terms. Studio suppresses subscriber notifications for its YouTube uploads.
3. Publish now or choose a local time and confirm the displayed time and zone. The approval records the UTC instant and zone for scheduling. The worker uses the stored instant to determine when a target is due.
4. Track each account in Publishing. A saved edit cancels deliveries for that draft that have yet to dispatch. Approve the new version to schedule it. Cancel a queued or scheduled target before dispatch from Publishing.

| Provider | Formats and confirmation |
| --- | --- |
| Facebook Graph v27.0 | Feed text, photos, multi-photo posts and MP4 video, plus Reels. Record the returned post or video ID and check publication status before showing Published. [Page photos](https://developers.facebook.com/docs/graph-api/reference/page/photos/) · [Page videos](https://developers.facebook.com/docs/graph-api/reference/page/videos/) · [Page Reels](https://developers.facebook.com/docs/graph-api/reference/page/video_reels/) |
| Instagram Graph v27.0 | JPEG posts, carousels, and MP4 Reels with an optional cover frame offset. Prepare media containers, check their processing status, submit for publication and fetch the published media ID and permalink. [Instagram content publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing) |
| YouTube Data API v3 | H.264 MP4 via a resumable upload. Probe the stored session before resuming and check the uploaded video ID, channel ownership, processing state and approved visibility. [Resumable upload protocol](https://developers.google.com/youtube/data/guides/using_resumable_upload_protocol) |

Studio uses its existing limits of ten attachments, 5 MiB per photo, and 32 MiB per video. Provider-specific checks can further restrict format, dimensions, duration and metadata. Preview checks are run again before delivery.

## Recovery and operations

- The API writes one immutable approval and one job per selected account in a transaction. Each attempt leases a job in PostgreSQL. Before a provider write, the worker checks business eligibility, approval, current provider capabilities and connection state. Track the due time, last update and provider request ID in the target and attempt records.
- **Uploaded**, **Submitted** and **Processing** indicate provider steps. **Published** records a confirmed provider result with an ID and a link when available.
- **Failed** or **Needs reconnect** allows an eligible retry from Publishing. Reconnect the same external account when needed. Only the selected target retries. Transient provider and rate-limit failures use bounded backoff.
- **Needs review** means a provider may have accepted a write or returned a result that disagrees with the approval. Use the destination and any saved remote ID or provider request ID to reconcile in the provider's native management tool. A lost response can be checked against a known video, container or YouTube session. When acceptance remains unknown, verify the outcome before approving another revision.
- Disable the matching publish flag and restart the API to pause future provider writes. A request already sent can still complete. Keep the approval and attempt tables during rollback and inspect every in-flight or submitted target. Disconnecting the account stops pending dispatches for that connection.
- Alert on repeated `studio_dispatch_failed` messages, overdue targets and growth in `review`, `failed` or `needs_reconnect` targets. The worker emits `studio_publishing_status` with counts per platform and state and the oldest due age. Use the attempt records to correlate provider errors. Keep content, upload session URLs and signed media URLs out of operational logs.

## Staging acceptance

- With real test accounts, publish a text post, an image post, a multi-photo post, a Feed video and a Reel to a Facebook Page. Verify actual post and video IDs, links and visibility.
- Publish an Instagram JPEG, a carousel and a Reel. Open each permalink, check the displayed media order and cover, and verify access using the signed R2 URL from the container flow.
- Publish a private YouTube video and verify its channel, category, audience, privacy status and processing state. Test unlisted and public settings on a designated test channel before releasing those options. Confirm upload resumption after an interruption through the saved session.
- Use one source video compatible with all three platforms, send it to separate accounts and compare approved overrides and actual posts. Verify an isolated destination failure can be retried while the other post IDs stay the same.
- Schedule across a time-zone boundary, verify the intended UTC execution time, edit one scheduled draft, cancel another and restart the worker before a third is due. Check permission removal, disconnect, concurrent confirmation, two-business isolation and ambiguous write recovery. Record actual results for each provider before enabling its production publish flag.
