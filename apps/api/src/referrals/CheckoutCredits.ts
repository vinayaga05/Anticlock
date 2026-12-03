import { and, asc, desc, eq, gt, isNull, lte, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import {
  referralClaims, referralCreditAllocations, referralCreditLedger, referralCreditLots,
  referralCreditReservations,
} from '../db/referralSchema.js';
import { ApiError } from '../lib/httpError.js';
import type { ReferralDb, ReferralTransaction } from './referralPolicy.js';

type CreditLot = typeof referralCreditLots.$inferSelect;
type Reservation = typeof referralCreditReservations.$inferSelect;
type CheckoutPrice = { userId: string; categoryId: string | null; amountPaise: number };
export type CheckoutCreditHold = { discountPaise: number; payablePaise: number; expiresAt: Date };
const holdMinutes = 24 * 60;

export async function lockCreditWallets(tx: ReferralTransaction, userIds: (string | null)[]) {
  const unique = [...new Set(userIds.filter((id): id is string => Boolean(id)))].sort();
  for (const id of unique) {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${'knock-credit-wallet:' + id}, 0))`);
  }
}

async function walletLots(dao: ReferralDb, userId: string, now: Date) {
  return dao.select({ lot: referralCreditLots, terms: referralClaims.terms })
    .from(referralCreditLots)
    .innerJoin(referralClaims, eq(referralClaims.id, referralCreditLots.claimId))
    .where(and(eq(referralCreditLots.userId, userId), gt(referralCreditLots.expiresAt, now),
      isNull(referralCreditLots.revokedAt), gt(referralCreditLots.remainingPaise, 0)))
    .orderBy(asc(referralCreditLots.expiresAt), asc(referralCreditLots.id));
}

function checkoutLots(lots: Awaited<ReturnType<typeof walletLots>>, categoryId: string | null) {
  if (!categoryId) return [];
  return lots.filter(({ terms }) => terms.eligibleCategoryIds.includes(categoryId)).map(({ lot }) => lot);
}

export async function previewCheckoutCredits({ userId, categoryId, amountPaise, bookingId }:
  CheckoutPrice & { bookingId?: string }) {
  const now = new Date();
  const lots = await walletLots(db, userId, now);
  const availablePaise = lots.reduce((total, { lot }) => total + lot.remainingPaise, 0);
  const applicable = checkoutLots(lots, categoryId).reduce((total, lot) => total + lot.remainingPaise, 0);
  if (bookingId) {
    const hold = await readReservation(db, bookingId);
    if (hold?.userId === userId && (hold.status === 'spent' || (hold.status === 'reserved' && hold.expiresAt > now))) {
      return { eligible: true, reason: null, availablePaise, discountPaise: hold.amountPaise,
        payablePaise: hold.bookingAmountPaise - hold.amountPaise, expiresAt: hold.status === 'reserved' ? hold.expiresAt : null };
    }
  }

  const discountPaise = Math.max(0, Math.min(applicable, amountPaise));
  const reason = amountPaise <= 0 ? 'This booking has no payment due.'
    : !categoryId || (availablePaise > 0 && !discountPaise) ? 'Your Knock Credits can’t be used for this service.'
    : !discountPaise ? 'You don’t have available Knock Credits.' : null;
  return { eligible: !reason, reason, availablePaise, discountPaise, payablePaise: amountPaise - discountPaise, expiresAt: null };
}

async function readReservation(dao: ReferralDb, bookingId: string) {
  const [record] = await dao.select().from(referralCreditReservations)
    .where(eq(referralCreditReservations.bookingId, bookingId));
  return record;
}

async function lockReservation(tx: ReferralTransaction, bookingId: string) {
  const first = await readReservation(tx, bookingId);
  if (!first) return undefined;
  await lockCreditWallets(tx, [first.userId]);
  const [record] = await tx.select().from(referralCreditReservations)
    .where(eq(referralCreditReservations.bookingId, bookingId)).for('update');
  return record;
}

function checkoutHold(reservation: Reservation): CheckoutCreditHold {
  return { discountPaise: reservation.amountPaise, payablePaise: reservation.bookingAmountPaise - reservation.amountPaise,
    expiresAt: reservation.expiresAt };
}

export async function reserveCheckoutCredits(tx: ReferralTransaction, { userId, categoryId, amountPaise, bookingId }:
  CheckoutPrice & { bookingId: string }): Promise<CheckoutCreditHold> {
  await lockCreditWallets(tx, [userId]);
  const now = new Date();
  const existing = await readReservation(tx, bookingId);
  if (existing) {
    if (existing.userId !== userId || existing.bookingAmountPaise !== amountPaise) {
      throw new ApiError(409, 'credit_quote_changed', 'The booking price changed. Refresh checkout and try again.');
    }
    if (existing.status === 'released' || (existing.status === 'reserved' && existing.expiresAt <= now)) {
      throw new ApiError(409, 'checkout_credits_expired', 'Your credit reservation expired. Start a new checkout to use credits.');
    }
    return checkoutHold(existing);
  }

  const lots = checkoutLots(await walletLots(tx, userId, now), categoryId);
  const allocations: (typeof referralCreditAllocations.$inferInsert)[] = [];
  let outstanding = amountPaise;
  let expiresAt = new Date(now.getTime() + holdMinutes * 60_000);
  for (const lot of lots) {
    if (outstanding <= 0) break;
    const applied = Math.min(lot.remainingPaise, outstanding);
    allocations.push({ reservationBookingId: bookingId, lotId: lot.id, amountPaise: applied });
    await tx.update(referralCreditLots).set({ remainingPaise: lot.remainingPaise - applied })
      .where(eq(referralCreditLots.id, lot.id));
    outstanding -= applied;
    if (lot.expiresAt < expiresAt) expiresAt = lot.expiresAt;
  }
  const amount = amountPaise - outstanding;
  if (!amount) throw new ApiError(409, 'credits_unavailable', 'Knock Credits are unavailable for this booking. Refresh checkout.');
  const [reserve] = await tx.insert(referralCreditReservations).values({
    bookingId, userId, amountPaise: amount, bookingAmountPaise: amountPaise, status: 'reserved', expiresAt,
  }).returning();
  await tx.insert(referralCreditAllocations).values(allocations);
  return checkoutHold(reserve);
}

async function reservationAllocations(tx: ReferralTransaction, bookingId: string) {
  return tx.select({ allocation: referralCreditAllocations, lot: referralCreditLots })
    .from(referralCreditAllocations)
    .innerJoin(referralCreditLots, eq(referralCreditLots.id, referralCreditAllocations.lotId))
    .where(eq(referralCreditAllocations.reservationBookingId, bookingId))
    .orderBy(asc(referralCreditLots.expiresAt), asc(referralCreditLots.id));
}

export async function finalizeCheckoutCredits(tx: ReferralTransaction, bookingId: string) {
  const reservation = await lockReservation(tx, bookingId);
  if (!reservation) return 0;
  if (reservation.status === 'spent') return reservation.amountPaise;
  const now = new Date();
  if (reservation.status === 'released' || reservation.expiresAt <= now) {
    throw new ApiError(409, 'checkout_credits_expired', 'Your credit reservation expired. Start a new checkout to use credits.');
  }
  const rows = await reservationAllocations(tx, bookingId);
  await tx.insert(referralCreditLedger).values(rows.map(({ lot, allocation }) => ({
    lotId: lot.id, bookingId, eventKey: `redeem:${bookingId}:${lot.id}`, kind: 'redemption' as const,
    amountPaise: -allocation.amountPaise,
    reason: lot.revokedAt ? 'Previously reserved credits were honored at settlement.' : null,
    createdAt: now,
  })));
  await tx.update(referralCreditReservations).set({ status: 'spent', updatedAt: now })
    .where(eq(referralCreditReservations.bookingId, bookingId));
  return reservation.amountPaise;
}

async function returnOrCloseAllocation(
  tx: ReferralTransaction, lot: CreditLot, bookingId: string, amount: number, now: Date,
  action: 'release' | 'restore', total: number,
) {
  const closing = lot.revokedAt ? 'adjustment' : lot.expiresAt <= now ? 'expiration' : null;
  if (!closing) {
    await tx.update(referralCreditLots).set({ remainingPaise: lot.remainingPaise + amount })
      .where(eq(referralCreditLots.id, lot.id));
  }
  if (action === 'restore' || closing) {
    // A refund remains visible even when the credit immediately expires or is revoked.
    const events: (typeof referralCreditLedger.$inferInsert)[] = [];
    const key = `${action}:${bookingId}:${lot.id}:${total}`;
    if (action === 'restore') events.push({
      lotId: lot.id, bookingId, eventKey: key, kind: 'restoration', amountPaise: amount, createdAt: now,
    });
    if (closing) events.push({
      lotId: lot.id, bookingId, eventKey: key + ':closed', kind: closing, amountPaise: -amount, createdAt: now,
      reason: lot.revokedAt ? 'The original reward was adjusted.' : 'The original credit has expired.',
    });
    await tx.insert(referralCreditLedger).values(events);
  }
}

export async function releaseCheckoutCredits(tx: ReferralTransaction, bookingId: string) {
  const reservation = await lockReservation(tx, bookingId);
  if (reservation?.status !== 'reserved') return;
  const now = new Date();
  for (const { lot, allocation } of await reservationAllocations(tx, bookingId)) {
    await returnOrCloseAllocation(tx, lot, bookingId, allocation.amountPaise, now, 'release', allocation.amountPaise);
  }
  await tx.update(referralCreditReservations).set({ status: 'released', updatedAt: now })
    .where(eq(referralCreditReservations.bookingId, bookingId));
}

/** Reconciles the total refunded credit, so repeated callbacks don't refund twice. */
export async function restoreCheckoutCredits(tx: ReferralTransaction, bookingId: string, amountPaise?: number) {
  const reservation = await lockReservation(tx, bookingId);
  if (reservation?.status !== 'spent') return 0;
  if (amountPaise !== undefined && (!Number.isInteger(amountPaise) || amountPaise < 0 || amountPaise > reservation.amountPaise)) {
    throw new ApiError(409, 'invalid_credit_refund', 'The credit refund exceeds the credit applied to this booking.');
  }
  const now = new Date();
  let total = amountPaise ?? reservation.amountPaise;
  let restored = 0;
  for (const { lot, allocation } of await reservationAllocations(tx, bookingId)) {
    const target = Math.min(total, allocation.amountPaise);
    const increment = target - allocation.restoredPaise;
    total -= target;
    if (increment <= 0) continue;
    await returnOrCloseAllocation(tx, lot, bookingId, increment, now, 'restore', target);
    await tx.update(referralCreditAllocations).set({ restoredPaise: target })
      .where(and(eq(referralCreditAllocations.reservationBookingId, bookingId), eq(referralCreditAllocations.lotId, lot.id)));
    restored += increment;
  }
  return restored;
}

export async function revokeClaimCredits(tx: ReferralTransaction, claimId: string, reason: string, now: Date) {
  const lots = await tx.select().from(referralCreditLots).where(eq(referralCreditLots.claimId, claimId));
  for (const lot of lots) {
    if (lot.revokedAt) continue;
    await tx.update(referralCreditLots).set({ remainingPaise: 0, revokedAt: now })
      .where(eq(referralCreditLots.id, lot.id));
    await tx.insert(referralCreditLedger).values({
      lotId: lot.id, eventKey: 'revoke:' + lot.id, kind: 'adjustment', amountPaise: -lot.remainingPaise,
      reason: reason + ' Previously spent or reserved credits are honored.', createdAt: now,
    });
  }
}

export async function currentCreditBalance(dao: ReferralDb, userId: string, now: Date) {
  const lots = await walletLots(dao, userId, now);
  return lots.reduce((total, { lot }) => total + lot.remainingPaise, 0);
}

export async function creditHistory(dao: ReferralDb, userId: string, now: Date) {
  const rows = await dao.select({
    ledger: referralCreditLedger,
    lot: referralCreditLots,
    hasHold: sql<boolean>`exists (
      select 1 from ${referralCreditAllocations}
      join ${referralCreditReservations}
        on ${referralCreditReservations.bookingId} = ${referralCreditAllocations.reservationBookingId}
      where ${referralCreditAllocations.lotId} = ${referralCreditLots.id}
        and ${referralCreditReservations.status} = 'reserved'
    )`,
  })
    .from(referralCreditLedger).innerJoin(referralCreditLots, eq(referralCreditLots.id, referralCreditLedger.lotId))
    .where(eq(referralCreditLots.userId, userId)).orderBy(desc(referralCreditLedger.createdAt), desc(referralCreditLedger.id))
    .limit(100);
  return rows.map(({ ledger, lot, hasHold }) => {
    const { id, kind, amountPaise, createdAt } = ledger;
    const status = kind === 'expiration' ? 'expired' : kind === 'redemption' ? 'used'
      : kind !== 'grant' || lot.revokedAt ? 'adjusted' : lot.expiresAt <= now ? 'expired'
      : lot.remainingPaise ? 'available' : hasHold ? 'reserved' : 'used';
    return { id, kind, status, amountPaise, createdAt, remainingPaise: kind === 'grant' ? lot.remainingPaise : 0,
      expiresAt: lot.expiresAt };
  });
}

export async function expireCheckoutHoldsAndLots(now: Date) {
  const holds = await db.select({ bookingId: referralCreditReservations.bookingId }).from(referralCreditReservations)
    .where(and(eq(referralCreditReservations.status, 'reserved'), lte(referralCreditReservations.expiresAt, now)))
    .orderBy(asc(referralCreditReservations.expiresAt)).limit(100);
  for (const { bookingId } of holds) {
    await db.transaction(tx => releaseCheckoutCredits(tx, bookingId));
  }

  const expirations = await db.select({ id: referralCreditLots.id, userId: referralCreditLots.userId })
    .from(referralCreditLots).where(and(gt(referralCreditLots.remainingPaise, 0), lte(referralCreditLots.expiresAt, now)))
    .orderBy(asc(referralCreditLots.expiresAt)).limit(100);
  for (const { id, userId } of expirations) {
    await db.transaction(async tx => {
      await lockCreditWallets(tx, [userId]);
      const [expired] = await tx.select().from(referralCreditLots)
        .where(and(eq(referralCreditLots.id, id), gt(referralCreditLots.remainingPaise, 0))).for('update');
      if (!expired) return;
      await tx.insert(referralCreditLedger).values({
        lotId: id, eventKey: 'expire:' + id, kind: 'expiration', amountPaise: -expired.remainingPaise, createdAt: now,
      });
      await tx.update(referralCreditLots).set({ remainingPaise: 0 }).where(eq(referralCreditLots.id, id));
    });
  }
}
