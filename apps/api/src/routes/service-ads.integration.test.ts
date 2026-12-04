import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

const database = process.env.TEST_DATABASE_URL;
if (database) {
  process.env.DATABASE_URL = database;
  process.env.MEDIA_STORAGE = 'local';
  process.env.API_PUBLIC_URL = 'http://localhost:4000';
}

describe('Admin service ads to the public catalog', { skip: !database }, () => {
  const run = randomUUID();
  const treeId = `ad-tree-${run}`;
  const bannerId = `ad-banner-${run}`;
  const imageId = randomUUID();
  const serviceA = { id: `service-a-${run}`, treeId, name: 'Service A', status: 'published' };
  const serviceB = { id: `service-b-${run}`, treeId, name: 'Service B', status: 'published' };
  const serviceC = { id: `service-c-${run}`, treeId, name: 'Service C', status: 'published' };
  let app: import('hono').Hono;
  let db: typeof import('../db/client.js').db;
  let sql: typeof import('../db/client.js').sql;
  let schema: typeof import('../db/schema.js');
  let admin: string;

  before(async () => {
    const { Hono } = await import('hono');
    const { adminRoutes, catalogRoutes } = await import('./admin.js');
    const { signToken } = await import('../lib/auth.js');
    ({ db, sql } = await import('../db/client.js'));
    schema = await import('../db/schema.js');
    app = new Hono().route('/admin', adminRoutes).route('/v1/catalog', catalogRoutes);
    admin = await signToken({
      sub: randomUUID(), email: 'catalog@example.test', name: 'Catalog admin',
      kind: 'admin', roles: [], permissions: ['catalog.read', 'catalog.write'],
    });
    await db.insert(schema.serviceTrees).values({ id: treeId, slug: treeId, name: 'Service ad tests' });
    await db.insert(schema.stubBanners).values({ id: bannerId, title: 'Published banner', status: 'published' });
    await db.insert(schema.mediaAssets).values({
      id: imageId, kind: 'image', storageKey: `public/test/${imageId}.png`,
      storageProvider: 'local', bucket: 'public-media', accessLevel: 'public',
      processingStatus: 'ready', moderationStatus: 'approved',
    });
    await db.insert(schema.mediaUsages).values({
      mediaId: imageId, entityType: 'BANNER', entityId: bannerId, usageType: 'HERO',
    });
  });

  after(async () => {
    if (!db) return;
    const { eq } = await import('drizzle-orm');
    try {
      await db.delete(schema.serviceTrees).where(eq(schema.serviceTrees.id, treeId));
      await db.delete(schema.stubBanners).where(eq(schema.stubBanners.id, bannerId));
      await db.delete(schema.mediaAssets).where(eq(schema.mediaAssets.id, imageId));
    } finally {
      await sql.end({ timeout: 5 });
    }
  });

  function save(method: 'POST' | 'PUT', service: { id: string }) {
    const path = method === 'POST' ? '/admin/catalog/categories' : `/admin/catalog/categories/${service.id}`;
    return app.request(path, {
      method,
      headers: { authorization: `Bearer ${admin}`, 'content-type': 'application/json' },
      body: JSON.stringify(service),
    });
  }

  async function detail(service: { id: string }) {
    const response = await app.request(`/v1/catalog/categories/${service.id}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const { ServiceDetailSchema } = await import('@anticlock/contracts');
    const body = await response.json() as { data: unknown };
    return ServiceDetailSchema.parse(body.data);
  }

  it('only serves the selected active banner on enabled services and honors changes on the next request', async () => {
    const enabled = { ...serviceA, adsEnabled: true, adBannerId: bannerId };
    const disabled = { ...serviceB, adsEnabled: false, adBannerId: bannerId };
    assert.equal((await save('POST', enabled)).status, 201);
    assert.equal((await save('POST', disabled)).status, 201);
    assert.equal((await save('POST', serviceC)).status, 201);
    assert.equal((await detail(serviceA)).ad?.id, bannerId);
    assert.equal((await detail(serviceB)).ad, null);
    assert.equal((await detail(serviceC)).ad, null);

    assert.equal((await save('PUT', { ...enabled, adsEnabled: false })).status, 200);
    assert.equal((await detail(serviceA)).ad, null);
    assert.equal((await detail(serviceB)).ad, null);

    assert.equal((await save('PUT', enabled)).status, 200);
    const { eq } = await import('drizzle-orm');
    await db.update(schema.stubBanners).set({ status: 'draft' }).where(eq(schema.stubBanners.id, bannerId));
    assert.equal((await detail(serviceA)).ad, null);
  });
});
