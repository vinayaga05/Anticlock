import assert from 'node:assert/strict';
import { createHmac, randomInt, randomUUID } from 'node:crypto';
import { it } from 'node:test';
import type { PaymentPurchase } from '@anticlock/contracts';

const url = process.env.KNOCK_RAZORPAY_TEST_DATABASE_URL;
const secret = 'fixture-key-secret';
const webhookSecret = 'fixture-webhook-secret';
const hmac = (value: string, key: string) => createHmac('sha256', key).update(value).digest('hex');
const firebaseAppId = '1:1234567890:ios:feedbead';
const appInstanceId = 'a1'.repeat(16);

it('verifies webhook bytes and rejects malformed signatures', async () => {
  const { verifyRazorpaySignature } = await import('../payments/razorpayGateway.js');
  const raw = '{ "event": "payment.captured" }';
  assert.equal(verifyRazorpaySignature(Buffer.from(raw), hmac(raw, webhookSecret), webhookSecret), true);
  assert.equal(verifyRazorpaySignature(raw.replaceAll(' ', ''), hmac(raw, webhookSecret), webhookSecret), false);
  assert.equal(verifyRazorpaySignature(raw, hmac(raw, secret), webhookSecret), false);
  assert.equal(verifyRazorpaySignature(raw, '00', webhookSecret), false);
});

it('recovers Razorpay timeouts and serializes capture, reservations and refunds in PostgreSQL', { skip: !url }, async t => {
  assert.ok(url);
  assert.match(new URL(url).hostname, /^(localhost|127\.0\.0\.1)$/);
  assert.match(new URL(url).pathname, /test/i, 'Use a disposable test database');
  Object.assign(process.env, {
    DATABASE_URL: url, NODE_ENV: 'test', REDIS_URL: '', KNOCK_RAZORPAY_MODE: 'test',
    KNOCK_RAZORPAY_ENABLE_BOOKINGS: 'true', KNOCK_RAZORPAY_ENABLE_SHOP: 'true',
    RAZORPAY_TEST_KEY_ID: 'rzp_test_fixture', RAZORPAY_TEST_KEY_SECRET: secret,
    RAZORPAY_TEST_WEBHOOK_SECRET: webhookSecret,
    KNOCK_GA4_MODE: 'collect', KNOCK_GA4_STAGING_IOS_FIREBASE_APP_ID: firebaseAppId,
    KNOCK_GA4_STAGING_IOS_API_SECRET: 'fixture-measurement-secret',
  });
  const { Hono } = await import('hono');
  const { and, eq, sql: query } = await import('drizzle-orm');
  const { db, sql } = await import('../db/client.js');
  t.after(() => sql.end());
  const schema = await import('../db/schema.js');
  const { attempts, checkouts, inbox, receiptOutbox, refunds } = await import('../payments/paymentSchema.js');
  const { processPaymentWork } = await import('../payments/paymentWorker.js');
  const { processAnalyticsWork, rememberAttribution } = await import('../analytics/analyticsOutbox.js');
  const { deliverPaymentReceipt, reconcileCheckout, recordPayment } = await import('../payments/PaymentService.js');
  const { processRefund, reserveRefund } = await import('../payments/PaymentRefunds.js');
  const { bookingMobileRoutes } = await import('./bookings.js');
  const { paymentMobileRoutes, paymentAdminRoutes, razorpayWebhookRoutes } = await import('./payments.js');
  const { signToken } = await import('../lib/auth.js');

  type Payment = {
    id: string; order_id: string; amount: number; currency: string; status: 'authorized' | 'failed' | 'captured';
    captured: boolean; amount_refunded: number;
  };
  const providerOrders: { id: string; receipt: string; amount: number; currency: string; created_at: number }[] = [];
  const providerPayments = new Map<string, Payment>();
  const providerRefunds = new Map<string, Record<string, unknown>>();
  const refundKeys: string[] = [];
  let nextRefundStatus = 'processed';
  let timeoutOrder = true;
  let timeoutRefund = true;
  let measurementUnavailable = false;
  const measurementRequests: Array<{
    app_instance_id: string;
    events: Array<{ name: string; params: Record<string, unknown> }>;
  }> = [];
  const mark = randomUUID().replaceAll('-', '').slice(0, 10);
  t.mock.method(globalThis, 'fetch', async (input: string | URL, init?: RequestInit) => {
    const request = new URL(input);
    if (request.origin === 'https://www.google-analytics.com') {
      assert.equal(request.pathname, '/mp/collect');
      assert.equal(request.searchParams.get('firebase_app_id'), firebaseAppId);
      assert.equal(request.searchParams.get('api_secret'), 'fixture-measurement-secret');
      measurementRequests.push(JSON.parse(String(init?.body)));
      return new Response(null, { status: measurementUnavailable ? 503 : 204 });
    }
    assert.equal(request.origin, 'https://api.razorpay.com');
    const [, , resource, id, child, refundId] = request.pathname.split('/');
    if (resource === 'orders' && !id && init?.method === 'POST') {
      const payload = JSON.parse(String(init.body));
      assert.equal(payload.partial_payment, false);
      assert.equal(payload.currency, 'INR');
      assert.ok(!providerOrders.some(order => order.receipt === payload.receipt), 'Duplicate gateway order');
      const order = { ...payload, id: `order_${mark}${providerOrders.length + 1}`, created_at: Math.floor(Date.now() / 1000) };
      providerOrders.push(order);
      if (timeoutOrder) { timeoutOrder = false; throw new Error('test timeout after provider committed'); }
      return Response.json(order);
    }
    if (resource === 'orders' && !id) {
      return Response.json({ items: providerOrders.filter(order => order.receipt === request.searchParams.get('receipt')) });
    }
    if (resource === 'orders' && child === 'payments') {
      return Response.json({ items: [...providerPayments.values()].filter(payment => payment.order_id === id) });
    }
    if (resource === 'orders') return Response.json(providerOrders.find(order => order.id === id));
    if (resource === 'payments' && child === 'refund') {
      const key = new Headers(init?.headers).get('X-Refund-Idempotency');
      assert.ok(key);
      refundKeys.push(key);
      let refund = providerRefunds.get(key);
      if (!refund) {
        const payload = JSON.parse(String(init?.body));
        refund = { id: `rfnd_${mark}${providerRefunds.size + 1}`, payment_id: id, amount: payload.amount, currency: 'INR', status: nextRefundStatus, receipt: payload.receipt };
        providerRefunds.set(key, refund);
        if (timeoutRefund) { timeoutRefund = false; throw new Error('test timeout after refund accepted'); }
      }
      return Response.json(refund);
    }
    if (resource === 'payments' && child === 'refunds') {
      const matching = [...providerRefunds.values()].filter(refund => refund.payment_id === id);
      return Response.json(refundId ? matching.find(refund => refund.id === refundId) : { items: matching });
    }
    if (resource === 'payments' && id) return Response.json(providerPayments.get(id));
    assert.fail(`Unexpected request ${request.pathname}`);
  });
  const fixturePhone = () => `+9198${randomInt(10_000_000, 100_000_000)}`;
  const [buyer, another, owner] = await db.insert(schema.mobileUsers).values([
    { phone: fixturePhone(), displayName: 'Fixture Buyer' },
    { phone: fixturePhone(), displayName: 'Fixture Second Buyer' },
    { phone: fixturePhone(), displayName: 'Fixture Provider' },
  ]).returning();
  const [admin] = await db.insert(schema.users).values({
    email: `${mark}@fixture.invalid`, name: 'Finance Admin', passwordHash: 'test',
  }).returning();
  const [provider] = await db.insert(schema.providers).values({
    mobileUserId: owner!.id, name: 'Razorpay Fixture', businessType: 'SERVICE_PROVIDER',
  }).returning();
  await db.insert(schema.providerMemberships).values({ providerId: provider!.id, mobileUserId: owner!.id, role: 'owner' });
  await db.insert(schema.roles).values({ id: 'super_admin', name: 'Fixture super admin' }).onConflictDoNothing();
  await db.insert(schema.userRoles).values({ userId: admin!.id, roleId: 'super_admin' });
  const categoryId = `rzp-fixture-${mark}`;
  await db.insert(schema.serviceTrees).values({ id: categoryId, slug: categoryId, name: 'Payment test' });
  await db.insert(schema.serviceCategories).values({ id: categoryId, treeId: categoryId, name: 'Service fixture', actionType: 'appointment' });
  await db.insert(schema.providerServiceOfferings).values({
    categoryId, providerId: provider!.id, pricingStartsAt: 499, metadata: { modes: ['center', 'online'], durationMinutes: 60 },
  });
  const auth = (id: string) => signToken({ sub: id, email: '', name: 'Buyer', roles: [], kind: 'mobile' });
  const buyerToken = await auth(buyer!.id);
  const secondToken = await auth(another!.id);
  const adminToken = await signToken({ sub: admin!.id, email: admin!.email, name: admin!.name, roles: ['super_admin'], kind: 'admin' });
  const app = new Hono();
  app.route('/v1/payments', paymentMobileRoutes);
  app.route('/v1/bookings', bookingMobileRoutes);
  app.route('/admin/payments', paymentAdminRoutes);
  app.route('/webhooks/razorpay', razorpayWebhookRoutes);
  const path = '/v1/payments/checkouts';
  async function call(route: string, opts: { method?: string; body?: object; key?: string; token?: string } = {}) {
    const response = await app.request(route, {
      method: opts.method ?? (opts.body ? 'POST' : 'GET'),
      headers: {
        Authorization: `Bearer ${opts.token ?? buyerToken}`, 'Content-Type': 'application/json',
        ...(opts.key ? { 'Idempotency-Key': opts.key } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
    return { status: response.status, body: await response.json() };
  }
  const startsAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
  const draft = { providerId: provider!.id, categoryId, startsAt, serviceMode: 'center', category: 'appointment', durationMinutes: 60,
    amount: 1, detail: { serviceTitle: 'Client supplied price' } };
  const key = randomUUID();
  const analyticsAttribution = { firebaseAppId, appInstanceId, sessionId: Math.floor(Date.now() / 1000) - 5 };
  const booking = { kind: 'booking', booking: draft, analyticsAttribution };
  const start = (id = randomUUID(), body: object = booking, token = buyerToken) => call(path, { body, key: id, token });
  const [first, same, anotherKey] = await Promise.all([start(key), start(key), start()]);
  for (const result of [first, same, anotherKey]) assert.equal(result.status, 201, JSON.stringify(result.body));
  const checkout = first.body as PaymentPurchase;
  assert.equal((await start(key, { ...booking, analyticsAttribution: undefined })).body.checkoutId, checkout.checkoutId);
  assert.equal(checkout.amountPaise, 49_900);
  assert.equal(first.body.checkoutId, same.body.checkoutId);
  assert.equal(first.body.checkoutId, anotherKey.body.checkoutId);
  assert.equal(providerOrders.length, 1);
  assert.equal((await start(key, { ...booking, booking: { ...draft, startsAt: new Date(Date.now() + 9 * 86_400_000).toISOString() } })).status, 409);
  assert.equal((await start(randomUUID(), booking, secondToken)).status, 409, 'Second buyer cannot get the reserved slot');
  assert.equal((await call(`/v1/bookings/${checkout.purchaseId}`)).status, 404);
  assert.equal((await call('/v1/bookings', { body: draft })).status, 409, 'Legacy route cannot bypass Razorpay');
  assert.equal((await call(`${path}/${checkout.checkoutId}`, { token: secondToken })).status, 404);
  assert.equal((await call('/admin/payments')).status, 403);
  assert.equal((await start(randomUUID(), { ...booking, booking: { ...draft, serviceMode: 'online' } })).status, 400);
  assert.equal((await start(randomUUID(), { kind: 'course', courseId: categoryId })).status, 400);

  const orderId = checkout.orderId!;
  const paymentId = `pay_${mark}A`;
  const callback = (id = paymentId) => ({
    razorpay_order_id: orderId, razorpay_payment_id: id, razorpay_signature: hmac(`${orderId}|${id}`, secret),
  });
  const verify = (body = callback()) => call(`${path}/${checkout.checkoutId}/verify`, { body });
  const payment = (id: string, status: Payment['status'], amount = checkout.amountPaise, order = orderId): Payment => ({
    id, order_id: order, currency: 'INR', amount, status, captured: status === 'captured', amount_refunded: 0,
  });
  providerPayments.set(paymentId, payment(paymentId, 'authorized'));
  assert.equal((await verify({ ...callback(), razorpay_signature: '0'.repeat(64) })).status, 400);
  const wrongOrder = `order_${mark}wrong`;
  assert.equal((await verify({ ...callback(), razorpay_order_id: wrongOrder, razorpay_signature: hmac(`${wrongOrder}|${paymentId}`, secret) })).status, 400);
  assert.equal((await verify()).body.fulfillment, 'pending');
  await processAnalyticsWork();
  assert.equal(measurementRequests.length, 0, 'Authorization alone never records revenue');
  assert.equal((await call(`${path}/${checkout.checkoutId}/recheck`, { method: 'POST' })).body.orderId, undefined);

  const webhook = (eventId: string, type: string, observed: Payment, signature?: string) => {
    const raw = JSON.stringify({ event: type, payload: { payment: { entity: observed } } });
    return app.request('/webhooks/razorpay/test', {
      method: 'POST', body: raw, headers: {
        'X-Razorpay-Signature': signature ?? hmac(raw, webhookSecret), 'X-Razorpay-Event-Id': eventId,
      },
    });
  };
  const failed = payment(paymentId, 'failed');
  providerPayments.set(paymentId, failed);
  const eventId = `evt_${mark}01`;
  assert.equal((await webhook(eventId, 'payment.failed', failed, hmac('{}', secret))).status, 400);
  assert.equal((await webhook(eventId, 'payment.failed', failed)).status, 200);
  assert.equal((await webhook(eventId, 'payment.failed', failed)).status, 200);
  providerPayments.set(paymentId, payment(paymentId, 'captured'));
  await Promise.all([verify(), processPaymentWork(), reconcileCheckout(checkout.checkoutId)]);
  assert.equal((await call(`${path}/${checkout.checkoutId}`)).body.fulfillment, 'fulfilled');
  assert.equal((await call(`/v1/bookings/${checkout.purchaseId}`)).body.booking.status, 'pending');
  assert.equal((await call(`/v1/bookings/${checkout.purchaseId}`)).body.booking.paymentStatus, 'paid');
  assert.equal((await db.select().from(inbox).where(eq(inbox.eventId, eventId))).length, 1);
  assert.equal((await db.select().from(receiptOutbox).where(eq(receiptOutbox.checkoutId, checkout.checkoutId))).length, 1);
  measurementUnavailable = true;
  await Promise.all([processAnalyticsWork(), processAnalyticsWork(), processAnalyticsWork()]);
  assert.equal(measurementRequests.length, 1, 'Concurrent workers lease one durable purchase record');
  const [purchaseJob] = await db.execute<{ status: string; failures: number }>(query`
    SELECT status, failures FROM firebase_analytics_outbox WHERE event_name = 'purchase' AND event_id = ${checkout.checkoutId}
  `);
  assert.deepEqual(purchaseJob, { status: 'pending', failures: 1 });
  assert.equal((await call(`/v1/bookings/${checkout.purchaseId}`)).body.booking.paymentStatus, 'paid');
  measurementUnavailable = false;
  await db.execute(query`UPDATE firebase_analytics_outbox SET next_check_at = now() WHERE event_id = ${checkout.checkoutId}`);
  await processAnalyticsWork();
  assert.deepEqual(measurementRequests[1], measurementRequests[0], 'Retry preserves the same transaction and payload');
  assert.deepEqual(measurementRequests[0]?.events, [{ name: 'purchase', params: {
    transaction_id: checkout.checkoutId, currency: 'INR', commerce_type: 'paid_booking', value: 499,
    items: [{ item_id: 'in_person_booking', quantity: 1, price: 499 }], session_id: analyticsAttribution.sessionId,
  } }]);
  await Promise.all([deliverPaymentReceipt(checkout.checkoutId), deliverPaymentReceipt(checkout.checkoutId)]);
  const receipts = await db.select().from(schema.notifications)
    .where(query`${schema.notifications.data}->>'bookingId' = ${checkout.purchaseId}`);
  assert.deepEqual(receipts.map(item => item.mobileUserId).sort(), [buyer!.id, owner!.id].sort());
  const adminList = await call(`/admin/payments?q=${paymentId}&environment=test&kind=booking`, { token: adminToken });
  assert.equal(adminList.status, 200);
  assert.equal(adminList.body.payments[0]?.checkoutId, checkout.checkoutId);
  const feePath = '/admin/payments/business-publication-fee';
  assert.equal((await call(feePath)).status, 403);
  assert.equal((await call(feePath, { token: adminToken })).body.amountPaise, 99900);
  const fee = { amountPaise: 129900, appleProductId: 'knock.business.publication', googleProductId: 'knock_business_publication' };
  assert.equal((await call(feePath, { method: 'PUT', body: fee, token: adminToken })).status, 200);
  assert.equal((await call(feePath, { token: adminToken })).body.amountPaise, 129900);
  await call(feePath, { method: 'PUT', body: { ...fee, amountPaise: 99900 }, token: adminToken });

  const [row] = await db.select().from(checkouts).where(eq(checkouts.id, checkout.checkoutId));
  const extra = payment(`pay_${mark}B`, 'captured');
  await Promise.all([recordPayment(row!, extra), recordPayment(row!, extra)]);
  const [duplicate] = await db.select().from(attempts).where(eq(attempts.paymentId, extra.id));
  assert.equal(duplicate!.disposition, 'refund_review');
  assert.equal((await call(`${path}/${checkout.checkoutId}`)).body.paymentReference, paymentId);

  const actor = { id: admin!.id, email: admin!.email };
  const contenders = await Promise.allSettled([1, 2].map(() => reserveRefund(row!, paymentId, {
    requestId: randomUUID(), reason: 'Concurrent refund fixture', amountPaise: 30_000,
  }, actor)));
  assert.equal(contenders.filter(result => result.status === 'fulfilled').length, 1);
  const reserved = contenders.find(result => result.status === 'fulfilled');
  assert.ok(reserved && reserved.status === 'fulfilled');
  await assert.rejects(() => processRefund(reserved.value));
  await processRefund(reserved.value);
  assert.deepEqual(refundKeys, [reserved.value.id, reserved.value.id]);
  assert.equal((await call(`${path}/${checkout.checkoutId}`)).body.refundStatus, 'partial');
  const rest = await reserveRefund(row!, paymentId, { requestId: randomUUID(), reason: 'Refund remaining balance', amountPaise: 19_900 }, actor);
  await processRefund(rest);
  assert.equal((await call(`${path}/${checkout.checkoutId}`)).body.refundStatus, 'refunded');
  assert.equal((await call(`/v1/bookings/${checkout.purchaseId}`)).body.booking.status, 'pending');
  assert.equal((await db.select().from(refunds).where(and(eq(refunds.paymentId, paymentId), eq(refunds.status, 'processed')))).length, 2);
  await processAnalyticsWork();
  await processAnalyticsWork();
  const refundEvents = measurementRequests.flatMap(request => request.events).filter(event => event.name === 'refund');
  assert.deepEqual(refundEvents.map(event => event.params.value).sort(), [199, 300]);
  assert.ok(refundEvents.every(event => event.params.transaction_id === checkout.checkoutId));
  nextRefundStatus = 'failed';
  const rejectedRefund = await reserveRefund(row!, extra.id, {
    requestId: randomUUID(), reason: 'Duplicate capture refund fixture', amountPaise: checkout.amountPaise,
  }, actor);
  assert.equal((await processRefund(rejectedRefund))?.status, 'failed');
  assert.equal((await call(`${path}/${checkout.checkoutId}`)).body.refundStatus, 'refunded', 'Duplicate refund does not alter the primary payment');

  const [productCategory] = await db.insert(schema.productCategories).values({ name: mark, slug: mark }).returning();
  const [physical, digital, used] = await db.insert(schema.products).values([
    { categoryId: productCategory!.id, name: 'Physical', slug: `p-${mark}`, fulfillmentType: 'physical', price: 1000, inventory: 1, status: 'published', metadata: { condition: 'new' } },
    { categoryId: productCategory!.id, name: 'Digital', slug: `d-${mark}`, fulfillmentType: 'digital', price: 1000, inventory: 1, status: 'published' },
    { categoryId: productCategory!.id, name: 'Used listing', slug: `u-${mark}`, fulfillmentType: 'physical', price: 750, inventory: 1,
      status: 'published', ownerMobileUserId: owner!.id, requestedVisibility: 'public', metadata: { condition: 'used' } },
  ]).returning();
  const ship = { fullName: 'Fixture Buyer', phone: '9000000000', addressLine1: '1 Test Lane', city: 'Chennai', state: 'Tamil Nadu', postalCode: '600001', country: 'India' };
  const cart = (ids: string[]) => ({ kind: 'shop', cart: { shippingAddress: ship, items: ids.map(productId => ({ productId, quantity: 1 })) }, analyticsAttribution });
  assert.equal((await start(randomUUID(), cart([physical!.id, digital!.id]))).status, 400);
  const shop = await start(randomUUID(), cart([physical!.id]));
  assert.equal(shop.status, 201, JSON.stringify(shop.body));
  assert.equal((await start(randomUUID(), cart([physical!.id]), secondToken)).status, 409, 'Last stock cannot be double-reserved');
  const shopId = shop.body.checkoutId as string;
  await db.update(checkouts).set({ expiresAt: new Date(0) }).where(eq(checkouts.id, shopId));
  await reconcileCheckout(shopId);
  const replacement = await start(randomUUID(), cart([physical!.id, used!.id]), secondToken);
  assert.equal(replacement.status, 201, 'Expired hold releases the stock');
  const shopPayment = payment(`pay_${mark}Shop`, 'captured', shop.body.amountPaise, shop.body.orderId);
  providerPayments.set(shopPayment.id, shopPayment);
  assert.equal((await reconcileCheckout(shopId)).fulfillment, 'refund_review', 'Late capture does not oversell');
  const wrongAmount = payment(`pay_${mark}Mismatch`, 'captured', replacement.body.amountPaise + 1, replacement.body.orderId);
  providerPayments.set(wrongAmount.id, wrongAmount);
  assert.equal((await reconcileCheckout(replacement.body.checkoutId)).fulfillment, 'refund_review');
  const validShopCapture = payment(`pay_${mark}Good`, 'captured', replacement.body.amountPaise, replacement.body.orderId);
  providerPayments.set(validShopCapture.id, validShopCapture);
  assert.equal((await reconcileCheckout(replacement.body.checkoutId)).fulfillment, 'fulfilled');
  const [fulfilledOrder] = await db.select().from(schema.orders).where(eq(schema.orders.id, replacement.body.purchaseId));
  assert.equal(fulfilledOrder?.status, 'confirmed');
  assert.equal(fulfilledOrder?.paymentStatus, 'paid');
  await processAnalyticsWork();
  const shopEvents = measurementRequests.flatMap(request => request.events)
    .filter(event => event.params.commerce_type === 'shop');
  assert.deepEqual(shopEvents, [{ name: 'purchase', params: {
    transaction_id: replacement.body.checkoutId, currency: 'INR', commerce_type: 'shop', value: 17.5,
    shipping: 5, tax: 3.15, session_id: analyticsAttribution.sessionId,
    items: [{ item_id: physical!.id, quantity: 1, price: 10 }, { item_id: used!.id, quantity: 1, price: 7.5 }],
  } }]);

  const applicationId = randomUUID();
  await rememberAttribution(buyer!.id, 'business_application', applicationId, analyticsAttribution);
  await db.insert(schema.auditLogs).values({ entityType: 'provider_application', action: 'provider_application.approve', entityId: applicationId });
  await processAnalyticsWork();
  assert.ok(measurementRequests.some(request => request.events.some(event => event.name === 'business_approved')));

  const revokePath = '/v1/payments/analytics-attribution';
  const installation = { firebaseAppId, appInstanceId };
  assert.deepEqual(await call(revokePath, { method: 'DELETE', body: installation, token: secondToken }), {
    status: 200, body: { revoked: true },
  });
  const origins = await db.execute<{ customerId: string }>(query`
    SELECT customer_id AS "customerId" FROM firebase_analytics_attribution WHERE app_instance_id = ${appInstanceId}
  `);
  assert.ok(origins.some(origin => origin.customerId === buyer!.id));
  assert.ok(origins.every(origin => origin.customerId !== another!.id));

  const laterBooking = { ...booking, booking: { ...draft, startsAt: new Date(Date.now() + 11 * 86_400_000).toISOString() } };
  const later = await start(randomUUID(), laterBooking);
  assert.equal(later.status, 201);
  const laterCapture = payment(`pay_${mark}Later`, 'captured', later.body.amountPaise, later.body.orderId);
  providerPayments.set(laterCapture.id, laterCapture);
  await reconcileCheckout(later.body.checkoutId);
  measurementUnavailable = true;
  await processAnalyticsWork();
  measurementUnavailable = false;
  const beforeOptOut = measurementRequests.length;
  assert.deepEqual(await call(revokePath, { method: 'DELETE', body: installation }), {
    status: 200, body: { revoked: true },
  });
  const delayedAttributionSource = randomUUID();
  await rememberAttribution(buyer!.id, 'business_application', delayedAttributionSource, analyticsAttribution, {
    requestStartedAt: new Date(Date.now() - 1_000),
  });
  const lateAttributions = await db.execute(query`
    SELECT 1 FROM firebase_analytics_attribution WHERE source_id = ${delayedAttributionSource}
  `);
  assert.equal(lateAttributions.length, 0, 'An earlier request cannot restore revoked attribution');
  await db.execute(query`UPDATE firebase_analytics_outbox SET next_check_at = now() WHERE event_id = ${later.body.checkoutId}`);
  await processAnalyticsWork();
  const [revoked] = await db.execute<{ status: string }>(query`
    SELECT status FROM firebase_analytics_outbox WHERE event_name = 'purchase' AND event_id = ${later.body.checkoutId}
  `);
  assert.equal(revoked?.status, 'discarded');
  assert.equal(measurementRequests.length, beforeOptOut, 'Revoked attribution stops queued delivery');
  assert.equal((await call(`/v1/bookings/${later.body.purchaseId}`)).body.booking.paymentStatus, 'paid');

  const freeDraft = { kind: 'booking', booking: { ...draft, startsAt: new Date(Date.now() + 10 * 86_400_000).toISOString() } };
  const offering = and(eq(schema.providerServiceOfferings.providerId, provider!.id), eq(schema.providerServiceOfferings.categoryId, categoryId));
  await db.update(schema.providerServiceOfferings).set({ pricingStartsAt: 0 }).where(offering);
  const gatewayOrdersBeforeFreeBooking = providerOrders.length;
  const freeBooking = await start(randomUUID(), freeDraft);
  assert.equal(freeBooking.body.status, 'free');
  assert.equal(freeBooking.body.fulfillment, 'fulfilled');
  assert.equal(providerOrders.length, gatewayOrdersBeforeFreeBooking);
  await db.update(schema.providerServiceOfferings).set({ pricingStartsAt: 499 }).where(offering);

  process.env.KNOCK_RAZORPAY_REQUIRE_BOOKINGS = 'false';
  process.env.KNOCK_RAZORPAY_REQUIRE_SHOP = 'false';
  process.env.KNOCK_RAZORPAY_ENABLE_BOOKINGS = 'false';
  const rolledBack = { kind: 'booking', booking: { ...draft, startsAt: new Date(Date.now() + 8 * 86_400_000).toISOString() } };
  assert.equal((await start(randomUUID(), rolledBack)).status, 503);
  assert.equal((await call(`${path}/${checkout.checkoutId}/recheck`, { method: 'POST' })).status, 200);
  assert.equal((await call('/v1/bookings', { body: rolledBack.booking })).status, 409);
  const { orderService } = await import('../shop/OrderService.js');
  process.env.KNOCK_RAZORPAY_ENABLE_SHOP = 'false';
  await assert.rejects(() => orderService.createOrder(buyer!.id, {
    shippingAddress: ship, items: [{ productId: physical!.id, quantity: 1 }],
  }), (error: unknown) => (error as { code?: string }).code === 'payment_required');
});
