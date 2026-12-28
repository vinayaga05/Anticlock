import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Hono } from 'hono';
import { approvalSchema, type StudioAccounts, type StudioPublication } from '@anticlock/contracts/social-studio';

const database = process.env.TEST_DATABASE_URL;
test(
  'approval, delivery and recovery through the Studio API and PostgreSQL queue',
  { skip: !database, timeout: 25000 },
  async (t) => {
    Object.assign(process.env, {
      DATABASE_URL: database,
      MEDIA_STORAGE: 'r2',
      R2_ACCOUNT_ID: 'fixture-account',
      R2_ENDPOINT: 'https://r2.example.test',
      R2_ACCESS_KEY_ID: 'fixture-access-key',
      R2_SECRET_ACCESS_KEY: 'fixture-secret-key',
      R2_BUCKET_PRIVATE: 'fixture-private',
      SOCIAL_STUDIO_ENABLED: 'true',
      SOCIAL_STUDIO_FACEBOOK_ENABLED: 'true',
      SOCIAL_STUDIO_FACEBOOK_PUBLISH_ENABLED: 'true',
      SOCIAL_STUDIO_INSTAGRAM_ENABLED: 'true',
      SOCIAL_STUDIO_INSTAGRAM_PUBLISH_ENABLED: 'true',
      SOCIAL_STUDIO_YOUTUBE_ENABLED: 'true',
      SOCIAL_STUDIO_YOUTUBE_UPLOAD_SCOPE: 'true',
      SOCIAL_STUDIO_YOUTUBE_PUBLISH_ENABLED: 'true',
      SOCIAL_STUDIO_GOOGLE_CLIENT_ID: 'fixture.apps.googleusercontent.com',
      SOCIAL_STUDIO_GOOGLE_CLIENT_SECRET: 'fixture-google-client-secret',
      SOCIAL_STUDIO_TOKEN_KEY: randomBytes(32).toString('hex'),
      SOCIAL_STUDIO_WEB_ORIGIN: 'https://studio.example',
      SOCIAL_STUDIO_META_APP_ID: '123',
      SOCIAL_STUDIO_META_APP_SECRET: 'fixture-app-secret',
      SOCIAL_STUDIO_FACEBOOK_CONFIG_ID: '111',
      SOCIAL_STUDIO_INSTAGRAM_CONFIG_ID: '112',
    });
    const { sql } = await import('../db/client.js');
    const { signToken } = await import('../lib/auth.js');
    const { socialStudioRoutes } = await import('./social-studio.js');
    const { runDelivery } = await import('../social-studio/publishing/worker.js');
    const { configured, seal } = await import('../social-studio/oauth/config.js');
    const { R2ObjectStorageProvider } = await import('../media/R2ObjectStorageProvider.js');
    const app = new Hono().route('/studio', socialStudioRoutes);
    const user = randomUUID(),
      author = randomUUID(),
      business = randomUUID();
    const sessions = new Map<string, string>();
    t.after(async () => {
      try {
        await sql.begin(async (tx) => {
          await tx`DELETE FROM audit_logs WHERE actor_id IN (${user},${author})`;
          await tx`DELETE FROM social_studio_drafts WHERE business_id=${business}`;
          await tx`DELETE FROM social_studio_assets WHERE business_id=${business}`;
          await tx`DELETE FROM providers WHERE id=${business}`;
          await tx`DELETE FROM mobile_users WHERE id IN (${user},${author})`;
        });
      } finally {
        await sql.end();
      }
    });
    for (const member of [user, author]) {
      const session = randomUUID();
      await sql`INSERT INTO mobile_users(id,phone,display_name) VALUES (${member},${member},'Fixture')`;
      await sql`INSERT INTO mobile_auth_sessions(id,user_id,expires_at) VALUES (${session},${member},now()+interval '1 hour')`;
      sessions.set(
        member,
        await signToken({ sub: member, sid: session, kind: 'mobile', email: '', name: '', roles: [] }),
      );
    }
    await sql`INSERT INTO providers(id,mobile_user_id,name) VALUES (${business},${user},'Studio fixture')`;
    await sql`INSERT INTO provider_memberships(provider_id,mobile_user_id,role)
    VALUES (${business},${user},'owner'),(${business},${author},'content_creator')`;
    const scopes = ['pages_manage_posts', 'pages_show_list', 'pages_read_engagement'];
    const pages = ['7311', '7312', '7313'].map((externalId) => ({
      id: randomUUID(),
      externalId,
      name: 'Page ' + externalId,
      provider: 'facebook' as const,
    }));
    const config = configured('facebook');
    for (const page of pages) {
      const ciphertext = seal(['connection', business, page.id, config.binding, page.externalId].join('/'), {
        access: 'fixture-user-token',
        pageAccess: 'fixture-page-token',
        principal: '1234',
      });
      await sql`INSERT INTO social_studio_connections(id,business_id,provider,external_id,name,scopes,tasks,
      grant_fingerprint,credentials,config_id,connected_by) VALUES
      (${page.id},${business},'facebook',${page.externalId},${page.name},${scopes},${[
        'CREATE_CONTENT',
      ]},'fixture',${ciphertext},${config.binding},${user})`;
    }
    const calls: { account: string; copy: string }[] = [];
    const violations: string[] = [];
    const instagram = { externalId: '8451', username: 'fixture_studio', containerId: '8452', mediaId: '8453' };
    const instagramScopes = ['instagram_basic', 'instagram_manage_messages', 'instagram_content_publish'];
    const instagramToken = 'fixture-instagram-token';
    const instagramCaption = 'Approved Instagram caption';
    const instagramUrl = 'https://www.instagram.com/p/fixture-post/';
    const instagramCalls: string[] = [];
    const youtubeScopes = ['openid', 'https://www.googleapis.com/auth/youtube.readonly', 'https://www.googleapis.com/auth/youtube.upload'];
    const youtubeAccount = { id: randomUUID(), externalId: 'UCfixturechannel', name: 'Test channel', provider: 'youtube' as const };
    const video = Buffer.from('fixture bytes for the YouTube resumable transport');
    const youtubeCalls: string[] = [];
    const youtubeVideoId = 'knockTest01';
    const youtubeUpload = 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=fixture-session';
    const image = await readFile(new URL('../../../../assets/brand/knock-app-icon.jpg', import.meta.url));
    let uploadedKey: string | undefined;
    let containerReady = false;
    t.mock.method(R2ObjectStorageProvider.prototype, 'putObject', async (input: {
      bucket: string;
      key: string;
      body: Buffer;
      contentType: string;
    }) => {
      assert.equal(input.bucket, 'private-documents');
      assert.equal(input.contentType, 'image/jpeg');
      assert.deepEqual(input.body, image);
      uploadedKey = input.key;
    });
    let rejectPage = '',
      timeoutPage = '';
    let onSend: (() => Promise<unknown>) | undefined;
    t.mock.method(globalThis, 'fetch', async (input: URL | string, init: RequestInit) => {
      const url = new URL(input);
      const path = url.pathname.split('/').slice(2);
      if (url.hostname === 'oauth2.googleapis.com' && url.pathname === '/token') {
        assert.equal((init.body as URLSearchParams).get('refresh_token'), 'fixture-youtube-refresh');
        return Response.json({ access_token: 'fixture-youtube-access', expires_in: 3600, scope: youtubeScopes.join(' ') });
      }
      if (url.hostname === 'openidconnect.googleapis.com' && url.pathname === '/v1/userinfo')
        return Response.json({ sub: 'fixture-youtube-owner' });
      if (url.hostname === 'youtube.googleapis.com' && url.pathname === '/youtube/v3/channels') {
        assert.equal(url.searchParams.get('mine'), 'true');
        return Response.json({ items: [{ id: youtubeAccount.externalId, snippet: { title: youtubeAccount.name } }] });
      }
      if (url.origin === 'https://www.googleapis.com' && url.pathname === '/upload/youtube/v3/videos') {
        const headers = new Headers(init.headers);
        assert.equal(headers.get('authorization'), 'Bearer fixture-youtube-access');
        if (init.method === 'POST') {
          youtubeCalls.push('start');
          assert.equal(url.searchParams.get('notifySubscribers'), 'false');
          assert.equal(url.searchParams.get('uploadType'), 'resumable');
          assert.deepEqual(JSON.parse(String(init.body)).status, { privacyStatus: 'private', selfDeclaredMadeForKids: false });
          return new Response(null, { headers: { location: youtubeUpload } });
        }
        assert.equal(url.href, youtubeUpload);
        assert.equal(init.method, 'PUT');
        if (headers.get('content-range') === `bytes */${video.length}`) {
          youtubeCalls.push('probe');
          return new Response(null, { status: 308 });
        }
        youtubeCalls.push('upload');
        assert.equal(headers.get('content-range'), `bytes 0-${video.length - 1}/${video.length}`);
        assert.deepEqual(Buffer.from(init.body as Uint8Array), video);
        return Response.json({ id: youtubeVideoId });
      }
      if (url.hostname === 'youtube.googleapis.com' && url.pathname === '/youtube/v3/videos') {
        youtubeCalls.push('verify');
        assert.equal(url.searchParams.get('id'), youtubeVideoId);
        return Response.json({ items: [{ id: youtubeVideoId, snippet: { channelId: youtubeAccount.externalId }, status: { privacyStatus: 'private', uploadStatus: 'processed' } }] });
      }
      if (url.hostname !== 'graph.facebook.com') {
        violations.push(url.hostname);
        throw new Error();
      }
      if (path.join('/') === 'oauth/access_token') {
        assert.equal(url.searchParams.get('code'), 'fixture-instagram-code');
        return Response.json({ access_token: instagramToken });
      }
      if (path[0] === 'debug_token') {
        const isInstagram = url.searchParams.get('input_token') === instagramToken;
        return Response.json({
          data: { is_valid: true, app_id: '123', user_id: '1234', scopes: isInstagram ? instagramScopes : scopes },
        });
      }
      const authorization = new Headers(init.headers).get('authorization');
      if (path.join('/') === 'me') {
        assert.equal(authorization, 'Bearer ' + instagramToken);
        assert.equal(url.searchParams.get('fields'), 'client_business_id');
        return Response.json({ client_business_id: '8454' });
      }
      if (path.join('/') === 'me/assigned_instagram_accounts') {
        assert.equal(authorization, 'Bearer ' + instagramToken);
        return Response.json({ data: [{ id: instagram.externalId, username: instagram.username }] });
      }
      if (path[0] === instagram.externalId && path[1] === 'media') {
        instagramCalls.push('create container');
        assert.equal(authorization, 'Bearer ' + instagramToken);
        assert.equal(init.method, 'POST');
        const body = JSON.parse(String(init.body));
        assert.equal(body.caption, instagramCaption);
        const mediaUrl = new URL(body.image_url);
        assert.equal(mediaUrl.origin, 'https://fixture-private.r2.example.test');
        assert.ok(uploadedKey);
        assert.equal(mediaUrl.pathname, '/' + uploadedKey);
        assert.equal(mediaUrl.searchParams.get('X-Amz-Expires'), '3600');
        assert.ok(mediaUrl.searchParams.get('X-Amz-Signature'));
        return Response.json({ id: instagram.containerId });
      }
      if (path[0] === instagram.containerId) {
        instagramCalls.push('check container');
        assert.equal(authorization, 'Bearer ' + instagramToken);
        assert.equal(url.searchParams.get('fields'), 'status_code');
        return Response.json({ status_code: containerReady ? 'FINISHED' : 'IN_PROGRESS' });
      }
      if (path[0] === instagram.externalId && path[1] === 'media_publish') {
        instagramCalls.push('publish container');
        assert.equal(authorization, 'Bearer ' + instagramToken);
        assert.equal(init.method, 'POST');
        assert.equal(JSON.parse(String(init.body)).creation_id, instagram.containerId);
        return Response.json({ id: instagram.mediaId });
      }
      if (path[0] === instagram.mediaId) {
        instagramCalls.push('verify published media');
        assert.equal(authorization, 'Bearer ' + instagramToken);
        assert.equal(url.searchParams.get('fields'), 'id,permalink');
        return Response.json({ id: instagram.mediaId, permalink: instagramUrl });
      }
      if (path.join('/') === 'me/accounts')
        return Response.json({
          data: pages.map((p) => ({
            id: p.externalId,
            name: p.name,
            access_token: 'fixture-page-token',
            tasks: ['CREATE_CONTENT'],
          })),
        });
      if (path[1] === 'feed') {
        if (authorization !== 'Bearer fixture-page-token') violations.push('missing Page token');
        calls.push({ account: path[0], copy: String((init.body as FormData).get('message')) });
        if (onSend) await onSend();
        if (path[0] === timeoutPage) throw new Error('indeterminate provider response');
        if (path[0] === rejectPage) return Response.json({ error: { code: 100 } }, { status: 400 });
        const unique = String(calls.length);
        return Response.json({ id: path[0] + '_' + unique });
      }
      if (path[0].includes('_'))
        return Response.json({
          id: path[0],
          is_published: true,
          permalink_url: 'https://www.facebook.com/' + path[0],
        });
      violations.push(path.join('/'));
      throw new Error();
    });
    const request = (path: string, method = 'GET', body?: unknown, who = user) =>
      app.request('/studio/businesses/' + business + '/' + path, {
        method,
        headers: { authorization: 'Bearer ' + sessions.get(who), 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    const content = {
      title: 'Morning coffee',
      text: 'Shared caption',
      plans: [{ platform: 'facebook', format: 'Feed', text: 'Approved Page caption' }],
    };
    async function save(id = randomUUID(), version = 0) {
      const response = await request('drafts/' + id, 'PUT', { content, version, assetIds: [] });
      assert.equal(response.status, 200, await response.clone().text());
      return (await response.json()) as { id: string; version: number };
    }
    function approval(
      draft: { id: string; version: number },
      targets = pages.slice(0, 1),
      scheduledAt: string | null = null,
    ) {
      return approvalSchema.parse({
        id: randomUUID(),
        draftId: draft.id,
        version: draft.version,
        targets,
        zone: 'Asia/Kolkata',
        scheduledAt,
        scheduleConsent: !!scheduledAt,
        youtubeConsent: false,
        confirmed: true,
      });
    }
    async function submissions() {
      const response = await request('publications');
      assert.equal(response.status, 200, await response.clone().text());
      return (await response.json()).items;
    }

    await t.test('duplicate approval and retry affect only the selected destination', async () => {
      const approve = approval(await save(), pages.slice(0, 2));
      const both = await Promise.all([
        request('publications', 'POST', approve),
        request('publications', 'POST', approve),
      ]);
      for (const response of both) assert.equal(response.status, 202, await response.clone().text());
      assert.equal((await request('publications', 'POST', { ...approve, id: randomUUID() })).status, 409);
      rejectPage = pages[1].externalId;
      for (let i = 0; i < 4; i++) await runDelivery(business);
      const [submission] = await submissions();
      assert.equal(submission.targets[0].state, 'published', JSON.stringify(submission));
      assert.equal(submission.targets[1].state, 'failed');
      assert.deepEqual(
        calls.map((c) => c.copy),
        ['Approved Page caption', 'Approved Page caption'],
      );
      assert.equal(await runDelivery(business), false);
      const failed = submission.targets[1].id;
      rejectPage = '';
      assert.equal((await request('publications/' + failed + '/retry', 'POST', {})).status, 200);
      await runDelivery(business);
      await runDelivery(business);
      const [restored] = await submissions();
      assert.equal(restored.targets[0].remoteId, submission.targets[0].remoteId);
      assert.equal(restored.targets[1].state, 'published', JSON.stringify(restored));
      assert.equal(calls.filter((c) => c.account === pages[0].externalId).length, 1);
    });

    await t.test(
      'future jobs stay pending and editing, canceling or disconnecting stops delivery',
      async () => {
        const draft = await save();
        const approve = approval(draft, pages, new Date(Date.now() + 600000).toISOString());
        assert.equal((await request('publications', 'POST', approve, author)).status, 202);
        assert.equal(await runDelivery(business), false);
        const [scheduled] = await submissions();
        assert.equal(scheduled.zone, 'Asia/Kolkata');
        assert.ok(scheduled.targets.every((target: { state: string }) => target.state === 'scheduled'));
        assert.equal(
          (await request('publications/' + scheduled.targets[0].id + '/cancel', 'POST', {})).status,
          200,
        );
        assert.equal(
          (await request('accounts/' + pages[2].id + '/disconnect', 'POST', { revokeGrant: false })).status,
          200,
        );
        const updated = await save(draft.id, draft.version);
        assert.equal(updated.version, 2);
        assert.equal((await request('publications', 'POST', { ...approve, id: randomUUID() })).status, 409);
        const [ended] = await submissions();
        assert.deepEqual(
          ended.targets.map((target: { state: string }) => target.state),
          ['canceled', 'canceled', 'canceled'],
        );
        assert.equal(await runDelivery(business), false);
      },
    );

    await t.test('a due job is claimed once and a missing receipt cannot be resent', async () => {
      const approve = approval(await save(), [pages[0]], new Date(Date.now() + 600000).toISOString());
      assert.equal((await request('publications', 'POST', approve)).status, 202);
      await sql`UPDATE social_studio_targets SET next_at=now() WHERE revision_id=${approve.id}`;
      timeoutPage = pages[0].externalId;
      const count = calls.length;
      const results = await Promise.all([runDelivery(business), runDelivery(business)]);
      assert.deepEqual(results.sort(), [false, true]);
      const [needsReview] = await submissions();
      const [target] = needsReview.targets;
      assert.equal(target.state, 'review', JSON.stringify(target));
      assert.equal(target.canRetry, false);
      assert.equal((await request('publications/' + target.id + '/retry', 'POST', {})).status, 409);
      assert.equal(calls.length, count + 1);
      timeoutPage = '';
    });

    await t.test('removing the approver role blocks a due job before any provider write', async () => {
      const approve = approval(await save(), [pages[0]]);
      assert.equal((await request('publications', 'POST', approve, author)).status, 202);
      await sql`DELETE FROM provider_memberships WHERE provider_id=${business} AND mobile_user_id=${author}`;
      const count = calls.length;
      assert.equal(await runDelivery(business), true);
      const [submission] = await submissions();
      assert.equal(submission.targets[0].state, 'failed', JSON.stringify(submission));
      assert.equal(calls.length, count);
    });
    await t.test('an edit during a rejected write prevents a resend of the old version', async () => {
      const draft = await save();
      const approve = approval(draft, [pages[0]]);
      assert.equal((await request('publications', 'POST', approve)).status, 202);
      rejectPage = pages[0].externalId;
      onSend = () => save(draft.id, draft.version);
      const count = calls.length;
      try {
        assert.equal(await runDelivery(business), true);
        const [submission] = await submissions();
        assert.equal(submission.targets[0].state, 'canceled', JSON.stringify(submission));
        assert.equal(await runDelivery(business), false);
        assert.equal(calls.length, count + 1);
      } finally {
        rejectPage = '';
        onSend = undefined;
      }
    });

    await t.test('an Instagram photo uses the confirmed account and publishes through Meta without a browser job', async () => {
      const authorize = await request('accounts/authorize', 'POST', { provider: 'instagram' });
      assert.equal(authorize.status, 200, await authorize.clone().text());
      const { url } = (await authorize.json()) as { url: string };
      const state = new URL(url).searchParams.get('state');
      assert.ok(state);
      const complete = await app.request('/studio/oauth/instagram/complete', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + sessions.get(user), 'content-type': 'application/json' },
        body: JSON.stringify({ state, code: 'fixture-instagram-code' }),
      });
      assert.equal(complete.status, 200, await complete.clone().text());

      const accountReview = await request('accounts');
      assert.equal(accountReview.status, 200);
      const { pending } = (await accountReview.json()) as StudioAccounts;
      assert.ok(pending);
      assert.deepEqual(
        pending.choices.map(({ externalId, name }) => ({ externalId, name })),
        [{ externalId: instagram.externalId, name: '@' + instagram.username }],
      );
      const selection = await request('accounts/select', 'POST', {
        flowId: pending.flowId,
        externalIds: [instagram.externalId],
      });
      assert.equal(selection.status, 200, await selection.clone().text());
      const listing = await request('accounts');
      assert.equal(listing.status, 200);
      const accountJson = await listing.text();
      assert.ok(!accountJson.includes(instagramToken));
      const account = (JSON.parse(accountJson) as StudioAccounts).accounts.find(({ provider }) => provider === 'instagram');
      assert.ok(account);
      assert.equal(account.status, 'connected');
      assert.ok(account.publishFormats.includes('Post'));
      const { id, externalId, name, provider } = account;

      const upload = await app.request('/studio/businesses/' + business + '/assets', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + sessions.get(user), 'content-type': 'image/jpeg' },
        body: new Uint8Array(image),
      });
      assert.equal(upload.status, 201, await upload.clone().text());
      const asset = (await upload.json()) as { id: string };
      const draftResponse = await request('drafts/' + randomUUID(), 'PUT', {
        version: 0,
        content: {
          title: 'Studio test',
          text: 'Shared caption',
          plans: [{ platform: 'instagram', format: 'Post', text: instagramCaption }],
        },
        assetIds: [asset.id],
      });
      assert.equal(draftResponse.status, 200, await draftResponse.clone().text());
      const draft = (await draftResponse.json()) as { id: string; version: number };
      const approvalRequest = approvalSchema.parse({
        id: randomUUID(),
        draftId: draft.id,
        version: draft.version,
        targets: [{ id, externalId, name, provider }],
        zone: 'Asia/Kolkata',
        scheduledAt: null,
        scheduleConsent: false,
        youtubeConsent: false,
        confirmed: true,
      });
      const submitted = await request('publications', 'POST', approvalRequest);
      assert.equal(submitted.status, 202, await submitted.clone().text());

      async function target() {
        const published = ((await submissions()) as StudioPublication[]).find(({ id }) => id === approvalRequest.id);
        assert.ok(published);
        assert.equal(published.targets.length, 1);
        return published.targets[0];
      }
      const advance = () => sql`UPDATE social_studio_targets SET next_at=now() WHERE revision_id=${approvalRequest.id}`;
      assert.equal((await target()).state, 'queued');
      assert.equal(await runDelivery(business), true);
      assert.equal((await target()).state, 'processing');
      await advance();
      assert.equal(await runDelivery(business), true);
      assert.equal((await target()).state, 'processing');
      assert.equal((await target()).remoteId, null);

      containerReady = true;
      await advance();
      assert.equal(await runDelivery(business), true);
      assert.equal((await target()).state, 'submitted');
      assert.equal(await runDelivery(business), true);
      const final = await target();
      assert.equal(final.state, 'published');
      assert.equal(final.remoteId, instagram.mediaId);
      assert.equal(final.nativeUrl, instagramUrl);
      assert.equal(await runDelivery(business), false);
      assert.deepEqual(instagramCalls, ['create container', 'check container', 'check container', 'publish container', 'verify published media']);
      const browserJobs = await sql`SELECT id FROM studio_browser_jobs WHERE business_id=${business}`;
      assert.equal(browserJobs.length, 0);
    });
    await t.test('scheduled private YouTube upload waits for its due time and confirms the correct channel', async () => {
      const youtubeConfig = configured('youtube');
      const ciphertext = seal(['connection', business, youtubeAccount.id, youtubeConfig.binding, youtubeAccount.externalId].join('/'), {
        access: 'fixture-youtube-access', refresh: 'fixture-youtube-refresh', principal: 'fixture-youtube-owner',
      });
      await sql`INSERT INTO social_studio_connections (id,business_id,provider,external_id,name,scopes,tasks,grant_fingerprint,credentials,config_id,connected_by)
        VALUES (${youtubeAccount.id},${business},'youtube',${youtubeAccount.externalId},${youtubeAccount.name},${youtubeScopes},${[]},'youtube-fixture',${ciphertext},${youtubeConfig.binding},${user})`;
      const assetId = randomUUID();
      await sql`INSERT INTO social_studio_assets (id,business_id,storage,object_key,mime,byte_size,checksum,width,height,duration_ms,ready)
        VALUES (${assetId},${business},'r2',${'fixture/' + assetId},'video/mp4',${video.length},${createHash('sha256').update(video).digest('hex')},1080,1920,8000,true)`;
      t.mock.method(R2ObjectStorageProvider.prototype, 'getObjectBuffer', async () => video);
      const saved = await request('drafts/' + randomUUID(), 'PUT', {
        version: 0, assetIds: [assetId],
        content: { title: 'Scheduled YouTube fixture', text: 'Upload after the approved time', plans: [
          { platform: 'youtube', format: 'Video', visibility: 'private', madeForKids: false, category: '22', tags: '' },
        ] },
      });
      assert.equal(saved.status, 200, await saved.clone().text());
      const draft = (await saved.json()) as { id: string; version: number };
      const approval = {
        id: randomUUID(), draftId: draft.id, version: draft.version, targets: [youtubeAccount], zone: 'Asia/Kolkata',
        scheduledAt: new Date(Date.now() + 60_000).toISOString(), scheduleConsent: true, confirmed: true,
      };
      assert.notEqual((await request('publications', 'POST', { ...approval, youtubeConsent: false })).status, 202);
      const accepted = await request('publications', 'POST', { ...approval, youtubeConsent: true });
      assert.equal(accepted.status, 202, await accepted.clone().text());
      const getTarget = async () => {
        const entry = ((await submissions()) as StudioPublication[]).find(({ id }) => id === approval.id);
        assert.ok(entry);
        return entry.targets[0];
      };
      assert.equal((await getTarget()).state, 'scheduled');
      assert.equal(await runDelivery(business), false);
      assert.deepEqual(youtubeCalls, []);
      await sql`UPDATE social_studio_targets SET next_at=now() WHERE revision_id=${approval.id}`;
      for (const state of ['processing', 'uploaded', 'published']) {
        assert.equal(await runDelivery(business), true);
        assert.equal((await getTarget()).state, state);
      }
      const final = await getTarget();
      assert.equal(final.remoteId, youtubeVideoId);
      assert.equal(final.nativeUrl, 'https://www.youtube.com/watch?v=' + youtubeVideoId);
      assert.deepEqual(youtubeCalls, ['start', 'probe', 'upload', 'verify']);
      assert.equal((await sql`SELECT 1 FROM studio_browser_jobs WHERE business_id=${business}`).length, 0);
    });
    assert.deepEqual(violations, []);
  },
);
