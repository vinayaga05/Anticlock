import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';
import { ApiError } from '../lib/httpError.js';
import { commercePolicy, referralSourceSchema } from './commerce-policy.js';
import { listPayouts, nextPayoutAt, payoutSetup } from './commerce-payouts.js';
import { settlementTotals } from './seller-settlements.js';

export const dashboardFilterSchema = z.object({
  from: z.string().datetime({ offset: true }).optional(),
  to: z.string().datetime({ offset: true }).optional(),
  promotionId: z.string().uuid().optional(),
  productId: z.string().uuid().optional(),
  source: referralSourceSchema.optional(),
}).refine(f => !f.from || !f.to || Date.parse(f.from) <= Date.parse(f.to), { message: 'End date must follow start date' });
type DashboardFilter = z.infer<typeof dashboardFilterSchema>;
type Scope = { influencerId: string } | { sellerId: string };
type SourceCount = { shared_link: number; shop_button: number };
type Funnel = { views: number; clicks: number; clicksBySource: SourceCount; leads: number; paidOrders: number };
type Money = {
  pending: number;
  available: number;
  scheduled: number;
  processing: number;
  paid: number;
  adjustments: number;
  fundedAmount: number;
  commissionCost: number;
};
type PromotionMetrics = Funnel & {
  promotionId: string; productId: string; productTitle: string;
};

const emptyMoney = (): Money => ({
  pending: 0, available: 0, scheduled: 0, processing: 0, paid: 0, adjustments: 0, fundedAmount: 0, commissionCost: 0,
});

function dateCondition(column: SQL, filter: DashboardFilter) {
  return sql`(${filter.from ?? null}::timestamptz IS NULL OR ${column} >= ${filter.from ?? null}::timestamptz)
    AND (${filter.to ?? null}::timestamptz IS NULL OR ${column} <= ${filter.to ?? null}::timestamptz)`;
}

function promotionFilter(promotion: SQL, product: SQL, filter: DashboardFilter) {
  return sql`(${filter.promotionId ?? null}::uuid IS NULL OR ${promotion} = ${filter.promotionId ?? null})
    AND (${filter.productId ?? null}::uuid IS NULL OR ${product} = ${filter.productId ?? null})`;
}

function sourceFilter(column: SQL, filter: DashboardFilter) {
  return sql`(${filter.source ?? null}::text IS NULL OR ${column} = ${filter.source ?? null})`;
}

function attributedScope(scope: Scope) {
  return 'sellerId' in scope
    ? sql`attribution.seller_id = ${scope.sellerId}`
    : sql`attribution.influencer_id = ${scope.influencerId}`;
}

function filtersForAttribution(scope: Scope, filter: DashboardFilter) {
  return sql`${attributedScope(scope)}
    AND ${promotionFilter(sql`attribution.promotion_id`, sql`attribution.product_id`, filter)}
    AND ${sourceFilter(sql`attribution.source`, filter)}`;
}

async function promotionMetrics(scope: Scope, filter: DashboardFilter) {
  const promotions = await db.execute<PromotionMetrics>(sql`
    SELECT promotion.id AS "promotionId", offer.product_id AS "productId", product.name AS "productTitle",
      views.count AS views, clicks.shared_link + clicks.shop_button AS clicks,
      jsonb_build_object('shared_link', clicks.shared_link, 'shop_button', clicks.shop_button) AS "clicksBySource",
      orders.leads, orders.paid AS "paidOrders"
    FROM influencer_promotions promotion
    JOIN influencer_collaborations collaboration ON collaboration.id = promotion.collaboration_id
    JOIN influencer_offers offer ON offer.id = collaboration.offer_id
    JOIN products product ON product.id = offer.product_id
    JOIN influencer_profiles influencer ON influencer.id = collaboration.influencer_profile_id
    JOIN providers seller ON seller.id = offer.seller_provider_id
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS count FROM content_post_view_events view
      WHERE view.content_post_id = promotion.clip_id AND ${filter.source ?? null}::text IS NULL
        AND view.created_at >= promotion.published_at
        AND ${dateCondition(sql`view.created_at`, filter)}
    ) views
    CROSS JOIN LATERAL (
      SELECT count(*) FILTER (WHERE click.source = 'shared_link')::int AS shared_link,
        count(*) FILTER (WHERE click.source = 'shop_button')::int AS shop_button
      FROM influencer_referrals click
      WHERE click.promotion_id = promotion.id
        AND click.buyer_id IS DISTINCT FROM influencer.mobile_user_id
        AND click.buyer_id IS DISTINCT FROM seller.mobile_user_id
        AND ${sourceFilter(sql`click.source`, filter)} AND ${dateCondition(sql`click.clicked_at`, filter)}
    ) clicks
    CROSS JOIN LATERAL (
      SELECT count(DISTINCT attribution.order_id) FILTER (WHERE ${dateCondition(sql`attribution.created_at`, filter)})::int AS leads,
        count(DISTINCT commission.order_id) FILTER (WHERE ${dateCondition(sql`commission.created_at`, filter)})::int AS paid
      FROM influencer_order_attributions attribution
      LEFT JOIN influencer_commissions commission
        ON commission.order_id = attribution.order_id AND commission.item_index = attribution.item_index
      WHERE attribution.promotion_id = promotion.id AND ${sourceFilter(sql`attribution.source`, filter)}
    ) orders
    WHERE ${'sellerId' in scope
      ? sql`offer.seller_provider_id = ${scope.sellerId}`
      : sql`collaboration.influencer_profile_id = ${scope.influencerId}`}
      AND ${promotionFilter(sql`promotion.id`, sql`offer.product_id`, filter)}
    ORDER BY promotion.created_at DESC
  `);
  const [orderCounts] = await db.execute<{ leads: number; paidOrders: number }>(sql`
    SELECT count(DISTINCT attribution.order_id) FILTER (WHERE ${dateCondition(sql`attribution.created_at`, filter)})::int AS leads,
      count(DISTINCT commission.order_id) FILTER (WHERE ${dateCondition(sql`commission.created_at`, filter)})::int AS "paidOrders"
    FROM influencer_order_attributions attribution
    LEFT JOIN influencer_commissions commission
      ON commission.order_id = attribution.order_id AND commission.item_index = attribution.item_index
    WHERE ${filtersForAttribution(scope, filter)}
  `);
  const funnel = promotions.reduce<Funnel>((total, promotion) => ({
    ...total,
    views: total.views + promotion.views,
    clicks: total.clicks + promotion.clicks,
    clicksBySource: {
      shared_link: total.clicksBySource.shared_link + promotion.clicksBySource.shared_link,
      shop_button: total.clicksBySource.shop_button + promotion.clicksBySource.shop_button,
    },
  }), {
    ...orderCounts!, views: 0, clicks: 0, clicksBySource: { shared_link: 0, shop_button: 0 },
  });
  return { funnel, promotions };
}

const commissionDistribution = sql`
  LEFT JOIN LATERAL (
    SELECT COALESCE(SUM(item.amount) FILTER (WHERE payout.status = 'paid'), 0)::float8 AS paid,
      COALESCE(SUM(item.amount) FILTER (WHERE payout.status = 'processing'), 0)::float8 AS processing,
      COALESCE(SUM(item.amount) FILTER (WHERE payout.status = 'scheduled'), 0)::float8 AS scheduled
    FROM influencer_payout_items item JOIN influencer_payouts payout ON payout.id = item.payout_id
    WHERE item.commission_id = commission.id
  ) distribution ON true
`;

const commissionStatus = sql`
  CASE
    WHEN commission.id IS NULL THEN NULL
    WHEN commission.amount = 0 AND commission.adjusted_at IS NOT NULL THEN 'adjusted'
    WHEN distribution.processing <> 0 THEN 'processing'
    WHEN distribution.scheduled <> 0 THEN 'scheduled'
    WHEN distribution.paid >= commission.amount AND commission.amount > 0 THEN 'paid'
    WHEN commission.available_at <= now() AND LEAST(commission.amount, commission.held_amount) > distribution.paid THEN 'available'
    ELSE 'pending'
  END
`;

const reportCommissionJoin = sql`
  FROM influencer_commissions commission
  JOIN influencer_order_attributions attribution ON attribution.order_id = commission.order_id
    AND attribution.item_index = commission.item_index
  ${commissionDistribution}
`;
type Adjustment = { amount: number; reason: string; createdAt: string };
type ReportCommission = {
  id: string; orderNumber: string; orderId: string; promotionId: string; productId: string; productTitle: string;
  source: string; status: string; grossAmount: number; amount: number; createdAt: string; fundedAmount: number;
  adjustments: Adjustment[];
};

function reportCommissions(scope: Scope, filter: DashboardFilter) {
  return db.execute<ReportCommission>(sql`
    SELECT commission.id, attribution.order_number AS "orderNumber", attribution.order_id AS "orderId",
      attribution.promotion_id AS "promotionId", attribution.product_id AS "productId",
      COALESCE(product.name, 'Order item') AS "productTitle", attribution.source, ${commissionStatus} AS status,
      commission.gross_amount AS "grossAmount", commission.amount, commission.created_at AS "createdAt",
      commission.held_amount AS "fundedAmount", adjustments.entries AS adjustments
    ${reportCommissionJoin}
    LEFT JOIN products product ON product.id = attribution.product_id
    CROSS JOIN LATERAL (
      SELECT COALESCE(jsonb_agg(jsonb_build_object('amount', line.amount, 'reason', line.reason, 'createdAt', line.created_at)
        ORDER BY line.created_at DESC, line.id DESC), '[]'::jsonb) AS entries
      FROM influencer_earning_ledger line WHERE line.commission_id = commission.id AND line.kind = 'adjustment'
    ) adjustments
    WHERE ${filtersForAttribution(scope, filter)} AND ${dateCondition(sql`commission.created_at`, filter)}
    ORDER BY commission.created_at DESC, commission.id DESC LIMIT 100
  `);
}

function leadCheckouts(scope: Scope, filter: DashboardFilter) {
  return db.execute(sql`
    SELECT attribution.order_id AS "orderId", attribution.order_number AS "orderNumber",
      attribution.promotion_id AS "promotionId", attribution.product_id AS "productId",
      COALESCE(product.name, 'Order item') AS "productTitle", attribution.source,
      CASE
        WHEN commission.id IS NOT NULL THEN ${commissionStatus}
        WHEN orders.status = 'cancelled' THEN 'cancelled'
        WHEN orders.payment_status IN ('paid', 'refunded') THEN 'awaiting_reconciliation'
        WHEN orders.payment_status = 'failed' THEN 'payment_failed'
        ELSE 'awaiting_payment'
      END AS status,
      attribution.created_at AS "createdAt"
    FROM influencer_order_attributions attribution
    LEFT JOIN orders ON orders.id = attribution.order_id
    LEFT JOIN products product ON product.id = attribution.product_id
    LEFT JOIN influencer_commissions commission ON commission.order_id = attribution.order_id
      AND commission.item_index = attribution.item_index
    ${commissionDistribution}
    WHERE ${filtersForAttribution(scope, filter)} AND ${dateCondition(sql`attribution.created_at`, filter)}
    ORDER BY attribution.created_at DESC, attribution.order_id, attribution.item_index LIMIT 100
  `);
}

async function reportBalances(scope: Scope, filter: DashboardFilter) {
  const rows = await db.execute<Money & { promotionId: string }>(sql`
    SELECT attribution.promotion_id AS "promotionId", sum(distribution.paid)::float8 AS paid,
      sum(distribution.processing)::float8 AS processing, sum(distribution.scheduled)::float8 AS scheduled,
      sum(CASE WHEN commission.available_at <= now()
        THEN LEAST(commission.amount, commission.held_amount) - distribution.paid - distribution.processing - distribution.scheduled
        ELSE 0 END)::float8 AS available,
      sum(CASE WHEN commission.available_at <= now()
        THEN GREATEST(commission.amount - commission.held_amount, 0) ELSE commission.amount END)::float8 AS pending,
      sum(commission.amount - commission.gross_amount)::float8 AS adjustments,
      sum(commission.held_amount)::float8 AS "fundedAmount", sum(commission.amount)::float8 AS "commissionCost"
    ${reportCommissionJoin}
    WHERE ${filtersForAttribution(scope, filter)} AND ${dateCondition(sql`commission.created_at`, filter)}
    GROUP BY attribution.promotion_id
  `);
  const byPromotion = new Map(rows.map(({ promotionId, ...row }) => [promotionId, row]));
  const balances = rows.reduce((total, row) => ({
    pending: total.pending + row.pending,
    available: total.available + row.available,
    scheduled: total.scheduled + row.scheduled,
    processing: total.processing + row.processing,
    paid: total.paid + row.paid,
    adjustments: total.adjustments + row.adjustments,
    fundedAmount: total.fundedAmount + row.fundedAmount,
    commissionCost: total.commissionCost + row.commissionCost,
  }), emptyMoney());
  return { balances: { ...balances, available: Math.max(0, balances.available) }, byPromotion };
}

async function dashboard(scope: Scope, filter: DashboardFilter) {
  const [{ funnel, promotions }, { balances, byPromotion }, history, checkouts] = await Promise.all([
    promotionMetrics(scope, filter),
    reportBalances(scope, filter),
    reportCommissions(scope, filter),
    leadCheckouts(scope, filter),
  ]);
  return {
    funnel, balances, leadCheckouts: checkouts,
    promotions: promotions.map(promotion => ({ ...promotion, ...(byPromotion.get(promotion.promotionId) ?? emptyMoney()) })),
    commissions: history.map(commission => ({
      ...commission,
      adjustmentReason: commission.adjustments[0]?.reason ?? null,
      adjustmentAmount: commission.adjustments[0]?.amount ?? null,
    })),
  };
}

export async function influencerDashboard(influencerId: string, filter: DashboardFilter) {
  const [report, payouts, setup] = await Promise.all([
    dashboard({ influencerId }, filter), listPayouts(influencerId), payoutSetup(influencerId),
  ]);
  return { ...report, payouts, payoutSetup: setup, minimumPayoutAmount: commercePolicy().payoutMinimum, nextPayoutAt: nextPayoutAt() };
}

export async function sellerDashboard(userId: string, sellerId: string, filter: DashboardFilter) {
  const [seller] = await db.execute(sql`
    SELECT seller.id FROM providers seller
    JOIN mobile_users owner ON owner.id = seller.mobile_user_id AND owner.is_active
    JOIN provider_memberships membership ON membership.provider_id = seller.id
    JOIN mobile_users member ON member.id = membership.mobile_user_id AND member.is_active
    WHERE seller.id = ${sellerId} AND seller.status = 'active' AND member.id = ${userId}
      AND membership.role IN ('owner', 'admin')
  `);
  if (!seller) throw new ApiError(404, 'seller_not_found', 'Business profile not found');
  const [{ balances, promotions, ...report }, [settlements]] = await Promise.all([
    dashboard({ sellerId }, filter),
    db.execute<{ sellerNetSettled: number; sellerNetPending: number }>(sql`
      SELECT coalesce(sum(settled.seller_net), 0)::float8 AS "sellerNetSettled",
        coalesce(sum(CASE
          WHEN orders.status = 'cancelled' AND orders.payment_status <> 'refunded' THEN 0
          ELSE attribution.eligible_amount - commission.refunded_eligible_amount - commission.amount - settled.seller_net
        END), 0)::float8 AS "sellerNetPending"
      FROM influencer_commissions commission
      JOIN influencer_order_attributions attribution ON attribution.order_id = commission.order_id
        AND attribution.item_index = commission.item_index
      LEFT JOIN orders ON orders.id = attribution.order_id
      ${settlementTotals}
      WHERE ${filtersForAttribution({ sellerId }, filter)} AND ${dateCondition(sql`commission.created_at`, filter)}
    `),
  ]);
  return {
    ...report,
    promotions: promotions.map(promotion => ({
      promotionId: promotion.promotionId,
      productId: promotion.productId,
      productTitle: promotion.productTitle,
      views: promotion.views,
      clicks: promotion.clicks,
      clicksBySource: promotion.clicksBySource,
      leads: promotion.leads,
      paidOrders: promotion.paidOrders,
      commissionCost: promotion.commissionCost,
      fundedAmount: promotion.fundedAmount,
    })),
    commissionCost: balances.commissionCost,
    fundedAmount: balances.fundedAmount,
    sellerNetSettled: settlements?.sellerNetSettled ?? 0,
    sellerNetPending: settlements?.sellerNetPending ?? 0,
  };
}

type OrderSummary = {
  orderId: string; orderNumber: string; orderStatus: string; paymentStatus: string; createdAt: string;
};
type OrderAttribution = {
  orderId: string; itemIndex: number; productId: string; promotionId: string; clipId: string; referralId: string;
  clickedAt: string; influencerId: string; sellerId: string; source: string; commissionRateBps: number;
  eligibleAmount: number; commissionId: string | null; commissionStatus: string | null;
  commissionAmount: number | null; fundedAmount: number | null;
};

function orderAttributions(orderIds: string[]) {
  if (!orderIds.length) return Promise.resolve([]);
  return db.execute<OrderAttribution>(sql`
    SELECT attribution.order_id AS "orderId", attribution.item_index AS "itemIndex",
      attribution.product_id AS "productId", attribution.promotion_id AS "promotionId", attribution.clip_id AS "clipId",
      attribution.referral_id AS "referralId", attribution.clicked_at AS "clickedAt", attribution.influencer_id AS "influencerId",
      attribution.seller_id AS "sellerId", attribution.source, attribution.commission_rate_bps AS "commissionRateBps",
      attribution.eligible_amount AS "eligibleAmount", commission.id AS "commissionId", ${commissionStatus} AS "commissionStatus",
      commission.amount AS "commissionAmount", commission.held_amount AS "fundedAmount"
    FROM influencer_order_attributions attribution
    LEFT JOIN influencer_commissions commission ON commission.order_id = attribution.order_id
      AND commission.item_index = attribution.item_index
    ${commissionDistribution}
    WHERE attribution.order_id IN (${sql.join(orderIds.map(id => sql`${id}`), sql`, `)})
    ORDER BY attribution.order_id, attribution.item_index
  `);
}

const orderFields = sql`orders.id AS "orderId", orders.order_number AS "orderNumber",
  orders.status AS "orderStatus", orders.payment_status AS "paymentStatus", orders.created_at AS "createdAt"`;

export async function adminCommerceOrders(filter: { orderNumber?: string; promotionId?: string; referralId?: string }) {
  const orders = await db.execute<OrderSummary>(sql`
    SELECT ${orderFields} FROM orders
    WHERE (${filter.orderNumber ?? null}::text IS NULL OR orders.order_number = ${filter.orderNumber ?? null})
      AND ((${filter.orderNumber ?? null}::text IS NOT NULL
        AND ${filter.promotionId ?? null}::uuid IS NULL AND ${filter.referralId ?? null}::uuid IS NULL) OR EXISTS (
        SELECT 1 FROM influencer_order_attributions attribution WHERE attribution.order_id = orders.id
          AND (${filter.promotionId ?? null}::uuid IS NULL OR attribution.promotion_id = ${filter.promotionId ?? null})
          AND (${filter.referralId ?? null}::uuid IS NULL OR attribution.referral_id = ${filter.referralId ?? null})
      ))
    ORDER BY orders.created_at DESC LIMIT 60
  `);
  const attributions = await orderAttributions(orders.map(order => order.orderId));
  return orders.map(order => orderWithAttributions(order, attributions.filter(row => row.orderId === order.orderId)));
}

export function adminCommerceReferrals(filter: { promotionId?: string; referralId?: string }) {
  return db.execute(sql`
    SELECT referral.id AS "referralId", referral.promotion_id AS "promotionId", referral.product_id AS "productId",
      referral.source, referral.clicked_at AS "clickedAt", referral.expires_at AS "expiresAt",
      referral.buyer_id IS NOT NULL AS claimed, attributed.checkouts, attributed.paid AS "paidOrders"
    FROM influencer_referrals referral
    CROSS JOIN LATERAL (
      SELECT count(DISTINCT attribution.order_id)::int AS checkouts,
        count(DISTINCT commission.order_id)::int AS paid
      FROM influencer_order_attributions attribution
      LEFT JOIN influencer_commissions commission
        ON commission.order_id = attribution.order_id AND commission.item_index = attribution.item_index
      WHERE attribution.referral_id = referral.id
    ) attributed
    WHERE (${filter.promotionId ?? null}::uuid IS NULL OR referral.promotion_id = ${filter.promotionId ?? null})
      AND (${filter.referralId ?? null}::uuid IS NULL OR referral.id = ${filter.referralId ?? null})
    ORDER BY referral.clicked_at DESC, referral.ordinal DESC LIMIT 100
  `);
}

function orderWithAttributions(order: OrderSummary, attributions: OrderAttribution[]) {
  return { ...order, attributions, attributionStatus: attributions.length ? 'attributed' : 'no_eligible_referral' };
}

export async function adminCommerceOrderDetail(orderId: string) {
  const [order] = await db.execute<OrderSummary>(sql`SELECT ${orderFields} FROM orders WHERE id = ${orderId}`);
  if (!order) throw new ApiError(404, 'not_found', 'Order not found');
  const [attributions, events, ledger, payouts] = await Promise.all([
    orderAttributions([orderId]),
    db.execute(sql`
      SELECT event_id AS "eventId", kind AS type, reference, NULLIF(item_index, -1) AS "itemIndex",
        actor_id AS "actorId", payload AS details, created_at AS "createdAt"
      FROM influencer_shop_events WHERE order_id = ${orderId} ORDER BY created_at, event_id
    `),
    db.execute(sql`
      SELECT line.commission_id AS "commissionId", line.payout_id AS "payoutId",
        line.kind, line.amount, line.reason, line.event_key AS "eventKey", line.created_at AS "createdAt"
      FROM influencer_earning_ledger line JOIN influencer_commissions commission ON commission.id = line.commission_id
      WHERE commission.order_id = ${orderId} ORDER BY line.created_at, line.id
    `),
    listPayouts(undefined, orderId),
  ]);
  return { ...orderWithAttributions(order, attributions), events, ledger, payouts };
}
