import { and, asc, eq, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { checkoutForOrder, deliverPaymentReceipt, reconcileCheckout, recordPayment } from './PaymentService.js';
import { processRefund, recordRefund, syncProviderRefunds } from './PaymentRefunds.js';
import { attempts, checkouts, inbox, receiptOutbox, refunds } from './paymentSchema.js';
import { razorpay } from './razorpayGateway.js';
import { credentials, webhookSecret } from './paymentConfig.js';

type Job = { failures: number; nextCheckAt: Date };
const delay = (ms: number) => new Date(Date.now() + ms);
const lease = () => delay(600_000);

function retry(job: Job, type: string) {
  const failures = job.failures + 1;
  // Structured operational signal without payment credentials or payloads.
  console.warn(JSON.stringify({ metric: 'razorpay_processing_failure', job: type, failures }));
  return { failures, nextCheckAt: delay(Math.min(6 * 60 * 60_000, 15_000 * 2 ** Math.min(failures, 11))) };
}

export async function processPaymentWork() {
  const environments = (['test', 'live'] as const).filter(mode => credentials(mode));
  if (!environments.length) return;
  const now = new Date();
  const jobs = await db.transaction(async tx => {
    const events = await tx.select().from(inbox).where(and(
      inArray(inbox.environment, environments), isNull(inbox.processedAt), lte(inbox.nextCheckAt, now),
    )).orderBy(asc(inbox.nextCheckAt)).limit(4).for('update', { skipLocked: true });
    for (const event of events) await tx.update(inbox).set({ nextCheckAt: lease() })
      .where(and(eq(inbox.environment, event.environment), eq(inbox.eventId, event.eventId)));
    const payments = await tx.select().from(checkouts).where(and(
      inArray(checkouts.environment, environments), lte(checkouts.nextCheckAt, now),
      sql`${checkouts.status} <> 'free'`,
    )).orderBy(asc(checkouts.nextCheckAt)).limit(4).for('update', { skipLocked: true });
    if (payments.length) await tx.update(checkouts).set({ nextCheckAt: lease() }).where(inArray(checkouts.id, payments.map(row => row.id)));
    const refundJobs = await tx.select().from(refunds).where(and(
      inArray(refunds.environment, environments), inArray(refunds.status, ['requested', 'pending']),
      lte(refunds.nextCheckAt, now),
    )).orderBy(asc(refunds.nextCheckAt)).limit(4).for('update', { skipLocked: true });
    if (refundJobs.length) await tx.update(refunds).set({ nextCheckAt: lease() }).where(inArray(refunds.id, refundJobs.map(row => row.id)));
    const receipts = await tx.select().from(receiptOutbox)
      .where(and(isNull(receiptOutbox.sentAt), lte(receiptOutbox.nextCheckAt, now)))
      .orderBy(asc(receiptOutbox.nextCheckAt)).limit(4).for('update', { skipLocked: true });
    if (receipts.length) await tx.update(receiptOutbox).set({ nextCheckAt: lease() })
      .where(inArray(receiptOutbox.checkoutId, receipts.map(row => row.checkoutId)));
    return { events, payments, refundJobs, receipts };
  });

  // Limit concurrent gateway and database calls while independent jobs progress.
  const run = [
    ...jobs.events.map(event => async () => {
      const key = and(eq(inbox.environment, event.environment), eq(inbox.eventId, event.eventId));
      try {
        const payment = event.paymentId ? await razorpay.payment(event.environment, event.paymentId) : undefined;
        const orderId = payment?.order_id ?? event.orderId;
        const checkout = orderId ? await checkoutForOrder(event.environment, orderId) : undefined;
        if (checkout) {
          if (payment) await recordPayment(checkout, payment);
          else await reconcileCheckout(checkout.id);
          if (event.refundId && event.paymentId) {
            const refund = await razorpay.refund(event.environment, event.paymentId, event.refundId);
            if (refund.id !== event.refundId || refund.payment_id !== event.paymentId) throw new Error('Refund identity mismatch');
            await recordRefund(event.environment, refund);
          }
        }
        await db.update(inbox).set({ processedAt: new Date() }).where(key);
      } catch {
        await db.update(inbox).set(retry(event, 'webhook')).where(key);
      }
    }),
    ...jobs.payments.map(payment => async () => {
      const key = eq(checkouts.id, payment.id);
      try {
        const current = await reconcileCheckout(payment.id);
        if (current.captureId && current.status === 'captured') {
          const captures = await db.select({ id: attempts.paymentId }).from(attempts)
            .where(and(eq(attempts.checkoutId, current.id), isNotNull(attempts.capturedAt))).limit(20);
          for (const capture of captures) await syncProviderRefunds(current.environment, capture.id);
        }
        const age = Date.now() - current.createdAt.getTime();
        const minutes = age < 3_600_000 ? 1 : age < 86_400_000 ? 15 : 360;
        const interval = current.status === 'expired' ? minutes : current.status === 'captured' ? 360 : 1;
        await db.update(checkouts).set({ failures: 0, nextCheckAt: delay(interval * 60_000) }).where(key);
      } catch {
        await db.update(checkouts).set(retry(payment, 'checkout')).where(key);
      }
    }),
    ...jobs.refundJobs.map(refund => async () => {
      const key = eq(refunds.id, refund.id);
      try {
        await processRefund(refund);
        await db.update(refunds).set({ failures: 0, nextCheckAt: delay(5 * 60_000) }).where(key);
      } catch {
        await db.update(refunds).set(retry(refund, 'refund')).where(key);
      }
    }),
    ...jobs.receipts.map(receipt => async () => {
      const key = eq(receiptOutbox.checkoutId, receipt.checkoutId);
      try {
        await deliverPaymentReceipt(receipt.checkoutId);
        await db.update(receiptOutbox).set({ sentAt: new Date() }).where(key);
      } catch {
        await db.update(receiptOutbox).set(retry(receipt, 'receipt')).where(key);
      }
    }),
  ];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let job = run.shift(); job; job = run.shift()) await job();
  }));
}

export function startPaymentWorker() {
  if (!(['test', 'live'] as const).some(mode => credentials(mode) || webhookSecret(mode))) return;
  let running = false;
  let metricAt = 0;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await processPaymentWork();
      if (Date.now() >= metricAt) {
        metricAt = Date.now() + 300_000;
        const [health] = await db.execute(sql`
          SELECT
            (SELECT count(*)::int FROM razorpay_checkouts WHERE status IN ('creating','pending')) AS pending,
            (SELECT count(*)::int FROM razorpay_checkouts WHERE fulfillment = 'refund_review' OR issue IS NOT NULL) AS review,
            (SELECT count(*)::int FROM razorpay_attempts a JOIN razorpay_checkouts c ON c.id = a.checkout_id
              WHERE a.captured_at > c.expires_at AND a.captured_at > now() - interval '1 day') AS late_captures_24h,
            (SELECT count(*)::int FROM razorpay_inbox WHERE processed_at IS NULL AND next_check_at < now()) AS webhook_backlog,
            (SELECT count(*)::int FROM razorpay_refunds WHERE status = 'failed') AS failed_refunds
        `);
        console.info(JSON.stringify({ metric: 'razorpay_health', ...health }));
      }
    }
    catch { console.error(JSON.stringify({ metric: 'razorpay_worker_failure' })); }
    finally { running = false; }
  };
  void tick();
  setInterval(() => void tick(), 10_000).unref();
}
