import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Hono } from 'hono';
import {
  initialStudioPlan,
  saveStudioDraftSchema,
  studioPlatforms,
  studioPreview,
} from '@anticlock/contracts/social-studio';

const shared = { title: 'Summer', text: 'தமிழ்', plans: studioPlatforms.map(initialStudioPlan) };

test('all five format previews preserve shared copy, explicit blanks and resets', () => {
  assert.deepEqual(
    shared.plans.map((p) => studioPreview(shared, p, []).text),
    ['தமிழ்', 'தமிழ்', 'தமிழ்', 'தமிழ்', ''],
  );
  const plan = {
    platform: 'youtube',
    format: 'Video',
    text: '',
    title: 'Override',
    visibility: 'private',
    madeForKids: false,
    tags: '',
    category: '',
  } as const;
  const preview = studioPreview(shared, plan, []);
  assert.equal(preview.text, '');
  assert.equal(preview.title, 'Override');
  assert.deepEqual(preview.issues, ['Choose a single video for this format.']);
  assert.equal(studioPreview(shared, { ...plan, text: undefined }, []).text, shared.text);
  const png = {
    id: randomUUID(),
    durationMs: null,
    mime: 'image/png',
    width: 500,
    height: 100,
    byteSize: 10,
  } as const;
  assert.equal(studioPreview(shared, shared.plans[1], [png]).issues.length, 2);
  assert.equal(studioPreview(shared, shared.plans[0], [png]).issues.length, 0);
});

test('draft contract rejects publishing fields, duplicate selections and empty drafts', () => {
  const request = { version: 0, content: shared, assetIds: [] };
  assert.ok(saveStudioDraftSchema.safeParse(request).success);
  for (const body of [
    { ...request, publish: true },
    { ...request, content: { ...shared, plans: [shared.plans[0], shared.plans[0]] } },
    { ...request, content: { ...shared, plans: [{ ...shared.plans[0], visibility: 'public' }] } },
    { ...request, content: { title: ' ', text: '', plans: [] } },
    { ...request, assetIds: Array(2).fill(randomUUID()) },
  ])
    assert.equal(saveStudioDraftSchema.safeParse(body).success, false);
});

const url = process.env.TEST_DATABASE_URL;
test('private studio API with PostgreSQL and local storage', { skip: !url, timeout: 30000 }, async (t) => {
  process.env.DATABASE_URL = url;
  process.env.MEDIA_STORAGE = 'local';
  const folder = await mkdtemp(join(tmpdir(), 'studio-test-'));
  process.env.MEDIA_LOCAL_DIR = folder;
  const { sql } = await import('../db/client.js');
  const { signToken } = await import('../lib/auth.js');
  const { socialStudioRoutes } = await import('./social-studio.js');
  const { cleanupStudioAssets } = await import('../social-studio/assets.js');
  const app = new Hono().route('/v1/social-studio', socialStudioRoutes);
  const [owner, teammate, analyst, other] = Array.from({ length: 4 }, () => randomUUID());
  const a = randomUUID(),
    b = randomUUID(),
    draft = randomUUID();
  const ids = [owner, teammate, analyst, other];
  const tokens = new Map<string, string>();
  t.after(async () => {
    await sql`DELETE FROM audit_logs WHERE entity_id = ${draft}`;
    await sql`DELETE FROM social_studio_drafts WHERE business_id IN (${a}, ${b})`;
    await sql`DELETE FROM social_studio_assets WHERE business_id IN (${a}, ${b})`;
    await sql`DELETE FROM mobile_users WHERE id IN ${sql(ids)}`;
    await sql.end();
    await rm(folder, { recursive: true, force: true });
  });
  for (const id of ids) {
    const sid = randomUUID();
    await sql`INSERT INTO mobile_users (id,phone,display_name) VALUES (${id},${id},'Test')`;
    await sql`INSERT INTO mobile_auth_sessions (id,user_id,expires_at) VALUES (${sid},${id},now()+interval '1 hour')`;
    tokens.set(id, await signToken({ sub: id, sid, kind: 'mobile', name: '', email: '', roles: [] }));
  }
  await sql`INSERT INTO providers (id,mobile_user_id,name) VALUES (${a},${owner},'Studio A'),(${b},${other},'Studio B')`;
  await sql`INSERT INTO provider_memberships(provider_id,mobile_user_id,role) VALUES
    (${a},${owner},'owner'),(${a},${teammate},'content_creator'),(${a},${analyst},'analyst'),(${b},${other},'owner')`;
  function request(
    who: string,
    path = '',
    method = 'GET',
    body?: unknown,
    headers: Record<string, string> = {},
  ) {
    return app.request('/v1/social-studio/businesses' + path, {
      method,
      headers: {
        ...(tokens.has(who) ? { authorization: 'Bearer ' + tokens.get(who) } : {}),
        'content-type': 'application/json',
        ...headers,
      },
      body: Buffer.isBuffer(body) ? body : JSON.stringify(body),
    });
  }
  const path = '/' + a + '/drafts/' + draft;
  const media = '/' + a + '/assets';
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
    'base64',
  );
  const upload = (bytes: Buffer) => request(owner, media, 'POST', bytes, { 'content-type': 'image/png' });
  await t.test('disabled by default and accessible only to eligible members', async () => {
    delete process.env.SOCIAL_STUDIO_ENABLED;
    assert.equal((await request(owner)).status, 404);
    process.env.SOCIAL_STUDIO_ENABLED = 'true';
    assert.equal((await request('anonymous')).status, 401);
    assert.deepEqual((await (await request(teammate)).json()).businesses, [
      { id: a, name: 'Studio A', role: 'content_creator' },
    ]);
    for (const id of [analyst, other]) {
      assert.equal((await request(id, path)).status, 403);
      assert.equal((await request(id, media, 'POST', png)).status, 403);
      assert.equal((await request(id, path, 'PUT', {})).status, 403);
    }
  });
  await t.test('rejects spoofed video content, unsupported metadata and admin credentials', async () => {
    const badVideo = await request(owner, media, 'POST', png, { 'content-type': 'video/mp4' });
    assert.equal(badVideo.status, 400);
    assert.equal(
      (await request(owner, path, 'PUT', { content: shared, version: 0, assetIds: [], publish: true }))
        .status,
      400,
    );
    const token = await signToken({ sub: owner, kind: 'admin', name: '', email: '', roles: [] });
    assert.equal(
      (await request(owner, path, 'GET', undefined, { authorization: 'Bearer ' + token })).status,
      403,
    );
  });
  const asset = await (await upload(png)).json();
  await t.test('makes a separate private JPEG rendition without changing the original', async () => {
    const route = media + '/' + asset.id + '/square';
    assert.equal((await request(other, route, 'POST')).status, 403);
    const response = await request(owner, route, 'POST');
    assert.equal(response.status, 201, await response.clone().text());
    const copy = await response.json();
    assert.notEqual(copy.id, asset.id);
    assert.deepEqual([copy.mime, copy.width, copy.height], ['image/jpeg', 1080, 1080]);
    const original = await request(owner, media + '/' + asset.id);
    assert.deepEqual(Buffer.from(await original.arrayBuffer()), png);
    await sql`DELETE FROM social_studio_assets WHERE id=${copy.id}`;
  });
  const save = { content: shared, version: 0, assetIds: [asset.id] };
  await t.test(
    'validates bytes, deduplicates within a business and protects private range reads',
    async () => {
      assert.ok(asset.id);
      assert.equal((await upload(png.subarray(0, 20))).status, 400);
      assert.equal((await upload(Buffer.from('renamed.txt'))).status, 400);
      assert.equal((await (await upload(png)).json()).id, asset.id);
      assert.equal((await request(other, media + '/' + asset.id)).status, 403);
      assert.equal((await request(other, '/' + b + '/assets/' + asset.id)).status, 404);
      const res = await request(teammate, media + '/' + asset.id, 'GET', undefined, { range: 'bytes=1-4' });
      assert.equal(res.status, 206);
      assert.deepEqual(Buffer.from(await res.arrayBuffer()), png.subarray(1, 5));
      assert.equal((await request(other, '/' + b + '/drafts/' + draft, 'PUT', save)).status, 400);
    },
  );
  await t.test('persists ordered media, retries idempotently and rejects stale writers', async () => {
    const first = await request(owner, path, 'PUT', save);
    assert.equal(first.status, 200);
    assert.deepEqual(await first.json(), await (await request(owner, path, 'PUT', save)).json());
    assert.equal((await (await request(owner, '/' + a + '/drafts')).json()).drafts.length, 1);
    assert.equal((await request(other, '/' + b + '/drafts/' + draft)).status, 404);
    const loaded = await (await request(teammate, path)).json();
    assert.deepEqual(loaded.content, shared);
    assert.deepEqual(loaded.assets, [asset]);
    const responses = await Promise.all(
      [owner, teammate].map((id) =>
        request(id, path, 'PUT', {
          ...save,
          version: 1,
          content: { ...shared, text: id },
        }),
      ),
    );
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await sql`SELECT id FROM audit_logs WHERE entity_id = ${draft}`).length, 2);
    assert.equal((await (await request(owner, path)).json()).version, 2);
  });
  await t.test(
    'the draft list paginates through equal timestamps without leaking other businesses',
    async () => {
      await sql`INSERT INTO social_studio_drafts (business_id, id, version, content)
      SELECT ${a}, gen_random_uuid(), 1, ${JSON.stringify(shared)}::jsonb FROM generate_series(1, 26)`;
      const index = '/' + a + '/drafts';
      const page = await (await request(owner, index)).json();
      assert.equal(page.drafts.length, 25);
      const next = await (await request(owner, index + '?before=' + page.next)).json();
      assert.equal(next.next, null);
      assert.equal(new Set([...page.drafts, ...next.drafts].map((item) => item.id)).size, 27);
      assert.equal(
        (await (await request(other, '/' + b + '/drafts?before=' + page.next)).json()).drafts.length,
        0,
      );
    },
  );
  await t.test('revoked team and session access stop reads immediately', async () => {
    await sql`DELETE FROM provider_memberships WHERE mobile_user_id = ${teammate}`;
    assert.equal((await request(teammate, path)).status, 403);
    await sql`UPDATE mobile_auth_sessions SET revoked_at=now() WHERE user_id=${other}`;
    assert.equal((await request(other)).status, 401);
  });
  await t.test('cleanup preserves linked originals and reclaims abandoned ones', async () => {
    await sql`UPDATE social_studio_assets SET touched_at=now()-interval '2 days' WHERE id = ${asset.id}`;
    await cleanupStudioAssets(a);
    assert.equal((await request(owner, media + '/' + asset.id)).status, 200);
    assert.equal((await request(owner, path, 'PUT', { ...save, version: 2, assetIds: [] })).status, 200);
    await cleanupStudioAssets(a);
    assert.equal((await request(owner, media + '/' + asset.id)).status, 404);
  });
  await t.test('business removal cascades drafts but retains the private key for cleanup', async () => {
    const again = await (await upload(png)).json();
    try {
      assert.equal(
        (await request(owner, path, 'PUT', { ...save, version: 3, assetIds: [again.id] })).status,
        200,
      );
      await sql`DELETE FROM providers WHERE id = ${a}`;
      assert.equal((await request(owner, path)).status, 403);
      assert.equal((await sql`SELECT id FROM social_studio_drafts WHERE business_id = ${a}`).length, 0);
      const [orphan] =
        await sql`SELECT business_id, object_key FROM social_studio_assets WHERE id = ${again.id}`;
      assert.equal(orphan.business_id, null);
      assert.ok(orphan.object_key);
    } finally {
      await sql`DELETE FROM social_studio_assets WHERE id = ${again.id} AND business_id IS NULL`;
    }
  });
});
