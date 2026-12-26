import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import test from 'node:test';
import { Hono } from 'hono';
import { approvalSchema } from '@anticlock/contracts/social-studio';

const database = process.env.TEST_DATABASE_URL;
test(
  'approval, delivery and recovery through the Studio API and PostgreSQL queue',
  { skip: !database, timeout: 25000 },
  async (t) => {
    Object.assign(process.env, {
      DATABASE_URL: database,
      MEDIA_STORAGE: 'local',
      SOCIAL_STUDIO_ENABLED: 'true',
      SOCIAL_STUDIO_FACEBOOK_ENABLED: 'true',
      SOCIAL_STUDIO_FACEBOOK_PUBLISH_ENABLED: 'true',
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
    const app = new Hono().route('/studio', socialStudioRoutes);
    const user = randomUUID(),
      author = randomUUID(),
      business = randomUUID();
    const sessions = new Map<string, string>();
    t.after(async () => {
      await sql`DELETE FROM audit_logs WHERE actor_id IN (${user},${author})`;
      await sql`DELETE FROM providers WHERE id=${business}`;
      await sql`DELETE FROM mobile_users WHERE id IN (${user},${author})`;
      await sql.end();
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
    let rejectPage = '',
      timeoutPage = '';
    let onSend: (() => Promise<unknown>) | undefined;
    t.mock.method(globalThis, 'fetch', async (input: URL | string, init: RequestInit) => {
      const url = new URL(input);
      const path = url.pathname.split('/').slice(2);
      if (url.hostname !== 'graph.facebook.com') {
        violations.push(url.hostname);
        throw new Error();
      }
      if (path[0] === 'debug_token')
        return Response.json({ data: { is_valid: true, app_id: '123', user_id: '1234', scopes } });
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
        if (new Headers(init.headers).get('authorization') !== 'Bearer fixture-page-token')
          violations.push('missing Page token');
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
    assert.deepEqual(violations, []);
  },
);
