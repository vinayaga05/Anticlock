# Knock Live rollout

Knock Live covers approved personal and business publishers in Flash. Practice stays backstage. An approved host publishes to signed-in Knock users or accepted followers. The API also applies private-profile, block, and session removals. A conversation card holds the session ID and the recipient resolves access when opening it.

## Database and rollout controls

1. Deploy the API and run the standard migration command. It applies `knock-live.sql` and `knock-live-programming.sql` with retry-safe DDL. The global settings row starts disabled with no viewer cap.
2. Configure the dedicated Stream Video call type and signed webhook in a staging Stream project. Use separate Stream, Firebase and R2 settings for staging.
3. In **Admin → Content & Community → Knock Live**, approve specific personal and business profiles. Keep rollout off until the checklist below passes. The Admin API verifies the media policy when enabling rollout. Set the viewer cap from the successful staging load test and the limits of the Stream project.
4. Enable guests and recording only after their staging checks pass. Keep the initial guest seat count at one. Review the recordings storage limits alongside the host workflows.

## Stream Video setup

Use the existing server-only `STREAM_API_KEY` and `STREAM_API_SECRET`. Create a call type named `knock_live` with backstage enabled, single-use lifecycle, mic and camera initially off, and ingress, broadcasting and thumbnails disabled. Set composite recording to available for optional recording or disabled for a rehearsal environment. Set provider session inactivity so hosts can reconnect during the configured Knock grace period. Check the resulting type from the API. [Stream call types](https://getstream.io/video/docs/api/call-types/) · [Stream lifecycle](https://getstream.io/video/docs/api/call-lifecycle/)

| Call role | Video permissions |
| --- | --- |
| `call_member` | `read-call`, `join-call` |
| `host` | `read-call`, `join-call`, `join-backstage`, `send-audio`, `send-video` |
| `knock_live_guest` | Optional custom role with `read-call`, `join-call`, `send-audio`, `send-video` |
| `user`, `guest`, `anonymous`, `admin`, `moderator`, and other roles | No grants for this call type |

Keep all publish, end, member management, and recording actions on the server. The API binds short-lived Stream tokens to the Live call and uses per-call Stream user IDs for Knock members. Enable NetHook delivery to `POST /webhooks/stream/video` and include `call.live_started`, `call.ended`, `call.session_started`, `call.session_ended`, `call.recording_ready`, and `call.recording_failed`. The receiver checks the raw `X-Signature`, filters the dedicated call type, and deduplicates signed deliveries. It reconciles lifecycle state from the current call. [Stream permissions](https://getstream.io/video/docs/api/call-types/permissions/) · [Stream webhook events](https://getstream.io/video/docs/api/webhooks/events/)

## Guests, reminders and replay

- Set `KNOCK_LIVE_ENABLE_GUESTS=true` only after the custom role exists with the table permissions. Verify that an invite or approved request grants media publishing only after the viewer accepts from their preview and that guests lose publishing after removal or expiry.
- Upcoming cards are available to the scheduled audience. A host prepares the session at its scheduled time and presses Go Live from the room. The existing notification pipeline handles reminders in the five minutes before the session and one follower alert per account after Live opens. Retries use stable inbox and push IDs. Android notification tags and APNs collapse IDs limit repeated tray entries if the transport result is ambiguous.
- Configure an optional `KNOCK_LIVE_RECORDING_STORAGE` only after setting up private R2. For direct delivery, add a Stream S3-compatible storage destination targeting the private R2 bucket with an upload-only credential and a dedicated `KNOCK_LIVE_RECORDING_PREFIX` such as `knock-live-ingest/`. Stream's compatible S3 endpoint support still needs a test upload and playback against this R2 account. [Stream recording storage](https://getstream.io/video/docs/api/recording/storage/)
- For provider-managed storage, set `KNOCK_LIVE_RECORDING_STORAGE=stream-s3` and list the exact verified HTTPS download hostname or hostnames in `KNOCK_LIVE_RECORDING_IMPORT_HOSTS`. The recording job imports the composite MP4 to private R2, verifies the file signature, then allows private save, publish, or discard. The import cap is 512 MiB. Replay links check the original audience and current eligibility before issuing a five-minute private R2 playback URL. Confirm that removing access stops issuing new links and account for the lifetime of a previously issued link.

## Verification before rollout

| Check | Required staging result |
| --- | --- |
| Real devices | A physical iPhone and Android device can host and view. Use an approved host, an eligible viewer, a blocked or restricted account, a guest, and a moderator for the corresponding flows. |
| Practice and publishing | Practice generates no badge or push. Repeated Go Live taps open one session, and a follower push reaches the intended account and opens the exact Live. |
| Permissions and audio | Verify denied or revoked camera and mic, viewer entry without a permission prompt, incoming call interruption, backgrounding, and the normal Clips and Flash audio transitions on exit. |
| Reconnect and abandonment | Disconnect host and viewer separately, switch Wi-Fi to mobile, and reconnect to the same session during the grace window. Verify that a longer host outage clears discovery and closes media for everyone. |
| Authorization | Check multiple publisher identities, accepted and pending follows, private profiles, block direction, raw provider join with a general token, viewer publishing denial, and provider-side removal and reconnect denial. |
| Interaction and moderation | Retry one comment and one reaction, reconnect and recover recent comments, disable/pin/delete comments, restrict and remove viewers, report a stream and a comment, and stop a stream from Admin. |
| Scheduling and replay | Reschedule a reminder and cancel an event, validate record indicators, private save, audience enforcement, discard, and a recording that fails to process. |
| Performance | Capture first decoded frame, join and reconnect success, sustained concurrency, and cost per broadcast hour. Repeat with a burst after real push delivery. Use the results to set capacity. |

The local checks used disposable PostgreSQL and Redis with simulated Stream operations. They cover migration reruns, Hono lifecycle, ACLs, multiple device leases, coalesced room changes between API processes, notification deduplication, schedules, guest roles, signed webhooks, replay authorization, and Admin emergency stop. The React Native suite passed and Metro generated release-mode JavaScript bundles for iOS and Android. The dedicated call type was absent from the configured Stream project at verification. Physical media, FCM delivery, R2 transfer, provider revocation, and pilot capacity still need staging results. See [HLS and desktop evaluation](knock-live-phase-3.md) for the OBS requirements and the metrics reporter.

```bash
pnpm --filter @anticlock/contracts build
pnpm --filter @anticlock/api typecheck
pnpm --filter @anticlock/admin exec tsc --noEmit --incremental false

# Export a disposable loopback PostgreSQL URL before migrating.
DATABASE_URL="$TEST_DATABASE_URL" pnpm --filter @anticlock/api db:migrate
KNOCK_LIVE_ADMIN_TEST_DATABASE_URL="$TEST_DATABASE_URL" node --import tsx --test --test-concurrency=1 \
  apps/api/src/routes/live-provider-policy.test.ts \
  apps/api/src/routes/live.integration.test.ts \
  apps/api/src/routes/live-programming.integration.test.ts \
  apps/api/src/routes/admin-live.integration.test.ts
```
