# Knock Live HLS and desktop production

## HLS evaluation

The mobile pilot uses WebRTC. Stream can emit an HLS playlist from the same call and serve it through a CDN. This is worth testing for large broadcasts because it shifts viewer delivery to HTTP while the host and guests continue publishing over WebRTC. Stream describes a typical 10–30 second live-edge delay for conventional HLS. Measure the delay in Knock before selecting HLS for a format that depends on timely questions, moderation, or reactions. [Stream broadcasting documentation](https://getstream.io/video/docs/react/advanced/broadcasting/) · [Stream HLS architecture](https://getstream.io/blog/build-livestreaming-app/)

In Knock, Public still requires a signed-in account and honors blocks. Stream documents access to an HLS playlist URL through call state. The published workflow does not establish that Knock can revoke access to the master playlist, variant playlists, or individual video segments. Keep WebRTC for signed-in and followers-only Knock broadcasts until an authenticated HLS delivery path can enforce these checks across every request. That also applies to initializing segments, encryption keys, and cached media. A future event deliberately open to anonymous viewers would need a distinct audience policy. [Stream HLS playback workflow](https://getstream.io/video/docs/react/advanced/broadcasting/)

## OBS evaluation

Stream supports OBS over RTMPS and exposes the encoder as a participant in the call. Its server documentation shows an expiring user token as the stream key. The Stream CLI accepts a call ID and TTL when generating an ingress URL. Stream documents call tokens as granting membership privileges and advises narrowing the permissions of the general user role separately. Verify in staging which token form RTMPS accepts and whether expiry and revocation terminate an already-connected encoder. [RTMPS ingress](https://getstream.io/video/docs/api/streaming/rtmp/) · [Signed ingress CLI](https://getstream.io/cli/docs/commands/ingress/) · [Stream token scope](https://getstream.io/docs/platform/authentication/)

The desktop studio requires its own verified ingest policy. Keep ingress disabled on the mobile pilot call type. A desktop session should use the same host approval and one-active-broadcast rules, with a short-lived credential for a session-specific publisher and a preview restricted to the approved host. Maintain backstage until the host explicitly publishes and the API confirms that the encoder is sending media. The end action must close both encoder ingest and viewer playback. The credential belongs in the authenticated setup response with private, non-cacheable headers. Exclude it from logs, analytics, deep links, local persistence, chat, and push.

Before turning on a studio, use a dedicated staging call type and check that an expired credential cannot connect, cannot reconnect, and cannot publish into a different session. Check that a removed role or emergency stop disconnects an already-connected encoder and denies reconnection. Test an OBS reconnect while backstage and during Live. Verify that preview stays invisible in discovery and that a host can explicitly end while the encoder is offline. The studio remains pending provider verification.

## Staging measurements

Run a baseline and a post-notification burst for the same approved target load. Use equivalent content, regions, devices, networks, and run lengths for WebRTC and any authorized HLS trial. Sample at steady state and during Wi-Fi-to-cellular transitions. Record separate successful and failed attempts from an eligible viewer, and record authorization denials in the access QA results. For viewing delay, put a synchronized clock in the source video and compare its displayed time to the actual observation time. Measure time to first decoded frame from the user's join action. Record peak concurrent active viewers from a trusted server or provider count, not the size of the invite list. Compare Stream usage exports with device logs and keep recordings and ingress minutes separate. [Stream video quality guide](https://getstream.io/video/docs/api/quality/introduction/) · [Stream pricing and billing units](https://getstream.io/video/pricing/)

The report utility reads a local JSON capture and reports join and reconnect success rates, first-frame p50 and p95, viewing-delay p50 and p95, peak viewers, and estimated variable cost per broadcast hour. It sends no provider requests. Use rates from the account's actual plan. Supply WebRTC participant-minutes (which can include the host), HLS participant-minutes, RTMPS call minutes and recording call minutes as metered by the provider. Cost excludes subscription charges and any storage or network charges absent from the capture.

```bash
node apps/api/scripts/knock-live-metrics.mjs /path/to/staging-capture.json
```

An example capture with synthetic measurements shows the input format.

```json
{
  "delivery": "webrtc",
  "ratesUsdPer1000Minutes": { "webrtc": 1.5 },
  "broadcasts": [
    {
      "durationSeconds": 600,
      "peakViewers": 32,
      "usageMinutes": { "webrtc": 208, "hls": 0, "rtmp": 0, "recording": 0 },
      "attempts": [
        { "kind": "join", "firstFrameMs": 830, "viewingDelayMs": 370 },
        { "kind": "join", "firstFrameMs": null },
        { "kind": "reconnect", "firstFrameMs": 1050 }
      ]
    }
  ]
}
```

Export zero minutes for unused products. Omit `usageMinutes` when the provider export is unavailable. Failed or timed-out attempts have a null `firstFrameMs` and count in the denominator. Detect successful reconnect by receiving live video in the same session. These results capture observed runs. Provider quota, real-world capacity, push bursts, and device behavior still require staging measurements before setting the pilot cap.
