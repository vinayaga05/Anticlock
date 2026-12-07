import { and, asc, eq } from 'drizzle-orm';
import type { BookingSettlementRequest } from '@anticlock/contracts';
import { db } from '../db/client.js';
import { auditLogs, bookings } from '../db/schema.js';
import { ApiError } from '../lib/httpError.js';
import {
  finalizeCheckoutCredits,
  reconcileReferralBooking,
  releaseCheckoutCredits,
  restoreCheckoutCredits,
} from '../referrals/ReferralService.js';
import { bookingSettlements } from './bookingSettlementSchema.js';
import { checkouts } from '../payments/paymentSchema.js';

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type BookingRow = typeof bookings.$inferSelect;
type Settlement = typeof bookingSettlements.$inferSelect;

export function bookingSettlementsEnabled() {
  return process.env.KNOCK_BOOKING_SETTLEMENTS_ENABLED === 'true';
}

export async function bookingSettlementHistory(bookingId: string, executor: Tx | typeof db = db) {
  return executor.select().from(bookingSettlements)
    .where(eq(bookingSettlements.bookingId, bookingId))
    .orderBy(asc(bookingSettlements.occurredAt), asc(bookingSettlements.createdAt));
}

function summarizeSettlements(settlements: Settlement[]) {
  const payment = settlements.find(event => event.type === 'payment');
  const refunded = settlements.reduce(
    (sum, event) => event.type === 'refund' || event.type === 'chargeback' ? sum + event.amountPaise : sum,
    0,
  );
  return {
    paidAt: payment?.occurredAt ?? null,
    netPaidPaise: (payment?.amountPaise ?? 0) - refunded,
    chargeback: settlements.some(event => event.type === 'chargeback'),
    failed: settlements.some(event => event.type === 'failure'),
  };
}

function isTerminalWithoutService(status: string) {
  return ['cancelled', 'rejected', 'no_show'].includes(status);
}

function hasActiveCreditQuote(row: BookingRow) {
  return row.creditStatus === 'applied' || (
    row.creditStatus === 'reserved' &&
    !!row.creditReservationExpiresAt && row.creditReservationExpiresAt > new Date()
  );
}

/** Called with the booking row locked, in the transaction that changes its status or payment. */
export async function syncBookingSettlement(
  tx: Tx,
  row: BookingRow,
  settlements?: Settlement[],
  enforceCreditQuote = false,
): Promise<BookingRow> {
  if (!settlements && !bookingSettlementsEnabled() && !row.creditStatus &&
      !['paid', 'refunded'].includes(row.paymentStatus)) return row;
  const facts = summarizeSettlements(settlements ?? await bookingSettlementHistory(row.id, tx));
  const terminal = isTerminalWithoutService(row.status);
  if (facts.paidAt) {
    await reconcileReferralBooking(tx, {
      bookingId: row.id,
      userId: row.mobileUserId,
      categoryId: row.categoryId,
      completedAt: row.completedAt,
      status: row.status,
      ...facts,
    });
  }

  let creditStatus = row.creditStatus;
  let paymentStatus = row.paymentStatus;
  if (facts.paidAt) paymentStatus = facts.netPaidPaise > 0 ? 'paid' : 'refunded';
  else if (facts.failed) paymentStatus = 'failed';
  if (row.creditStatus === 'reserved') {
    if (terminal || paymentStatus === 'failed' ||
        (!enforceCreditQuote && !hasActiveCreditQuote(row))) {
      await releaseCheckoutCredits(tx, row.id);
      creditStatus = 'released';
    } else if (facts.netPaidPaise > 0 || (
      row.creditPayablePaise === 0 && ['confirmed', 'completed'].includes(row.status)
    )) {
      const applied = await finalizeCheckoutCredits(tx, row.id);
      if (applied !== row.creditDiscountPaise) {
        throw new ApiError(409, 'credit_quote_changed', 'The credits reservation changed. Check the booking before settling payment.');
      }
      creditStatus = 'applied';
      paymentStatus = 'paid';
    }
  } else if (row.creditStatus === 'applied' && (terminal || (facts.paidAt && facts.netPaidPaise === 0))) {
    await restoreCheckoutCredits(tx, row.id);
    creditStatus = 'restored';
    if (!facts.paidAt) paymentStatus = 'refunded';
  }
  if (creditStatus === row.creditStatus && paymentStatus === row.paymentStatus) return row;

  const [updated] = await tx.update(bookings).set({
    creditStatus,
    paymentStatus,
    updatedAt: new Date(),
  }).where(eq(bookings.id, row.id)).returning();
  return updated!;
}

export async function recordBookingSettlement(
  bookingId: string,
  request: BookingSettlementRequest,
  actor: { id: string; email: string },
) {
  return db.transaction(async tx => {
    const [booking] = await tx.select().from(bookings).where(eq(bookings.id, bookingId)).for('update');
    if (!booking) throw new ApiError(404, 'not_found', 'Booking not found.');
    const [gateway] = await tx.select({ id: checkouts.id }).from(checkouts).where(eq(checkouts.purchaseId, booking.id));
    if (gateway) throw new ApiError(409, 'gateway_managed', 'Use Payments to reconcile Razorpay bookings.');
    const occurredAt = new Date(request.occurredAt);
    const matches = (existing: Settlement) =>
      existing.bookingId === bookingId &&
      existing.amountPaise === request.amountPaise &&
      existing.occurredAt.getTime() === occurredAt.getTime() &&
      existing.reason === request.reason;
    const byReference = () => tx.select().from(bookingSettlements).where(and(
      eq(bookingSettlements.type, request.type),
      eq(bookingSettlements.reference, request.reference),
    ));

    const [existing] = await byReference();
    const history = await bookingSettlementHistory(bookingId, tx);
    if (existing) {
      if (!matches(existing)) throw new ApiError(409, 'settlement_reference_in_use', 'This settlement reference is already in use.');
      return { booking, settlements: history, replayed: true };
    }
    if (!bookingSettlementsEnabled() && !history.length && !booking.creditStatus) {
      throw new ApiError(403, 'settlements_unavailable', 'Booking settlements are disabled.');
    }
    if (occurredAt < booking.createdAt || occurredAt.getTime() > Date.now()) {
      throw new ApiError(400, 'invalid_settlement_time', 'Enter the actual payment or refund time after the booking was created.');
    }
    const prior = summarizeSettlements(history);
    let enforceCreditQuote = false;
    if (request.type === 'payment') {
      if (prior.paidAt || isTerminalWithoutService(booking.status)) {
        throw new ApiError(409, 'payment_not_allowed', 'This booking cannot accept another payment.');
      }
      const creditQuoteActive = hasActiveCreditQuote(booking);
      enforceCreditQuote = creditQuoteActive;
      const grossPaise = booking.amount === null ? null : booking.amount * 100;
      const due = creditQuoteActive ? booking.creditPayablePaise : grossPaise;
      if (creditQuoteActive && booking.creditStatus === 'reserved' &&
          booking.creditReservationExpiresAt && occurredAt >= booking.creditReservationExpiresAt) {
        throw new ApiError(409, 'credit_quote_expired', 'The credits reservation had expired when this payment was made.');
      }
      if (due === 0 || (creditQuoteActive && request.amountPaise !== due) ||
          (!creditQuoteActive && booking.creditDiscountPaise !== null && due !== request.amountPaise)) {
        throw new ApiError(409, 'payment_amount_mismatch', 'The verified payment does not match the booking amount due.');
      }
    } else if (request.type === 'failure') {
      if (prior.paidAt || booking.creditStatus === 'applied') {
        throw new ApiError(409, 'payment_already_settled', 'Record a refund or chargeback for a settled payment.');
      }
    } else if (!prior.paidAt || occurredAt < prior.paidAt || prior.netPaidPaise < request.amountPaise) {
      throw new ApiError(409, 'invalid_refund', 'The reversal exceeds the settled amount or precedes payment.');
    }

    const [event] = await tx.insert(bookingSettlements).values({
      ...request, bookingId, occurredAt, actorId: actor.id,
    }).onConflictDoNothing().returning();
    if (!event) {
      const [duplicate] = await byReference();
      if (duplicate && matches(duplicate)) return { booking, settlements: history, replayed: true };
      throw new ApiError(409, 'settlement_reference_in_use', 'This settlement reference is already in use.');
    }
    const updated = await syncBookingSettlement(tx, booking, [...history, event], enforceCreditQuote);
    await tx.insert(auditLogs).values({
      actorId: actor.id,
      actorEmail: actor.email,
      action: `booking.settlement.${event.type}`,
      entityType: 'booking',
      entityId: bookingId,
      metadata: {
        reference: event.reference,
        amountPaise: event.amountPaise,
        occurredAt: event.occurredAt.toISOString(),
        reason: event.reason,
      },
    });
    return { booking: updated, settlements: [...history, event], replayed: false };
  });
}
