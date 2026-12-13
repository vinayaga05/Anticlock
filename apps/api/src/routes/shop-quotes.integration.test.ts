import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import type { ShopQuoteEnquiry } from '@anticlock/contracts';

const database = process.env.TEST_DATABASE_URL;

it('scopes quote enquiries, deduplicates sends, and charges the selected quote only after verification', { skip: !database }, async t => {
  assert.ok(database);
  assert.match(new URL(database).hostname, /^(localhost|127\.0\.0\.1)$/);
  const secret = 'shop-quote-integration-key';
  const mediaDir = await mkdtemp(join(tmpdir(), 'knock-quote-test-'));
  t.after(() => rm(mediaDir, { recursive: true, force: true }));
  Object.assign(process.env, {
    DATABASE_URL: database, NODE_ENV: 'test', REDIS_URL: '',
    KNOCK_RAZORPAY_MODE: 'test', KNOCK_RAZORPAY_ENABLE_SHOP: 'true',
    RAZORPAY_TEST_KEY_ID: 'rzp_test_shop_quote', RAZORPAY_TEST_KEY_SECRET: secret,
    RAZORPAY_TEST_WEBHOOK_SECRET: 'shop-quote-integration-webhook',
    MEDIA_STORAGE: 'local', MEDIA_LOCAL_DIR: mediaDir,
  });

  const { Hono } = await import('hono');
  const { eq, inArray, sql } = await import('drizzle-orm');
  const { db, sql: connection } = await import('../db/client.js');
  const tables = await import('../db/schema.js');
  const { shopQuoteRecipients } = await import('../db/shopQuoteSchema.js');
  const { signToken } = await import('../lib/auth.js');
  const { requireAdminSession, requireAuth } = await import('../middleware/auth.js');
  const { LocalObjectStorageProvider } = await import('../media/LocalObjectStorageProvider.js');
  const { canProfilesMessage } = await import('../social/ProfileFollowService.js');
  const { shopQuoteAdminRoutes, shopQuoteRoutes } = await import('./shop-quotes.js');
  const { paymentMobileRoutes } = await import('./payments.js');
  const { deliverPaymentReceipt } = await import('../payments/PaymentService.js');
  const { shopMobileRoutes } = await import('./shop.js');

  const suffix = randomUUID().replaceAll('-', '').slice(0, 12);
  const locality = `Quote Town ${suffix}`;
  const [buyer, alpha, beta, other] = await db.insert(tables.mobileUsers).values(
    ['Buyer', 'Alpha', 'Beta', 'Other'].map(displayName => ({ displayName, phone: `quote-${suffix}-${displayName}` })),
  ).returning();
  assert.ok(buyer && alpha && beta && other);
  const categoryId = randomUUID();
  const photoId = randomUUID();
  const adminId = randomUUID();
  t.after(async () => {
    await db.delete(tables.mobileUsers).where(inArray(tables.mobileUsers.id, [buyer.id, alpha.id, beta.id, other.id]));
    await db.delete(tables.productCategories).where(eq(tables.productCategories.id, categoryId));
    await db.delete(tables.mediaAssets).where(eq(tables.mediaAssets.id, photoId));
    await db.delete(tables.users).where(eq(tables.users.id, adminId));
    await connection.end({ timeout: 5 });
  });
  const [first, second, hidden] = await db.insert(tables.providers).values([
    { mobileUserId: alpha.id, name: 'Alpha Shop', publicProfile: { common: { location: { city: locality, area: 'Main Street' } } } },
    { mobileUserId: beta.id, name: 'Beta Shop', publicProfile: { common: { location: { city: locality, area: 'Main Street' } } } },
    { mobileUserId: other.id, name: 'Pending Shop', listingReviewStatus: 'pending_review', publicProfile: { common: { location: { city: locality } } } },
  ]).returning();
  const [category] = await db.insert(tables.productCategories).values({ id: categoryId, name: 'Fixture products', slug: `quotes-${suffix}` }).returning();
  assert.ok(first && second && hidden && category);
  const photoKey = `private/content-${buyer.id}/${photoId}/original.png`;
  const photo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR2QAAAAASUVORK5CYII=', 'base64');
  await new LocalObjectStorageProvider(mediaDir).putObject({ bucket: 'private-documents', key: photoKey, body: photo, contentType: 'image/png' });
  await db.insert(tables.mediaAssets).values({
    id: photoId, kind: 'image', storageProvider: 'local', storageKey: photoKey, byteSize: photo.length,
    mimeType: 'image/png', bucket: 'private-documents', accessLevel: 'private', processingStatus: 'ready',
  });
  await db.insert(tables.providerMemberships).values([
    { providerId: first.id, mobileUserId: alpha.id, role: 'owner' },
    { providerId: second.id, mobileUserId: beta.id, role: 'owner' },
  ]);
  const [firstProduct, secondProduct] = await db.insert(tables.products).values(
    [first, second, hidden].map((business, index) => ({
      authorProviderId: business.id, ownerMobileUserId: business.mobileUserId, categoryId: category.id,
      name: 'Phone case', slug: `case-${suffix}-${index}`, inventory: 2,
      price: 25_000, fulfillmentType: 'physical' as const, status: 'published',
      metadata: { deliveryMethods: ['shipping'] },
    })),
  ).returning();
  assert.ok(firstProduct && secondProduct);

  const sign = (sub: string) => signToken({ sub, email: '', name: 'Quote user', roles: [], kind: 'mobile' });
  const [buyerToken, firstToken, secondToken, otherToken] = await Promise.all([sign(buyer.id), sign(alpha.id), sign(beta.id), sign(other.id)]);
  const [adminAccount] = await db.insert(tables.users).values({ id: adminId, email: `${suffix}@fixture.invalid`, name: 'Quote admin', passwordHash: 'test' }).returning();
  assert.ok(adminAccount);
  await db.insert(tables.roles).values({ id: 'super_admin', name: 'Super administrator' }).onConflictDoNothing();
  await db.insert(tables.userRoles).values({ userId: adminAccount.id, roleId: 'super_admin' });
  const adminToken = await signToken({
    sub: adminAccount.id, email: adminAccount.email, name: adminAccount.name, roles: [], kind: 'admin',
  });
  const base = '/v1/shop/quotes';
  const checkoutPath = '/v1/payments/checkouts';
  const app = new Hono().use('/admin/*', requireAuth, requireAdminSession).route(base, shopQuoteRoutes).route('/v1/shop', shopMobileRoutes)
    .route('/admin/shop/quotes', shopQuoteAdminRoutes).route('/v1/payments', paymentMobileRoutes);
  async function call(path: string, { token = buyerToken, method = 'GET', body, key }: {
    token?: string; method?: string; body?: object; key?: string;
  } = {}) {
    const response = await app.request(path, {
      method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: response.status, body: await response.json() };
  }
  const suggestions = `${base}/merchants?categoryId=${category.id}&locality=${encodeURIComponent(locality)}`;
  let result = await call(suggestions);
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.deepEqual(result.body.merchants.map((item: { businessId: string }) => item.businessId), [first.id, second.id]);

  const input = { requestId: randomUUID(), categoryId: category.id, locality, description: 'One blue phone case', photoId, businessIds: [first.id, second.id] };
  const send = (body = input) => call(base, { method: 'POST', body });
  assert.equal((await send({ ...input, businessIds: [hidden.id] })).status, 409);
  assert.equal((await send({ ...input, businessIds: [first.id, first.id] })).status, 400);
  const sent = await send();
  assert.equal(sent.status, 201, JSON.stringify(sent.body));
  const enquiry = sent.body.enquiry as ShopQuoteEnquiry;
  assert.equal((await send({ ...input, businessIds: [...input.businessIds].reverse() })).body.enquiry.id, enquiry.id);
  assert.equal((await send({ ...input, description: 'Changed enquiry' })).status, 409);
  assert.equal((await call(`${base}/${enquiry.id}`, { token: firstToken })).status, 404);
  assert.equal((await call(`${base}/merchant/${first.id}/${enquiry.id}`, { token: secondToken })).status, 404);
  const firstMailbox = `${base}/merchant/${first.id}/${enquiry.id}`;
  const secondMailbox = `${base}/merchant/${second.id}/${enquiry.id}`;
  const initial = await call(firstMailbox, { token: firstToken });
  assert.deepEqual(initial.body.enquiry.recipients.map((row: { businessId: string }) => row.businessId), [first.id]);
  assert.equal(JSON.stringify(initial.body).includes(buyer.phone), false);
  const photoPath = new URL(initial.body.enquiry.photoUrl).pathname;
  assert.equal((await call(photoPath, { token: otherToken })).status, 404);
  const preview = await app.request(photoPath, { headers: { Authorization: `Bearer ${firstToken}` } });
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get('content-type'), 'image/jpeg');
  assert.equal(preview.headers.get('cache-control'), 'private, no-store');
  assert.equal(Buffer.from(await preview.arrayBuffer()).subarray(0, 2).toString('hex'), 'ffd8');
  const notices = await db.select().from(tables.notifications)
    .where(sql`${tables.notifications.data}->>'enquiryId' = ${enquiry.id}`);
  assert.deepEqual(notices.map(row => row.mobileUserId).sort(), [alpha.id, beta.id].sort());

  const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
  const reply = { pricePaise: 12_500, availability: 'in_stock', fulfillment: 'delivery', expiresAt, productId: firstProduct.id };
  const sendReply = (body = reply, path = firstMailbox, token = firstToken) => call(`${path}/reply`, { token, method: 'PUT', body });
  assert.equal((await sendReply({ ...reply, productId: secondProduct.id })).status, 400);
  assert.equal((await sendReply({ ...reply, expiresAt: new Date(Date.now() - 60_000).toISOString() })).status, 400);
  result = await sendReply();
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const adminFirstReply = (await call('/admin/shop/quotes', { token: adminToken })).body.enquiries
    .find((row: { id: string }) => row.id === enquiry.id).firstReplyAt;
  assert.ok(adminFirstReply > enquiry.createdAt);
  let buyerView = (await call(`${base}/${enquiry.id}`)).body.enquiry as ShopQuoteEnquiry;
  const firstReply = buyerView.recipients.find(row => row.businessId === first.id)!;
  assert.equal(firstReply.reply?.pricePaise, 12_500);
  assert.equal(firstReply.checkoutEligible, true);
  assert.equal(buyerView.recipients.find(row => row.businessId === second.id)?.reply, null);
  assert.equal((await sendReply({ ...reply, pricePaise: 13_000 })).status, 200);
  const select = (replyId: string) => call(`${base}/${enquiry.id}/selection`, { method: 'PUT', body: { businessId: first.id, replyId } });
  assert.equal((await select(firstReply.reply!.id)).status, 409, 'The buyer must review updated terms.');
  assert.equal((await sendReply({ ...reply, pricePaise: 15_000, productId: secondProduct.id }, secondMailbox, secondToken)).status, 200);
  buyerView = (await call(`${base}/${enquiry.id}`)).body.enquiry;
  const selected = buyerView.recipients.find(row => row.businessId === first.id)!;
  assert.equal((await select(selected.reply!.id)).status, 200);
  assert.equal((await select(selected.reply!.id)).status, 200);
  assert.equal((await sendReply({ ...reply, pricePaise: 16_000 })).status, 409);
  const notSelected = (await call(secondMailbox, { token: secondToken })).body.enquiry as ShopQuoteEnquiry;
  assert.equal(notSelected.selectedBusinessId, null);
  assert.equal(notSelected.acceptingReplies, false);
  assert.equal(await canProfilesMessage({ id: buyer.id, type: 'personal' }, { id: first.id, type: 'business' }), true);
  assert.equal(await canProfilesMessage({ id: buyer.id, type: 'personal' }, { id: second.id, type: 'business' }), false);

  const gatewayOrderId = `order_${suffix}Quote`;
  const gatewayPaymentId = `pay_${suffix}Quote`;
  let gatewayOrder: { id: string; amount: number; receipt: string; currency: string } | undefined;
  t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
    const request = new URL(input);
    assert.equal(request.origin, 'https://api.razorpay.com');
    if (request.pathname === '/v1/orders' && init?.method === 'POST') {
      const payload = JSON.parse(String(init.body));
      gatewayOrder = { id: gatewayOrderId, amount: payload.amount, receipt: payload.receipt, currency: 'INR' };
      return Response.json({ ...gatewayOrder, created_at: Math.floor(Date.now() / 1000) });
    }
    if (request.pathname === '/v1/orders') return Response.json({ items: [] });
    if (request.pathname === `/v1/orders/${gatewayOrderId}/payments`) return Response.json({ items: [] });
    if (request.pathname === `/v1/payments/${gatewayPaymentId}`) return Response.json({
      id: gatewayPaymentId, order_id: gatewayOrderId, currency: 'INR', amount: gatewayOrder!.amount,
      status: 'captured', captured: true, amount_refunded: 0,
    });
    assert.fail(`Unexpected Razorpay call ${request.pathname}`);
  });
  const cart = {
    quoteRecipientId: selected.id, quotePricePaise: selected.reply!.pricePaise,
    items: [{ productId: firstProduct.id, quantity: 1 }],
    shippingAddress: {
      fullName: 'Fixture buyer', phone: '9000012345', addressLine1: 'Test road',
      city: locality, state: 'Tamil Nadu', postalCode: '600001',
    },
  };
  const start = (value = cart, token = buyerToken) => call(checkoutPath, {
    token, method: 'POST', key: randomUUID(), body: { kind: 'shop', cart: value },
  });
  assert.equal((await start({ ...cart, quotePricePaise: 100 })).status, 409);
  assert.equal((await start(cart, otherToken)).status, 409);
  process.env.KNOCK_RAZORPAY_ENABLE_SHOP = 'false';
  assert.equal((await start()).status, 503);
  process.env.KNOCK_RAZORPAY_ENABLE_SHOP = 'true';
  const checkout = await start();
  assert.equal(checkout.status, 201, JSON.stringify(checkout.body));
  assert.equal(checkout.body.subtotalPaise, 13_000);
  assert.equal(gatewayOrder?.amount, 15_840);
  assert.equal(checkout.body.orderId, gatewayOrderId);
  assert.equal((await call(`/v1/shop/orders/${checkout.body.purchaseId}`)).status, 404);
  const verified = await call(`${checkoutPath}/${checkout.body.checkoutId}/verify`, { method: 'POST', body: {
    razorpay_order_id: gatewayOrderId, razorpay_payment_id: gatewayPaymentId,
    razorpay_signature: createHmac('sha256', secret).update(`${gatewayOrderId}|${gatewayPaymentId}`).digest('hex'),
  } });
  assert.equal(verified.body.fulfillment, 'fulfilled', JSON.stringify(verified.body));
  const paid = await call(`/v1/shop/orders/${checkout.body.purchaseId}`);
  assert.equal(paid.body.order.paymentStatus, 'paid');
  assert.equal(paid.body.order.items[0].price, 13_000);
  await deliverPaymentReceipt(checkout.body.checkoutId);
  await deliverPaymentReceipt(checkout.body.checkoutId);
  const receipts = await db.select().from(tables.notifications)
    .where(sql`${tables.notifications.data}->>'orderId' = ${checkout.body.purchaseId}`);
  assert.deepEqual(receipts.map(row => row.mobileUserId).sort(), [buyer.id, alpha.id].sort());
  const paidEnquiry = (await call(`${base}/${enquiry.id}`)).body.enquiry as ShopQuoteEnquiry;
  assert.equal(paidEnquiry.recipients.find(row => row.businessId === first.id)?.checkoutEligible, false);
  assert.equal((await start()).status, 409);

  const admin = await call('/admin/shop/quotes', { token: adminToken });
  assert.equal(admin.body.enquiries.find((row: { id: string }) => row.id === enquiry.id).recipientCount, 2);
  assert.equal(admin.body.enquiries.find((row: { id: string }) => row.id === enquiry.id).firstReplyAt, adminFirstReply);
  assert.equal((await call(`/admin/shop/quotes/merchants/${second.id}`, {
    token: adminToken, method: 'PUT', body: { enabled: false },
  })).status, 200);
  assert.equal((await call(secondMailbox, { token: secondToken })).status, 404);
  assert.deepEqual((await call(suggestions)).body.merchants.map((item: { businessId: string }) => item.businessId), [first.id]);
  await db.insert(tables.mobileUserBlocks).values({ blockerMobileUserId: buyer.id, blockedProviderId: first.id });
  assert.equal(await canProfilesMessage({ id: buyer.id, type: 'personal' }, { id: first.id, type: 'business' }), false);
  assert.deepEqual((await call(suggestions)).body.merchants, []);
  assert.equal((await db.select().from(shopQuoteRecipients).where(eq(shopQuoteRecipients.enquiryId, enquiry.id))).length, 2);
});
