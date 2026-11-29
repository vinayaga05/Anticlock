import { randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { OrderItem } from '@anticlock/contracts';
import { db } from '../db/client.js';
import { ApiError } from '../lib/httpError.js';
import { commercePolicy, digest, REFERRAL_WINDOW_MS, type ReferralSource } from './commerce-policy.js';

export type CommerceTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

const eligiblePromotionJoins = sql`
  FROM influencer_promotions promotion
  JOIN influencer_collaborations collaboration ON collaboration.id = promotion.collaboration_id
  JOIN influencer_offers offer ON offer.id = collaboration.offer_id
  JOIN influencer_profiles profile ON profile.id = collaboration.influencer_profile_id
  JOIN mobile_users creator ON creator.id = profile.mobile_user_id AND creator.is_active
  JOIN providers seller ON seller.id = offer.seller_provider_id
  JOIN mobile_users seller_owner ON seller_owner.id = seller.mobile_user_id AND seller_owner.is_active
  JOIN products product ON product.id = offer.product_id AND product.author_provider_id = seller.id
  JOIN content_posts clip ON clip.id = promotion.clip_id AND clip.author_influencer_profile_id = profile.id
  JOIN media_assets video ON video.id = promotion.media_id AND video.kind = 'video'
    AND video.access_level = 'public' AND video.processing_status = 'ready'
    AND video.moderation_status IN ('approved', 'not_required')
    AND video.deleted_at IS NULL AND video.archived_at IS NULL
`;

function eligibility(at: Date) {
  const timestamp = at.toISOString();
  return sql`
    promotion.status = 'published' AND promotion.published_at <= ${timestamp}::timestamptz
    AND collaboration.status = 'approved'
    AND offer.status = 'active' AND offer.starts_at <= ${timestamp}::timestamptz
    AND offer.ends_at > ${timestamp}::timestamptz
    AND seller.status = 'active'
    AND product.status = 'published' AND product.review_status = 'approved'
    AND product.requested_visibility = 'public'
    AND clip.format = 'clip' AND clip.status = 'published' AND clip.visibility = 'public'
    AND (clip.expires_at IS NULL OR clip.expires_at > ${timestamp}::timestamptz)
  `;
}

export async function recordPromotionClick(
  promotionId: string,
  source: ReferralSource,
  buyerId: string | null,
  at = new Date(),
) {
  if (source === 'shop_button' && !buyerId) throw new ApiError(401, 'unauthorized', 'Sign in to open Shop');
  const referralToken = randomBytes(32).toString('base64url');
  const expiresAt = new Date(at.getTime() + REFERRAL_WINDOW_MS).toISOString();
  const [row] = await db.execute<{ productId: string }>(sql`
    WITH eligible AS (
      SELECT promotion.id, offer.product_id
      ${eligiblePromotionJoins}
      WHERE promotion.id = ${promotionId} AND ${eligibility(at)}
        AND (${buyerId}::uuid IS NULL
          OR EXISTS (SELECT 1 FROM mobile_users WHERE id = ${buyerId}::uuid AND is_active))
      FOR SHARE OF promotion, offer, clip
    )
    INSERT INTO influencer_referrals (promotion_id, product_id, source, buyer_id, token_hash, clicked_at, expires_at)
    SELECT id, product_id, ${source}, ${buyerId}, ${digest(referralToken)}, ${at.toISOString()}, ${expiresAt}
    FROM eligible RETURNING product_id AS "productId"
  `);
  if (!row) throw new ApiError(404, 'promotion_unavailable', 'This promotion is unavailable');
  return { referralToken, productId: row.productId, expiresAt };
}

async function bindReferrals(tx: CommerceTransaction, buyerId: string, tokens: string[], at: Date, promotionId?: string) {
  if (!tokens.length) return [];
  return tx.execute<{ productId: string; expiresAt: string }>(sql`
    UPDATE influencer_referrals
    SET buyer_id = ${buyerId}
    WHERE token_hash IN (${sql.join(tokens.map(token => sql`${digest(token)}`), sql`, `)})
      AND (buyer_id IS NULL OR buyer_id = ${buyerId})
      AND expires_at > ${at.toISOString()}::timestamptz
      AND (${promotionId ?? null}::uuid IS NULL OR promotion_id = ${promotionId ?? null})
      AND EXISTS (SELECT 1 FROM mobile_users WHERE id = ${buyerId} AND is_active)
    RETURNING product_id AS "productId", expires_at AS "expiresAt"
  `);
}

export async function claimPromotionReferral(buyerId: string, referralToken: string, promotionId?: string) {
  const [row] = await db.transaction(tx => bindReferrals(tx, buyerId, [referralToken], new Date(), promotionId));
  if (!row) throw new ApiError(404, 'referral_unavailable', 'This referral is unavailable');
  return { referralToken, productId: row.productId, expiresAt: new Date(row.expiresAt).toISOString() };
}

export async function snapshotOrderAttribution(
  tx: CommerceTransaction,
  order: { id: string; orderNumber: string; mobileUserId: string; createdAt: Date },
  items: OrderItem[],
  referralTokens: string[],
) {
  await bindReferrals(tx, order.mobileUserId, referralTokens, order.createdAt);
  const { returnDays } = commercePolicy();
  const timestamp = order.createdAt.toISOString();
  await tx.execute(sql`
    INSERT INTO influencer_order_attributions (
      order_id, item_index, order_number, product_id, referral_id, promotion_id, clip_id,
      influencer_id, seller_id, source, commission_rate_bps, eligible_amount, return_window_days, clicked_at, created_at
    )
    SELECT ${order.id}, (cart.ordinal - 1)::int, ${order.orderNumber}, candidate.product_id,
      candidate.referral_id, candidate.promotion_id, candidate.clip_id, candidate.influencer_id,
      candidate.seller_id, candidate.source, candidate.commission_bps,
      (cart.item->>'price')::int * (cart.item->>'quantity')::int, ${returnDays}, candidate.clicked_at, ${timestamp}::timestamptz
    FROM jsonb_array_elements(${JSON.stringify(items)}::jsonb) WITH ORDINALITY AS cart(item, ordinal)
    CROSS JOIN LATERAL (
      SELECT referral.id AS referral_id, referral.source, referral.clicked_at, offer.product_id, offer.commission_bps,
        promotion.id AS promotion_id, clip.id AS clip_id, profile.id AS influencer_id,
        seller.id AS seller_id
      ${eligiblePromotionJoins}
      JOIN influencer_referrals referral ON referral.promotion_id = promotion.id
        AND referral.product_id = product.id
      WHERE product.id = (cart.item->>'productId')::uuid AND referral.buyer_id = ${order.mobileUserId}
        AND creator.id <> ${order.mobileUserId} AND seller_owner.id <> ${order.mobileUserId}
        AND referral.clicked_at <= ${timestamp}::timestamptz AND referral.expires_at > ${timestamp}::timestamptz
        AND ${eligibility(order.createdAt)}
      ORDER BY referral.clicked_at DESC, referral.ordinal DESC
      LIMIT 1 FOR SHARE OF promotion, offer, clip
    ) AS candidate
  `);
}
