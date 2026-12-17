import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

const database = process.env.TEST_DATABASE_URL?.trim();
if (database) process.env.DATABASE_URL = database;

describe('local Shop offers (PostgreSQL)', { skip: !database }, () => {
  const priorFlag = process.env.KNOCK_SHOP_IN_STORE_OFFERS;
  const ownerId = randomUUID();
  const buyerId = randomUUID();
  const otherBuyerId = randomUUID();
  const providerId = randomUUID();
  const categoryId = randomUUID();
  const productId = randomUUID();
  const adminId = randomUUID();
  const city = `Offer City ${providerId}`;
  const point = { latitude: 13.08, longitude: 80.27 };
  let localBranch: string;
  let otherBranch: string;
  let onlineOffer: string;
  let app: import('hono').Hono;
  let client: typeof import('../db/client.js');
  let schema: typeof import('../db/schema.js');
  const tokens = new Map<string, string>();

  async function request(path: string, status = 200, options: { user?: string; method?: string; body?: unknown } = {}) {
    const token = options.user ? tokens.get(options.user) : undefined;
    const response = await app.request(path, {
      method: options.method ?? 'GET',
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }

  const offerPath = '/v1/shop/offers';
  const merchantPath = `${offerPath}/merchant/${providerId}`;
  const adminPath = '/admin/shop/offers';
  const now = () => ({
    startsAt: new Date(Date.now() - 60_000).toISOString(),
    endsAt: new Date(Date.now() + 60 * 60_000).toISOString(),
  });

  async function createInStore() {
    const { id } = await request(merchantPath, 200, {
      method: 'POST', user: ownerId,
      body: { title: 'Counter offer', terms: 'One per customer', branchId: localBranch, kind: 'in_store', quantity: 1, ...now() },
    });
    await request(`${adminPath}/${id}`, 200, { method: 'PUT', user: adminId, body: { status: 'active' } });
    return id as string;
  }

  before(async () => {
    process.env.KNOCK_SHOP_IN_STORE_OFFERS = 'false';
    const { Hono } = await import('hono');
    const { shopOfferAdminRoutes, shopOfferRoutes } = await import('./shop-offers.js');
    const { signToken } = await import('../lib/auth.js');
    client = await import('../db/client.js');
    schema = await import('../db/schema.js');
    const { db } = client;
    app = new Hono().route(offerPath, shopOfferRoutes).route(adminPath, shopOfferAdminRoutes);
    await db.insert(schema.mobileUsers).values([ownerId, buyerId, otherBuyerId].map(id => ({ id, phone: id, displayName: 'Shop fixture' })));
    const [application] = await db.insert(schema.providerApplications).values({
      businessType: 'ECOMMERCE_SELLER',
      mobileUserId: ownerId, publicationVisibility: 'public', status: 'approved',
    }).returning({ id: schema.providerApplications.id });
    await db.insert(schema.providers).values({
      businessType: 'ECOMMERCE_SELLER',
      id: providerId, mobileUserId: ownerId, name: 'Shop fixture', sourceApplicationId: application!.id,
    });
    await db.insert(schema.productCategories).values({ id: categoryId, name: 'Offer category', slug: categoryId });
    await db.insert(schema.products).values({
      id: productId, categoryId, authorProviderId: providerId, ownerMobileUserId: ownerId,
      name: 'Offer product', slug: productId, inventory: 2, price: 19_999, status: 'published', fulfillmentType: 'physical',
    });
    await db.insert(schema.roles).values({ id: 'super_admin', name: 'Administrator' }).onConflictDoNothing();
    await db.insert(schema.users).values({ id: adminId, name: 'Offer admin', email: `${adminId}@example.invalid`, passwordHash: 'fixture' });
    await db.insert(schema.userRoles).values({ userId: adminId, roleId: 'super_admin' });
    for (const id of [ownerId, buyerId, otherBuyerId, adminId]) {
      tokens.set(id, await signToken({
        sub: id, kind: id === adminId ? 'admin' : 'mobile', name: 'Offer fixture', email: '', roles: [],
      }));
    }

    const createBranch = async (name: string, latitude: number) => (await request(`${merchantPath}/branches`, 200, {
      method: 'POST', user: ownerId,
      body: { name, address: 'Test address', city, area: 'Market Road', ...point, latitude },
    })).branch.id as string;

    localBranch = await createBranch('Main shop', point.latitude);
    otherBranch = await createBranch('Other shop', point.latitude + 0.2);
  });

  after(async () => {
    if (priorFlag === undefined) delete process.env.KNOCK_SHOP_IN_STORE_OFFERS;
    else process.env.KNOCK_SHOP_IN_STORE_OFFERS = priorFlag;
    if (!client) return;
    const { eq, inArray } = await import('drizzle-orm');
    try {
      await client.db.delete(schema.productCategories).where(eq(schema.productCategories.id, categoryId));
      await client.db.delete(schema.mobileUsers).where(inArray(schema.mobileUsers.id, [ownerId, buyerId, otherBuyerId]));
      await client.db.delete(schema.users).where(eq(schema.users.id, adminId));
    } finally {
      await client.sql.end({ timeout: 5 });
    }
  });

  it('publishes a reviewed online offer in the correct locality with redemption disabled', async () => {
    await request(`${merchantPath}/branches`, 403, {
      method: 'POST', user: buyerId, body: { name: 'Denied', address: 'Address', city, ...point },
    });
    const created = await request(merchantPath, 200, {
      method: 'POST', user: ownerId, body: { title: 'Online deal', terms: 'See published price',
        branchId: localBranch, productId, kind: 'online', ...now() },
    });
    onlineOffer = created.id;
    await request(`${offerPath}/${onlineOffer}`, 404);
    await request(`${adminPath}/${onlineOffer}`, 200, { method: 'PUT', user: adminId, body: { status: 'active' } });
    await request(`${merchantPath}/branches/${localBranch}/archive`, 409, { method: 'PUT', user: ownerId });
    const visible = await request(`${offerPath}?area=${encodeURIComponent(city.toUpperCase())}`);
    assert.deepEqual(visible.offers.map((offer: { id: string }) => offer.id), [onlineOffer]);
    assert.deepEqual((await request(`${offerPath}?area=Elsewhere`)).offers, []);
    assert.deepEqual((await request(`${offerPath}?city=${encodeURIComponent(city)}&area=Elsewhere`)).offers, []);
    assert.deepEqual((await request(`${offerPath}?latitude=0&longitude=0`)).offers, []);
    const nearby = await request(`${offerPath}?latitude=${point.latitude}&longitude=${point.longitude}`);
    assert.deepEqual(nearby.offers.map((offer: { id: string }) => offer.id), [onlineOffer]);
    assert.equal((await request(`${offerPath}/${onlineOffer}`)).offer.productId, productId);
    await request(`${offerPath}/${onlineOffer}/report`, 200, {
      user: buyerId, method: 'POST', body: { details: 'The price on the sign is different.' },
    });
    const report = await request(`${adminPath}/${onlineOffer}/reports`, 200, { user: adminId });
    assert.equal(report.reports[0].details, 'The price on the sign is different.');
    await request(`${adminPath}/${onlineOffer}`, 200, {
      method: 'PUT', user: adminId, body: { status: 'disabled', note: 'Price needs review.' },
    });
    await request(`${offerPath}/${onlineOffer}`, 404);
  });

  it('reserves the final claim once, checks branch and location accuracy, and rejects replay', async () => {
    process.env.KNOCK_SHOP_IN_STORE_OFFERS = 'true';
    const offerId = await createInStore();
    const claimPath = `${offerPath}/${offerId}/claim`;
    await request(`${offerPath}/${offerId}`);
    await request(claimPath, 401, { method: 'POST', body: { ...point, accuracy: 15 } });
    await request(claimPath, 422, { user: buyerId, method: 'POST', body: { ...point, accuracy: 550 } });
    await request(claimPath, 422, { user: buyerId, method: 'POST', body: { ...point, latitude: point.latitude + 0.2, accuracy: 15 } });

    const claim = await request(claimPath, 200, { user: buyerId, method: 'POST', body: { ...point, accuracy: 15 } });
    assert.match(claim.code, /^[A-F0-9]{12}$/);
    const repeated = await request(claimPath, 200, { user: buyerId, method: 'POST', body: { ...point, accuracy: 15 } });
    assert.deepEqual(repeated, claim);
    await request(claimPath, 409, { user: otherBuyerId, method: 'POST', body: { ...point, accuracy: 15 } });

    const redeemPath = `${merchantPath}/redeem`;
    await request(redeemPath, 404, { user: ownerId, method: 'POST', body: { branchId: otherBranch, code: claim.code } });
    await request(redeemPath, 403, { user: otherBuyerId, method: 'POST', body: { branchId: localBranch, code: claim.code } });
    await request(redeemPath, 200, { user: ownerId, method: 'POST', body: { branchId: localBranch, code: claim.code } });
    await request(redeemPath, 409, { user: ownerId, method: 'POST', body: { branchId: localBranch, code: claim.code } });
    await request(claimPath, 409, { user: buyerId, method: 'POST', body: { ...point, accuracy: 15 } });

    const buyer = await request(`${offerPath}/${offerId}`, 200, { user: buyerId });
    assert.equal(buyer.offer.viewerClaim, 'redeemed');
    await request(`${offerPath}/storefront/${providerId}/view`, 200, { method: 'POST', user: buyerId, body: {} });
    await request(`${offerPath}/storefront/${providerId}/view`, 200, { method: 'POST', user: buyerId, body: { source: 'search' } });
    const managed = await request(`${merchantPath}/metrics`, 200, { user: ownerId });
    assert.equal(managed.metrics.redemptions, 1);
    assert.equal(managed.metrics.storefrontViews, 1);
    assert.equal(managed.metrics.searchViews, 1);
  });

  it('releases expired holds, rejects old codes, and respects the feature flag', async () => {
    const { sql } = await import('drizzle-orm');
    const offerId = await createInStore();
    const claimPath = `${offerPath}/${offerId}/claim`;
    const body = { ...point, accuracy: 15 };
    const claim = await request(claimPath, 200, { user: buyerId, method: 'POST', body });
    await client.db.execute(sql`UPDATE shop_offer_claims SET expires_at = clock_timestamp() - interval '1 minute'
      WHERE offer_id = ${offerId} AND buyer_id = ${buyerId}`);
    await request(`${merchantPath}/redeem`, 409, { user: ownerId, method: 'POST', body: { branchId: localBranch, code: claim.code } });
    const replacement = await request(claimPath, 200, { user: otherBuyerId, method: 'POST', body });
    assert.notEqual(replacement.code, claim.code);
    process.env.KNOCK_SHOP_IN_STORE_OFFERS = 'false';
    await request(`${offerPath}/${offerId}`, 404);
    await request(`${merchantPath}/redeem`, 404, { user: ownerId, method: 'POST', body: { branchId: localBranch, code: replacement.code } });
    await request(`${merchantPath}/branches/${otherBranch}/archive`, 200, { method: 'PUT', user: ownerId });
    const managed = await request(merchantPath, 200, { user: ownerId });
    assert.deepEqual(managed.branches.map((branch: { id: string }) => branch.id), [localBranch]);
  });
});
