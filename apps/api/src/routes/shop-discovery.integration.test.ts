import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

const database = process.env.TEST_DATABASE_URL?.trim();
if (database) process.env.DATABASE_URL = database;

describe('local Shop discovery (PostgreSQL)', { skip: !database }, () => {
  const unique = randomUUID();
  const city = `Shop town ${unique}`;
  const area = 'Market Road';
  const categoryId = randomUUID();
  const treeId = `shop-tree-${unique}`;
  const serviceId = `shop-service-${unique}`;
  const buyerId = randomUUID();
  const ownerId = randomUUID();
  const publicShopId = randomUUID();
  const serviceProviderId = randomUUID();
  const pendingShopId = randomUUID();
  const hiddenShopId = randomUUID();
  const productIds = Array.from({ length: 5 }, () => randomUUID());
  const applicationIds = Array.from({ length: 4 }, () => randomUUID());
  let app: import('hono').Hono;
  let client: typeof import('../db/client.js');
  let schema: typeof import('../db/schema.js');
  let token: string;
  let ownerToken: string;

  async function request(path: string, params: Record<string, string>, expectedStatus = 200) {
    const response = await app.request(`/v1/shop/${path}?${new URLSearchParams(params)}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(response.status, expectedStatus);
    return response.json();
  }

  before(async () => {
    const { Hono } = await import('hono');
    const { shopDiscoveryRoutes } = await import('./shop-discovery.js');
    const { shopMobileRoutes } = await import('./shop.js');
    const { signToken } = await import('../lib/auth.js');
    client = await import('../db/client.js');
    schema = await import('../db/schema.js');
    const { db } = client;
    app = new Hono().route('/v1/shop', shopDiscoveryRoutes).route('/v1/shop', shopMobileRoutes);
    token = await signToken({ sub: buyerId, kind: 'mobile', name: 'Local buyer', email: '', roles: [] });
    ownerToken = await signToken({ sub: ownerId, kind: 'mobile', name: 'Shop owner', email: '', roles: [] });
    await db.insert(schema.mobileUsers).values([
      { id: buyerId, displayName: 'Local buyer', phone: `buyer-${unique}` },
      { id: ownerId, displayName: 'Shop owner', phone: `owner-${unique}` },
    ]);
    await db.insert(schema.providerApplications).values(applicationIds.map((id, index) => ({
      id, mobileUserId: ownerId, status: index === 1 ? 'pending_review' : 'approved', publicationVisibility: 'public',
      businessType: index === 3 ? 'SERVICE_PROVIDER' as const : 'ECOMMERCE_SELLER' as const,
    })));
    await db.insert(schema.providers).values([publicShopId, pendingShopId, hiddenShopId].map((id, index) => ({
      id, mobileUserId: ownerId, sourceApplicationId: applicationIds[index], name: `Camera shop ${index}`,
      businessType: 'ECOMMERCE_SELLER' as const,
      listingReviewStatus: index === 1 ? 'pending_review' : 'approved', isPrivate: index === 2,
      publicProfile: { common: {
        location: { city, area, pinConfirmed: true, latitude: 13, longitude: '80.2' },
        services: { atLocation: true },
        availability: { openingTime: '09:00', closingTime: '17:00', workingDays: ['Mon'] },
      } },
    })));
    await db.insert(schema.providerMemberships).values({ providerId: publicShopId, mobileUserId: ownerId, role: 'owner' });
    await db.insert(schema.productCategories).values({ id: categoryId, name: 'Camera stock', slug: unique });
    const createdAt = new Date('2026-12-01T10:00:00.000Z');
    await db.insert(schema.products).values([
      { id: productIds[0]!, authorProviderId: publicShopId, ownerMobileUserId: ownerId, name: 'Camera', price: 10000, metadata: { condition: 'new', contact: { phone: 'PRIVATE-NUMBER' } } },
      { id: productIds[1]!, authorProviderId: publicShopId, ownerMobileUserId: ownerId, name: 'Camera strap', price: 10000 },
      { id: productIds[2]!, authorProviderId: pendingShopId, ownerMobileUserId: ownerId, name: 'Camera pending', price: 10000 },
      { id: productIds[3]!, authorProviderId: hiddenShopId, ownerMobileUserId: ownerId, name: 'Camera hidden', price: 10000 },
      { id: productIds[4]!, authorProviderId: publicShopId, ownerMobileUserId: ownerId, name: 'Camera draft', price: 10000, reviewStatus: 'pending_review' },
    ].map(row => ({ categoryId, slug: row.id, status: 'published', inventory: 2, createdAt, ...row })));
    await db.insert(schema.serviceTrees).values({ id: treeId, slug: treeId, name: 'Camera services' });
    await db.insert(schema.serviceCategories).values({ id: serviceId, treeId, name: 'Camera repair' });
    await db.insert(schema.providers).values({ id: serviceProviderId, mobileUserId: ownerId,
      sourceApplicationId: applicationIds[3], name: 'Camera repair', businessType: 'SERVICE_PROVIDER',
      publicProfile: { common: { location: { city, area } } },
    });
    await db.insert(schema.providerServiceOfferings).values({ providerId: serviceProviderId, categoryId: serviceId });
  });

  after(async () => {
    if (!client) return;
    const { inArray, eq } = await import('drizzle-orm');
    try {
      await client.db.delete(schema.productCategories).where(eq(schema.productCategories.id, categoryId));
      await client.db.delete(schema.serviceTrees).where(eq(schema.serviceTrees.id, treeId));
      await client.db.delete(schema.mobileUsers).where(inArray(schema.mobileUsers.id, [buyerId, ownerId]));
    } finally {
      await client.sql.end({ timeout: 5 });
    }
  });

  it('returns local seller stores and catalogue results while excluding Needs providers and offerings', async () => {
    const { ShopDiscoveryResponseSchema } = await import('@anticlock/contracts');
    const result = ShopDiscoveryResponseSchema.parse(await request('discovery', { city: city.toUpperCase(), search: 'came' }));
    assert.deepEqual(result.shops.map(shop => shop.id), [publicShopId]);
    assert.equal(result.shops[0]?.distanceKm, null);
    assert.equal(result.shops[0]?.openingTime, '09:00');
    assert.deepEqual(result.services, []);
    assert.ok(!result.shops.some(shop => shop.id === serviceProviderId));
    assert.deepEqual(new Set(result.products.map(product => product.id)), new Set(productIds.slice(0, 2)));
    assert.equal(result.hasExactProductMatch, false);
    assert.ok(!JSON.stringify(result).includes('PRIVATE-NUMBER'));

    const localities = await request('localities', { search: city });
    assert.deepEqual(localities.localities, [{ city, area: null }, { city, area }]);
  });

  it('preserves exact-match detection and keyset paging for tied price and time', async () => {
    const params = { providerId: publicShopId, search: 'Camera', limit: '1', productSort: 'low' };
    const first = await request('discovery', params);
    assert.ok(first.nextProductCursor);
    const next = await request('discovery', { ...params, productCursor: first.nextProductCursor });
    assert.deepEqual(new Set([first.products[0].id, next.products[0].id]), new Set(productIds.slice(0, 2)));
    assert.equal(first.hasExactProductMatch, true);
    assert.equal(next.hasExactProductMatch, true);
    assert.equal(next.nextProductCursor, null);
    const used = await request('discovery', { city, condition: 'used' });
    assert.deepEqual(used.products.map((product: { id: string }) => product.id), [productIds[1]]);
  });

  it('ranks by confirmed public pins and enforces account blocks across result types', async () => {
    const near = await request('discovery', { city, latitude: '13', longitude: '80.2' });
    assert.equal(near.shops[0].distanceKm, 0);
    const distant = await request('discovery', { latitude: '0', longitude: '0', providerId: publicShopId });
    assert.deepEqual(distant.shops, []);
    await request('discovery', { latitude: '13' }, 400);

    await client.db.insert(schema.mobileUserBlocks).values({ blockerMobileUserId: buyerId, blockedProviderId: publicShopId });
    const blocked = await request('discovery', { city, search: 'Camera' });
    assert.deepEqual([blocked.shops, blocked.products, blocked.services], [[], [], []]);
  });

  it('serves only published storefront summaries for shared browser links', async () => {
    const { ShopDiscoveryShopSchema } = await import('@anticlock/contracts');
    const publicLink = await app.request(`/v1/shop/public/storefront/${publicShopId}`);
    assert.equal(publicLink.status, 200);
    assert.equal(ShopDiscoveryShopSchema.parse((await publicLink.json()).shop).id, publicShopId);
    const pendingLink = await app.request(`/v1/shop/public/storefront/${pendingShopId}`);
    assert.equal(pendingLink.status, 404);
  });

  it('limits merchant controls to current managers and rejects stale price and stock updates', async () => {
    const path = `/v1/shop/merchant/${publicShopId}/products`;
    const ownerHeaders = { authorization: `Bearer ${ownerToken}`, 'content-type': 'application/json' };
    const unauthorized = await app.request(path, { headers: { authorization: `Bearer ${token}` } });
    assert.equal(unauthorized.status, 403);

    const list = await app.request(path, { headers: ownerHeaders });
    assert.equal(list.status, 200);
    assert.equal((await list.json()).products.length, 3);
    const stockPath = `${path}/${productIds[0]}/stock`;
    const body = JSON.stringify({ price: 12000, expectedPrice: 10000, inventory: 5, expectedInventory: 2 });
    const saved = await app.request(stockPath, { method: 'PATCH', headers: ownerHeaders, body });
    assert.equal(saved.status, 200);
    assert.equal((await saved.json()).product.inventory, 5);
    const stale = await app.request(stockPath, { method: 'PATCH', headers: ownerHeaders, body });
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).error.code, 'stock_changed');
  });
});
