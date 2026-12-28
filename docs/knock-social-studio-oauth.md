# Knock Social Studio · Phase 2

## What works

Use **Studio → Connected Accounts** as the owner or an admin of an eligible Knock business. Content creators can see connected accounts. Only the initiating manager's Knock session can review the newly authorized choices. Select up to 50 accounts per confirmation, or cancel to discard the pending credentials. **Check access** verifies the external identity and current permissions. **Reconnect** must resolve to the same platform ID. One external ID per platform can be connected to one Knock business at a time.

OAuth enables identity checks and records the granted permissions. Publishing and comment sync each use their own provider flags and grants. See the [publishing setup guide](knock-social-studio-publishing.md) and the [Social Inbox setup guide](knock-social-inbox.md).

## What the project owner needs to provide

- Confirm the canonical public HTTPS origin of the web app for each environment. Use the exact host the member opens in the browser so the Knock session cookie is available after consent.
- Provision the Meta app and Google project below. Store app credentials in the API runtime's secret store. Share only the origin, setup status and any non-secret IDs needed for coordination. Never send personal passwords, OTPs, provider tokens, private keys, client secrets or callback URLs containing a code through chat.
- Arrange one eligible Knock owner/admin and test assets. Use developer/test roles for the Meta app and a Google consent-screen test user who controls a YouTube channel. The authorized person completes consent directly at each provider.
- Confirm public privacy, support, terms and data-deletion URLs and complete the applicable provider reviews before onboarding external users. The repository's web `/privacy` page currently contains placeholder text. Include YouTube API use, data retention, deletion, [Google account permissions](https://security.google.com/settings/security/permissions) and the required disclosures in the published policy. See [YouTube developer policies](https://developers.google.com/youtube/terms/developer-policies).

### Redirect URIs

These examples use `WEB_HOST` from `deploy/web/.env.example`. Replace `site.anticlock.online` with the confirmed host if different. Register each URI exactly, without extra query parameters, wildcards or a trailing slash. Register the first two with Meta and the third with the Google web client.

| Provider | Example registered URI |
| --- | --- |
| Facebook Pages | `https://site.anticlock.online/api/studio/oauth/facebook/callback` |
| Instagram Unified Login | `https://site.anticlock.online/api/studio/oauth/instagram/callback` |
| YouTube | `https://site.anticlock.online/api/studio/oauth/youtube/callback` |

### Meta

Use one Meta app, its **Meta App ID** and **App Secret**, with two distinct [Facebook Login for Business configurations](https://developers.facebook.com/documentation/facebook-login/facebook-login-for-business). The server uses Graph API v27.0. Scopes are set in each dashboard configuration. Leave unrelated permissions, including ads, out of both configurations.

1. **Facebook Pages** — configure a user access token with Pages as assets. Request `pages_show_list` and `pages_read_engagement`. Use a tester with Page management, content creation or moderation tasks. Studio exchanges the code for a user token, requests a [long-lived user token](https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived/), inspects the grant, and uses `/me/accounts`. Each offered Page must have a Page token, suitable tasks and both required permissions for that asset.
2. **Instagram** — enable the Instagram messaging and content use case and [API setup with Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started). Create an Instagram Login Compatible configuration for a business integration system user token. Meta lists `instagram_basic` and `instagram_manage_messages` as required in the generated configuration. Discovery uses `instagram_basic` only. Studio does not call any messaging endpoint. If Unified Login is unavailable or that consent is unsuitable, leave Instagram disabled. Use an Instagram professional business or creator account in a Meta business portfolio. A linked Facebook Page is unnecessary. Studio reads `client_business_id` and `/me/assigned_instagram_accounts` independently of Facebook Page consent. See [Instagram token handling](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/authentication).
3. Confirm the correct redirect for each configuration, add app testers, then complete applicable App Review, Advanced Access, business verification and Live Mode requirements for external businesses.

For publishing, add `pages_manage_posts` to the Facebook configuration and `instagram_content_publish` to the Instagram configuration. For comment sync, add `pages_manage_metadata` and `pages_read_user_content` to Facebook and `instagram_manage_comments` to Instagram. Reconnect the account after changing consent. The Facebook reply scope `pages_manage_engagement` is reserved for Phase 5.

For a Facebook Page linked to a Meta business portfolio, add `business_management` to the Facebook login configuration, confirm the person connecting has a role in that same portfolio, and select the Page on the Meta consent screen. Without that grant and portfolio role, `/me/accounts` can return an empty list despite Page access. [Meta User Accounts change](https://developers.facebook.com/docs/graph-api/changelog/non-versioned-changes/nvc-2023)

If Meta shows **App not active** before returning to Knock, open the app dashboard as an app admin. Resolve the app restriction or confirm the testing user has eligible app access. For Instagram Unified Login in Development mode, invite the professional account as a tester and have it accept that invitation. A fresh consent attempt must return to Knock and show selectable accounts before testing delivery. [Meta Unified Login setup](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started)

### Google and YouTube

1. Use a dedicated Google Cloud project for Studio where possible. Enable **YouTube Data API v3**. Configure branding, audience and OAuth consent. Add the test account while in Testing and complete [OAuth verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification) as applicable before launch.
2. Create an OAuth client of type **Web application**. Register the YouTube redirect above and save the client ID and client secret. The [server-side flow](https://developers.google.com/identity/protocols/oauth2/web-server) requests offline access, explicit consent and S256 PKCE. An API key or service account cannot stand in for channel authorization.
3. Request `openid` for the stable Google subject used to recognize shared consent, and `https://www.googleapis.com/auth/youtube.readonly` for [channels.list with mine=true](https://developers.google.com/youtube/data/reference/rest/v3/channels/list). Verify the returned channel ID, including for a Brand Account. A refresh token is required. Studio does not request email or profile scopes.

The upload and comment scope flags request `https://www.googleapis.com/auth/youtube.upload` and `https://www.googleapis.com/auth/youtube.force-ssl` respectively. Turn on the upload scope for publishing and the broader comment scope for authorized polling. Reconnect the channel after changing the requested scopes. `SOCIAL_STUDIO_YOUTUBE_PUBLISH_ENABLED` controls publishing and `SOCIAL_STUDIO_YOUTUBE_INBOX_ENABLED` controls comment sync.

For Knock staging, register `https://studio-staging.anticlock.online/api/studio/oauth/youtube/callback` as the authorized redirect URI on the staging Web application client. Store the client ID and secret in the staging API environment and set `SOCIAL_STUDIO_YOUTUBE_ENABLED`, `SOCIAL_STUDIO_YOUTUBE_UPLOAD_SCOPE`, and `SOCIAL_STUDIO_YOUTUBE_PUBLISH_ENABLED` to `true`. In Studio, open **Connected Accounts → YouTube**, approve the Google consent, and verify the displayed channel ID before publishing a private staging test. To test scheduling, use **Review & publish → Schedule** and check that Publishing records the YouTube link after the approved time.

## Configure and roll out

Keep the [existing Studio prerequisites](knock-social-studio.md#configuration). Build the contracts and run `pnpm db:migrate` in the target environment before starting the updated API. The repeatable `social-studio.sql` adds `social_studio_connections` and `social_studio_oauth`. API environment templates are in `apps/api/.env.example` and `.env.production.example`. Production Compose passes these values only to the API.

```dotenv
SOCIAL_STUDIO_ENABLED=true
SOCIAL_STUDIO_WEB_ORIGIN=https://site.anticlock.online
SOCIAL_STUDIO_TOKEN_KEY=
SOCIAL_STUDIO_META_APP_ID=
SOCIAL_STUDIO_META_APP_SECRET=
SOCIAL_STUDIO_FACEBOOK_CONFIG_ID=
SOCIAL_STUDIO_INSTAGRAM_CONFIG_ID=
SOCIAL_STUDIO_GOOGLE_CLIENT_ID=
SOCIAL_STUDIO_GOOGLE_CLIENT_SECRET=
SOCIAL_STUDIO_FACEBOOK_ENABLED=false
SOCIAL_STUDIO_INSTAGRAM_ENABLED=false
SOCIAL_STUDIO_YOUTUBE_ENABLED=false
SOCIAL_STUDIO_YOUTUBE_UPLOAD_SCOPE=false
SOCIAL_STUDIO_YOUTUBE_COMMENT_SCOPE=false
```

- Generate `SOCIAL_STUDIO_TOKEN_KEY` once per environment with `openssl rand -hex 32` in a secure provisioning session. Back it up separately from the database. All API replicas need the same 64 hex characters. An unexpected key change marks existing accounts **Needs reconnect** and blocks outstanding authorizations. Restore the original key or reconnect each account. Keep secrets out of client builds, git and log output.
- Only the Next.js server needs `SOCIAL_STUDIO_API_URL`, the existing HTTPS API origin, such as `https://api.anticlock.online`. The separate `SOCIAL_STUDIO_WEB_ORIGIN` above is the browser origin. For local Google testing only, the API permits HTTP on localhost or 127.0.0.1 outside production. Use HTTPS for Meta and for production.
- Configure the edge, CDN, tracing and error tools to omit callback queries, authorization headers, cookies, POST bodies and outbound provider request URLs. Meta exchange and token inspection queries carry sensitive parameters. Disable caching on `/api/studio/*`. The callback uses an isolated first-party HTML page, clears the URL and posts the code and state using the existing Strict cookie. Permit that nonce-protected script and the same-origin fetch.
- Enable one provider flag at a time after configuration, restart the API, and check **Connected Accounts**. Incomplete configuration shows **Setup required**. Disable the matching flag to pause authorization and provider calls while keeping local disconnect available. Disable `SOCIAL_STUDIO_ENABLED` for a full API pause and clear `SOCIAL_STUDIO_API_URL` to hide Studio. Keep the additive schema. A pause does not revoke external consent.

## Credential lifecycle

- A single-use state hash is bound to the session, member, business, provider and configuration. A new request supersedes an older request for the same business and session. There are ten minutes to return and another ten to confirm selection. The API encrypts the verifier, pending candidates and stored tokens with AES-256-GCM using row-specific context. Browser responses contain account metadata only. Consent, verification and removal actions use Knock audit records without tokens.
- **Connected** reflects the last successful check. **Needs reconnect** follows expired Meta access, missing grants, changed app configuration or rejected credentials. Google access tokens are refreshed during checks. The worker rechecks eligible YouTube connections weekly, retries transient failures after six hours, and stops checks on permission failure. It removes YouTube records 29 days after the last successful verification if they have not been renewed. The expiry sweep continues during flag pauses while the updated API runs. Monitor `studio_youtube_check_failed` and `studio_oauth_cleanup_failed`. See [YouTube retention and revocation requirements](https://developers.google.com/youtube/terms/developer-policies).
- **Disconnect** deletes the local connection and its credentials, and clears pending flows for that business and platform. It leaves provider consent in place unless revocation is selected. For Facebook and Google, only the original authorizer can request immediate remote revocation of an unshared grant. Facebook revocation can affect other Pages and [Google revocation affects all clients in the project for that grant](https://developers.google.com/identity/protocols/oauth2/web-server#tokenrevoke). If remote revocation fails, finish in the provider settings. For Instagram, remove the app in Meta Business Settings → Integrations → Connected apps. This can affect other portfolio assets.

## Acceptance checks

Local tests use a disposable migrated PostgreSQL database and simulated provider HTTP. No live provider account was used.

```sh
pnpm --filter @anticlock/contracts build
pnpm --filter @anticlock/api build
pnpm --filter @anticlock/web typecheck
pnpm --filter @anticlock/web build
node --import tsx --test apps/web/src/app/api/studio/proxy.test.ts
# Export TEST_DATABASE_URL pointing at the disposable database before running.
(cd apps/api && node --import tsx --test src/routes/social-studio*.test.ts)
```

For live staging, confirm all three redirects, cancellation and replay rejection. Select a subset of Pages, validate actual task and granular grant names, select a professional Instagram account independently and verify the YouTube channel ID. Compare all three with their native dashboards. Test an interrupted consent, partial grants, a second business and a creator-only account. Test external revocation and **Check access**, YouTube refresh after expiry, same-ID reconnection and both local and provider removal using isolated assets. Inspect logs for leaks. Record project approvals and test results before external rollout.
