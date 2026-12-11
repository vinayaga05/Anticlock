import assert from 'node:assert/strict';
import { createHmac, randomInt, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';

const database = process.env.TEST_DATABASE_URL;
const runId = randomUUID();
const webhookSecret = 'test-influencer-commerce-webhook-secret';
const payoutWebhookSecret = 'test-influencer-payout-webhook-secret';
const settlementWebhookSecret = 'test-influencer-settlement-webhook-secret';
if (database) {
  process.env.DATABASE_URL = database;
  process.env.SHOP_EVENT_WEBHOOK_SECRET = webhookSecret;
  process.env.SHOP_PAYOUT_WEBHOOK_SECRET = payoutWebhookSecret;
  process.env.SHOP_SETTLEMENT_WEBHOOK_SECRET = settlementWebhookSecret;
  process.env.SHOP_COMMISSION_RETURN_DAYS = '7';
  process.env.SHOP_COMMISSION_PAYOUT_MINIMUM = '1000';
  process.env.SHOP_PAYOUT_MODE = 'manual';
}

describe('Knock Shop influencer commerce', { skip: !database }, () => {
  let app: Hono;
  let sql: typeof import('../db/client.js').sql;
  let buyerToken: string;
  let sellerToken: string;
  let sellerAdminToken: string;
  let influencerToken: string;
  let supportToken: string;
  let financeToken: string;
  let runPayoutCycle: typeof import('../influencer/commerce-payouts.js').processInfluencerPayoutCycle;
  let requestOrigin: string | undefined;
  const buyerPhone = `+91960${String(randomInt(10_000_000)).padStart(7, '0')}`;
  const creatorA = randomUUID();
  const creatorB = randomUUID();
  const sellerOwner = randomUUID();
  const sellerAdmin = randomUUID();
  const seller = randomUUID();
  const category = randomUUID();
  const promotedProduct = randomUUID();
  const otherProduct = randomUUID();
  const profileA = randomUUID();
  const profileB = randomUUID();
  const offerA = randomUUID();
  const offerB = randomUUID();
  const collaborationA = randomUUID();
  const collaborationB = randomUUID();
  const promotionA = randomUUID();
  const promotionB = randomUUID();
  const clipA = randomUUID();
  const clipB = randomUUID();
  const videoA = randomUUID();
  const videoB = randomUUID();
  const orders: string[] = [];
  const userIds = [creatorA, creatorB, sellerOwner, sellerAdmin];
  const mobile = '/v1/influencers';
  const admin = '/admin/influencers/commerce';
  const shippingAddress = {
    fullName: 'Private test buyer',
    phone: '9999999999',
    addressLine1: 'Private test address',
    city: 'Chennai',
    state: 'Tamil Nadu',
    postalCode: '600001',
  };
  const checkout = {
    items: [{ productId: promotedProduct, quantity: 1 }, { productId: otherProduct, quantity: 1 }],
    shippingAddress,
  };

  async function request(path: string, token: string | null, method = 'GET', body?: unknown, headers = {}) {
    const init = {
      method,
      headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), 'Content-Type': 'application/json', ...headers },
      body: body ? JSON.stringify(body) : undefined,
    };
    const response = requestOrigin ? await fetch(`${requestOrigin}${path}`, init) : await app.request(path, init);
    return { status: response.status, data: await response.json() as any };
  }

  function orderEvent(orderId: string, event: object, token = financeToken) {
    return request(`${admin}/orders/${orderId}/events`, token, 'POST', event);
  }

  function paymentWebhook(orderId: string, event: object, authentic: boolean) {
    const body = { orderId, event };
    const signature = createHmac('sha256', authentic ? webhookSecret : 'wrong-key').update(JSON.stringify(body)).digest('hex');
    return request('/webhooks/shop/events', null, 'POST', body, { 'X-Shop-Event-Signature': `sha256=${signature}` });
  }

  function payoutWebhook(payoutId: string, event: object, authentic: boolean) {
    const body = { payoutId, event };
    const signature = createHmac('sha256', authentic ? payoutWebhookSecret : 'wrong-key').update(JSON.stringify(body)).digest('hex');
    return request('/webhooks/shop/payout-events', null, 'POST', body, { 'X-Shop-Payout-Signature': `sha256=${signature}` });
  }

  function settlementWebhook(orderId: string, event: object, authentic = true) {
    const body = { orderId, event };
    const signature = createHmac('sha256', authentic ? settlementWebhookSecret : 'wrong-key').update(JSON.stringify(body)).digest('hex');
    return request('/webhooks/shop/settlement-events', null, 'POST', body, {
      'X-Shop-Settlement-Signature': `sha256=${signature}`,
    });
  }

  function settlementPath(orderId: string) {
    return `${admin}/orders/${orderId}/seller-settlements`;
  }

  function newEvent<T extends object>(value: T) {
    return { ...value, eventId: randomUUID(), reference: randomUUID() };
  }

  async function createOrder(token: string, key = randomUUID(), body = checkout) {
    const result = await request('/v1/shop/orders', token, 'POST', body, { 'Idempotency-Key': key });
    assert.equal(result.status, 201, JSON.stringify(result.data));
    orders.push(result.data.order.id);
    return result.data.order;
  }

  before(async () => {
    ({ sql } = await import('../db/client.js'));
    const { signToken } = await import('../lib/auth.js');
    const { createAuthRoutes } = await import('./auth.js');
    const { DevWhitelistOtpProvider } = await import('../lib/otp/devWhitelistProvider.js');
    const { usernameSetupGate } = await import('../middleware/usernameSetupGate.js');
    const { shopMobileRoutes, shopAdminRoutes } = await import('./shop.js');
    const { influencerCommerceMobileRoutes, influencerCommerceAdminRoutes, influencerCommerceEventRoutes } = await import('./influencer-commerce.js');
    ({ processInfluencerPayoutCycle: runPayoutCycle } = await import('../influencer/commerce-payouts.js'));
    app = new Hono()
      .use('*', usernameSetupGate)
      .route('/auth', createAuthRoutes({ otpProvider: new DevWhitelistOtpProvider([buyerPhone], () => true) }))
      .route('/v1/influencers', influencerCommerceMobileRoutes)
      .route('/v1/shop', shopMobileRoutes)
      .route('/admin/shop', shopAdminRoutes)
      .route('/admin/influencers', influencerCommerceAdminRoutes)
      .route('/webhooks/shop', influencerCommerceEventRoutes);
    const signMobile = (sub: string) => signToken({ kind: 'mobile', sub, name: 'Test mobile', email: '', roles: [], permissions: [] });
    sellerToken = await signMobile(sellerOwner);
    sellerAdminToken = await signMobile(sellerAdmin);
    influencerToken = await signMobile(creatorB);
    financeToken = await signToken({ kind: 'admin', sub: randomUUID(), name: 'Finance', email: 'finance@example.test', roles: ['finance'] });
    supportToken = await signToken({ kind: 'admin', sub: randomUUID(), name: 'Ops', email: 'ops@example.test', roles: ['ops'] });
    for (const id of userIds) await sql`
      INSERT INTO mobile_users (id, phone, display_name, username_setup_required)
      VALUES (${id}, ${`test-${id}`}, 'Commerce test mobile', false)
    `;
    await sql`INSERT INTO providers (id, mobile_user_id, name) VALUES (${seller}, ${sellerOwner}, 'Test seller')`;
    await sql`
      INSERT INTO provider_memberships (provider_id, mobile_user_id, role)
      VALUES (${seller}, ${sellerOwner}, 'owner'), (${seller}, ${sellerAdmin}, 'admin')
    `;
    await sql`INSERT INTO product_categories (id, name, slug, status) VALUES (${category}, 'Commerce test', ${category}, 'published')`;
    await sql`
      INSERT INTO products (id, category_id, name, slug, price, compare_at_price, inventory, status,
        review_status, requested_visibility, owner_mobile_user_id, author_provider_id)
      VALUES (${promotedProduct}, ${category}, 'Discounted item', ${promotedProduct}, 90000, 100000, 10, 'published',
        'approved', 'public', ${sellerOwner}, ${seller}),
        (${otherProduct}, ${category}, 'Unrelated item', ${otherProduct}, 40000, null, 10, 'published',
        'approved', 'public', null, null)
    `;
    for (const pair of [
      { profile: profileA, creator: creatorA, offer: offerA, collaboration: collaborationA, promotion: promotionA, clip: clipA, video: videoA },
      { profile: profileB, creator: creatorB, offer: offerB, collaboration: collaborationB, promotion: promotionB, clip: clipB, video: videoB },
    ]) {
      await sql`INSERT INTO influencer_applications
        (mobile_user_id, status, legal_name, email, phone, document_type, consent_version, identity_verified_at)
        VALUES (${pair.creator}, 'approved', 'Identity review fixture', 'fixture@example.test', '+919999999999', 'passport', 'test', now())`;
      await sql`
        INSERT INTO influencer_profiles (id, mobile_user_id, username, display_name, bio, categories)
        VALUES (${pair.profile}, ${pair.creator}, ${`test_${pair.profile.slice(0, 8)}`}, 'Commerce creator', 'Test', '[]')
      `;
      await sql`
        INSERT INTO influencer_offers (id, seller_provider_id, product_id, commission_bps, starts_at, ends_at, requirements)
        VALUES (${pair.offer}, ${seller}, ${promotedProduct}, 1000, now() - interval '1 day', now() + interval '7 day', 'Video')
      `;
      await sql`
        INSERT INTO influencer_collaborations (id, offer_id, influencer_profile_id, status)
        VALUES (${pair.collaboration}, ${pair.offer}, ${pair.profile}, 'approved')
      `;
      await sql`
        INSERT INTO media_assets (id, kind, storage_provider, storage_key, bucket, processing_status)
        VALUES (${pair.video}, 'video', 'local', ${pair.video}, 'test', 'ready')
      `;
      await sql`
        INSERT INTO content_posts (id, created_by_mobile_user_id, author_influencer_profile_id,
          format, media_type, duplicate_cluster_id)
        VALUES (${pair.clip}, ${pair.creator}, ${pair.profile}, 'clip', 'video', ${pair.clip})
      `;
      await sql`
        INSERT INTO influencer_promotions (id, collaboration_id, clip_id, media_id, caption, status, published_at)
        VALUES (${pair.promotion}, ${pair.collaboration}, ${pair.clip}, ${pair.video}, 'Promotion', 'published', now())
      `;
    }
  });

  after(async () => {
    if (!sql) return;
    await sql`DELETE FROM influencer_payout_events WHERE payout_id IN (
      SELECT id FROM influencer_payouts WHERE influencer_id IN ${sql([profileA, profileB])})`;
    await sql`DELETE FROM influencer_earning_ledger WHERE commission_id IN (
      SELECT id FROM influencer_commissions WHERE order_id IN ${sql(orders.length ? orders : [runId])})`;
    await sql`DELETE FROM influencer_payout_items WHERE payout_id IN (
      SELECT id FROM influencer_payouts WHERE influencer_id IN ${sql([profileA, profileB])})`;
    await sql`DELETE FROM influencer_payouts WHERE influencer_id IN ${sql([profileA, profileB])}`;
    await sql`DELETE FROM influencer_payout_accounts WHERE influencer_id IN ${sql([profileA, profileB])}`;
    await sql`DELETE FROM audit_logs WHERE entity_type = 'influencer' AND entity_id IN ${sql([profileA, profileB])}`;
    if (orders.length) {
      await sql`DELETE FROM influencer_seller_settlement_items WHERE settlement_id IN (
        SELECT id FROM influencer_seller_settlements WHERE order_id IN ${sql(orders)})`;
      await sql`DELETE FROM influencer_seller_settlements WHERE order_id IN ${sql(orders)}`;
      await sql`DELETE FROM influencer_shop_events WHERE order_id IN ${sql(orders)}`;
      await sql`DELETE FROM influencer_commissions WHERE order_id IN ${sql(orders)}`;
      await sql`DELETE FROM influencer_order_attributions WHERE order_id IN ${sql(orders)}`;
    }
    await sql`DELETE FROM influencer_promotions WHERE id IN ${sql([promotionA, promotionB])}`;
    await sql`DELETE FROM influencer_collaborations WHERE id IN ${sql([collaborationA, collaborationB])}`;
    await sql`DELETE FROM influencer_offers WHERE id IN ${sql([offerA, offerB])}`;
    await sql`DELETE FROM mobile_users WHERE id IN ${sql(userIds)}`;
    await sql`DELETE FROM products WHERE id IN ${sql([promotedProduct, otherProduct])}`;
    await sql`DELETE FROM product_categories WHERE id = ${category}`;
    await sql`DELETE FROM media_assets WHERE id IN ${sql([videoA, videoB])}`;
    await sql.end();
  });

  it('preserves referrals through sign-in, limits credit to confirmed eligible items, and reconciles a payout retry and later reversal', async () => {
    const anonymous = await request(`${mobile}/promotions/${promotionA}/click`, null, 'POST', { source: 'shared_link' });
    assert.equal(anonymous.status, 201, JSON.stringify(anonymous.data));
    const claim = { referralToken: anonymous.data.referralToken, promotionId: promotionA };
    const send = await request('/auth/mobile/otp/send', null, 'POST', { phone: buyerPhone });
    assert.equal(send.status, 200, JSON.stringify(send.data));
    const otp = await request('/auth/mobile/otp/verify', null, 'POST', {
      phone: buyerPhone, code: '123456', requestId: send.data.requestId,
    });
    assert.equal(otp.status, 200, JSON.stringify(otp.data));
    assert.equal(otp.data.user.needsUsername, true);
    buyerToken = otp.data.token;
    userIds.push(otp.data.user.id);
    const usernameGate = await request(`${mobile}/referrals/claim`, buyerToken, 'POST', claim);
    assert.equal(usernameGate.status, 403);
    assert.equal(usernameGate.data.error.code, 'USERNAME_REQUIRED');
    assert.equal((await request('/auth/mobile/username', buyerToken, 'PUT', { username: `buyer_${runId.slice(0, 8)}` })).status, 200);
    assert.equal((await request(`${mobile}/referrals/claim`, buyerToken, 'POST', { ...claim, promotionId: promotionB })).status, 404);
    assert.equal((await request(`${mobile}/referrals/claim`, buyerToken, 'POST', claim)).status, 200);
    assert.equal((await request(`${mobile}/referrals/claim`, influencerToken, 'POST', claim)).status, 404);
    await sql`
      INSERT INTO content_post_view_events (content_post_id, mobile_user_id, event_id, watched_ms)
      VALUES (${clipB}, ${otp.data.user.id}, ${randomUUID()}, 3000)
    `;

    const sharedOrder = await createOrder(buyerToken);
    const sharedTrace = await request(`${admin}/orders/${sharedOrder.id}`, supportToken);
    assert.deepEqual(sharedTrace.data.attributions.map((row: any) => [row.source, row.promotionId]), [['shared_link', promotionA]]);
    const failedPayment = newEvent({ type: 'payment_failed', reason: 'Payment declined' });
    assert.equal((await orderEvent(sharedOrder.id, failedPayment)).status, 200);
    assert.equal((await request(`${admin}/orders/${sharedOrder.id}`, supportToken)).data.attributions[0].commissionId, null);
    const sharedReceipt = newEvent({ sellerId: seller, currency: 'INR', items: [{ itemIndex: 0, sellerNetAmount: 81000, commissionAmount: 9000 }] });
    assert.equal((await request(settlementPath(sharedOrder.id), supportToken)).data.settlements[0].status, 'awaiting_payment');
    assert.equal((await settlementWebhook(sharedOrder.id, sharedReceipt)).data.error.code, 'settlement_payment_required');

    const button = await request(`${mobile}/promotions/${promotionB}/click`, buyerToken, 'POST', { source: 'shop_button' });
    assert.equal(button.status, 201, JSON.stringify(button.data));
    const key = randomUUID();
    const retried = await Promise.all(Array.from({ length: 12 }, () => createOrder(buyerToken, key)));
    const [order] = retried;
    assert.equal(new Set(retried.map(order => order.id)).size, 1);
    assert.equal((await sql`SELECT inventory FROM products WHERE id = ${promotedProduct}`)[0]?.inventory, 8);
    let trace = await request(`${admin}/orders/${order.id}`, supportToken);
    assert.equal(trace.status, 200, JSON.stringify(trace.data));
    assert.equal(trace.data.attributions.length, 1);
    assert.deepEqual(trace.data.attributions.map((row: any) => [row.promotionId, row.source, row.eligibleAmount, row.commissionId]),
      [[promotionB, 'shop_button', 90000, null]]);
    assert.ok(trace.data.attributions[0].referralId && trace.data.attributions[0].clickedAt);
    assert.ok(!JSON.stringify(trace.data).includes('Private test'));
    assert.equal((await request(`${admin}/orders?promotionId=${promotionB}`, supportToken)).data.orders.length, 1);
    const referred = trace.data.attributions[0].referralId;
    assert.equal((await request(`${admin}/orders?referralId=${referred}`, supportToken)).data.orders[0].orderId, order.id);
    const referrals = (await request(`${admin}/referrals?promotionId=${promotionB}`, supportToken)).data.referrals;
    assert.equal(referrals[0].referralId, referred);
    assert.equal(referrals[0].checkouts, 1);
    assert.ok(!('tokenHash' in referrals[0] || 'buyerId' in referrals[0]));

    const sellerReport = await request(`${mobile}/sellers/${seller}/dashboard`, sellerToken);
    assert.equal(sellerReport.status, 200, JSON.stringify(sellerReport.data));
    assert.equal(sellerReport.data.funnel.leads, 2);
    assert.equal(sellerReport.data.funnel.paidOrders, 0);
    assert.equal(sellerReport.data.funnel.views, 1);
    assert.equal((await request(`${mobile}/sellers/${seller}/dashboard`, sellerAdminToken)).data.funnel.leads, 2);
    assert.equal(sellerReport.data.leadCheckouts.find((item: any) => item.orderId === sharedOrder.id).status, 'payment_failed');
    assert.equal((await request(`${mobile}/sellers/${seller}/dashboard`, buyerToken)).status, 404);

    const capture = newEvent({ type: 'payment_captured', amount: order.total });
    assert.equal((await paymentWebhook(order.id, capture, false)).status, 401);
    assert.equal((await orderEvent(order.id, capture, supportToken)).status, 403);
    assert.equal((await request(`/admin/shop/orders/${order.id}`, supportToken, 'PATCH', { paymentStatus: 'paid' })).status, 409);
    assert.equal((await paymentWebhook(order.id, { ...capture, amount: 1 }, true)).status, 409);
    assert.equal((await paymentWebhook(order.id, capture, true)).status, 200);
    assert.equal((await paymentWebhook(order.id, capture, true)).data.duplicate, true);
    assert.equal((await paymentWebhook(order.id, { ...capture, eventId: randomUUID() }, true)).data.duplicate, true);
    assert.equal((await paymentWebhook(order.id, newEvent({ type: 'payment_captured', amount: order.total }), true)).status, 409);
    trace = await request(`${admin}/orders/${order.id}`, supportToken);
    assert.deepEqual(trace.data.ledger.map((row: any) => [row.kind, row.amount]), [['credit', 9000]]);

    const refund = newEvent({ type: 'item_refunded', itemIndex: 0, amount: 30000, reason: 'Partial return' });
    assert.equal((await orderEvent(order.id, refund)).status, 200);
    assert.equal((await orderEvent(order.id, { ...refund, eventId: randomUUID() })).data.duplicate, true);
    assert.equal((await orderEvent(order.id, newEvent({ type: 'seller_settlement_funded', itemIndex: 0, amount: 9000 }))).status, 409);
    assert.equal((await orderEvent(order.id, newEvent({ type: 'delivery_confirmed' }), supportToken)).status, 200);
    const dashboard = await request(`${mobile}/dashboard?source=shop_button`, influencerToken);
    assert.equal(dashboard.status, 200, JSON.stringify(dashboard.data));
    assert.equal(dashboard.data.funnel.leads, 1);
    assert.equal(dashboard.data.funnel.paidOrders, 1);
    assert.equal(dashboard.data.balances.pending, 6000);
    assert.equal(dashboard.data.balances.available, 0);
    assert.equal(dashboard.data.commissions[0].adjustmentAmount, -3000);

    const reference = `acct_${runId}`;
    assert.equal((await request(`${mobile}/payout-setup`, influencerToken, 'PUT', { providerAccountReference: reference })).data.payoutSetup.status, 'pending_verification');
    assert.equal((await request(`${admin}/payout-setup/${profileB}`, financeToken, 'PUT', {
      providerAccountReference: reference, status: 'ready', reason: 'Provider verified recipient',
    })).status, 200);
    const nextCycle = new Date(Date.now() + 20 * 86400000);
    await runPayoutCycle(nextCycle);
    assert.equal((await request(`${mobile}/dashboard`, influencerToken)).data.payouts.length, 0);
    const settlement = newEvent({ sellerId: seller, currency: 'INR', items: [{ itemIndex: 0, sellerNetAmount: 54000, commissionAmount: 6000 }] });
    let settlementReport = (await request(settlementPath(order.id), supportToken)).data;
    assert.equal(settlementReport.settlements[0].status, 'ready');
    assert.equal(settlementReport.settlements[0].items[0].netItemAmount, 60000);
    assert.equal(settlementReport.settlements[0].items[0].sellerNetDelta, 54000);
    assert.equal((await settlementWebhook(order.id, settlement, false)).status, 401);
    assert.equal((await request(settlementPath(order.id), supportToken, 'POST', settlement)).status, 403);
    assert.equal((await settlementWebhook(order.id, {
      ...settlement, items: [{ ...settlement.items[0], sellerNetAmount: 54001 }],
    })).data.error.code, 'settlement_amount_mismatch');
    assert.equal((await settlementWebhook(order.id, {
      ...settlement, items: [...settlement.items, { itemIndex: 1, sellerNetAmount: 40000, commissionAmount: 0 }],
    })).data.error.code, 'settlement_item_not_eligible');
    assert.equal((await request(settlementPath(order.id), supportToken)).data.receipts.length, 0);
    const responses = await Promise.all([
      settlementWebhook(order.id, settlement),
      settlementWebhook(order.id, { ...settlement, eventId: randomUUID() }),
    ]);
    assert.deepEqual(responses.map(result => result.status), [200, 200]);
    assert.equal(responses.filter(result => result.data.duplicate).length, 1);
    assert.equal(new Set(responses.map(result => result.data.receiptId)).size, 1);
    settlementReport = (await request(settlementPath(order.id), supportToken)).data;
    assert.equal(settlementReport.settlements[0].status, 'settled');
    assert.equal(settlementReport.receipts[0].items[0].commissionAmount, 6000);
    const settledDashboard = (await request(`${mobile}/sellers/${seller}/dashboard`, sellerToken)).data;
    assert.equal(settledDashboard.sellerNetSettled, 54000);
    assert.equal(settledDashboard.sellerNetPending, 0);
    await runPayoutCycle(nextCycle);
    await runPayoutCycle(nextCycle);
    const payouts = (await request(`${mobile}/dashboard`, influencerToken)).data.payouts;
    assert.equal(payouts.length, 1);
    assert.equal(payouts[0].status, 'scheduled');
    assert.equal(payouts[0].amount, 6000);
    assert.ok(!('providerAccountReference' in payouts[0]));
    assert.equal((await request(`${admin}/payouts`, financeToken)).data.payouts.find((payout: any) => payout.id === payouts[0].id).providerAccountReference, reference);
    const transfer = randomUUID();
    const updatePayout = (id: string, body: object) => request(`${admin}/payouts/${id}/events`, financeToken, 'POST', body);
    assert.equal((await updatePayout(payouts[0].id, { type: 'submitted', eventId: randomUUID(), reference: transfer })).status, 200);
    assert.equal((await updatePayout(payouts[0].id, { type: 'failed', eventId: randomUUID(), reference: transfer, reason: 'Bank rejected transfer' })).status, 200);
    const retryEvent = { type: 'retry', eventId: randomUUID(), reason: 'Bank issue resolved' };
    // Move delivery clearance into the past to simulate retry on the actual payout date.
    await sql`UPDATE influencer_commissions SET available_at = now() - interval '1 day' WHERE order_id = ${order.id}`;
    const retry = await updatePayout(payouts[0].id, retryEvent);
    assert.equal(retry.status, 200, JSON.stringify(retry.data));
    const retryId = retry.data.retryPayoutId;
    assert.notEqual(retryId, payouts[0].id);
    assert.equal((await updatePayout(payouts[0].id, retryEvent)).data.retryPayoutId, retryId);
    const newTransfer = randomUUID();
    assert.equal((await updatePayout(retryId, { type: 'submitted', eventId: randomUUID(), reference: newTransfer })).status, 200);
    const confirmed = { type: 'paid', eventId: randomUUID(), reference: newTransfer, amount: 6000 };
    assert.equal((await payoutWebhook(retryId, confirmed, false)).status, 401);
    assert.equal((await payoutWebhook(retryId, { ...confirmed, amount: 1 }, true)).status, 409);
    assert.equal((await payoutWebhook(retryId, confirmed, true)).status, 200);
    assert.equal((await updatePayout(retryId, confirmed)).data.duplicate, true);
    assert.equal((await orderEvent(order.id, newEvent({
      type: 'item_refunded', itemIndex: 0, amount: 10000, reason: 'Another partial return',
    }))).status, 200);
    const partialAdjustment = newEvent({ sellerId: seller, currency: 'INR', items: [{ itemIndex: 0, sellerNetAmount: -9000, commissionAmount: -1000 }] });
    assert.equal((await settlementWebhook(order.id, partialAdjustment)).status, 200);
    assert.equal((await orderEvent(order.id, newEvent({ type: 'order_reversed', kind: 'chargeback', reason: 'Chargeback confirmed' }))).status, 200);
    trace = await request(`${admin}/orders/${order.id}`, supportToken);
    assert.equal(trace.data.attributions[0].commissionStatus, 'adjusted');
    assert.deepEqual(trace.data.ledger.filter((row: any) => row.kind === 'adjustment').map((row: any) => row.amount), [-3000, -1000, -5000]);
    assert.equal(trace.data.ledger.filter((row: any) => row.kind === 'payout').length, 1);
    const reversalQuote = (await request(settlementPath(order.id), supportToken)).data.settlements[0];
    assert.equal(reversalQuote.status, 'ready');
    assert.equal(reversalQuote.items[0].sellerNetDelta, -45000);
    assert.equal(reversalQuote.items[0].commissionDelta, -5000);
    const reversal = newEvent({ sellerId: seller, currency: 'INR', items: [{ itemIndex: 0, sellerNetAmount: -45000, commissionAmount: -5000 }] });
    assert.equal((await settlementWebhook(order.id, reversal)).status, 200);
    assert.equal((await settlementWebhook(order.id, reversal)).data.duplicate, true);
    assert.deepEqual((await request(`${admin}/orders/${order.id}`, supportToken)).data.ledger
      .filter((entry: any) => entry.kind === 'seller_funding').map((entry: any) => entry.amount), [6000, -1000, -5000]);

    const laterOrder = await createOrder(buyerToken);
    assert.equal((await paymentWebhook(laterOrder.id, newEvent({ type: 'payment_captured', amount: laterOrder.total }), true)).status, 200);
    assert.equal((await orderEvent(laterOrder.id, newEvent({ type: 'delivery_confirmed' }), supportToken)).status, 200);
    assert.equal((await orderEvent(laterOrder.id, newEvent({ type: 'seller_settlement_funded', itemIndex: 0, amount: 9000 }))).status, 200);
    await runPayoutCycle(new Date(nextCycle.getTime() + 7 * 86400000));
    const recovered = (await request(`${mobile}/dashboard`, influencerToken)).data.payouts.find((payout: any) => payout.status === 'scheduled');
    assert.equal(recovered.amount, 3000, 'existing paid reversal offsets the next outgoing payout');

    const cancelledOrder = await createOrder(buyerToken);
    assert.equal((await paymentWebhook(cancelledOrder.id, newEvent({ type: 'payment_captured', amount: cancelledOrder.total }), true)).status, 200);
    assert.equal((await request(`/v1/shop/orders/${cancelledOrder.id}/cancel`, buyerToken, 'POST', { reason: 'Changed my mind' })).status, 200);
    assert.equal((await orderEvent(cancelledOrder.id, newEvent({ type: 'item_refunded', itemIndex: 0, amount: 90000, reason: 'Cancellation refund' }))).status, 200);
    assert.equal((await orderEvent(cancelledOrder.id, newEvent({ type: 'order_reversed', kind: 'cancellation', reason: 'Cancellation reconciled' }))).status, 200);
    const cancelled = (await request(`${admin}/orders/${cancelledOrder.id}`, supportToken)).data;
    assert.equal(cancelled.paymentStatus, 'refunded');
    assert.deepEqual(cancelled.ledger.map((entry: any) => [entry.kind, entry.amount]), [['credit', 9000], ['adjustment', -9000]]);

    const correctedOrder = await createOrder(buyerToken);
    assert.equal((await paymentWebhook(correctedOrder.id, newEvent({ type: 'payment_captured', amount: correctedOrder.total }), true)).status, 200);
    const commissionId = (await request(`${admin}/orders/${correctedOrder.id}`, supportToken)).data.attributions[0].commissionId;
    assert.equal((await request(`${admin}/commissions/${commissionId}/adjust`, financeToken, 'POST', {
      eventId: randomUUID(), amount: 81000, reason: 'Verified corrected quantity-independent commission',
    })).status, 200);
    assert.equal((await orderEvent(correctedOrder.id, newEvent({ type: 'item_refunded', itemIndex: 0, amount: 30000, reason: 'Partial return' }))).status, 200);
    const correctedQuote = (await request(settlementPath(correctedOrder.id), supportToken)).data.settlements[0].items[0];
    assert.equal(correctedQuote.netItemAmount, 60000);
    assert.equal(correctedQuote.commissionAmount, 60000);
    assert.equal(correctedQuote.sellerNetAmount, 0);

    await sql`
      UPDATE influencer_referrals SET clicked_at = now() - interval '8 days', expires_at = now() - interval '1 day'
      WHERE id = ${referred}
    `;
    const expiredOrder = await createOrder(buyerToken);
    const expiredTrace = await request(`${admin}/orders/${expiredOrder.id}`, supportToken);
    assert.equal(expiredTrace.data.attributions[0].promotionId, promotionA, 'expired newer click gives way to last eligible click');

    const selfClick = await request(`${mobile}/promotions/${promotionB}/click`, influencerToken, 'POST', { source: 'shop_button' });
    assert.equal(selfClick.status, 201);
    const selfOrder = await createOrder(influencerToken);
    const selfTrace = await request(`${admin}/orders?orderNumber=${selfOrder.orderNumber}`, supportToken);
    assert.equal(selfTrace.data.orders[0].attributionStatus, 'no_eligible_referral');
    await sql`UPDATE influencer_offers SET status = 'paused' WHERE id IN ${sql([offerA, offerB])}`;
    const pausedOrder = await createOrder(buyerToken);
    assert.equal((await request(`${admin}/orders/${pausedOrder.id}`, supportToken)).data.attributionStatus, 'no_eligible_referral');
    assert.equal((await request(`${mobile}/promotions/${promotionB}/click`, buyerToken, 'POST', { source: 'shop_button' })).status, 404);
    assert.equal((await paymentWebhook(sharedOrder.id, newEvent({ type: 'payment_captured', amount: sharedOrder.total }), true)).status, 200);
    assert.equal((await request(`${admin}/orders/${sharedOrder.id}`, supportToken)).data.attributions[0].commissionAmount, 9000);
    assert.equal((await settlementWebhook(sharedOrder.id, settlement)).data.error.code, 'settlement_conflict');
    assert.equal((await request(settlementPath(sharedOrder.id), financeToken, 'POST', sharedReceipt)).status, 200);
    assert.equal((await request(settlementPath(sharedOrder.id), supportToken)).data.settlements[0].status, 'settled');
    assert.equal((await request(`${mobile}/sellers/${seller}/dashboard?source=shared_link`, sellerAdminToken)).data.sellerNetSettled, 81000);
  });

  it('runs both purchase paths through signed settlement and automatic payout recovery using loopback sandbox services', async () => {
    const { dispatchInfluencerPayouts } = await import('../influencer/commerce-payouts.js');
    const { assertPayoutProviderConfiguration } = await import('../influencer/payout-provider.js');
    const { signToken } = await import('../lib/auth.js');
    const recipient = await signToken({ kind: 'mobile', sub: creatorA, name: 'Test creator', email: '', roles: [], permissions: [] });
    const providerToken = 'local-test-payout-provider-token-123456';
    type Transfer = { payoutId: string; providerAccountReference: string; amount: number; currency: 'INR' };
    const receipts = new Map<string, Transfer>();
    const submissions: string[] = [];
    const lookups: string[] = [];
    const provider = new Hono();
    provider.use('*', async (c, next) => {
      if (c.req.header('authorization') !== `Bearer ${providerToken}`) return c.json({}, 401);
      await next();
    });
    provider.post('/transfers', async c => {
      const transfer = await c.req.json<Transfer>();
      if (c.req.header('idempotency-key') !== transfer.payoutId || transfer.currency !== 'INR') return c.json({}, 400);
      const previous = receipts.get(transfer.payoutId);
      if (previous && JSON.stringify(previous) !== JSON.stringify(transfer)) return c.json({}, 409);
      submissions.push(transfer.payoutId);
      receipts.set(transfer.payoutId, transfer);
      const providerReference = `sandbox_${transfer.payoutId}`;
      if (receipts.size === 1) {
        // The first request created the transfer, but the response was lost.
        if (!previous) return c.json({}, 503);
        return c.json({ ...transfer, providerReference, status: 'processing' });
      }
      // The retry's first receipt has an amount mismatch and must not pay out.
      return c.json({ ...transfer, providerReference, status: 'paid', amount: transfer.amount + (previous ? 0 : 1) });
    });
    provider.get('/transfers/:id', c => {
      const id = c.req.param('id');
      lookups.push(id);
      const transfer = receipts.get(id);
      if (!transfer) return c.json({}, 404);
      return c.json({ ...transfer, providerReference: `sandbox_${id}`, status: 'failed', failureCode: 'account_rejected' });
    });
    const providerServer = serve({ fetch: provider.fetch, hostname: '127.0.0.1', port: 0 });
    const shopServer = serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 0 });
    function origin(server: typeof shopServer) {
      return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    }
    const previousEnvironment = {
      NODE_ENV: process.env.NODE_ENV,
      SHOP_PAYOUT_MODE: process.env.SHOP_PAYOUT_MODE,
      SHOP_PAYOUT_PROVIDER_URL: process.env.SHOP_PAYOUT_PROVIDER_URL,
      SHOP_PAYOUT_PROVIDER_TOKEN: process.env.SHOP_PAYOUT_PROVIDER_TOKEN,
      SHOP_COMMISSION_RETURN_DAYS: process.env.SHOP_COMMISSION_RETURN_DAYS,
    };

    try {
      await Promise.all([once(providerServer, 'listening'), once(shopServer, 'listening')]);
      requestOrigin = origin(shopServer);
      process.env.NODE_ENV = 'test';
      process.env.SHOP_PAYOUT_MODE = 'sandbox';
      process.env.SHOP_PAYOUT_PROVIDER_URL = origin(providerServer);
      process.env.SHOP_PAYOUT_PROVIDER_TOKEN = providerToken;
      process.env.SHOP_COMMISSION_RETURN_DAYS = '0';
      assertPayoutProviderConfiguration();

      await sql`UPDATE influencer_offers SET status = 'active' WHERE id = ${offerA}`;
      await sql`UPDATE products SET inventory = 20 WHERE id IN ${sql([promotedProduct, otherProduct])}`;
      const shared = await request(`${mobile}/promotions/${promotionA}/click`, null, 'POST', { source: 'shared_link' });
      assert.equal(shared.status, 201, JSON.stringify(shared.data));
      const send = await request('/auth/mobile/otp/send', null, 'POST', { phone: buyerPhone });
      assert.equal(send.status, 200, JSON.stringify(send.data));
      const signIn = await request('/auth/mobile/otp/verify', null, 'POST', {
        phone: buyerPhone, code: '123456', requestId: send.data.requestId,
      });
      assert.equal(signIn.status, 200, JSON.stringify(signIn.data));
      const buyer = signIn.data.token as string;
      if (signIn.data.user.needsUsername) {
        userIds.push(signIn.data.user.id);
        assert.equal((await request('/auth/mobile/username', buyer, 'PUT', { username: `sandbox_${runId.slice(0, 8)}` })).status, 200);
      }
      assert.equal((await request(`${mobile}/referrals/claim`, buyer, 'POST', {
        referralToken: shared.data.referralToken, promotionId: promotionA,
      })).status, 200);
      const sharedOrder = await createOrder(buyer);
      const direct = await request(`${mobile}/promotions/${promotionA}/click`, buyer, 'POST', { source: 'shop_button' });
      assert.equal(direct.status, 201, JSON.stringify(direct.data));
      const directOrder = await createOrder(buyer);

      for (const [order, source] of [[sharedOrder, 'shared_link'], [directOrder, 'shop_button']] as const) {
        const trace = (await request(`${admin}/orders/${order.id}`, supportToken)).data;
        assert.deepEqual(trace.attributions.map((line: any) => line.source), [source]);
        assert.equal(trace.attributions[0].commissionAmount, null);
        assert.equal((await paymentWebhook(order.id, newEvent({ type: 'payment_captured', amount: order.total }), true)).status, 200);
        assert.equal((await orderEvent(order.id, newEvent({ type: 'delivery_confirmed' }), supportToken)).status, 200);
      }
      const refund = newEvent({ type: 'item_refunded', itemIndex: 0, amount: 30000, reason: 'Sandbox partial refund' });
      assert.equal((await paymentWebhook(sharedOrder.id, refund, true)).status, 200);
      assert.equal((await paymentWebhook(sharedOrder.id, refund, true)).data.duplicate, true);

      const accountReference = `acct_sandbox_${runId}`;
      assert.equal((await request(`${mobile}/payout-setup`, recipient, 'PUT', { providerAccountReference: accountReference })).status, 200);
      assert.equal((await request(`${admin}/payout-setup/${profileA}`, financeToken, 'PUT', {
        providerAccountReference: accountReference, status: 'ready', reason: 'Sandbox payout account verified',
      })).status, 200);
      const cycle = new Date(Date.now() + 14 * 86_400_000);
      const profilePayouts = async () => {
        const result = await request(`${admin}/payouts`, financeToken);
        assert.equal(result.status, 200);
        assert.equal(result.data.executionMode, 'sandbox');
        return result.data.payouts.filter((payout: any) => payout.influencerId === profileA);
      };
      await runPayoutCycle(cycle);
      assert.equal((await profilePayouts()).length, 0);

      for (const [order, sellerNetAmount, commissionAmount] of [[sharedOrder, 54000, 6000], [directOrder, 81000, 9000]] as const) {
        const quote = (await request(settlementPath(order.id), financeToken)).data.settlements[0];
        assert.equal(quote.status, 'ready');
        assert.deepEqual(quote.items.map((item: any) => [item.sellerNetDelta, item.commissionDelta]), [[sellerNetAmount, commissionAmount]]);
        const receipt = newEvent({ sellerId: seller, currency: 'INR', items: [{ itemIndex: 0, sellerNetAmount, commissionAmount }] });
        assert.equal((await settlementWebhook(order.id, receipt, false)).status, 401);
        const accepted = await settlementWebhook(order.id, receipt);
        assert.equal(accepted.status, 200, JSON.stringify(accepted.data));
        assert.equal((await settlementWebhook(order.id, receipt)).data.duplicate, true);
      }

      await runPayoutCycle(cycle);
      const [original] = await profilePayouts();
      assert.equal(original.executionMode, 'sandbox');
      assert.equal(original.status, 'scheduled');
      assert.equal(original.amount, 15000);
      const dispatchTick = (seconds: number) => new Date(cycle.getTime() + seconds * 1000);
      await Promise.all([dispatchInfluencerPayouts(cycle), dispatchInfluencerPayouts(cycle)]);
      let [current] = await profilePayouts();
      assert.equal(current.status, 'processing');
      assert.equal(current.providerReference, null);
      assert.match(current.lastDispatchError, /has not confirmed/);
      assert.deepEqual(submissions, [original.id]);
      assert.equal((await payoutWebhook(original.id, { type: 'failed', eventId: randomUUID(), reason: 'Missing transfer receipt' }, true)).status, 409);

      const updatePayout = (id: string, body: object) => request(`${admin}/payouts/${id}/events`, financeToken, 'POST', body);
      assert.equal((await updatePayout(original.id, { type: 'failed', eventId: randomUUID(), reason: 'Unverified operator failure' })).status, 409);
      assert.equal((await updatePayout(original.id, { type: 'retry', eventId: randomUUID(), reason: 'Confirmation pending' })).status, 409);
      process.env.SHOP_PAYOUT_PROVIDER_URL = `${origin(providerServer)}/other-provider`;
      await dispatchInfluencerPayouts(dispatchTick(35));
      [current] = await profilePayouts();
      assert.match(current.lastDispatchError, /original payout provider URL/);
      assert.deepEqual(submissions, [original.id]);

      process.env.SHOP_PAYOUT_PROVIDER_URL = origin(providerServer);
      await dispatchInfluencerPayouts(dispatchTick(70));
      [current] = await profilePayouts();
      assert.equal(current.providerReference, `sandbox_${original.id}`);
      assert.equal(current.lastDispatchError, null);
      assert.deepEqual(submissions, [original.id, original.id]);
      assert.equal(receipts.size, 1);

      await dispatchInfluencerPayouts(dispatchTick(105));
      [current] = await profilePayouts();
      assert.equal(current.status, 'failed');
      assert.match(current.failureReason, /rejected the payout account/);
      assert.deepEqual(lookups, [original.id]);
      const retryEvent = { type: 'retry', eventId: randomUUID(), reason: 'Sandbox beneficiary issue resolved' };
      const retried = await updatePayout(original.id, retryEvent);
      assert.equal(retried.status, 200, JSON.stringify(retried.data));
      const retryId = retried.data.retryPayoutId;
      assert.notEqual(retryId, original.id);
      assert.equal((await updatePayout(original.id, retryEvent)).data.retryPayoutId, retryId);

      await dispatchInfluencerPayouts(dispatchTick(140));
      let retry = (await profilePayouts()).find((row: any) => row.id === retryId);
      assert.equal(retry.status, 'processing');
      assert.match(retry.lastDispatchError, /does not match/);
      await dispatchInfluencerPayouts(dispatchTick(175));
      retry = (await profilePayouts()).find((row: any) => row.id === retryId);
      assert.equal(retry.status, 'paid');
      assert.equal(retry.retryOf, original.id);
      assert.equal(retry.providerReference, `sandbox_${retryId}`);
      assert.equal(retry.amount, 15000);
      assert.deepEqual(submissions, [original.id, original.id, retryId, retryId]);
      assert.equal(receipts.size, 2);

      const remainingRefund = newEvent({ type: 'item_refunded', itemIndex: 0, amount: 60000, reason: 'Sandbox remaining item refund' });
      assert.equal((await paymentWebhook(sharedOrder.id, remainingRefund, true)).status, 200);
      const reversal = newEvent({ sellerId: seller, currency: 'INR', items: [{ itemIndex: 0, sellerNetAmount: -54000, commissionAmount: -6000 }] });
      assert.equal((await settlementWebhook(sharedOrder.id, reversal)).status, 200);
      const sharedTrace = (await request(`${admin}/orders/${sharedOrder.id}`, supportToken)).data;
      assert.deepEqual(sharedTrace.ledger.filter((line: any) => line.kind === 'adjustment').map((line: any) => line.amount), [-3000, -6000]);
      assert.deepEqual(sharedTrace.ledger.filter((line: any) => line.kind === 'seller_funding').map((line: any) => line.amount), [6000, -6000]);
      assert.deepEqual(sharedTrace.ledger.filter((line: any) => line.kind === 'payout').map((line: any) => line.amount), [6000]);
      const directTrace = (await request(`${admin}/orders/${directOrder.id}`, supportToken)).data;
      assert.deepEqual(directTrace.ledger.filter((line: any) => line.kind === 'payout').map((line: any) => line.amount), [9000]);
    } finally {
      requestOrigin = undefined;
      for (const [key, value] of Object.entries(previousEnvironment)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      await Promise.all([providerServer, shopServer].map(server => new Promise<void>(resolve => server.close(() => resolve()))));
    }
  });
});
