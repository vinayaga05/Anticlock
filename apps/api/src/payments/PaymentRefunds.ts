import { randomUUID } from 'node:crypto';
import { and, eq, ne } from 'drizzle-orm';
import { CheckoutIdSchema, type PaymentRefundRequestSchema } from '@anticlock/contracts';
import type { z } from 'zod';
import { db } from '../db/client.js';
import { auditLogs, bookings, orders } from '../db/schema.js';
import { ApiError } from '../lib/httpError.js';
import { bookingSettlements } from '../booking/bookingSettlementSchema.js';
import { syncBookingSettlement } from '../booking/BookingSettlementService.js';
import { hasOrderAttribution, reverseCancelledOrder } from '../influencer/commerce-ledger.js';
import { attempts, checkouts, refunds, type Checkout, type PaymentAttempt, type Refund } from './paymentSchema.js';
import { razorpay, type GatewayRefund } from './razorpayGateway.js';
import type { RazorpayEnvironment } from './paymentConfig.js';

type RefundRequest = z.infer<typeof PaymentRefundRequestSchema>;
const refundBalance = (rows: Refund[]) => rows.filter(row => row.status !== 'failed').reduce((sum, row) => sum + row.amountPaise, 0);

export async function reserveRefund(checkout: Checkout, paymentId: string, input: RefundRequest, actor: { id: string; email: string }) {
  return db.transaction(async tx => {
    const match = and(eq(attempts.environment, checkout.environment), eq(attempts.paymentId, paymentId));
    const [payment] = await tx.select().from(attempts).where(match).for('update');
    if (!payment?.capturedAt || payment.checkoutId !== checkout.id) {
      throw new ApiError(404, 'capture_not_found', 'Captured payment not found.');
    }
    const [existing] = await tx.select().from(refunds).where(eq(refunds.id, input.requestId));
    if (existing) {
      if (existing.paymentId !== paymentId || existing.environment !== checkout.environment ||
          existing.amountPaise !== input.amountPaise || existing.reason !== input.reason || existing.actorId !== actor.id) {
        throw new ApiError(409, 'refund_key_conflict', 'This refund reference is already used.');
      }
      return existing;
    }
    const prior = await tx.select().from(refunds).where(refundsForPayment(payment));
    const available = payment.amountPaise - refundBalance(prior);
    if (input.amountPaise > available) throw new ApiError(409, 'refund_limit', 'The refund exceeds the remaining captured amount.');
    if (checkout.kind === 'shop' && payment.disposition === 'fulfilled' &&
        input.amountPaise !== available && await hasOrderAttribution(tx, checkout.purchaseId)) {
      throw new ApiError(409, 'refund_allocation_required', 'This order needs an item allocation for a partial refund. Use a full refund or contact Finance.');
    }
    const [refund] = await tx.insert(refunds).values({
      id: input.requestId, environment: checkout.environment, paymentId, actorId: actor.id,
      amountPaise: input.amountPaise, reason: input.reason, status: 'requested',
    }).returning();
    await tx.insert(auditLogs).values({
      actorId: actor.id, actorEmail: actor.email, action: 'payment.refund.requested', entityType: 'payment_checkout',
      entityId: checkout.id, metadata: { refundId: refund!.id, paymentId, amountPaise: input.amountPaise, reason: input.reason },
    });
    return refund!;
  });
}

function refundsForPayment(payment: Pick<PaymentAttempt, 'environment' | 'paymentId'>) {
  return and(eq(refunds.environment, payment.environment), eq(refunds.paymentId, payment.paymentId));
}

export async function recordRefund(environment: RazorpayEnvironment, result: GatewayRefund, expectedId?: string) {
  if (result.currency !== 'INR') throw new ApiError(409, 'refund_currency_mismatch', 'Refund currency does not match the checkout.');
  return db.transaction(async tx => {
    const [payment] = await tx.select().from(attempts).where(and(
      eq(attempts.environment, environment), eq(attempts.paymentId, result.payment_id),
    )).for('update');
    if (!payment?.capturedAt) return;
    const [checkout] = await tx.select().from(checkouts).where(eq(checkouts.id, payment.checkoutId));
    if (!checkout) return;
    const [linked] = await tx.select().from(refunds).where(and(eq(refunds.environment, environment), eq(refunds.providerId, result.id)));
    const request = CheckoutIdSchema.safeParse(expectedId ?? result.receipt);
    const [byRequest] = !linked && request.success
      ? await tx.select().from(refunds).where(eq(refunds.id, request.data)) : [];
    const previous = linked ?? byRequest;
    if (previous && (previous.environment !== environment || previous.paymentId !== result.payment_id ||
        previous.amountPaise !== result.amount || (previous.providerId && previous.providerId !== result.id) ||
        (expectedId && previous.id !== expectedId))) {
      throw new ApiError(409, 'refund_reference_mismatch', 'Razorpay returned a different refund.');
    }
    if (previous?.status === 'processed' || (previous?.status === 'failed' && result.status !== 'processed')) return previous;
    if (previous?.status === result.status && previous.providerId === result.id) return previous;
    const now = new Date();
    const [updated] = previous
      ? await tx.update(refunds).set({ providerId: result.id, status: result.status, updatedAt: now })
        .where(eq(refunds.id, previous.id)).returning()
      : await tx.insert(refunds).values({
        id: randomUUID(), environment, paymentId: result.payment_id, providerId: result.id, amountPaise: result.amount,
        reason: 'Refund initiated in Razorpay', status: result.status,
      }).returning();

    await tx.insert(auditLogs).values({
      actorId: previous?.actorId, action: `payment.refund.${result.status}`, entityType: 'payment_checkout',
      entityId: checkout.id, metadata: { refundId: updated!.id, providerId: result.id, amountPaise: result.amount },
    });
    if (result.status !== 'processed' || payment.disposition !== 'fulfilled') return updated;
    if (checkout.kind === 'booking') {
      const [booking] = await tx.select().from(bookings).where(eq(bookings.id, checkout.purchaseId)).for('update');
      if (booking) {
        await tx.insert(bookingSettlements).values({
          bookingId: booking.id, reference: `razorpay:${environment}:${result.id}`, type: 'refund',
          amountPaise: result.amount, occurredAt: now, reason: 'Razorpay processed refund',
        }).onConflictDoNothing();
        await syncBookingSettlement(tx, booking);
      }
    } else if (checkout.kind === 'shop') {
      const [order] = await tx.select().from(orders).where(eq(orders.id, checkout.purchaseId)).for('update');
      const processed = await tx.select().from(refunds).where(and(refundsForPayment(payment), eq(refunds.status, 'processed')));
      const refunded = refundBalance(processed);
      if (order && refunded >= payment.amountPaise && order.paymentStatus !== 'refunded') {
        await reverseCancelledOrder(tx, order.id, 'Razorpay processed the full refund.', order.mobileUserId, now);
        await tx.update(orders).set({ paymentStatus: 'refunded', updatedAt: now }).where(eq(orders.id, order.id));
      } else if (order && await hasOrderAttribution(tx, order.id)) {
        // A Dashboard-initiated partial refund has no item allocation.
        await tx.update(checkouts).set({ issue: 'shop_refund_allocation_required' }).where(eq(checkouts.id, checkout.id));
      }
    }
    return updated;
  });
}

export async function syncProviderRefunds(environment: RazorpayEnvironment, paymentId: string) {
  for (let skip = 0; skip <= 200; skip += 100) {
    const { items } = await razorpay.refunds(environment, paymentId, skip);
    for (const refund of items) {
      if (refund.payment_id !== paymentId) throw new ApiError(409, 'refund_payment_mismatch', 'Refund is for a different payment.');
      await recordRefund(environment, refund);
    }
    if (items.length < 100) return;
  }
  throw new ApiError(503, 'refund_lookup_incomplete', 'Review this payment in Razorpay before refunding.');
}

export async function processRefund(refund: Refund) {
  if (refund.status === 'failed' || refund.status === 'processed') return refund;
  const result = refund.providerId
    ? await razorpay.refund(refund.environment, refund.paymentId, refund.providerId)
    : await razorpay.createRefund(refund.environment, refund.paymentId, refund.id, refund.amountPaise);
  if (result.payment_id !== refund.paymentId || result.amount !== refund.amountPaise ||
      (refund.providerId ? result.id !== refund.providerId : result.receipt !== refund.id)) {
    throw new ApiError(409, 'refund_reference_mismatch', 'Razorpay returned a different refund.');
  }
  return recordRefund(refund.environment, result, refund.id);
}
