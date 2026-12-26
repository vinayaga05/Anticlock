import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { Hono } from 'hono';
import { createMetaWebhookRoutes, parseMetaWebhook, type MetaWebhookEvent } from './meta-webhook.js';
import { fetchMetaComment, listMetaComments, subscribeMetaAccount } from './meta-client.js';

const secret = 'fixture-app-secret';
const token = 'fixture-verification-token';
const access = { access: 'portfolio-or-user-token', pageAccess: 'page-token', principal: '42' };
const eventDate = '2026-07-02T12:00:00.000Z';
const eventTime = Date.parse(eventDate) / 1000;
const route = '/webhooks/studio/meta';

function configure(t: TestContext, custom: Record<string, string> = {}) {
  const environment = {
    SOCIAL_STUDIO_ENABLED: 'true',
    SOCIAL_STUDIO_INBOX_ENABLED: 'true',
    SOCIAL_STUDIO_FACEBOOK_INBOX_ENABLED: 'true',
    SOCIAL_STUDIO_INSTAGRAM_INBOX_ENABLED: 'true',
    SOCIAL_STUDIO_META_APP_SECRET: secret,
    SOCIAL_STUDIO_META_WEBHOOK_VERIFY_TOKEN: token,
    SOCIAL_STUDIO_META_APP_ID: '900',
    SOCIAL_STUDIO_FACEBOOK_CONFIG_ID: '1001',
    SOCIAL_STUDIO_INSTAGRAM_CONFIG_ID: '1002',
    SOCIAL_STUDIO_FACEBOOK_ENABLED: 'true',
    SOCIAL_STUDIO_INSTAGRAM_ENABLED: 'true',
    SOCIAL_STUDIO_WEB_ORIGIN: 'https://studio.example',
    SOCIAL_STUDIO_TOKEN_KEY: 'f'.repeat(64),
    ...custom,
  };
  for (const [name, value] of Object.entries(environment)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
}

function signature(body: string) {
  return 'sha256=' + createHmac('sha256', secret).update(body).digest('hex');
}

const fbFixture = {
  object: 'page',
  entry: [
    {
      id: '101',
      time: eventTime,
      changes: [
        {
          field: 'feed',
          value: {
            item: 'comment',
            verb: 'add',
            post_id: '101_911',
            comment_id: '911_912',
            parent_id: '101_911',
            message: 'private fixture text',
            from: { id: '421', name: 'private fixture name' },
          },
        },
      ],
    },
  ],
};

const igFixture = {
  object: 'instagram',
  entry: [
    {
      id: '111',
      time: eventTime,
      changes: [
        {
          field: 'comments',
          value: {
            comment_id: '1912',
            parent_id: '1911',
            text: 'private fixture text',
            media: { id: '1234' },
            from: { id: '554', username: 'private fixture name' },
          },
        },
      ],
    },
  ],
};

test('validates the configured Meta challenge and rejects disabled or unrelated verification', async (t) => {
  configure(t);
  const app = new Hono().route(
    route,
    createMetaWebhookRoutes(async () => assert.fail('unexpected enqueue')),
  );
  const query = new URLSearchParams({
    'hub.mode': 'subscribe',
    'hub.challenge': '7367425',
    'hub.verify_token': token,
  });
  const valid = await app.request(route + '?' + query.toString());
  assert.equal(valid.status, 200);
  assert.equal(await valid.text(), '7367425');
  assert.equal(valid.headers.get('cache-control'), 'no-store');
  query.set('hub.verify_token', 'different');
  assert.equal((await app.request(route + '?' + query.toString())).status, 403);
  query.set('hub.verify_token', token);
  query.set('hub.challenge', '<invalid>');
  assert.equal((await app.request(route + '?' + query.toString())).status, 403);
  process.env.SOCIAL_STUDIO_INBOX_ENABLED = 'false';
  assert.equal((await app.request(route)).status, 404);
});

test('requires the exact signed bytes and acknowledges only a durable batch enqueue', async (t) => {
  configure(t);
  let unblock!: () => void;
  let received!: (events: MetaWebhookEvent[]) => void;
  const entered = new Promise<MetaWebhookEvent[]>((resolve) => {
    received = resolve;
  });
  const allowed = new Promise<void>((resolve) => {
    unblock = resolve;
  });
  const app = new Hono().route(
    route,
    createMetaWebhookRoutes(async (events) => {
      received(events);
      await allowed;
    }),
  );
  const raw = JSON.stringify([fbFixture, igFixture]);
  const post = (body: string, header: string) =>
    app.request(route, {
      method: 'POST',
      body,
      headers: { 'x-hub-signature-256': header },
    });
  assert.equal((await post(raw + ' ', signature(raw))).status, 401);
  const malformed = '{';
  assert.equal((await post(malformed, signature(malformed))).status, 400);
  assert.equal((await post(' '.repeat(1024 * 1024 + 1), 'invalid')).status, 413);
  let acknowledged = false;
  const response = post(raw, signature(raw)).then((result) => {
    acknowledged = true;
    return result;
  });
  const events = await entered;
  assert.equal(acknowledged, false);
  assert.equal(events.length, 2);
  assert.deepEqual(events, parseMetaWebhook([fbFixture, igFixture]));
  assert.deepEqual(events[0], {
    key: events[0].key,
    provider: 'facebook',
    accountId: '101',
    postId: '101_911',
    commentId: '911_912',
    parentId: null,
    occurredAt: eventDate,
    kind: 'upsert',
  });
  assert.equal(events[1].parentId, '1911');
  assert.doesNotMatch(JSON.stringify(events), /private fixture/);
  unblock();
  assert.equal((await response).status, 200);

  const unavailable = new Hono().route(
    route,
    createMetaWebhookRoutes(async () => {
      throw new Error('sensitive database error');
    }),
  );
  const failure = await unavailable.request(route, {
    method: 'POST',
    body: raw,
    headers: { 'x-hub-signature-256': signature(raw) },
  });
  assert.equal(failure.status, 503);
  assert.doesNotMatch(await failure.text(), /sensitive/);
});

test('deduplicates replays and distinguishes a deletion or hidden comment from an edit', (t) => {
  configure(t);
  const edit = structuredClone(fbFixture);
  edit.entry[0].changes[0].value.verb = 'edited';
  edit.entry[0].time += 1;
  const remove = structuredClone(edit);
  remove.entry[0].changes[0].value.verb = 'remove';
  const instagramAd = structuredClone(igFixture);
  Object.assign(instagramAd.entry[0].changes[0].value.media, { ad_id: '123' });
  const live = structuredClone(igFixture);
  live.entry[0].changes[0].field = 'live_comments';
  const events = parseMetaWebhook([fbFixture, fbFixture, edit, remove, igFixture, instagramAd, live]);
  assert.deepEqual(
    events?.map((event) => [event.provider, event.kind]),
    [
      ['facebook', 'upsert'],
      ['facebook', 'upsert'],
      ['facebook', 'delete'],
      ['instagram', 'upsert'],
    ],
  );
  process.env.SOCIAL_STUDIO_FACEBOOK_INBOX_ENABLED = 'false';
  assert.deepEqual(
    parseMetaWebhook([fbFixture, igFixture])?.map(({ provider }) => provider),
    ['instagram'],
  );
});

test('uses selected Meta account subscriptions and preserves existing Facebook fields', async (t) => {
  configure(t);
  const calls: string[] = [];
  let alreadySubscribed = false;
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const request = init?.method + ' ' + url.pathname;
    calls.push(request);
    assert.equal(url.origin, 'https://graph.facebook.com');
    assert.equal(init?.redirect, 'error');
    const headers = new Headers(init?.headers);
    if (url.pathname === '/v27.0/101/subscribed_apps') {
      assert.equal(headers.get('authorization'), 'Bearer page-token');
      if (init?.method === 'GET') {
        assert.equal(url.searchParams.get('fields'), 'id,subscribed_fields');
        return Response.json({
          data: [{ id: '900', subscribed_fields: alreadySubscribed ? ['messages', 'feed'] : ['messages'] }],
        });
      }
      assert.equal(new URLSearchParams(String(init?.body)).get('subscribed_fields'), 'messages,feed');
      alreadySubscribed = true;
      return Response.json({ success: 'true' });
    }
    assert.equal(request, 'POST /v27.0/111/subscribed_apps');
    assert.equal(headers.get('authorization'), 'Bearer portfolio-or-user-token');
    assert.equal(new URLSearchParams(String(init?.body)).get('subscribed_fields'), 'comments');
    return Response.json({ success: true });
  });
  await subscribeMetaAccount({ provider: 'facebook', accountId: '101', credentials: access });
  await subscribeMetaAccount({ provider: 'facebook', accountId: '101', credentials: access });
  await subscribeMetaAccount({ provider: 'instagram', accountId: '111', credentials: access });
  assert.deepEqual(calls, [
    'GET /v27.0/101/subscribed_apps',
    'POST /v27.0/101/subscribed_apps',
    'GET /v27.0/101/subscribed_apps',
    'POST /v27.0/111/subscribed_apps',
  ]);
});

test('fetches latest content, uses stable event ordering, and returns redacted tombstones', async (t) => {
  configure(t);
  const [facebook, instagram] = parseMetaWebhook([fbFixture, igFixture])!;
  const fetch = t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    assert.equal(init?.redirect, 'error');
    if (url.pathname === '/v27.0/911_912') {
      assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer page-token');
      return Response.json({
        id: facebook.commentId,
        message: 'Newest edit',
        created_time: '2026-07-02T11:59:00+0000',
      });
    }
    assert.equal(url.pathname, '/v27.0/1912');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer portfolio-or-user-token');
    return Response.json({
      id: instagram.commentId,
      text: 'Own reply',
      parent_id: '1911',
      media: { id: '1234' },
      user: { id: '111' },
      from: { id: 'scoped-owner', username: 'shop' },
      timestamp: '2026-07-02T12:00:00+0000',
    });
  });
  const first = await fetchMetaComment({ ...facebook, credentials: access });
  assert.equal(first.authorId, null);
  assert.equal(first.text, 'Newest edit');
  assert.equal(first.publishedAt, '2026-07-02T11:59:00.000Z');
  assert.equal(first.updatedAt, eventDate);
  const reply = await fetchMetaComment({ ...instagram, credentials: access });
  assert.equal(reply.parentId, '1911');
  assert.equal(reply.authorId, instagram.accountId);
  assert.equal(reply.authorName, 'shop');
  const deleted = await fetchMetaComment({ ...facebook, credentials: access, kind: 'delete' });
  assert.equal(deleted.deleted, true);
  assert.equal(deleted.text, '');
  assert.equal(fetch.mock.callCount(), 2);
});

test('verifies Instagram media IDs on reconciliation walks and ignores Graph next URLs', async (t) => {
  configure(t);
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    calls.push(url.pathname);
    assert.equal(url.host, 'graph.facebook.com');
    if (url.pathname === '/v27.0/1234/comments') {
      assert.equal(url.searchParams.get('after'), 'prior-cursor');
      return Response.json({
        data: [{ id: '31' }, { id: '32' }, { id: '33' }],
        paging: { next: 'https://irrelevant.example/will-not-follow', cursors: { after: 'next-cursor' } },
      });
    }
    if (url.pathname.endsWith('/33')) {
      return Response.json(
        { error: { code: 100, error_subcode: 33, message: 'sensitive diagnostics' } },
        { status: 400 },
      );
    }
    if (url.pathname.endsWith('/32'))
      return Response.json({ id: '32', media: { id: 'different-media' }, text: 'Exclude' });
    return Response.json({ id: '31', media: { id: '1234' }, text: 'Visible comment' });
  });
  const result = await listMetaComments({
    provider: 'instagram',
    accountId: '111',
    postId: '1234',
    cursor: 'prior-cursor',
    credentials: access,
  });
  assert.deepEqual(
    result.comments.map(({ id }) => id),
    ['31'],
  );
  assert.deepEqual(result.seenIds, ['31', '32', '33']);
  assert.equal(result.next, 'next-cursor');
  assert.deepEqual(calls, ['/v27.0/1234/comments', '/v27.0/31', '/v27.0/32', '/v27.0/33']);
});

test('treats bad tokens, missing or unknown comments, and rate limits distinctly', async (t) => {
  configure(t);
  const [facebook, instagram] = parseMetaWebhook([fbFixture, igFixture])!;
  let status = 400;
  let payload: Record<string, unknown> = { error: { code: 190, message: 'sensitive details' } };
  t.mock.method(globalThis, 'fetch', async () => Response.json(payload, { status }));
  const read = (event: MetaWebhookEvent) => fetchMetaComment({ ...event, credentials: access });
  await assert.rejects(read(facebook), { status: 403, code: 'inbox_meta_permission' });
  payload = { error: { code: 100, error_subcode: 33 } };
  await assert.rejects(read(facebook), { status: 404, code: 'inbox_meta_missing' });
  payload = { error: { code: 80001 } };
  await assert.rejects(read(facebook), { status: 429, code: 'inbox_meta_rate_limit' });
  status = 200;
  payload = { id: instagram.commentId, media: { id: 'wrong-media' }, text: 'unknown' };
  await assert.rejects(read(instagram), { status: 404, code: 'inbox_meta_missing' });
});

test('reads a Facebook reply page with the Page token and redacts private comments', async (t) => {
  configure(t);
  t.mock.method(globalThis, 'fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    assert.equal(url.pathname, '/v27.0/911_912/comments');
    assert.equal(url.searchParams.get('filter'), 'toplevel');
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer page-token');
    return Response.json({
      data: [
        { id: '912_913', from: { id: '101', name: 'Page' }, message: 'Page reply', created_time: eventDate },
        { id: '912_914', from: { id: '102', name: 'Private' }, message: 'Private reply', is_private: true },
      ],
    });
  });
  const replies = await listMetaComments({
    provider: 'facebook',
    accountId: '101',
    postId: '101_911',
    parentId: '911_912',
    credentials: access,
  });
  assert.deepEqual(
    replies.comments.map(({ parentId, text, authorId, deleted }) => ({ parentId, text, authorId, deleted })),
    [
      { parentId: '911_912', text: 'Page reply', authorId: '101', deleted: false },
      { parentId: '911_912', text: '', authorId: null, deleted: true },
    ],
  );
  assert.equal(replies.next, null);
});
