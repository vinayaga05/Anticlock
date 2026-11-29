import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { requireAuth, requirePermission, optionalAuth, type AppEnv } from '../middleware/auth.js';
import { ApiError, httpError } from '../lib/httpError.js';
import { claimPromotionReferral, recordPromotionClick } from '../influencer/commerce-referrals.js';
import {
  commissionAdjustmentSchema,
  hasValidShopEventSignature,
  orderEventSchema,
  payoutEventSchema,
  payoutSetupReviewSchema,
  providerAccountReferenceSchema,
  referralSourceSchema,
  referralTokenSchema,
} from '../influencer/commerce-policy.js';
import { adjustCommission, reconcileOrderEvent } from '../influencer/commerce-ledger.js';
import { payoutExecutionMode } from '../influencer/payout-provider.js';
import { getSellerSettlements, reconcileSellerSettlement, sellerSettlementSchema } from '../influencer/seller-settlements.js';
import {
  adminPayoutAccounts,
  changePayoutSetup,
  listFinancePayouts,
  ownedInfluencer,
  payoutSetup,
  reconcilePayoutEvent,
} from '../influencer/commerce-payouts.js';
import {
  adminCommerceOrderDetail,
  adminCommerceOrders,
  adminCommerceReferrals,
  dashboardFilterSchema,
  influencerDashboard,
  sellerDashboard,
} from '../influencer/commerce-reporting.js';

const uuid = z.string().uuid();
const clickSchema = z.object({ source: referralSourceSchema }).strict();
const claimSchema = z.object({ referralToken: referralTokenSchema, promotionId: uuid.optional() }).strict();
const setupSchema = z.object({ providerAccountReference: providerAccountReferenceSchema }).strict();
const adminOrderQuery = z.object({
  orderNumber: z.string().trim().min(1).max(120).optional(),
  promotionId: uuid.optional(),
  referralId: uuid.optional(),
});
const adminReferralQuery = z.object({ promotionId: uuid.optional(), referralId: uuid.optional() });
const orderWebhookSchema = z.object({ orderId: uuid, event: orderEventSchema }).strict();
const settlementWebhookSchema = z.object({ orderId: uuid, event: sellerSettlementSchema }).strict();
const payoutWebhookSchema = z.object({ payoutId: uuid, event: payoutEventSchema }).strict();

function mobileUser(c: Context<AppEnv>) {
  const auth = c.get('auth');
  if (auth?.kind !== 'mobile') throw new ApiError(403, 'forbidden', 'Mobile session required');
  return auth.sub;
}

function adminActor(c: Context<AppEnv>, finance = false) {
  const auth = c.get('auth');
  if (auth?.kind !== 'admin' || (finance && !auth.roles.some(role => role === 'finance' || role === 'super_admin'))) {
    throw new ApiError(403, 'forbidden', finance ? 'Finance access required' : 'Admin session required');
  }
  return auth.sub;
}

function routeError(error: Error, c: Context<AppEnv>) {
  const { status, body } = httpError(error, 'influencer-commerce');
  return c.json(body, status);
}

export const influencerCommerceMobileRoutes = new Hono<AppEnv>();
influencerCommerceMobileRoutes.onError(routeError);
influencerCommerceMobileRoutes.post('/promotions/:id/click', bodyLimit({ maxSize: 4096 }), optionalAuth, async c => {
  const { source } = clickSchema.parse(await c.req.json());
  const auth = c.get('auth');
  const click = await recordPromotionClick(uuid.parse(c.req.param('id')), source, auth?.kind === 'mobile' ? auth.sub : null);
  return c.json(click, 201, { 'Cache-Control': 'no-store' });
});
influencerCommerceMobileRoutes.post('/referrals/claim', bodyLimit({ maxSize: 4096 }), requireAuth, async c => {
  const userId = mobileUser(c);
  const { referralToken, promotionId } = claimSchema.parse(await c.req.json());
  return c.json(await claimPromotionReferral(userId, referralToken, promotionId), 200, { 'Cache-Control': 'no-store' });
});
influencerCommerceMobileRoutes.get('/dashboard', requireAuth, async c => {
  const influencerId = await ownedInfluencer(mobileUser(c));
  return c.json(await influencerDashboard(influencerId, dashboardFilterSchema.parse(c.req.query())));
});
influencerCommerceMobileRoutes.get('/sellers/:sellerId/dashboard', requireAuth, async c => {
  return c.json(await sellerDashboard(mobileUser(c), uuid.parse(c.req.param('sellerId')), dashboardFilterSchema.parse(c.req.query())));
});
influencerCommerceMobileRoutes.get('/payout-setup', requireAuth, async c => {
  const influencerId = await ownedInfluencer(mobileUser(c));
  return c.json({ payoutSetup: await payoutSetup(influencerId) });
});
influencerCommerceMobileRoutes.put('/payout-setup', requireAuth, async c => {
  const influencerId = await ownedInfluencer(mobileUser(c));
  const input = setupSchema.parse(await c.req.json());
  return c.json({ payoutSetup: await changePayoutSetup(influencerId, input.providerAccountReference) });
});

export const influencerCommerceAdminRoutes = new Hono<AppEnv>();
influencerCommerceAdminRoutes.onError(routeError);
influencerCommerceAdminRoutes.use('/commerce/*', requireAuth, requirePermission('orders.manage'));
influencerCommerceAdminRoutes.get('/commerce/orders', async c => {
  adminActor(c);
  return c.json({ orders: await adminCommerceOrders(adminOrderQuery.parse(c.req.query())) });
});
influencerCommerceAdminRoutes.get('/commerce/orders/:id', async c => {
  adminActor(c);
  return c.json(await adminCommerceOrderDetail(uuid.parse(c.req.param('id'))));
});
influencerCommerceAdminRoutes.get('/commerce/orders/:id/seller-settlements', async c => {
  adminActor(c);
  return c.json(await getSellerSettlements(uuid.parse(c.req.param('id'))));
});
influencerCommerceAdminRoutes.post('/commerce/orders/:id/seller-settlements', bodyLimit({ maxSize: 16 * 1024 }), async c => {
  const actorId = adminActor(c, true);
  const event = sellerSettlementSchema.parse(await c.req.json());
  return c.json(await reconcileSellerSettlement(uuid.parse(c.req.param('id')), event, actorId));
});
influencerCommerceAdminRoutes.get('/commerce/referrals', async c => {
  adminActor(c);
  return c.json({ referrals: await adminCommerceReferrals(adminReferralQuery.parse(c.req.query())) });
});
influencerCommerceAdminRoutes.post('/commerce/orders/:id/events', async c => {
  const event = orderEventSchema.parse(await c.req.json());
  const actorId = adminActor(c, event.type !== 'delivery_confirmed');
  return c.json(await reconcileOrderEvent(uuid.parse(c.req.param('id')), event, actorId));
});
influencerCommerceAdminRoutes.post('/commerce/commissions/:id/adjust', async c => {
  const actorId = adminActor(c, true);
  const adjustment = commissionAdjustmentSchema.parse(await c.req.json());
  return c.json(await adjustCommission(uuid.parse(c.req.param('id')), adjustment, actorId));
});
influencerCommerceAdminRoutes.get('/commerce/payouts', async c => {
  adminActor(c, true);
  return c.json({ payouts: await listFinancePayouts(), executionMode: payoutExecutionMode() });
});
influencerCommerceAdminRoutes.post('/commerce/payouts/:id/events', async c => {
  const actorId = adminActor(c, true);
  const event = payoutEventSchema.parse(await c.req.json());
  return c.json(await reconcilePayoutEvent(uuid.parse(c.req.param('id')), event, actorId));
});
influencerCommerceAdminRoutes.get('/commerce/payout-setup', async c => {
  adminActor(c, true);
  return c.json({ accounts: await adminPayoutAccounts() });
});
influencerCommerceAdminRoutes.put('/commerce/payout-setup/:influencerId', async c => {
  const actorId = adminActor(c, true);
  const { providerAccountReference, ...review } = payoutSetupReviewSchema.parse(await c.req.json());
  return c.json({ payoutSetup: await changePayoutSetup(
    uuid.parse(c.req.param('influencerId')), providerAccountReference, { ...review, actorId },
  ) });
});

async function verifiedBody(c: Context<AppEnv>, secret: string | undefined, signatureHeader: string) {
  if (!secret || secret.length < 32) throw new ApiError(404, 'not_found', 'Event handler unavailable');
  const raw = new Uint8Array(await c.req.arrayBuffer());
  if (!hasValidShopEventSignature(raw, c.req.header(signatureHeader), secret)) {
    throw new ApiError(401, 'invalid_signature', 'Event signature verification failed');
  }
  try {
    return JSON.parse(new TextDecoder().decode(raw)) as unknown;
  } catch {
    throw new ApiError(400, 'invalid_json', 'Invalid JSON event body');
  }
}

export const influencerCommerceEventRoutes = new Hono<AppEnv>();
influencerCommerceEventRoutes.onError(routeError);
influencerCommerceEventRoutes.use('*', bodyLimit({ maxSize: 16 * 1024 }));
influencerCommerceEventRoutes.post('/events', async c => {
  const body = await verifiedBody(c, process.env.SHOP_EVENT_WEBHOOK_SECRET, 'X-Shop-Event-Signature');
  const { orderId, event } = orderWebhookSchema.parse(body);
  return c.json(await reconcileOrderEvent(orderId, event, null));
});
influencerCommerceEventRoutes.post('/settlement-events', async c => {
  const body = await verifiedBody(c, process.env.SHOP_SETTLEMENT_WEBHOOK_SECRET, 'X-Shop-Settlement-Signature');
  const { orderId, event } = settlementWebhookSchema.parse(body);
  return c.json(await reconcileSellerSettlement(orderId, event, null));
});
influencerCommerceEventRoutes.post('/payout-events', async c => {
  const body = await verifiedBody(c, process.env.SHOP_PAYOUT_WEBHOOK_SECRET, 'X-Shop-Payout-Signature');
  const { payoutId, event } = payoutWebhookSchema.parse(body);
  if (event.type === 'retry') throw new ApiError(403, 'forbidden', 'Retry requires a finance operator');
  if (event.type === 'paid' && event.amount === undefined) {
    throw new ApiError(400, 'payout_amount_required', 'The provider must include the confirmed transfer amount');
  }
  return c.json(await reconcilePayoutEvent(payoutId, event, null));
});
