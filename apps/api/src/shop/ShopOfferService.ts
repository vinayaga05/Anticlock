import { createHash, createHmac, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type {
  CreateShopOffer,
  ManagedShopOffer,
  ShopBranch,
  ShopOffer,
  ShopOfferClaim,
  ShopOfferKind,
  ShopOfferStatus,
  ShopMerchantMetrics,
} from '@anticlock/contracts';
import { db } from '../db/client.js';
import { ApiError } from '../lib/httpError.js';
import { shopProviderVisibility } from './shopDiscoveryVisibility.js';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Executor = typeof db | Transaction;
type BranchRow = ShopBranch & { latitude: number; longitude: number };
type OfferRow = {
  id: string;
  provider_id: string;
  shop_name: string;
  branch_id: string;
  branch_name: string;
  address: string;
  city: string;
  area: string | null;
  latitude: number;
  longitude: number;
  title: string;
  terms: string;
  kind: ShopOfferKind;
  status: ShopOfferStatus;
  starts_at: Date;
  ends_at: Date;
  product_id: string | null;
  quantity: number | null;
  remaining: number | null;
  viewer_claim: ShopOffer['viewerClaim'];
  claim_count: number;
  redemption_count: number;
  report_count: number;
  review_note: string | null;
};
type ClaimRow = { id: string; expires_at: Date; redeemed_at: Date | null };
type OfferSearch = { providerId?: string; city?: string; area?: string; search?: string; latitude?: number; longitude?: number };

const claimDurationMs = 5 * 60 * 1000;
const branchRadiusMeters = 150;
const maxAccuracyMeters = 100;
export const inStoreOffersEnabled = () => process.env.KNOCK_SHOP_IN_STORE_OFFERS === 'true';
const missingOffer = () => new ApiError(404, 'offer_not_found', 'This offer is unavailable.');
const codeDigest = (code: string) => createHash('sha256').update(code).digest('hex');
const codeForId = (id: string) =>
  createHmac('sha256', process.env.JWT_SECRET?.trim() || 'anticlock-dev-shop-offer-secret')
    .update(`knock:shop-offer:${id}`).digest('hex').slice(0, 12).toUpperCase();

function publicOffer(row: OfferRow): ShopOffer {
  return {
    id: row.id,
    providerId: row.provider_id,
    shopName: row.shop_name,
    branch: { id: row.branch_id, name: row.branch_name, address: row.address, area: row.area, city: row.city },
    title: row.title,
    terms: row.terms,
    kind: row.kind,
    status: row.status,
    startsAt: new Date(row.starts_at).toISOString(),
    endsAt: new Date(row.ends_at).toISOString(),
    quantity: row.quantity,
    remaining: row.remaining,
    productId: row.product_id,
    viewerClaim: row.viewer_claim,
  };
}

function managedOffer(row: OfferRow): ManagedShopOffer {
  return {
    ...publicOffer(row),
    claimCount: row.claim_count,
    redemptionCount: row.redemption_count,
    reportCount: row.report_count,
    reviewNote: row.review_note,
  };
}

function offerColumns(viewerId?: string) {
  return sql`o.*, providers.name AS shop_name, b.name AS branch_name, b.address, b.city, b.area,
    b.latitude, b.longitude,
    CASE WHEN o.quantity IS NOT NULL THEN GREATEST(o.quantity - (
      SELECT count(*)::int FROM shop_offer_claims c WHERE c.offer_id = o.id
        AND (c.redeemed_at IS NOT NULL OR c.expires_at > clock_timestamp())
    ), 0) ELSE NULL END AS remaining,
    ${viewerId ? sql`(SELECT CASE WHEN c.redeemed_at IS NOT NULL THEN 'redeemed' ELSE 'active' END
        FROM shop_offer_claims c WHERE c.offer_id = o.id AND c.buyer_id = ${viewerId}
          AND (c.redeemed_at IS NOT NULL OR c.expires_at > clock_timestamp())
        ORDER BY c.redeemed_at DESC NULLS LAST, c.created_at DESC LIMIT 1)` : sql`NULL`} AS viewer_claim`;
}

const offerJoins = sql`FROM shop_offers o
  JOIN providers ON providers.id = o.provider_id
  JOIN shop_branches b ON b.id = o.branch_id`;
const managedColumns = sql`(SELECT count(*)::int FROM shop_offer_claims WHERE offer_id = o.id) AS claim_count,
    (SELECT count(*)::int FROM shop_offer_claims WHERE offer_id = o.id AND redeemed_at IS NOT NULL) AS redemption_count,
    (SELECT count(*)::int FROM shop_offer_reports WHERE offer_id = o.id) AS report_count`;

function publicFilter(viewerId?: string) {
  return sql`${shopProviderVisibility(viewerId)} AND o.status = 'active'
    AND o.starts_at <= clock_timestamp() AND o.ends_at > clock_timestamp()
    AND EXISTS (SELECT 1 FROM shop_branches branch WHERE branch.id = o.branch_id AND branch.archived_at IS NULL)
    AND CASE WHEN o.kind = 'in_store' THEN ${inStoreOffersEnabled()} ELSE EXISTS (
      SELECT 1 FROM products p WHERE p.id = o.product_id AND p.author_provider_id = o.provider_id
        AND p.status = 'published' AND p.review_status = 'approved'
        AND p.requested_visibility = 'public' AND p.fulfillment_type = 'physical' AND p.inventory > 0
    ) END`;
}

function distanceMeters(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const latitude = radians(b.latitude - a.latitude);
  const longitude = radians(b.longitude - a.longitude);
  const h = Math.sin(latitude / 2) ** 2 +
    Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(longitude / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

export class ShopOfferService {
  async list(query: OfferSearch, viewerId?: string) {
    const { providerId, city, area, search, latitude, longitude } = query;
    const locality = city && area ? sql`AND lower(b.city) = lower(${city}) AND lower(b.area) = lower(${area})`
      : city ? sql`AND lower(b.city) = lower(${city})`
      : area ? sql`AND (lower(b.city) = lower(${area}) OR lower(b.area) = lower(${area}))` : sql``;
    const distance = !city && !area && latitude != null && longitude != null
      ? sql`12742 * asin(sqrt(least(1.0, power(sin(radians(b.latitude - ${latitude}) / 2), 2)
        + cos(radians(${latitude}::double precision)) * cos(radians(b.latitude))
          * power(sin(radians(b.longitude - ${longitude}) / 2), 2))))` : undefined;
    const rows = await db.execute<OfferRow>(sql`SELECT ${offerColumns(viewerId)} ${offerJoins}
      WHERE ${publicFilter(viewerId)}
      ${providerId ? sql`AND o.provider_id = ${providerId}` : sql``}
      ${locality}
      ${distance ? sql`AND ${distance} <= 25` : sql``}
      ${search ? sql`AND strpos(lower(concat_ws(' ', o.title, providers.name, o.terms)), lower(${search})) > 0` : sql``}
      ORDER BY ${distance ? sql`${distance},` : sql``} o.starts_at DESC, o.id DESC LIMIT 50`);
    return rows.map(publicOffer);
  }

  async get(offerId: string, viewerId?: string, executor: Executor = db) {
    const [row] = await executor.execute<OfferRow>(sql`SELECT ${offerColumns(viewerId)} ${offerJoins}
      WHERE o.id = ${offerId} AND ${publicFilter(viewerId)}`);
    if (!row) throw missingOffer();
    return publicOffer(row);
  }

  async report(offerId: string, buyerId: string, details: string) {
    await this.get(offerId, buyerId);
    await db.execute(sql`INSERT INTO shop_offer_reports (offer_id, reporter_id, details)
      VALUES (${offerId}, ${buyerId}, ${details})
      ON CONFLICT (offer_id, reporter_id) DO UPDATE SET details = excluded.details`);
  }

  private async requireManager(executor: Executor, providerId: string, managerId: string) {
    const [row] = await executor.execute(sql`SELECT providers.id FROM providers
      WHERE providers.id = ${providerId} AND providers.status = 'active'
        AND providers.listing_review_status = 'approved'
        AND EXISTS (SELECT 1 FROM mobile_users WHERE id = ${managerId} AND is_active)
        AND (providers.mobile_user_id = ${managerId} OR EXISTS (
          SELECT 1 FROM provider_memberships m WHERE m.provider_id = providers.id
            AND m.mobile_user_id = ${managerId} AND m.role IN ('owner', 'admin')
        )) FOR SHARE OF providers`);
    if (!row) throw new ApiError(403, 'forbidden', 'An approved business and a shop manager are required.');
  }

  async recordStorefrontView(providerId: string, viewerId: string, fromSearch: boolean) {
    await db.execute(sql`INSERT INTO shop_storefront_views (provider_id, viewer_id, viewed_on, from_search)
      SELECT providers.id, ${viewerId}, (clock_timestamp() AT TIME ZONE 'Asia/Kolkata')::date, ${fromSearch}
      FROM providers WHERE providers.id = ${providerId} AND providers.mobile_user_id <> ${viewerId}
        AND ${shopProviderVisibility(viewerId)}
        AND NOT EXISTS (SELECT 1 FROM provider_memberships m WHERE m.provider_id = providers.id
          AND m.mobile_user_id = ${viewerId})
      ON CONFLICT (provider_id, viewer_id, viewed_on)
      DO UPDATE SET from_search = shop_storefront_views.from_search OR excluded.from_search`);
  }

  async metrics(providerId: string, managerId: string): Promise<ShopMerchantMetrics> {
    await this.requireManager(db, providerId, managerId);
    const [row] = await db.execute<ShopMerchantMetrics>(sql`
      SELECT
        (SELECT count(*)::int FROM shop_storefront_views WHERE provider_id = ${providerId}) AS "storefrontViews",
        (SELECT count(*)::int FROM shop_storefront_views WHERE provider_id = ${providerId} AND from_search) AS "searchViews",
        (SELECT count(*)::int FROM shop_quote_recipients WHERE business_id = ${providerId}) AS enquiries,
        (SELECT count(*)::int FROM shop_quote_recipients WHERE business_id = ${providerId} AND reply_id IS NOT NULL) AS replies,
        (SELECT round(avg(extract(epoch FROM r.reply_first_at - e.created_at) / 60))::int
          FROM shop_quote_recipients r JOIN shop_quote_enquiries e ON e.id = r.enquiry_id
          WHERE r.business_id = ${providerId}) AS "averageReplyMinutes",
        (SELECT count(*)::int FROM orders paid WHERE paid.payment_status = 'paid' AND EXISTS (
          SELECT 1 FROM jsonb_array_elements(paid.items) item JOIN products p ON p.id::text = item->>'productId'
          WHERE p.author_provider_id = ${providerId}
        )) AS "paidOrders",
        (SELECT count(*)::int FROM shop_offer_claims c JOIN shop_offers o ON o.id = c.offer_id
          WHERE o.provider_id = ${providerId}) AS claims,
        (SELECT count(*)::int FROM shop_offer_claims c JOIN shop_offers o ON o.id = c.offer_id
          WHERE o.provider_id = ${providerId} AND c.redeemed_at IS NOT NULL) AS redemptions`);
    return row!;
  }

  async listManaged(providerId: string, managerId: string) {
    await this.requireManager(db, providerId, managerId);
    const [rows, branches] = await Promise.all([
      db.execute<OfferRow>(sql`SELECT ${offerColumns()}, ${managedColumns} ${offerJoins}
        WHERE o.provider_id = ${providerId} ORDER BY o.created_at DESC LIMIT 100`),
      db.execute<ShopBranch>(sql`SELECT id, name, address, city, area FROM shop_branches
        WHERE provider_id = ${providerId} AND archived_at IS NULL ORDER BY name, id`),
    ]);
    return { offers: rows.map(managedOffer), branches: Array.from(branches), inStoreEnabled: inStoreOffersEnabled() };
  }

  async createBranch(providerId: string, managerId: string, branch: Omit<BranchRow, 'id' | 'area'> & { area?: string }) {
    return db.transaction(async tx => {
      await this.requireManager(tx, providerId, managerId);
      const [created] = await tx.execute<ShopBranch>(sql`INSERT INTO shop_branches
        (provider_id, name, address, city, area, latitude, longitude)
        VALUES (${providerId}, ${branch.name}, ${branch.address}, ${branch.city},
          ${branch.area ?? null}, ${branch.latitude}, ${branch.longitude})
        RETURNING id, name, address, city, area`);
      return created!;
    });
  }

  async archiveBranch(providerId: string, managerId: string, branchId: string) {
    await db.transaction(async tx => {
      await this.requireManager(tx, providerId, managerId);
      const [branch] = await tx.execute(sql`SELECT id FROM shop_branches
        WHERE id = ${branchId} AND provider_id = ${providerId} AND archived_at IS NULL FOR UPDATE`);
      if (!branch) throw new ApiError(404, 'branch_not_found', 'This branch is unavailable.');
      const [offer] = await tx.execute(sql`SELECT id FROM shop_offers
        WHERE branch_id = ${branchId} AND status IN ('pending_review', 'active')
          AND ends_at > clock_timestamp() LIMIT 1`);
      if (offer) throw new ApiError(409, 'branch_has_offers', 'Disable the branch’s upcoming and active offers before archiving it.');
      await tx.execute(sql`UPDATE shop_branches SET archived_at = clock_timestamp() WHERE id = ${branchId}`);
    });
  }

  async create(providerId: string, managerId: string, offer: CreateShopOffer) {
    if (Date.parse(offer.endsAt) <= Date.now()) {
      throw new ApiError(400, 'offer_expired', 'Set an end date in the future.');
    }
    if (offer.kind === 'in_store' && !inStoreOffersEnabled()) {
      throw new ApiError(409, 'redemption_unavailable', 'In-store redemption is currently unavailable.');
    }
    return db.transaction(async tx => {
      await this.requireManager(tx, providerId, managerId);
      const branch = await tx.execute(sql`SELECT id FROM shop_branches
        WHERE id = ${offer.branchId} AND provider_id = ${providerId} AND archived_at IS NULL FOR SHARE`);
      if (!branch.length) throw new ApiError(400, 'invalid_branch', 'Choose a branch owned by this shop.');
      const productId = offer.kind === 'online' ? offer.productId : null;
      if (productId) {
        const product = await tx.execute(sql`SELECT id FROM products WHERE id = ${productId}
          AND author_provider_id = ${providerId} AND status = 'published' AND review_status = 'approved'
          AND requested_visibility = 'public' AND fulfillment_type = 'physical'`);
        if (!product.length) throw new ApiError(400, 'invalid_product', 'Choose a published physical product from this shop.');
      }
      const [created] = await tx.execute<{ id: string }>(sql`INSERT INTO shop_offers
        (provider_id, branch_id, product_id, title, terms, kind, starts_at, ends_at, quantity)
        VALUES (${providerId}, ${offer.branchId}, ${productId}, ${offer.title}, ${offer.terms}, ${offer.kind},
          ${offer.startsAt}::timestamptz, ${offer.endsAt}::timestamptz, ${offer.kind === 'in_store' ? offer.quantity : null}) RETURNING id`);
      return created!.id;
    });
  }

  async disable(providerId: string, managerId: string, offerId: string) {
    await db.transaction(async tx => {
      await this.requireManager(tx, providerId, managerId);
      const rows = await tx.execute(sql`UPDATE shop_offers SET status = 'disabled'
        WHERE id = ${offerId} AND provider_id = ${providerId} RETURNING id`);
      if (!rows.length) throw missingOffer();
    });
  }

  async claim(offerId: string, buyerId: string, location: { latitude: number; longitude: number; accuracy: number }): Promise<ShopOfferClaim> {
    return db.transaction(async tx => {
      const locked = await tx.execute(sql`SELECT id FROM shop_offers WHERE id = ${offerId} FOR UPDATE`);
      if (!locked.length) throw missingOffer();
      const [offer] = await tx.execute<OfferRow>(sql`SELECT ${offerColumns(buyerId)} ${offerJoins}
        WHERE o.id = ${offerId} AND o.kind = 'in_store' AND ${publicFilter(buyerId)}`);
      if (!offer) throw missingOffer();
      if (location.accuracy > maxAccuracyMeters) {
        throw new ApiError(422, 'location_accuracy', 'Turn on precise location and try again at the shop.');
      }
      if (distanceMeters(offer, location) + location.accuracy > branchRadiusMeters) {
        throw new ApiError(422, 'wrong_branch', 'Move closer to the branch named in the offer.');
      }
      const [prior] = await tx.execute<ClaimRow>(sql`SELECT id, expires_at, redeemed_at
        FROM shop_offer_claims WHERE offer_id = ${offerId} AND buyer_id = ${buyerId}
          AND (redeemed_at IS NOT NULL OR expires_at > clock_timestamp())
        ORDER BY redeemed_at DESC NULLS LAST, created_at DESC LIMIT 1`);
      if (prior?.redeemed_at) throw new ApiError(409, 'already_redeemed', 'You already redeemed this offer.');
      if (prior) return { code: codeForId(prior.id), expiresAt: new Date(prior.expires_at).toISOString() };
      if (!offer.remaining) throw new ApiError(409, 'offer_exhausted', 'This offer is currently out of stock.');
      const expiresAt = new Date(Math.min(Date.now() + claimDurationMs, new Date(offer.ends_at).getTime())).toISOString();
      const id = randomUUID();
      const code = codeForId(id);
      await tx.execute(sql`INSERT INTO shop_offer_claims (id, offer_id, buyer_id, code_digest, expires_at)
        VALUES (${id}, ${offerId}, ${buyerId}, ${codeDigest(code)}, ${expiresAt}::timestamptz)`);
      return { code, expiresAt };
    });
  }

  async redeem(providerId: string, managerId: string, branchId: string, code: string) {
    if (!inStoreOffersEnabled()) throw missingOffer();
    return db.transaction(async tx => {
      await this.requireManager(tx, providerId, managerId);
      const [match] = await tx.execute<{ offer_id: string; id: string; title: string; buyer_id: string }>(sql`
        SELECT c.offer_id, c.id, c.buyer_id, o.title FROM shop_offer_claims c
        JOIN shop_offers o ON o.id = c.offer_id
        WHERE c.code_digest = ${codeDigest(code)} AND o.provider_id = ${providerId} AND o.branch_id = ${branchId}
        FOR UPDATE OF o`);
      if (!match) throw new ApiError(404, 'invalid_code', 'That code is unavailable for this shop.');
      const [redeemed] = await tx.execute<{ redeemed_at: Date }>(sql`UPDATE shop_offer_claims c
        SET redeemed_at = clock_timestamp()
        WHERE c.id = ${match.id} AND c.redeemed_at IS NULL AND c.expires_at > clock_timestamp()
          AND EXISTS (SELECT 1 FROM shop_offers o JOIN providers ON providers.id = o.provider_id
            WHERE o.id = ${match.offer_id} AND ${publicFilter(match.buyer_id)})
          AND EXISTS (SELECT 1 FROM mobile_users WHERE id = ${match.buyer_id} AND is_active)
        RETURNING redeemed_at`);
      if (!redeemed) throw new ApiError(409, 'invalid_code', 'That code has expired, was used, or is no longer available.');
      return { title: match.title, redeemedAt: new Date(redeemed.redeemed_at).toISOString() };
    });
  }

  async adminList(status?: ShopOfferStatus) {
    const rows = await db.execute<OfferRow>(sql`SELECT ${offerColumns()}, ${managedColumns} ${offerJoins}
      ${status ? sql`WHERE o.status = ${status}` : sql``}
      ORDER BY report_count DESC, o.created_at DESC LIMIT 100`);
    return rows.map(managedOffer);
  }

  async adminReports(offerId: string) {
    const reports = await db.execute<{ details: string; created_at: Date }>(sql`
      SELECT details, created_at FROM shop_offer_reports
      WHERE offer_id = ${offerId} ORDER BY created_at DESC LIMIT 100`);
    return reports.map(report => ({ details: report.details, createdAt: new Date(report.created_at).toISOString() }));
  }

  async review(offerId: string, adminId: string, status: Exclude<ShopOfferStatus, 'pending_review'>, note?: string) {
    const [row] = await db.execute(sql`UPDATE shop_offers SET status = ${status}, review_note = ${note ?? null},
      reviewed_at = clock_timestamp(), reviewed_by = ${adminId}
      WHERE id = ${offerId} AND (status = 'pending_review' OR ${status} = 'disabled')
        AND (${status} <> 'active' OR ends_at > clock_timestamp())
        AND (${status} <> 'active' OR EXISTS (SELECT 1 FROM shop_branches
          WHERE shop_branches.id = shop_offers.branch_id AND archived_at IS NULL))
      RETURNING id`);
    if (!row) throw new ApiError(409, 'offer_review_changed', 'The offer expired or is no longer awaiting review.');
  }
}

export const shopOfferService = new ShopOfferService();
