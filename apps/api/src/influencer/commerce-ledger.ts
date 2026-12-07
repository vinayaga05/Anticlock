import { eq, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { orders } from '../db/schema.js';
import { ApiError } from '../lib/httpError.js';
import { notificationService } from '../notifications/NotificationService.js';
import {
  calculateRefundAdjustment,
  type commissionAdjustmentSchema,
  type OrderEvent,
} from './commerce-policy.js';
import type { z } from 'zod';
import type { CommerceTransaction } from './commerce-referrals.js';
import { checkouts } from '../payments/paymentSchema.js';

type Notice = { userId: string; key: string; title: string; body: string; data: Record<string, unknown> };
type Commission = {
  id: string;
  amount: number;
  heldAmount: number;
  refundedAmount: number;
  eligibleAmount: number;
  commissionRateBps: number;
  influencerId: string;
  userId: string | null;
  orderId: string;
  itemIndex: number;
  orderStatus: string | null;
  paymentStatus: string | null;
};

export function publishCommerceNotices(notices: Notice[]) {
  for (const notice of notices) {
    void notificationService.notifyUser(notice.userId, {
      type: 'status_update',
      title: notice.title,
      body: notice.body,
      data: { feature: 'influencer', ...notice.data },
      idempotencyKey: notice.key,
    }).catch(() => undefined);
  }
}

export async function lockInfluencerFinance(tx: CommerceTransaction, influencerId: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`influencer-commerce:${influencerId}`}, 0))`);
}

async function lockOrderInfluencers(tx: CommerceTransaction, orderId: string) {
  const ids = await tx.execute<{ id: string }>(sql`
    SELECT DISTINCT influencer_id AS id FROM influencer_order_attributions
    WHERE order_id = ${orderId} ORDER BY id
  `);
  for (const { id } of ids) await lockInfluencerFinance(tx, id);
}

export async function hasOrderAttribution(tx: CommerceTransaction, orderId: string) {
  const [row] = await tx.execute(sql`SELECT 1 FROM influencer_order_attributions WHERE order_id = ${orderId} LIMIT 1`);
  return Boolean(row);
}

function readCommissions(tx: CommerceTransaction, filter: ReturnType<typeof sql>) {
  return tx.execute<Commission>(sql`
    SELECT commission.id, commission.amount, commission.held_amount AS "heldAmount",
      commission.refunded_eligible_amount AS "refundedAmount", attribution.eligible_amount AS "eligibleAmount",
      attribution.commission_rate_bps AS "commissionRateBps", attribution.influencer_id AS "influencerId",
      profile.mobile_user_id AS "userId", attribution.order_id AS "orderId", attribution.item_index AS "itemIndex",
      orders.status AS "orderStatus", orders.payment_status AS "paymentStatus"
    FROM influencer_commissions commission
    JOIN influencer_order_attributions attribution
      ON attribution.order_id = commission.order_id AND attribution.item_index = commission.item_index
    LEFT JOIN influencer_profiles profile ON profile.id = attribution.influencer_id
    LEFT JOIN orders ON orders.id = attribution.order_id
    WHERE ${filter}
  `);
}

async function createPendingCommissions(
  tx: CommerceTransaction,
  order: typeof orders.$inferSelect,
  eventKey: string,
  actorId: string | null,
  now: Date,
) {
  await tx.execute(sql`
    WITH inserted AS (
      INSERT INTO influencer_commissions (
        order_id, item_index, gross_amount, amount, available_at, created_at
      )
      SELECT order_id, item_index, earned.amount, earned.amount,
        ${order.completedAt?.toISOString() ?? null}::timestamptz + return_window_days * interval '24 hours',
        ${now.toISOString()}::timestamptz
      FROM influencer_order_attributions
      CROSS JOIN LATERAL (SELECT round(eligible_amount::numeric * commission_rate_bps / 10000)::int AS amount) earned
      WHERE order_id = ${order.id}
      ON CONFLICT (order_id, item_index) DO NOTHING
      RETURNING id, amount
    )
    INSERT INTO influencer_earning_ledger (commission_id, kind, amount, event_key, actor_id)
    SELECT id, 'credit', amount, ${eventKey}, ${actorId} FROM inserted
  `);
}

export async function recordVerifiedShopCapture(tx: CommerceTransaction, order: typeof orders.$inferSelect, reference: string) {
  const now = new Date();
  await lockOrderInfluencers(tx, order.id);
  await createPendingCommissions(tx, order, `razorpay:${reference}`, null, now);
  await tx.update(orders).set({
    paymentStatus: 'paid', status: 'confirmed', paymentHoldUntil: null, updatedAt: now,
  }).where(eq(orders.id, order.id));
}

async function changeCommission(
  tx: CommerceTransaction,
  commission: Commission,
  delta: number,
  refundedAmount: number,
  reason: string,
  eventKey: string,
  actorId: string | null,
  now: Date,
  notices: Notice[],
) {
  await tx.execute(sql`
    UPDATE influencer_commissions SET amount = ${commission.amount + delta},
      refunded_eligible_amount = ${refundedAmount},
      adjusted_at = CASE WHEN ${delta}::int <> 0 THEN ${now.toISOString()}::timestamptz ELSE adjusted_at END
    WHERE id = ${commission.id}
  `);
  if (delta === 0) return;
  await tx.execute(sql`
    INSERT INTO influencer_earning_ledger (commission_id, kind, amount, reason, event_key, actor_id)
    VALUES (${commission.id}, 'adjustment', ${delta}, ${reason}, ${eventKey}, ${actorId})
  `);
  if (delta >= 0) return;
  // A queued transfer can be replaced. Submitted transfers are reconciled against future earnings.
  const invalidated = await tx.execute<{ id: string }>(sql`
    UPDATE influencer_payouts payout
    SET status = 'failed', failure_reason = 'An earning changed before the payout was sent. Retry to recalculate.'
    FROM influencer_payout_items item
    WHERE item.payout_id = payout.id AND item.commission_id = ${commission.id}
      AND payout.status = 'scheduled'
    RETURNING payout.id
  `);
  if (!commission.userId) return;
  notices.push({
    userId: commission.userId, key: `commission-adjusted:${eventKey}:${commission.id}`,
    title: 'Commission adjusted', body: reason,
    data: { orderId: commission.orderId, commissionId: commission.id, adjustment: delta },
  });
  for (const payout of invalidated) notices.push({
    userId: commission.userId, key: `payout-recalculate:${payout.id}`,
    title: 'Payout needs to be recalculated', body: 'An earning changed before your payout was sent.',
    data: { payoutId: payout.id },
  });
}

export async function reverseCancelledOrder(
  tx: CommerceTransaction,
  orderId: string,
  reason: string,
  buyerId: string,
  now: Date,
) {
  const notices: Notice[] = [];
  await lockOrderInfluencers(tx, orderId);
  const commissions = await readCommissions(tx, sql`commission.order_id = ${orderId}`);
  for (const commission of commissions) {
    await changeCommission(tx, commission, -commission.amount, commission.refundedAmount,
      reason, `buyer-cancellation:${orderId}`, buyerId, now, notices);
  }
  return notices;
}

export async function reconcileOrderEvent(
  orderId: string,
  event: OrderEvent,
  actorId: string | null,
  now = new Date(),
) {
  const notices: Notice[] = [];
  const result = await db.transaction(async tx => {
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    if (!order) throw new ApiError(404, 'not_found', 'Order not found');
    const [gateway] = await tx.select({ id: checkouts.id }).from(checkouts).where(eq(checkouts.purchaseId, orderId));
    if (order.status === 'awaiting_payment' || (gateway && [
      'payment_captured', 'payment_failed', 'order_reversed',
    ].includes(event.type))) {
      throw new ApiError(409, 'gateway_managed', 'Use Payments to reconcile Razorpay orders.');
    }
    const itemIndex = 'itemIndex' in event ? event.itemIndex : -1;
    if (itemIndex >= order.items.length) throw new ApiError(404, 'item_not_found', 'Order item not found');

    const { eventId, ...details } = event;
    const [observed] = await tx.execute(sql`
      INSERT INTO influencer_shop_events (event_id, order_id, kind, reference, item_index, actor_id, payload)
      VALUES (${eventId}, ${orderId}, ${event.type}, ${event.reference}, ${itemIndex}, ${actorId}, ${JSON.stringify(details)}::jsonb)
      ON CONFLICT DO NOTHING RETURNING event_id
    `);
    if (!observed) {
      const [repeat] = await tx.execute<{ matches: boolean }>(sql`
        SELECT order_id = ${orderId} AND payload = ${JSON.stringify(details)}::jsonb AS matches
        FROM influencer_shop_events
        WHERE event_id = ${eventId}
          OR (order_id = ${orderId} AND kind = ${event.type} AND reference = ${event.reference} AND item_index = ${itemIndex})
        ORDER BY (event_id = ${eventId}) DESC LIMIT 1
      `);
      if (!repeat?.matches) throw new ApiError(409, 'event_conflict', 'This event or provider reference was already used');
      return { accepted: true, duplicate: true };
    }

    await lockOrderInfluencers(tx, orderId);
    const eventKey = `shop:${eventId}`;
    switch (event.type) {
      case 'payment_captured':
        if (event.amount !== order.total) throw new ApiError(409, 'payment_amount_mismatch', 'Captured amount does not match the Shop order');
        if (order.status === 'cancelled' || order.paymentStatus === 'refunded') {
          throw new ApiError(409, 'order_reversed', 'This order has already been reversed');
        }
        if (order.paymentStatus === 'paid') {
          const [previousCapture] = await tx.execute(sql`
            SELECT 1 FROM influencer_shop_events WHERE order_id = ${orderId} AND kind = 'payment_captured' AND event_id <> ${event.eventId}
          `);
          if (previousCapture) throw new ApiError(409, 'payment_already_captured', 'Another capture reference already paid this order');
        }
        await createPendingCommissions(tx, order, eventKey, actorId, now);
        await tx.update(orders).set({
          paymentStatus: 'paid',
          ...(order.status === 'pending' ? { status: 'confirmed' } : {}),
          updatedAt: now,
        }).where(eq(orders.id, orderId));
        break;
      case 'payment_failed':
        if (order.paymentStatus === 'pending') {
          await tx.update(orders).set({ paymentStatus: 'failed', updatedAt: now }).where(eq(orders.id, orderId));
        }
        break;
      case 'delivery_confirmed': {
        if (order.status === 'cancelled') throw new ApiError(409, 'order_reversed', 'This order has been cancelled');
        const eventDate = event.occurredAt ? new Date(event.occurredAt) : now;
        if (eventDate < order.createdAt || eventDate > now) {
          throw new ApiError(409, 'invalid_delivery_date', 'Delivery time must fall between order creation and now');
        }
        const deliveredAt = order.completedAt ?? eventDate;
        await tx.update(orders).set({ status: 'delivered', completedAt: deliveredAt, updatedAt: now }).where(eq(orders.id, orderId));
        await tx.execute(sql`
          UPDATE influencer_commissions commission
          SET available_at = ${deliveredAt.toISOString()}::timestamptz + attribution.return_window_days * interval '24 hours'
          FROM influencer_order_attributions attribution
          WHERE attribution.order_id = ${orderId} AND attribution.order_id = commission.order_id
            AND attribution.item_index = commission.item_index AND commission.available_at IS NULL
        `);
        break;
      }
      case 'item_refunded': {
        if (order.paymentStatus === 'refunded') break;
        if (order.paymentStatus !== 'paid') throw new ApiError(409, 'payment_unconfirmed', 'Confirm payment before recording an item refund');
        const [commission] = await readCommissions(tx, sql`commission.order_id = ${orderId} AND commission.item_index = ${event.itemIndex}`);
        if (!commission) break;
        const refundedAmount = commission.refundedAmount + event.amount;
        if (refundedAmount > commission.eligibleAmount) throw new ApiError(409, 'refund_limit', 'Refund exceeds the eligible item value');
        const remainingItemAmount = commission.eligibleAmount - refundedAmount;
        const rateAdjustment = calculateRefundAdjustment(
          commission.eligibleAmount, commission.refundedAmount, event.amount, commission.commissionRateBps,
        );
        // A finance correction can raise the effective rate. A later refund still caps commission at the remaining sale.
        const delta = Math.max(-commission.amount, Math.min(rateAdjustment, remainingItemAmount - commission.amount));
        await changeCommission(tx, commission, delta, refundedAmount, event.reason, eventKey, actorId, now, notices);
        break;
      }
      case 'order_reversed': {
        if (event.kind !== 'cancellation' && order.paymentStatus !== 'paid' && order.paymentStatus !== 'refunded') {
          throw new ApiError(409, 'payment_unconfirmed', 'Confirm payment before recording a reversal');
        }
        const commissions = await readCommissions(tx, sql`commission.order_id = ${orderId}`);
        for (const commission of commissions) {
          await changeCommission(tx, commission, -commission.amount, commission.eligibleAmount,
            event.reason, eventKey, actorId, now, notices);
        }
        await tx.update(orders).set({
          ...(event.kind === 'cancellation' ? { status: 'cancelled', cancelledAt: order.cancelledAt ?? now } : {}),
          ...(order.paymentStatus === 'paid' ? { paymentStatus: 'refunded' } : {}),
          updatedAt: now,
        }).where(eq(orders.id, orderId));
        break;
      }
      case 'seller_settlement_funded': {
        const [commission] = await readCommissions(tx, sql`commission.order_id = ${orderId} AND commission.item_index = ${event.itemIndex}`);
        if (!commission) throw new ApiError(404, 'commission_not_found', 'There is no confirmed commission for this item');
        if (commission.heldAmount + event.amount > commission.amount) {
          throw new ApiError(409, 'funding_limit', 'Seller funding exceeds the current commission');
        }
        await tx.execute(sql`
          UPDATE influencer_commissions SET held_amount = held_amount + ${event.amount} WHERE id = ${commission.id}
        `);
        await tx.execute(sql`
          INSERT INTO influencer_earning_ledger (commission_id, kind, amount, event_key, actor_id)
          VALUES (${commission.id}, 'seller_funding', ${event.amount}, ${eventKey}, ${actorId})
        `);
        break;
      }
    }
    return { accepted: true, duplicate: false };
  });
  publishCommerceNotices(notices);
  return result;
}

export async function adjustCommission(
  commissionId: string,
  adjustment: z.infer<typeof commissionAdjustmentSchema>,
  actorId: string,
) {
  const notices: Notice[] = [];
  const result = await db.transaction(async tx => {
    const [first] = await readCommissions(tx, sql`commission.id = ${commissionId}`);
    if (!first) throw new ApiError(404, 'commission_not_found', 'Commission not found');
    await lockInfluencerFinance(tx, first.influencerId);
    const [commission] = await readCommissions(tx, sql`commission.id = ${commissionId}`);
    if (!commission) throw new ApiError(404, 'commission_not_found', 'Commission not found');
    const eventKey = `adjustment:${adjustment.eventId}`;
    const [previous] = await tx.execute<{ amount: number; reason: string }>(sql`
      SELECT amount, reason FROM influencer_earning_ledger
      WHERE commission_id = ${commissionId} AND event_key = ${eventKey}
    `);
    if (previous) {
      if (previous.amount !== adjustment.amount || previous.reason !== adjustment.reason) {
        throw new ApiError(409, 'event_conflict', 'This adjustment ID was already used');
      }
      return { accepted: true, duplicate: true };
    }
    if (adjustment.amount > 0 && (commission.orderStatus === 'cancelled' || commission.paymentStatus === 'refunded')) {
      throw new ApiError(409, 'order_reversed', 'A reversed order cannot earn additional commission');
    }
    const amount = commission.amount + adjustment.amount;
    if (amount < 0 || amount > commission.eligibleAmount - commission.refundedAmount) {
      throw new ApiError(409, 'adjustment_limit', 'Adjusted commission is outside the remaining eligible item value');
    }
    await changeCommission(tx, commission, adjustment.amount, commission.refundedAmount,
      adjustment.reason, eventKey, actorId, new Date(), notices);
    return { accepted: true, duplicate: false };
  });
  publishCommerceNotices(notices);
  return result;
}
