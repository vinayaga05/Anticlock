import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { and, desc, eq, exists, gte, lte, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  AnalyticsInstallationSchema, CheckoutIdSchema, PaymentCheckoutRequestSchema, PaymentRefundRequestSchema, PaymentVerifySchema,
  RazorpayOrderIdSchema, RazorpayPaymentIdSchema, RazorpayRefundIdSchema,
  BusinessPublicationFeeSchema,
} from '@anticlock/contracts';
import { db } from '../db/client.js';
import { auditLogs, orders, products } from '../db/schema.js';
import { ApiError, httpError } from '../lib/httpError.js';
import { requireAdminSession, requireAuth, requirePermission, type AppEnv } from '../middleware/auth.js';
import { createCheckout, getCheckout, listCustomerPayments, purchaseStatus, reconcileCheckout, verifyCheckout } from '../payments/PaymentService.js';
import { reserveRefund, syncProviderRefunds } from '../payments/PaymentRefunds.js';
import { checkoutEnabled, checkoutEnvironment, credentials, webhookSecret } from '../payments/paymentConfig.js';
import { attempts, businessPublicationFee, checkouts, inbox, refunds } from '../payments/paymentSchema.js';
import { verifyRazorpaySignature } from '../payments/razorpayGateway.js';
import { revokeAnalyticsAttribution } from '../analytics/analyticsOutbox.js';

const kind = z.enum(['booking', 'shop', 'business_publication']);
const environment = z.enum(['test', 'live']);
const paymentEvents = new Set(['payment.authorized', 'payment.captured', 'payment.failed', 'order.paid',
  'refund.created', 'refund.processed', 'refund.failed', 'refund.speed_changed']);

function mobileUser(c: Context<AppEnv>) {
  const auth = c.get('auth');
  if (auth.kind !== 'mobile') throw new ApiError(403, 'forbidden', 'Mobile session required.');
  return auth.sub;
}

function responseError(c: Context, error: unknown) {
  // Never log request parsing values, signatures, or database query payloads.
  const safe = error instanceof ApiError || error instanceof z.ZodError ? error : new Error('Payment operation failed');
  const { status, body } = httpError(safe, 'razorpay');
  return c.json(body, status);
}

export const paymentMobileRoutes = new Hono<AppEnv>();
paymentMobileRoutes.use('*', requireAuth, async (c, next) => {
  c.header('Cache-Control', 'private, no-store');
  await next();
});
paymentMobileRoutes.onError((error, c) => responseError(c, error));

paymentMobileRoutes.get('/availability', c => {
  mobileUser(c);
  const mode = checkoutEnvironment();
  return c.json({
    booking: true,
    shop: true,
    bookingEnabled: checkoutEnabled('booking') && Boolean(credentials(mode) && webhookSecret(mode)),
    shopEnabled: checkoutEnabled('shop') && Boolean(credentials(mode) && webhookSecret(mode)),
    businessPublicationEnabled: checkoutEnabled('business_publication') && Boolean(credentials(mode) && webhookSecret(mode)),
  });
});

paymentMobileRoutes.delete('/analytics-attribution', bodyLimit({ maxSize: 4096 }), async c => {
  const customer = mobileUser(c);
  const installation = AnalyticsInstallationSchema.parse(await c.req.json().catch(() => null));
  await revokeAnalyticsAttribution(customer, installation);
  return c.json({ revoked: true });
});

paymentMobileRoutes.post('/checkouts', bodyLimit({ maxSize: 64 * 1024 }), async c => {
  const customer = mobileUser(c);
  const key = CheckoutIdSchema.parse(c.req.header('Idempotency-Key')).toLowerCase();
  const input = PaymentCheckoutRequestSchema.parse(await c.req.json().catch(() => null));
  return c.json(await createCheckout(customer, key, input), 201);
});
paymentMobileRoutes.get('/checkouts', async c => c.json({
  payments: await listCustomerPayments(mobileUser(c), kind.parse(c.req.query('kind')),
    CheckoutIdSchema.optional().parse(c.req.query('purchaseId'))),
}));
paymentMobileRoutes.get('/checkouts/:id', async c =>
  c.json(await getCheckout(mobileUser(c), CheckoutIdSchema.parse(c.req.param('id')))));
paymentMobileRoutes.post('/checkouts/:id/recheck', async c =>
  c.json(await getCheckout(mobileUser(c), CheckoutIdSchema.parse(c.req.param('id')), true)));
paymentMobileRoutes.post('/checkouts/:id/verify', bodyLimit({ maxSize: 4096 }), async c =>
  c.json(await verifyCheckout(mobileUser(c), CheckoutIdSchema.parse(c.req.param('id')),
    PaymentVerifySchema.parse(await c.req.json().catch(() => null)))));

export const razorpayWebhookRoutes = new Hono();
razorpayWebhookRoutes.onError((error, c) => responseError(c, error));
razorpayWebhookRoutes.post('/:environment', bodyLimit({ maxSize: 256 * 1024 }), async c => {
  const mode = environment.parse(c.req.param('environment'));
  const secret = webhookSecret(mode);
  if (!secret) throw new ApiError(503, 'webhook_unavailable', 'Webhook is not configured.');
  const raw = new Uint8Array(await c.req.arrayBuffer());
  if (!verifyRazorpaySignature(raw, c.req.header('X-Razorpay-Signature'), secret)) {
    throw new ApiError(400, 'invalid_webhook_signature', 'Invalid webhook signature.');
  }
  const eventId = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/).parse(c.req.header('X-Razorpay-Event-Id'));
  const envelope = z.object({
    event: z.string(), payload: z.object({
      payment: z.object({ entity: z.object({ id: RazorpayPaymentIdSchema, order_id: RazorpayOrderIdSchema.nullable() }) }).optional(),
      order: z.object({ entity: z.object({ id: RazorpayOrderIdSchema }) }).optional(),
      refund: z.object({ entity: z.object({ id: RazorpayRefundIdSchema, payment_id: RazorpayPaymentIdSchema }) }).optional(),
    }),
  }).parse(JSON.parse(new TextDecoder().decode(raw)));
  if (!paymentEvents.has(envelope.event)) return c.json({ received: true });
  const { payment, order, refund } = envelope.payload;
  const orderId = order?.entity.id ?? payment?.entity.order_id;
  const paymentId = payment?.entity.id ?? refund?.entity.payment_id;
  if (!orderId && !paymentId) throw new ApiError(400, 'webhook_reference_missing', 'Payment reference is missing.');
  await db.insert(inbox).values({
    environment: mode, eventId, event: envelope.event, orderId, paymentId, refundId: refund?.entity.id,
  }).onConflictDoNothing();
  return c.json({ received: true });
});

export const paymentAdminRoutes = new Hono<AppEnv>();
paymentAdminRoutes.use('*', requireAuth, requireAdminSession, requirePermission('orders.manage'), async (c, next) => {
  c.header('Cache-Control', 'private, no-store');
  await next();
});
paymentAdminRoutes.onError((error, c) => responseError(c, error));

paymentAdminRoutes.get('/business-publication-fee', async c => {
  const [fee] = await db.select().from(businessPublicationFee)
    .where(eq(businessPublicationFee.id, 'business_publication'));
  return c.json(fee ?? { amountPaise: 99900, appleProductId: null, googleProductId: null });
});
paymentAdminRoutes.put('/business-publication-fee', bodyLimit({ maxSize: 4096 }), async c => {
  const input = BusinessPublicationFeeSchema.parse(await c.req.json().catch(() => null));
  const actor = c.get('auth');
  await db.transaction(async tx => {
    await tx.insert(businessPublicationFee).values({ id: 'business_publication', ...input })
      .onConflictDoUpdate({ target: businessPublicationFee.id, set: { ...input, updatedAt: new Date() } });
    await tx.insert(auditLogs).values({
      actorId: actor.sub, actorEmail: actor.email, action: 'business.publication_fee.updated',
      entityType: 'payment_configuration', metadata: input,
    });
  });
  return c.json(input);
});

paymentAdminRoutes.put('/products/:id/fulfillment', requirePermission('catalog.write'), async c => {
  const id = CheckoutIdSchema.parse(c.req.param('id'));
  const { fulfillmentType } = z.object({ fulfillmentType: z.enum(['unclassified', 'physical', 'digital']) }).strict()
    .parse(await c.req.json().catch(() => null));
  const actor = c.get('auth');
  await db.transaction(async tx => {
    const [updated] = await tx.update(products).set({ fulfillmentType, updatedAt: new Date() })
      .where(eq(products.id, id)).returning({ id: products.id });
    if (!updated) throw new ApiError(404, 'not_found', 'Product not found.');
    await tx.insert(auditLogs).values({
      actorId: actor.sub, actorEmail: actor.email, action: 'payment.product.fulfillment', entityType: 'product',
      entityId: id, metadata: { fulfillmentType },
    });
  });
  return c.json({ fulfillmentType });
});

paymentAdminRoutes.get('/', async c => {
  const filter = z.object({
    q: z.string().trim().max(128).optional(), environment: environment.optional(), kind: kind.optional(),
    status: z.enum(['creating', 'pending', 'expired', 'captured', 'free', 'refund_review', 'refund_failed']).optional(),
    from: z.string().datetime().optional(), to: z.string().datetime().optional(),
    offset: z.coerce.number().int().min(0).max(50_000).default(0),
  }).parse(c.req.query());
  const query = filter.q;
  const rows = await db.select().from(checkouts).where(and(
    filter.environment ? eq(checkouts.environment, filter.environment) : undefined,
    filter.kind ? eq(checkouts.kind, filter.kind) : undefined,
    filter.status === 'refund_review' ? sql`${checkouts.issue} is not null` :
      filter.status === 'refund_failed' ? exists(db.select({ id: refunds.id }).from(refunds)
        .innerJoin(attempts, and(eq(refunds.environment, attempts.environment), eq(refunds.paymentId, attempts.paymentId)))
        .where(and(eq(attempts.checkoutId, checkouts.id), eq(refunds.status, 'failed')))) :
        filter.status ? eq(checkouts.status, filter.status) : undefined,
    filter.from ? gte(checkouts.createdAt, new Date(filter.from)) : undefined,
    filter.to ? lte(checkouts.createdAt, new Date(filter.to)) : undefined,
    query ? or(sql`${checkouts.id}::text = ${query}`, sql`${checkouts.purchaseId}::text = ${query}`,
      eq(checkouts.receipt, query), eq(checkouts.orderId, query),
      exists(db.select({ id: orders.id }).from(orders).where(and(eq(orders.id, checkouts.purchaseId), eq(orders.orderNumber, query)))),
      exists(db.select({ id: attempts.paymentId }).from(attempts).leftJoin(refunds,
        and(eq(refunds.environment, attempts.environment), eq(refunds.paymentId, attempts.paymentId)))
        .where(and(eq(attempts.checkoutId, checkouts.id), or(eq(attempts.paymentId, query), eq(refunds.providerId, query))))),
    ) : undefined,
  )).orderBy(desc(checkouts.createdAt), desc(checkouts.id)).offset(filter.offset).limit(31);
  return c.json({
    nextOffset: rows.length > 30 ? filter.offset + 30 : null,
    payments: await Promise.all(rows.slice(0, 30).map(async row => ({
      ...await purchaseStatus(row), orderId: row.orderId, environment: row.environment, receipt: row.receipt, issue: row.issue,
      createdAt: row.createdAt, failures: row.failures, nextCheckAt: row.nextCheckAt,
    }))),
  });
});

async function adminCheckout(id: string) {
  const [checkout] = await db.select().from(checkouts).where(eq(checkouts.id, CheckoutIdSchema.parse(id)));
  if (!checkout) throw new ApiError(404, 'not_found', 'Checkout not found.');
  return checkout;
}

paymentAdminRoutes.get('/:id', async c => {
  const checkout = await adminCheckout(c.req.param('id'));
  const payments = await db.select().from(attempts).where(eq(attempts.checkoutId, checkout.id)).orderBy(desc(attempts.updatedAt));
  const timeline = await Promise.all(payments.map(async payment => {
    const history = await db.select().from(refunds)
      .where(and(eq(refunds.environment, payment.environment), eq(refunds.paymentId, payment.paymentId)))
      .orderBy(desc(refunds.createdAt));
    return {
      ...payment, refunds: history,
      refundablePaise: payment.capturedAt ? Math.max(0, payment.amountPaise -
        history.filter(refund => refund.status !== 'failed').reduce((sum, refund) => sum + refund.amountPaise, 0)) : 0,
    };
  }));
  return c.json({ checkout, purchase: await purchaseStatus(checkout), attempts: timeline });
});
paymentAdminRoutes.post('/:id/recheck', async c => {
  const id = CheckoutIdSchema.parse(c.req.param('id'));
  const current = await reconcileCheckout(id);
  const payments = await db.select().from(attempts).where(eq(attempts.checkoutId, id));
  for (const payment of payments) if (payment.capturedAt) await syncProviderRefunds(current.environment, payment.paymentId);
  return c.json(await purchaseStatus(current));
});
paymentAdminRoutes.post('/:id/attempts/:paymentId/refunds', bodyLimit({ maxSize: 4096 }), async c => {
  const checkout = await adminCheckout(c.req.param('id'));
  const paymentId = RazorpayPaymentIdSchema.parse(c.req.param('paymentId'));
  const [payment] = await db.select().from(attempts).where(and(eq(attempts.checkoutId, checkout.id), eq(attempts.paymentId, paymentId)));
  if (!payment?.capturedAt) throw new ApiError(404, 'capture_not_found', 'Captured payment not found.');
  const input = PaymentRefundRequestSchema.parse(await c.req.json().catch(() => null));
  await syncProviderRefunds(checkout.environment, paymentId);
  const actor = c.get('auth');
  return c.json(await reserveRefund(checkout, paymentId, input, { id: actor.sub, email: actor.email }), 202);
});
