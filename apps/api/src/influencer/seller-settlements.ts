import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';
import { orders } from '../db/schema.js';
import { ApiError } from '../lib/httpError.js';
import { lockInfluencerFinance } from './commerce-ledger.js';
import type { CommerceTransaction } from './commerce-referrals.js';

const reference = z.string().trim().min(1).max(200);
const amount = z.number().int().min(-2_147_483_647).max(2_147_483_647);
const itemSchema = z.object({
  itemIndex: z.number().int().min(0).max(2_147_483_647),
  sellerNetAmount: amount,
  commissionAmount: amount,
}).strict().refine(item => item.sellerNetAmount !== 0 || item.commissionAmount !== 0, {
  message: 'Each settlement item must change a balance',
});

export const sellerSettlementSchema = z.object({
  sellerId: z.string().uuid().transform(id => id.toLowerCase()),
  currency: z.literal('INR'),
  eventId: reference,
  reference,
  items: z.array(itemSchema).min(1).max(100),
}).strict().refine(event => new Set(event.items.map(item => item.itemIndex)).size === event.items.length, {
  path: ['items'],
  message: 'A seller settlement can include each order item only once',
});

type SettlementEvent = z.infer<typeof sellerSettlementSchema>;
type Database = typeof db | CommerceTransaction;
type Order = typeof orders.$inferSelect;

type SettlementItem = {
  sellerId: string;
  sellerName: string;
  influencerId: string;
  itemIndex: number;
  productId: string;
  commissionId: string | null;
  eligibleAmount: number;
  refundedAmount: number;
  commissionAmount: number;
  fundedAmount: number;
  postedSellerNetAmount: number;
  recordedCommissionFunding: number;
};

export const settlementTotals = sql`
  LEFT JOIN LATERAL (
    SELECT COALESCE(SUM(item.seller_net_amount), 0)::int AS seller_net,
      COALESCE(SUM(item.commission_amount), 0)::int AS commission_funding
    FROM influencer_seller_settlement_items item WHERE item.commission_id = commission.id
  ) settled ON true
`;

function settlementItems(executor: Database, orderId: string, sellerId?: string) {
  return executor.execute<SettlementItem>(sql`
    SELECT attribution.seller_id AS "sellerId", COALESCE(seller.name, 'Seller') AS "sellerName",
      attribution.influencer_id AS "influencerId", attribution.item_index AS "itemIndex",
      attribution.product_id AS "productId", attribution.eligible_amount AS "eligibleAmount",
      commission.id AS "commissionId", COALESCE(commission.refunded_eligible_amount, 0) AS "refundedAmount",
      COALESCE(commission.amount, 0) AS "commissionAmount", COALESCE(commission.held_amount, 0) AS "fundedAmount",
      settled.seller_net AS "postedSellerNetAmount", settled.commission_funding AS "recordedCommissionFunding"
    FROM influencer_order_attributions attribution
    LEFT JOIN providers seller ON seller.id = attribution.seller_id
    LEFT JOIN influencer_commissions commission ON commission.order_id = attribution.order_id
      AND commission.item_index = attribution.item_index
    ${settlementTotals}
    WHERE attribution.order_id = ${orderId}
      AND (${sellerId ?? null}::uuid IS NULL OR attribution.seller_id = ${sellerId ?? null})
    ORDER BY attribution.seller_id, attribution.item_index
  `);
}

function hasVerifiedPayment(order: Order) {
  return order.paymentStatus === 'paid' || order.paymentStatus === 'refunded';
}

function isCancellationPending(order: Order) {
  return order.status === 'cancelled' && order.paymentStatus !== 'refunded';
}

function lineQuote(order: Order, item: SettlementItem) {
  const netItemAmount = hasVerifiedPayment(order) ? item.eligibleAmount - item.refundedAmount : 0;
  const sellerNetAmount = netItemAmount - item.commissionAmount;
  return {
    itemIndex: item.itemIndex,
    productId: item.productId,
    commissionId: item.commissionId,
    eligibleAmount: item.eligibleAmount,
    netItemAmount,
    commissionAmount: item.commissionAmount,
    fundedAmount: item.fundedAmount,
    sellerNetAmount,
    postedSellerNetAmount: item.postedSellerNetAmount,
    sellerNetDelta: sellerNetAmount - item.postedSellerNetAmount,
    commissionDelta: item.commissionAmount - item.fundedAmount,
    hasLegacyFunding: item.fundedAmount !== item.recordedCommissionFunding,
  };
}

type SettlementQuote = {
  sellerId: string;
  sellerName: string;
  currency: 'INR';
  status: 'awaiting_payment' | 'blocked' | 'ready' | 'settled';
  items: ReturnType<typeof lineQuote>[];
};

async function settlementReceipts(executor: Database, orderId: string) {
  return executor.execute(sql`
    SELECT receipt.id, receipt.seller_id AS "sellerId", receipt.currency, receipt.reference,
      receipt.event_id AS "eventId", receipt.actor_id AS "actorId", receipt.created_at AS "createdAt",
      jsonb_agg(jsonb_build_object(
        'itemIndex', item.item_index, 'sellerNetAmount', item.seller_net_amount, 'commissionAmount', item.commission_amount
      ) ORDER BY item.item_index) AS items
    FROM influencer_seller_settlements receipt
    JOIN influencer_seller_settlement_items item ON item.settlement_id = receipt.id
    WHERE receipt.order_id = ${orderId}
    GROUP BY receipt.id ORDER BY receipt.created_at DESC, receipt.id DESC
  `);
}

export async function getSellerSettlements(orderId: string) {
  return db.transaction(async tx => {
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId));
    if (!order) throw new ApiError(404, 'not_found', 'Order not found');
    const items = await settlementItems(tx, orderId);
    const receipts = await settlementReceipts(tx, orderId);
    const bySeller = new Map<string, SettlementQuote>();
    for (const item of items) {
      const line = lineQuote(order, item);
      const quote = bySeller.get(item.sellerId) ?? {
        sellerId: item.sellerId,
        sellerName: item.sellerName,
        currency: 'INR',
        status: isCancellationPending(order) ? 'blocked' : hasVerifiedPayment(order) ? 'settled' : 'awaiting_payment',
        items: [],
      };
      if (hasVerifiedPayment(order) && (!line.commissionId || line.sellerNetAmount < 0)) {
        quote.status = 'blocked';
      } else if (quote.status === 'settled' && (line.sellerNetDelta !== 0 || line.commissionDelta !== 0)) {
        quote.status = 'ready';
      }
      quote.items.push(line);
      bySeller.set(item.sellerId, quote);
    }
    return { settlements: [...bySeller.values()], receipts };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}

export async function reconcileSellerSettlement(orderId: string, event: SettlementEvent, actorId: string | null) {
  return db.transaction(async tx => {
    const [order] = await tx.select().from(orders).where(eq(orders.id, orderId)).for('update');
    if (!order) throw new ApiError(404, 'not_found', 'Order not found');
    const items = [...event.items].sort((left, right) => left.itemIndex - right.itemIndex);
    const payload = JSON.stringify(items);
    const [receipt] = await tx.execute<{ id: string }>(sql`
      INSERT INTO influencer_seller_settlements (order_id, seller_id, currency, reference, event_id, actor_id, payload)
      VALUES (${orderId}, ${event.sellerId}, ${event.currency}, ${event.reference}, ${event.eventId}, ${actorId}, ${payload}::jsonb)
      ON CONFLICT DO NOTHING RETURNING id
    `);
    if (!receipt) {
      const prior = await tx.execute<{ id: string; matches: boolean }>(sql`
        SELECT id, order_id = ${orderId} AND seller_id = ${event.sellerId} AND currency = ${event.currency}
          AND reference = ${event.reference} AND payload = ${payload}::jsonb AS matches
        FROM influencer_seller_settlements
        WHERE event_id = ${event.eventId} OR reference = ${event.reference}
      `);
      if (prior.length !== 1 || !prior[0]?.matches) {
        throw new ApiError(409, 'settlement_conflict', 'This seller settlement event or reference was already used');
      }
      return { accepted: true, duplicate: true, receiptId: prior[0].id };
    }

    if (!hasVerifiedPayment(order)) {
      throw new ApiError(409, 'settlement_payment_required', 'Verified order payment is required before seller settlement');
    }
    if (isCancellationPending(order)) {
      throw new ApiError(409, 'settlement_cancellation_pending', 'Finish reconciling the cancellation before seller settlement');
    }
    // The order lock freezes payment and refunds. Use the same influencer locks as payout reservation and corrections.
    const influencers = await tx.execute<{ id: string }>(sql`
      SELECT DISTINCT influencer_id AS id FROM influencer_order_attributions
      WHERE order_id = ${orderId} AND seller_id = ${event.sellerId} ORDER BY id
    `);
    for (const { id } of influencers) await lockInfluencerFinance(tx, id);
    const eligible = await settlementItems(tx, orderId, event.sellerId);
    const byLine = new Map(eligible.map(item => [item.itemIndex, lineQuote(order, item)]));
    const validated = items.map(item => {
      const quote = byLine.get(item.itemIndex);
      if (!quote?.commissionId) {
        throw new ApiError(409, 'settlement_item_not_eligible', 'This seller has no attributed commission for the selected order item');
      }
      if (quote.sellerNetAmount < 0) {
        throw new ApiError(409, 'settlement_terms_invalid', 'The commission exceeds the remaining item value');
      }
      if (item.sellerNetAmount !== quote.sellerNetDelta || item.commissionAmount !== quote.commissionDelta) {
        throw new ApiError(409, 'settlement_amount_mismatch', 'The receipt amounts do not match the current seller settlement');
      }
      return { ...item, commissionId: quote.commissionId };
    });

    await tx.execute(sql`
      WITH lines AS (
        INSERT INTO influencer_seller_settlement_items
          (settlement_id, item_index, commission_id, seller_net_amount, commission_amount)
        SELECT ${receipt.id}, line."itemIndex", line."commissionId", line."sellerNetAmount", line."commissionAmount"
        FROM jsonb_to_recordset(${JSON.stringify(validated)}::jsonb) AS line(
          "itemIndex" int, "commissionId" uuid, "sellerNetAmount" int, "commissionAmount" int
        )
        RETURNING commission_id, commission_amount
      ), funded AS (
        UPDATE influencer_commissions commission
        SET held_amount = commission.held_amount + lines.commission_amount
        FROM lines WHERE commission.id = lines.commission_id AND lines.commission_amount <> 0
        RETURNING commission.id, lines.commission_amount
      )
      INSERT INTO influencer_earning_ledger (commission_id, kind, amount, reason, event_key, actor_id)
      SELECT id, 'seller_funding', commission_amount,
        CASE WHEN commission_amount > 0 THEN 'Deducted from verified seller order settlement'
          ELSE 'Returned through verified seller settlement adjustment' END,
        ${`seller-settlement:${receipt.id}`}, ${actorId}
      FROM funded
    `);
    return { accepted: true, duplicate: false, receiptId: receipt.id };
  });
}
