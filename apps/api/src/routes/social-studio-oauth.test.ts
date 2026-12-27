import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { Hono } from 'hono';
import { digest, googleScope, oauthConfig, seal, unseal } from '../social-studio/oauth/config.js';

const env = {
  MEDIA_STORAGE: 'local',
  SOCIAL_STUDIO_ENABLED: 'true',
  SOCIAL_STUDIO_TOKEN_KEY: randomBytes(32).toString('hex'),
  SOCIAL_STUDIO_WEB_ORIGIN: 'https://studio.example',
  SOCIAL_STUDIO_FACEBOOK_ENABLED: 'true',
  SOCIAL_STUDIO_INSTAGRAM_ENABLED: 'true',
  SOCIAL_STUDIO_YOUTUBE_ENABLED: 'true',
  SOCIAL_STUDIO_META_APP_ID: '123',
  SOCIAL_STUDIO_META_APP_SECRET: 'secret-meta',
  SOCIAL_STUDIO_FACEBOOK_CONFIG_ID: '101',
  SOCIAL_STUDIO_INSTAGRAM_CONFIG_ID: '102',
  SOCIAL_STUDIO_GOOGLE_CLIENT_ID: 'test.apps.googleusercontent.com',
  SOCIAL_STUDIO_GOOGLE_CLIENT_SECRET: 'secret-google',
  SOCIAL_STUDIO_YOUTUBE_UPLOAD_SCOPE: 'false',
  SOCIAL_STUDIO_YOUTUBE_COMMENT_SCOPE: 'false',
};

test('gates require a key, trusted callback and separate Meta configurations', () => {
  Object.assign(process.env, env);
  const ciphertext = seal('a', { access: 'secret-value' });
  assert.ok(!ciphertext.includes('secret-value'));
  assert.throws(() => unseal('b', ciphertext));
  assert.deepEqual(unseal('a', ciphertext), { access: 'secret-value' });
  process.env.SOCIAL_STUDIO_FACEBOOK_CONFIG_ID = '102';
  assert.equal(oauthConfig('facebook'), null);
  assert.equal(oauthConfig('instagram'), null);
  assert.deepEqual(oauthConfig('youtube')?.scopes, ['openid', googleScope + 'readonly']);
  process.env.SOCIAL_STUDIO_WEB_ORIGIN = 'http://studio.example';
  assert.equal(oauthConfig('youtube'), null);
  process.env.SOCIAL_STUDIO_WEB_ORIGIN = env.SOCIAL_STUDIO_WEB_ORIGIN;
  process.env.SOCIAL_STUDIO_TOKEN_KEY = 'short';
  assert.equal(oauthConfig('youtube'), null);
  Object.assign(process.env, env);
});

const url = process.env.TEST_DATABASE_URL;
test(
  'Studio connections with PostgreSQL and simulated provider HTTP',
  { skip: !url, timeout: 30000 },
  async (t) => {
    Object.assign(process.env, env, { DATABASE_URL: url });
    const { sql } = await import('../db/client.js');
    const { signToken } = await import('../lib/auth.js');
    const { socialStudioRoutes } = await import('./social-studio.js');
    const app = new Hono().route('/v1/social-studio', socialStudioRoutes);
    const [owner, admin, creator, other, a, b] = Array.from({ length: 6 }, () => randomUUID());
    const users = [owner, admin, creator, other];
    const keys = new Map<string, string>();
    t.after(async () => {
      await sql`DELETE FROM audit_logs WHERE actor_id IN ${sql(users)}`;
      await sql`DELETE FROM providers WHERE id IN (${a},${b})`;
      await sql`DELETE FROM mobile_users WHERE id IN ${sql(users)}`;
      await sql.end();
    });
    for (const id of [...users, owner]) {
      const sid = randomUUID();
      await sql`INSERT INTO mobile_users (id,phone,display_name) VALUES (${id},${id},'Test') ON CONFLICT DO NOTHING`;
      await sql`INSERT INTO mobile_auth_sessions (id,user_id,expires_at) VALUES (${sid},${id},now()+interval '1 hour')`;
      keys.set(
        keys.has(id) ? 'other-session' : id,
        await signToken({ sub: id, sid, kind: 'mobile', name: '', email: '', roles: [] }),
      );
    }
    await sql`INSERT INTO providers (id,mobile_user_id,name) VALUES (${a},${owner},'A'),(${b},${other},'B')`;
    await sql`INSERT INTO provider_memberships(provider_id,mobile_user_id,role) VALUES
    (${a},${owner},'owner'),(${a},${admin},'admin'),(${a},${creator},'content_creator'),(${b},${other},'owner')`;

    const path = (user: string) => '/businesses/' + (user === other ? b : a) + '/accounts';
    const post = (user: string, action: string, body: unknown) =>
      app.request('/v1/social-studio' + (action.startsWith('/oauth/') ? '' : path(user)) + action, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + keys.get(user), 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    async function list(user = owner) {
      const res = await app.request('/v1/social-studio' + path(user), {
        headers: { authorization: 'Bearer ' + keys.get(user) },
      });
      assert.equal(res.status, 200);
      const raw = await res.text();
      assert.doesNotMatch(raw, /secret-|credentials|verifier|state_hash|principal/);
      return JSON.parse(raw);
    }
    async function start(provider: string, user = owner, reconnectId?: string) {
      const res = await post(user, '/authorize', { provider, reconnectId });
      const data = await res.json();
      assert.equal(res.status, 200, JSON.stringify(data));
      const target = new URL(data.url);
      assert.equal(
        target.searchParams.get('redirect_uri'),
        env.SOCIAL_STUDIO_WEB_ORIGIN + '/api/studio/oauth/' + provider + '/callback',
      );
      assert.ok(!target.href.includes('secret-'));
      if (provider === 'youtube') {
        assert.equal(target.hostname, 'accounts.google.com');
        assert.equal(target.searchParams.get('code_challenge_method'), 'S256');
        assert.equal(target.searchParams.get('access_type'), 'offline');
        challenge = target.searchParams.get('code_challenge')!;
      } else {
        assert.equal(target.hostname, 'www.facebook.com');
        assert.equal(target.searchParams.get('config_id'), provider === 'facebook' ? '101' : '102');
      }
      return target.searchParams.get('state')!;
    }
    const complete = (provider: string, state: string, user = owner, code: string | null = 'secret-code') =>
      post(user, '/oauth/' + provider + '/complete', { state, code: code ?? undefined });
    const select = (flowId: string, externalIds: string[], user = owner) =>
      post(user, '/select', { flowId, externalIds });
    const disconnect = (id: string, revokeGrant: boolean, user = owner) =>
      post(user, '/' + id + '/disconnect', { revokeGrant });
    let challenge = '',
      channel = 'channelA',
      denied = false,
      facebookDiscovery: 'normal' | 'empty' | 'ineligible' | 'portfolio' = 'normal',
      instagramDiscoveryEmpty = false,
      revokeOk = true;
    const calls: string[] = [];
    const violations: string[] = [];
    const verify = (ok: boolean, reason: string) => {
      if (!ok) violations.push(reason);
    };
    t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init: RequestInit = {}) => {
      const target = new URL(String(input));
      const route = target.hostname + target.pathname.replace(/^\/v\d+\.\d+\//, '/');
      calls.push(route);
      const params = target.searchParams;
      const body = init.body as URLSearchParams;
      const auth = new Headers(init.headers).get('authorization');
      verify(init.redirect === 'error', 'redirects must be rejected');
      switch (route) {
        case 'graph.facebook.com/oauth/access_token':
          if (params.has('fb_exchange_token')) {
            verify(params.get('fb_exchange_token') === 'secret-user', 'exchange user token');
            return Response.json({ access_token: 'secret-long' });
          }
          return Response.json({
            access_token: params.get('redirect_uri')?.includes('instagram') ? 'secret-ig' : 'secret-user',
          });
        case 'graph.facebook.com/debug_token': {
          const ig = params.get('input_token') === 'secret-ig';
          return Response.json({
            data: {
              app_id: '123',
              user_id: '456',
              is_valid: true,
              scopes: denied ? [] : ig ? ['instagram_basic'] : [
                'pages_show_list', 'pages_read_engagement',
                ...(facebookDiscovery === 'portfolio' ? ['business_management'] : []),
              ],
              granular_scopes: ig ? [] : [{ scope: 'pages_show_list', target_ids: ['41', '42', '43'] }],
            },
          });
        }
        case 'graph.facebook.com/me/accounts': {
          verify(auth === 'Bearer secret-long', 'use long-lived user token');
          const page = { id: '41', name: 'Cafe', tasks: ['CREATE_CONTENT'], access_token: 'secret-page' };
          if (facebookDiscovery === 'empty' || facebookDiscovery === 'portfolio') return Response.json({ data: [] });
          if (facebookDiscovery === 'ineligible') return Response.json({ data: [{ ...page, access_token: undefined }] });
          return Response.json(
            params.get('after') === 'cursor'
              ? { data: [{ ...page, id: '42', name: 'Books' }] }
              : {
                  data: [page, { ...page, id: '43', tasks: ['ANALYZE'] }, { ...page, id: '44' }],
                  paging: { next: 'https://untrusted.invalid', cursors: { after: 'cursor' } },
                },
          );
        }
        case 'graph.facebook.com/me':
          return Response.json({ client_business_id: '876' });
        case 'graph.facebook.com/me/assigned_instagram_accounts':
          verify(auth === 'Bearer secret-ig', 'use portfolio token');
          return Response.json({ data: instagramDiscoveryEmpty ? [] : [{ id: '56', username: 'shop' }] });
        case 'graph.facebook.com/me/permissions':
          verify(init.method === 'DELETE' && auth === 'Bearer secret-long', 'Facebook revoke');
          return Response.json({ success: true });
        case 'oauth2.googleapis.com/token': {
          const refresh = body.get('grant_type') === 'refresh_token';
          if (refresh) verify(body.get('refresh_token') === 'secret-refresh', 'refresh token');
          else verify(digest(body.get('code_verifier')!) === challenge, 'PKCE verifier');
          if (denied)
            return Response.json(
              { error: 'invalid_grant', error_description: 'secret-detail' },
              { status: 400 },
            );
          return Response.json({
            access_token: 'secret-google-access',
            expires_in: 3600,
            ...(!refresh
              ? { scope: 'openid ' + googleScope + 'readonly', refresh_token: 'secret-refresh' }
              : {}),
          });
        }
        case 'openidconnect.googleapis.com/v1/userinfo':
          return Response.json({ sub: 'subject' });
        case 'youtube.googleapis.com/youtube/v3/channels':
          verify(
            auth === 'Bearer secret-google-access' && params.get('mine') === 'true',
            'verify own channel',
          );
          return Response.json({ items: [{ id: channel, snippet: { title: 'Shop channel' } }] });
        case 'oauth2.googleapis.com/revoke':
          verify(body.get('token') === 'secret-refresh', 'revoke offline grant');
          return new Response('', { status: revokeOk ? 200 : 503 });
        default:
          violations.push(route);
          throw Error('Unexpected request');
      }
    });

    await t.test(
      'state is session and provider bound, expiring, single-use even on cancellation',
      async () => {
        assert.equal((await post(creator, '/authorize', { provider: 'youtube' })).status, 403);
        const state = await start('facebook');
        assert.equal((await complete('facebook', state, 'other-session')).status, 410);
        assert.equal((await complete('instagram', state)).status, 410);
        assert.equal((await complete('facebook', state, owner, null)).status, 400);
        assert.equal((await complete('facebook', state)).status, 410);
        const stale = await start('instagram');
        await sql`UPDATE social_studio_oauth SET expires_at=now() WHERE business_id=${a}`;
        assert.equal((await complete('instagram', stale)).status, 410);
        assert.equal(calls.length, 0);
      },
    );

    await t.test('empty Meta discovery reports actionable, credential-free errors', async () => {
      for (const [scenario, error] of [
        ['empty', 'facebook_portfolio_access'],
        ['portfolio', 'facebook_pages_missing'],
        ['ineligible', 'facebook_pages_ineligible'],
      ] as const) {
        facebookDiscovery = scenario;
        const response = await complete('facebook', await start('facebook'));
        assert.equal(response.status, 422);
        const body = await response.text();
        assert.equal(JSON.parse(body).error.code, error);
        assert.doesNotMatch(body, /secret-|credentials/);
      }
      facebookDiscovery = 'normal';
      instagramDiscoveryEmpty = true;
      const response = await complete('instagram', await start('instagram'));
      instagramDiscoveryEmpty = false;
      assert.equal(response.status, 422);
      assert.equal((await response.json()).error.code, 'instagram_accounts_missing');
      assert.equal((await list()).pending, null);
    });

    await t.test(
      'Pages require tasks and per-asset grants, atomic selection and safe revocation',
      async () => {
        denied = true;
        assert.equal((await complete('facebook', await start('facebook'))).status, 403);
        denied = false;
        const state = await start('facebook');
        const results = await Promise.all([complete('facebook', state), complete('facebook', state)]);
        assert.deepEqual(results.map((r) => r.status).sort(), [200, 410]);
        const { pending, accounts } = await list();
        assert.equal(accounts.length, 0);
        assert.deepEqual(
          pending.choices.map((item: any) => item.externalId),
          ['41', '42'],
        );
        assert.equal((await list(creator)).pending, null);
        assert.equal((await select(pending.flowId, ['41'], 'other-session')).status, 410);
        assert.equal((await select(pending.flowId, ['41', '44'])).status, 409);
        assert.equal((await list()).accounts.length, 0);
        assert.equal((await select(pending.flowId, ['41', '42'])).status, 200);
        assert.equal((await select(pending.flowId, ['41'])).status, 410);
        const [first, second] = (await list()).accounts;
        assert.equal(first.canRevoke, false);
        assert.equal(first.status, 'connected');
        assert.deepEqual(first.tasks, ['CREATE_CONTENT']);
        const [row] = await sql`SELECT credentials FROM social_studio_connections WHERE id=${first.id}`;
        assert.match(row.credentials, /^v1\./);
        assert.doesNotMatch(row.credentials, /secret-/);
        assert.equal((await complete('facebook', await start('facebook', other), other)).status, 200);
        assert.equal((await select((await list(other)).pending.flowId, ['41'], other)).status, 409);
        assert.equal((await disconnect(first.id, true)).status, 409);
        assert.equal((await disconnect(first.id, false)).status, 200);
        assert.equal((await disconnect(second.id, true, admin)).status, 403);
        assert.deepEqual(await (await disconnect(second.id, true)).json(), { revocation: 'revoked' });
      },
    );

    await t.test(
      'Instagram uses separate portfolio discovery and rechecks role on confirmation',
      async () => {
        assert.equal((await complete('instagram', await start('instagram', admin), admin)).status, 200);
        const { pending } = await list(admin);
        assert.equal(pending.choices[0].name, '@shop');
        await sql`UPDATE provider_memberships SET role='content_creator' WHERE mobile_user_id=${admin}`;
        assert.equal((await select(pending.flowId, ['56'], admin)).status, 403);
        await sql`UPDATE provider_memberships SET role='admin' WHERE mobile_user_id=${admin}`;
        assert.equal((await select(pending.flowId, ['56'], admin)).status, 200);
        const [ig] = (await list(admin)).accounts;
        assert.equal(ig.canRevoke, false);
        assert.equal((await disconnect(ig.id, true, admin)).status, 403);
        assert.equal((await disconnect(ig.id, false, admin)).status, 200);
      },
    );

    await t.test(
      'YouTube refresh, revoked consent, reconnect to same channel, manual removal fallback',
      async () => {
        assert.equal((await complete('youtube', await start('youtube'))).status, 200);
        assert.equal((await select((await list()).pending.flowId, [channel])).status, 200);
        const [yt] = (await list()).accounts;
        assert.equal(yt.canRevoke, true);
        const check = () => post(owner, '/' + yt.id + '/check', {});
        assert.equal((await check()).status, 200);
        denied = true;
        const failure = await check();
        assert.equal(failure.status, 403);
        assert.doesNotMatch(await failure.text(), /secret-/);
        assert.equal((await list()).accounts[0].status, 'needs_reconnect');
        denied = false;
        channel = 'channelB';
        assert.equal((await complete('youtube', await start('youtube', owner, yt.id))).status, 422);
        channel = 'channelA';
        assert.equal((await complete('youtube', await start('youtube', owner, yt.id))).status, 200);
        assert.equal((await select((await list()).pending.flowId, [channel])).status, 200);
        const [restored] = (await list()).accounts;
        assert.equal(restored.id, yt.id);
        assert.equal(restored.status, 'connected');
        revokeOk = false;
        assert.deepEqual(await (await disconnect(yt.id, true)).json(), { revocation: 'manual' });
        assert.equal((await list()).accounts.length, 0);
        const audit = await sql`SELECT action,metadata FROM audit_logs WHERE actor_id=${owner}`;
        assert.ok(audit.some((r) => r.action === 'social_studio.reconnected' && r.metadata.businessId === a));
        assert.doesNotMatch(JSON.stringify(audit), /secret-/);
      },
    );
    await t.test('a changed encryption key requires reconnect and still allows local removal', async () => {
      assert.equal((await complete('instagram', await start('instagram'))).status, 200);
      assert.equal((await select((await list()).pending.flowId, ['56'])).status, 200);
      const [ig] = (await list()).accounts;
      const state = await start('instagram', owner, ig.id);
      try {
        process.env.SOCIAL_STUDIO_TOKEN_KEY = randomBytes(32).toString('hex');
        const before = calls.length;
        assert.equal((await list()).accounts[0].status, 'needs_reconnect');
        assert.equal((await complete('instagram', state)).status, 503);
        assert.equal((await post(owner, '/' + ig.id + '/check', {})).status, 503);
        assert.equal((await disconnect(ig.id, false)).status, 200);
        assert.equal(calls.length, before);
      } finally {
        process.env.SOCIAL_STUDIO_TOKEN_KEY = env.SOCIAL_STUDIO_TOKEN_KEY;
      }
    });
    await t.test(
      'YouTube rechecks run once, respect pauses and remove stale data even while paused',
      async () => {
        const { maintainConnections } = await import('../social-studio/oauth/accounts.js');
        assert.equal((await complete('youtube', await start('youtube'))).status, 200);
        assert.equal((await select((await list()).pending.flowId, [channel])).status, 200);
        await sql`UPDATE social_studio_connections SET next_check_at=now() WHERE business_id=${a}`;
        const count = calls.length;
        await Promise.all([maintainConnections(a), maintainConnections(a)]);
        assert.equal(calls.slice(count).filter((c) => c === 'oauth2.googleapis.com/token').length, 1);
        await sql`UPDATE social_studio_connections SET next_check_at=now() WHERE business_id=${a}`;
        process.env.SOCIAL_STUDIO_YOUTUBE_ENABLED = 'false';
        const after = calls.length;
        await maintainConnections(a);
        assert.equal((await list()).accounts[0].status, 'paused');
        await sql`UPDATE social_studio_connections SET checked_at=now()-interval '29 days' WHERE business_id=${a}`;
        await maintainConnections(a);
        assert.equal((await list()).accounts.length, 0);
        assert.equal(calls.length, after);
        process.env.SOCIAL_STUDIO_YOUTUBE_ENABLED = 'true';
      },
    );
    assert.deepEqual(violations, []);
  },
);
