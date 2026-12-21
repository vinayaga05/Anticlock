import { createHash } from 'node:crypto';
import { CheckoutIdSchema, type AnalyticsAttribution, type AnalyticsInstallation } from '@anticlock/contracts';
import { eq, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { orders } from '../db/schema.js';
import { checkouts, refunds, type Checkout } from '../payments/paymentSchema.js';
import { configuredStreams, dispatchMeasurement, purchaseParameters, refundParameters, type MeasurementEvent } from './measurementProtocol.js';

type SourceKind = 'checkout' | 'business_application';
type DispatchJob = {
  eventName: MeasurementEvent['name'];
  eventId: string;
  sourceKind: SourceKind;
  sourceId: string;
  occurredAt: string;
  leaseUntil: string;
  failures: number;
};
const MAX_EVENT_AGE_MS = 71 * 60 * 60_000;

function installationKey(customerId: string, installation: AnalyticsInstallation) {
  return createHash('sha256').update(JSON.stringify([
    customerId, installation.firebaseAppId, installation.appInstanceId,
  ])).digest('hex');
}

export async function rememberAttribution(
  customerId: string,
  sourceKind: SourceKind,
  sourceId: string,
  attribution: AnalyticsAttribution | undefined,
  { environment, requestStartedAt = new Date() }: { environment?: Checkout['environment']; requestStartedAt?: Date } = {},
) {
  if (!attribution || !configuredStreams().some(stream =>
    stream.appId === attribution.firebaseAppId && (!environment || stream.environment === environment),
  )) return;
  const key = installationKey(customerId, attribution);
  try {
    await db.transaction(async tx => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
      await tx.execute(sql`
        INSERT INTO firebase_analytics_attribution
          (source_kind, source_id, customer_id, firebase_app_id, app_instance_id, session_id)
        SELECT ${sourceKind}, ${sourceId}::uuid, ${customerId}::uuid, ${attribution.firebaseAppId},
          ${attribution.appInstanceId}, ${attribution.sessionId ?? null}::bigint
        WHERE NOT EXISTS (
          SELECT 1 FROM firebase_analytics_revocations
          WHERE installation_key = ${key} AND revoked_at >= ${requestStartedAt.toISOString()}::timestamptz
        )
        ON CONFLICT DO NOTHING
      `);
    });
  } catch {
    console.warn(JSON.stringify({ metric: 'firebase_analytics_attribution_failed', source: sourceKind }));
  }
}

export async function revokeAnalyticsAttribution(customerId: string, installation: AnalyticsInstallation) {
  const key = installationKey(customerId, installation);
  await db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
    // The outbox holds source references. A short-lived marker also blocks older requests still saving attribution.
    await tx.execute(sql`
      INSERT INTO firebase_analytics_revocations (installation_key, revoked_at) VALUES (${key}, clock_timestamp())
      ON CONFLICT (installation_key) DO UPDATE SET revoked_at = excluded.revoked_at
    `);
    await tx.execute(sql`
      DELETE FROM firebase_analytics_attribution
      WHERE customer_id = ${customerId} AND firebase_app_id = ${installation.firebaseAppId}
        AND app_instance_id = ${installation.appInstanceId}
    `);
  });
}

async function enqueuePaidEvents(cutoff: string, mode: 'collect' | 'validate') {
  // Every source here is an already committed domain transition. No Firebase database or network
  // work is executed as part of payment finalization, review, or webhook acknowledgement.
  await db.execute(sql`
    INSERT INTO firebase_analytics_outbox (event_name, event_id, source_kind, source_id, occurred_at)
    SELECT 'purchase', c.id, 'checkout', c.id, p.captured_at
    FROM razorpay_attempts p
    JOIN razorpay_checkouts c ON c.id = p.checkout_id AND c.capture_id = p.payment_id AND c.environment = p.environment
    JOIN firebase_analytics_attribution a ON a.source_kind = 'checkout' AND a.source_id = c.id
      AND a.customer_id = c.customer_id AND a.created_at <= p.captured_at
    WHERE p.disposition = 'fulfilled' AND p.captured_at >= ${cutoff}::timestamptz
      AND c.kind IN ('booking', 'shop') AND c.status = 'captured' AND c.fulfillment = 'fulfilled' AND c.amount_paise > 0
      AND NOT EXISTS (SELECT 1 FROM firebase_analytics_outbox e WHERE e.event_name = 'purchase' AND e.event_id = c.id)
    ON CONFLICT DO NOTHING
  `);
  await db.execute(sql`
    INSERT INTO firebase_analytics_outbox (event_name, event_id, source_kind, source_id, occurred_at)
    SELECT 'refund', r.id, 'checkout', c.id, r.updated_at
    FROM razorpay_refunds r
    JOIN razorpay_attempts p ON p.environment = r.environment AND p.payment_id = r.payment_id
    JOIN razorpay_checkouts c ON c.id = p.checkout_id AND c.capture_id = p.payment_id
    JOIN firebase_analytics_attribution a ON a.source_kind = 'checkout' AND a.source_id = c.id
    JOIN firebase_analytics_outbox purchase ON purchase.event_name = 'purchase' AND purchase.event_id = c.id
      AND purchase.status = ${mode === 'collect' ? 'accepted' : 'validated'}
    WHERE r.status = 'processed' AND r.updated_at >= ${cutoff}::timestamptz AND p.disposition = 'fulfilled'
      AND NOT EXISTS (SELECT 1 FROM firebase_analytics_outbox e WHERE e.event_name = 'refund' AND e.event_id = r.id)
    ON CONFLICT DO NOTHING
  `);
}

async function enqueueReferralAndApprovalEvents(cutoff: string) {
  await db.execute(sql`
    INSERT INTO firebase_analytics_outbox (event_name, event_id, source_kind, source_id, occurred_at)
    SELECT 'referral_qualified', claim.id, 'checkout', c.id, r.created_at
    FROM knock_referral_audit r
    JOIN knock_referral_claims claim ON claim.id = r.claim_id
    JOIN razorpay_checkouts c ON c.kind = 'booking' AND c.purchase_id = claim.booking_id
      AND c.customer_id = claim.new_user_id AND c.status = 'captured' AND c.fulfillment = 'fulfilled'
    JOIN firebase_analytics_attribution a ON a.source_kind = 'checkout' AND a.source_id = c.id
      AND a.customer_id = c.customer_id AND a.created_at <= r.created_at
    WHERE r.type = 'reward_issued' AND r.created_at >= ${cutoff}::timestamptz
      AND NOT EXISTS (SELECT 1 FROM firebase_analytics_outbox e WHERE e.event_name = 'referral_qualified' AND e.event_id = claim.id)
    ON CONFLICT DO NOTHING
  `);
  await db.execute(sql`
    INSERT INTO firebase_analytics_outbox (event_name, event_id, source_kind, source_id, occurred_at)
    SELECT 'business_approved', reviewed.id, 'business_application', a.source_id, reviewed.created_at
    FROM audit_logs reviewed
    JOIN firebase_analytics_attribution a ON a.source_kind = 'business_application'
      AND a.source_id::text = reviewed.entity_id AND a.created_at <= reviewed.created_at
    WHERE reviewed.action = 'provider_application.approve' AND reviewed.entity_type = 'provider_application'
      AND reviewed.created_at >= ${cutoff}::timestamptz
      AND NOT EXISTS (SELECT 1 FROM firebase_analytics_outbox e WHERE e.event_name = 'business_approved' AND e.event_id = reviewed.id)
    ON CONFLICT DO NOTHING
  `);
}

async function claimJobs() {
  // Lease acquired and committed before starting HTTP. Another worker can recover an abandoned lease.
  return db.execute<DispatchJob>(sql`
    WITH due AS (
      SELECT event_name, event_id FROM firebase_analytics_outbox
      WHERE status = 'pending' AND next_check_at <= now()
      ORDER BY next_check_at, occurred_at, event_id LIMIT 12 FOR UPDATE SKIP LOCKED
    )
    UPDATE firebase_analytics_outbox e SET next_check_at = now() + interval '2 minutes'
    FROM due WHERE e.event_name = due.event_name AND e.event_id = due.event_id
    RETURNING e.event_name AS "eventName", e.event_id AS "eventId", e.source_kind AS "sourceKind",
      e.source_id AS "sourceId", e.occurred_at AS "occurredAt", e.next_check_at AS "leaseUntil", e.failures
  `);
}

async function makeEvent(job: DispatchJob, checkout?: Checkout): Promise<MeasurementEvent | undefined> {
  if (job.eventName === 'referral_qualified' || job.eventName === 'business_approved') {
    return { name: job.eventName, params: {} };
  }
  if (!checkout || checkout.kind === 'business_publication') return;
  const shop = checkout.kind === 'shop';
  const subtotalPaise = checkout.subtotalPaise - checkout.discountPaise;
  let items = [{ id: 'in_person_booking', pricePaise: subtotalPaise, quantity: 1 }];
  if (shop) {
    const [order] = await db.select({ items: orders.items }).from(orders).where(eq(orders.id, checkout.purchaseId));
    items = [];
    if (!order?.items?.length || order.items.length > 50) return;
    for (const item of order.items) {
      const id = CheckoutIdSchema.safeParse(item.productId);
      const { price, quantity } = item;
      if (!id.success || typeof price !== 'number' || !Number.isSafeInteger(price) || price < 0 ||
        typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity < 1) return;
      items.push({ id: id.data, pricePaise: price, quantity });
    }
    if (items.reduce((sum, item) => sum + item.pricePaise * item.quantity, 0) !== subtotalPaise) return;
  }
  const commerce = {
    transactionId: checkout.id, type: shop ? 'shop' as const : 'paid_booking' as const,
    items, shippingPaise: checkout.feesPaise, taxPaise: checkout.taxPaise,
  };
  if (job.eventName === 'purchase') return { name: 'purchase', params: purchaseParameters(commerce) };
  const [refund] = await db.select({ amountPaise: refunds.amountPaise }).from(refunds).where(eq(refunds.id, job.eventId));
  if (refund) return { name: 'refund', params: refundParameters(commerce, refund.amountPaise, checkout.amountPaise) };
}

type Disposition = Awaited<ReturnType<typeof dispatchMeasurement>>;
async function deliver(job: DispatchJob, streams: ReturnType<typeof configuredStreams>): Promise<Disposition> {
  const occurredAt = new Date(job.occurredAt);
  if (Date.now() - occurredAt.getTime() >= MAX_EVENT_AGE_MS) return 'discarded';
  const [checkout] = job.sourceKind === 'checkout'
    ? await db.select().from(checkouts).where(eq(checkouts.id, job.sourceId)) : [];
  if (job.sourceKind === 'checkout' && !checkout) return 'discarded';
  const event = await makeEvent(job, checkout);
  if (!event) return 'discarded';
  // Read consent after preparing the payload, immediately before attempting delivery.
  const [attribution] = await db.execute<AnalyticsAttribution>(sql`
    SELECT firebase_app_id AS "firebaseAppId", app_instance_id AS "appInstanceId", session_id::float8 AS "sessionId"
    FROM firebase_analytics_attribution
    WHERE source_kind = ${job.sourceKind} AND source_id = ${job.sourceId} AND created_at <= ${job.occurredAt}::timestamptz
  `);
  if (!attribution) return 'discarded';
  const stream = streams.find(stream => stream.appId === attribution.firebaseAppId &&
    (!checkout || stream.environment === checkout.environment));
  return stream ? dispatchMeasurement(stream, attribution, event, occurredAt) : 'retry';
}

export async function processAnalyticsWork() {
  const streams = configuredStreams();
  if (!streams.length) return;
  const cutoff = new Date(Date.now() - MAX_EVENT_AGE_MS).toISOString();
  await enqueuePaidEvents(cutoff, streams[0]!.mode);
  await enqueueReferralAndApprovalEvents(cutoff);
  const jobs = await claimJobs();
  await Promise.all(jobs.map(async job => {
    const result = await deliver(job, streams).catch(() => 'retry' as const);
    const failures = result === 'retry' ? job.failures + 1 : job.failures;
    const status = result === 'retry' ? failures >= 8 ? 'discarded' : 'pending' : result;
    const next = new Date(Date.now() + Math.min(3_600_000, 30_000 * (2 ** failures))).toISOString();
    await db.execute(sql`
      UPDATE firebase_analytics_outbox SET status = ${status}, failures = ${failures}, next_check_at = ${next}::timestamptz
      WHERE event_name = ${job.eventName} AND event_id = ${job.eventId} AND status = 'pending'
        AND next_check_at = ${job.leaseUntil}::timestamptz
    `);
    if (status === 'discarded') {
      console.warn(JSON.stringify({ metric: 'firebase_analytics_event_discarded', event: job.eventName, failures }));
    }
  }));
}

export function startAnalyticsWorker() {
  let running = false;
  let pruneAfter = 0;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await processAnalyticsWork();
      if (Date.now() >= pruneAfter) {
        await db.execute(sql`DELETE FROM firebase_analytics_attribution WHERE created_at < now() - interval '365 days'`);
        await db.execute(sql`DELETE FROM firebase_analytics_revocations WHERE revoked_at < now() - interval '1 day'`);
        pruneAfter = Date.now() + 86_400_000;
      }
    } catch {
      console.warn(JSON.stringify({ metric: 'firebase_analytics_worker_failed' }));
    } finally {
      running = false;
    }
  };
  void tick();
  setInterval(() => void tick(), 15_000).unref();
}
