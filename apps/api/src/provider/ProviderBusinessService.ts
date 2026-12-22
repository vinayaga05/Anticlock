import { liveReferredProvider } from './referredListingAccess.js';
import { and, asc, desc, eq, gte, inArray, lte, ne, or, sql, type SQL } from 'drizzle-orm';
import type {
  MarketplaceProviderCard,
  MarketplaceProviderListQuery,
  ProviderBusinessDetail,
  ProviderBusinessSummary,
  UpdateProviderBusinessRequest,
} from '@anticlock/contracts';
import { db } from '../db/client.js';
import { mediaService } from '../media/MediaService.js';
import { resolveMarketplaceMedia } from './marketplaceMedia.js';
import { serviceOfferingView } from './serviceOfferingView.js';
import {
  bookings,
  contentPosts,
  businessReviews,
  mobileUserBlocks,
  mobileUsers,
  providerMemberships,
  providerServiceOfferings,
  providers,
  serviceCategories,
} from '../db/schema.js';

type ProviderRow = typeof providers.$inferSelect;

const ACTIVE_BOOKING_STATUSES = [
  'pending',
  'confirmed',
  'reschedule_requested',
];
const MANAGE_ROLES = new Set(['owner', 'admin']);

function appError(message: string, code: string, status: 400 | 403 | 404 | 409) {
  return Object.assign(new Error(message), { code, status });
}

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function num(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return null;
}

function httpUrl(value: unknown): string | null {
  return typeof value === 'string' && /^https?:\/\//i.test(value) ? value : null;
}

/** Public-safe view of a provider's stored profile (never KYC data). */
export function publicProfileView(row: Pick<ProviderRow, 'publicProfile'>) {
  const pp = obj(row.publicProfile);
  const common = obj(pp.common);
  const basic = obj(common.basic);
  const location = obj(common.location);
  const profile = obj(common.profile);
  const availability = obj(common.availability);
  const services = obj(common.services);
  const modes: Array<'center' | 'home' | 'online'> = [];
  if (services.atLocation === true) modes.push('center');
  if (services.homeVisit === true) modes.push('home');
  if (services.online === true) modes.push('online');
  const coverUrls = Array.isArray(pp.coverUrls) ? pp.coverUrls : [];
  return {
    description: str(profile.description),
    contactPerson: str(basic.contactPerson),
    mobile: str(basic.mobile),
    email: str(basic.email),
    address: str(location.address),
    city: str(location.city),
    latitude: num(location.latitude),
    longitude: num(location.longitude),
    pincode: str(location.pincode),
    temporarilyUnavailable: availability.temporarilyUnavailable === true,
    area: str(location.area),
    pricingStartsAt: num(services.pricingStartsAt),
    workingDays: Array.isArray(availability.workingDays)
      ? availability.workingDays.filter((d): d is string => typeof d === 'string')
      : [],
    openingTime: str(availability.openingTime),
    closingTime: str(availability.closingTime),
    modes: modes.length ? modes : (['center'] as Array<'center' | 'home' | 'online'>),
    avatarUrl: httpUrl(pp.avatarUrl) ?? httpUrl(basic.logoUrl),
    coverUrl: httpUrl(coverUrls[0]),
  };
}

async function loadOfferings(providerIds: string[], publishedOnly = false) {
  if (!providerIds.length) return [];
  return db
    .select({
      providerId: providerServiceOfferings.providerId,
      categoryId: providerServiceOfferings.categoryId,
      pricingStartsAt: providerServiceOfferings.pricingStartsAt,
      metadata: providerServiceOfferings.metadata,
      name: serviceCategories.name,
      treeId: serviceCategories.treeId,
      parentId: serviceCategories.parentId,
      actionType: serviceCategories.actionType,
    })
    .from(providerServiceOfferings)
    .innerJoin(serviceCategories, eq(providerServiceOfferings.categoryId, serviceCategories.id))
    .where(and(
      inArray(providerServiceOfferings.providerId, providerIds),
      publishedOnly ? eq(serviceCategories.status, 'published') : undefined,
    ))
    .orderBy(asc(providerServiceOfferings.createdAt), asc(providerServiceOfferings.categoryId));
}

async function loadRatings(ids: string[]) {
  if (!ids.length) return new Map<string, { rating: number; reviewCount: number }>();
  const rows = await db.select({
    id: businessReviews.providerId,
    rating: sql<number>`avg(${businessReviews.rating})::float`,
    reviewCount: sql<number>`count(*)::int`,
  }).from(businessReviews).where(inArray(businessReviews.providerId, ids)).groupBy(businessReviews.providerId);
  return new Map(rows.map(row => [row.id, { rating: row.rating, reviewCount: row.reviewCount }]));
}

export function loadMarketplaceMedia(
  rows: Pick<ProviderRow, 'id' | 'isPrivate' | 'publicProfile'>[],
  resolve: Parameters<typeof resolveMarketplaceMedia>[1] = (id, kind) =>
    mediaService.getPublicContentDeliveryUrl(id, kind),
) {
  return resolveMarketplaceMedia(
    rows,
    resolve,
    intros => db.select({
      providerId: contentPosts.authorProviderId,
      mediaId: contentPosts.duplicateClusterId,
    }).from(contentPosts).where(and(
      eq(contentPosts.format, 'clip'),
      inArray(contentPosts.authorProviderId, intros.map(intro => intro.providerId)),
      inArray(contentPosts.duplicateClusterId, [...new Set(intros.map(intro => intro.mediaId))]),
      or(
        ne(contentPosts.status, 'published'),
        ne(contentPosts.visibility, 'public'),
        lte(contentPosts.expiresAt, new Date()),
      ),
    )),
  );
}

export function toCard(
  row: Pick<ProviderRow, 'id' | 'name' | 'providerKind' | 'publicProfile' | 'createdAt' | 'listingReviewStatus'>,
  offerings: Awaited<ReturnType<typeof loadOfferings>>,
  stats: { rating: number; reviewCount: number } | undefined,
  media?: { avatarUrl: string | null; coverUrl: string | null; introVideoUrl: string | null },
  query: Pick<MarketplaceProviderListQuery, 'categoryId' | 'treeId'> = {},
): MarketplaceProviderCard {
  const view = publicProfileView(row);
  const mine = offerings.filter(o => o.providerId === row.id).map(offering => ({
    ...offering,
    ...serviceOfferingView(offering, view.modes),
  }));
  const scoped = query.treeId ? mine.filter(offering => offering.treeId === query.treeId) : mine;
  const categoryId = query.categoryId;
  const matched = categoryId
    ? scoped.find(offering => offering.categoryId === categoryId)
      ?? scoped.find(offering => offering.parentId === categoryId)
      ?? scoped.find(offering => !offering.typed && offering.categoryId.startsWith(`${categoryId}.`))
    : undefined;
  const visible = matched ? [matched] : scoped;
  const offeringPrices = visible
    .map(offering => offering.publicTerms.price)
    .filter((p): p is number => typeof p === 'number');
  const pilotOnly = visible.length > 0 && visible.every(offering => offering.typed);
  const showAddress = !pilotOnly || visible.some(offering => offering.publicTerms.available && offering.publicTerms.modes.includes('center'));
  const availableModes = [...new Set(visible.filter(offering => offering.publicTerms.available).flatMap(offering => offering.publicTerms.modes))];
  const useOfferingTerms = !!matched || !!query.treeId || mine.some(offering => offering.typed);
  const lowestPrice = offeringPrices.length ? Math.min(...offeringPrices) : null;
  return {
    id: row.id,
    name: row.name,
    providerKind: row.providerKind as MarketplaceProviderCard['providerKind'],
    categoryIds: mine.map(o => o.categoryId),
    categories: mine.map(o => ({
      id: o.categoryId,
      name: o.name,
      treeId: o.treeId,
      actionType: o.actionType ?? null,
    })),
    ...(matched ? { matchedCategoryId: matched.categoryId } : {}),
    ...(matched?.publicTerms.serviceDetails ? { serviceDetails: matched.publicTerms.serviceDetails } : {}),
    city: view.city,
    area: view.area,
    latitude: showAddress ? view.latitude : null,
    longitude: showAddress ? view.longitude : null,
    pincode: view.pincode,
    temporarilyUnavailable: view.temporarilyUnavailable || (matched?.publicTerms.available === false),
    rating: stats?.rating ?? 0,
    reviewCount: stats?.reviewCount ?? 0,
    description: view.description,
    priceFrom: useOfferingTerms ? lowestPrice : view.pricingStartsAt ?? lowestPrice,
    avatarUrl: media?.avatarUrl ?? view.avatarUrl,
    coverUrl: media?.coverUrl ?? view.coverUrl,
    introVideoUrl: media?.introVideoUrl ?? null,
    modes: useOfferingTerms ? availableModes : view.modes,
    workingDays: view.workingDays,
    openingTime: view.openingTime,
    closingTime: view.closingTime,
    verified: row.listingReviewStatus === 'approved',
    reviewStatus: row.listingReviewStatus,
    createdAt: row.createdAt.toISOString(),
  };
}

const marketplaceApplication = sql`(
  (${providers.listingReviewStatus} = 'approved' AND EXISTS (
    SELECT 1 FROM provider_applications a WHERE a.id = ${providers.sourceApplicationId}
      AND a.mobile_user_id = ${providers.mobileUserId} AND a.status = 'approved' AND a.business_type = 'SERVICE_PROVIDER'
  )) OR ${liveReferredProvider}
)`;

export class ProviderBusinessService {
  /**
   * Approved, active businesses with at least one service, for marketplace
   * search and category listings. Inactive owners are excluded.
   */
  async listMarketplaceProviders(
    query: MarketplaceProviderListQuery,
    viewerUserId?: string,
  ): Promise<{ data: MarketplaceProviderCard[]; nextOffset: number | null }> {
    const limit = query.limit ?? 20;
    const offset = query.offset ?? 0;
    const conditions: SQL[] = [
      eq(providers.businessType, 'SERVICE_PROVIDER'),
      eq(providers.isPrivate, false),
      marketplaceApplication,
      eq(providers.status, 'active'),
      eq(mobileUsers.isActive, true),
      sql`EXISTS (
        SELECT 1 FROM provider_service_offerings o JOIN service_categories c ON c.id = o.category_id
        WHERE o.provider_id = ${providers.id} AND c.status = 'published'
      )`,
    ];
    if (viewerUserId) {
      conditions.push(sql`NOT EXISTS (
        SELECT 1 FROM mobile_user_blocks b
        WHERE b.blocker_mobile_user_id = ${viewerUserId}
          AND (b.blocked_provider_id = ${providers.id}
            OR b.blocked_mobile_user_id = ${providers.mobileUserId})
      )`);
    }
    if (query.categoryId || query.treeId) {
      conditions.push(sql`EXISTS (
        SELECT 1 FROM provider_service_offerings o JOIN service_categories c ON c.id = o.category_id
        WHERE o.provider_id = ${providers.id} AND c.status = 'published'
          ${query.categoryId ? sql`AND (
            c.id = ${query.categoryId} OR c.parent_id = ${query.categoryId}
            OR (NOT (coalesce(o.metadata, '{}'::jsonb) ? 'serviceDetails') AND starts_with(c.id, ${`${query.categoryId}.`}))
          )` : sql.empty()}
          ${query.treeId ? sql`AND c.tree_id = ${query.treeId}` : sql.empty()}
      )`);
    }
    if (query.city?.trim()) {
      conditions.push(
        sql`(${providers.publicProfile} -> 'common' -> 'location' ->> 'city') ILIKE ${query.city.trim()}`,
      );
    }
    const q = query.q?.trim();
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, m => `\\${m}`)}%`;
      conditions.push(sql`(
        ${providers.name} ILIKE ${like}
        OR (${providers.publicProfile} -> 'common' -> 'location' ->> 'city') ILIKE ${like}
        OR (${providers.publicProfile} -> 'common' -> 'location' ->> 'area') ILIKE ${like}
        OR (${providers.publicProfile} -> 'common' -> 'profile' ->> 'description') ILIKE ${like}
        OR EXISTS (
          SELECT 1 FROM provider_service_offerings o
          JOIN service_categories c ON c.id = o.category_id
          WHERE o.provider_id = ${providers.id} AND c.status = 'published'
            AND (c.name ILIKE ${like} OR c.id ILIKE ${like})
        )
      )`);
    }

    const rows = await db
      .select({ provider: providers })
      .from(providers)
      .innerJoin(mobileUsers, eq(providers.mobileUserId, mobileUsers.id))
      .where(and(...conditions))
      .orderBy(desc(providers.createdAt), asc(providers.id))
      .limit(limit + 1)
      .offset(offset);

    const page = rows.slice(0, limit).map(r => r.provider);
    const [offerings, ratings, media] = await Promise.all([
      loadOfferings(page.map(p => p.id), true),
      loadRatings(page.map(p => p.id)),
      loadMarketplaceMedia(page),
    ]);
    return {
      data: page.map(p => toCard(p, offerings, ratings.get(p.id), media.get(p.id), query)),
      nextOffset: rows.length > limit ? offset + limit : null,
    };
  }

  private async marketplaceRow(providerId: string, viewerUserId?: string) {
    if (!/^[0-9a-f-]{36}$/i.test(providerId)) {
      throw appError('Provider not found', 'not_found', 404);
    }
    const [row] = await db
      .select({ provider: providers })
      .from(providers)
      .innerJoin(mobileUsers, eq(providers.mobileUserId, mobileUsers.id))
      .where(
        and(
          eq(providers.id, providerId),
          eq(providers.businessType, 'SERVICE_PROVIDER'),
          eq(providers.isPrivate, false),
          marketplaceApplication,
          eq(providers.status, 'active'),
          eq(mobileUsers.isActive, true),
          viewerUserId
            ? sql`NOT EXISTS (
                SELECT 1 FROM ${mobileUserBlocks} b
                WHERE b.blocker_mobile_user_id = ${viewerUserId}
                  AND (b.blocked_provider_id = ${providers.id}
                    OR b.blocked_mobile_user_id = ${providers.mobileUserId})
              )`
            : undefined,
        ),
      )
      .limit(1);
    if (!row) throw appError('Provider not found', 'not_found', 404);
    return row.provider;
  }

  // Fallback lookup uses the same visibility and block checks, without rebuilding the card.
  async getMarketplacePlace(providerId: string, viewerUserId?: string) {
    const provider = await this.marketplaceRow(providerId, viewerUserId);
    const { city, area, address, pincode } = publicProfileView(provider);
    return { id: provider.id, name: provider.name, city, area, address, pincode };
  }

  async getMarketplaceProvider(
    providerId: string,
    viewerUserId?: string,
  ): Promise<MarketplaceProviderCard> {
    const provider = await this.marketplaceRow(providerId, viewerUserId);
    const [offerings, ratings, media] = await Promise.all([
      loadOfferings([providerId], true),
      loadRatings([providerId]),
      loadMarketplaceMedia([provider]),
    ]);
    return toCard(provider, offerings, ratings.get(providerId), media.get(providerId));
  }

  /** Throws 404 unless the user is a member of an active business. */
  private async requireMembership(mobileUserId: string, providerId: string, manage = false) {
    if (!/^[0-9a-f-]{36}$/i.test(providerId)) {
      throw appError('Business not found', 'not_found', 404);
    }
    const [row] = await db
      .select({ provider: providers, role: providerMemberships.role })
      .from(providerMemberships)
      .innerJoin(providers, eq(providerMemberships.providerId, providers.id))
      .where(
        and(
          eq(providerMemberships.mobileUserId, mobileUserId),
          eq(providerMemberships.providerId, providerId),
          eq(providers.status, 'active'),
        ),
      )
      .limit(1);
    if (!row) throw appError('Business not found', 'not_found', 404);
    if (manage && !MANAGE_ROLES.has(row.role)) {
      throw appError('Only owners and admins can edit this business', 'forbidden', 403);
    }
    return row;
  }

  private async bookingCounts(providerIds: string[]) {
    if (!providerIds.length) return new Map<string, { total: number; upcoming: number }>();
    const rows = await db
      .select({
        providerId: bookings.providerId,
        total: sql<number>`count(*)::int`,
        upcoming: sql<number>`count(*) FILTER (WHERE ${bookings.startsAt} >= now() AND ${bookings.status} IN ('pending','confirmed','reschedule_requested'))::int`,
      })
      .from(bookings)
      .where(and(inArray(bookings.providerId, providerIds), ne(bookings.status, 'awaiting_payment')))
      .groupBy(bookings.providerId);
    return new Map(rows.map(r => [r.providerId!, { total: r.total, upcoming: r.upcoming }]));
  }

  private toSummary(
    row: ProviderRow,
    role: string,
    offerings: Awaited<ReturnType<typeof loadOfferings>>,
    counts: Map<string, { total: number; upcoming: number }>,
  ): ProviderBusinessSummary {
    const mine = offerings.filter(o => o.providerId === row.id);
    const c = counts.get(row.id) ?? { total: 0, upcoming: 0 };
    return {
      id: row.id,
      name: row.name,
      providerKind: row.providerKind as ProviderBusinessSummary['providerKind'],
      status: row.status,
      role,
      applicationId: row.sourceApplicationId ?? null,
      avatarUrl: publicProfileView(row).avatarUrl,
      categories: mine.map(o => ({ id: o.categoryId, name: o.name, treeId: o.treeId })),
      counts: { services: mine.length, upcomingBookings: c.upcoming, totalBookings: c.total },
      createdAt: row.createdAt.toISOString(),
    };
  }

  async listMyBusinesses(mobileUserId: string): Promise<ProviderBusinessSummary[]> {
    const rows = await db
      .select({ provider: providers, role: providerMemberships.role })
      .from(providerMemberships)
      .innerJoin(providers, eq(providerMemberships.providerId, providers.id))
      .where(eq(providerMemberships.mobileUserId, mobileUserId))
      .orderBy(asc(providers.createdAt));
    const ids = rows.map(r => r.provider.id);
    const [offerings, counts] = await Promise.all([loadOfferings(ids), this.bookingCounts(ids)]);
    return rows.map(r => this.toSummary(r.provider, r.role, offerings, counts));
  }

  async getMyBusiness(mobileUserId: string, providerId: string): Promise<ProviderBusinessDetail> {
    const { provider, role } = await this.requireMembership(mobileUserId, providerId);
    const [offerings, counts] = await Promise.all([
      loadOfferings([providerId]),
      this.bookingCounts([providerId]),
    ]);
    const upcoming = await db
      .select({ booking: bookings, customerName: mobileUsers.displayName })
      .from(bookings)
      .innerJoin(mobileUsers, eq(bookings.mobileUserId, mobileUsers.id))
      .where(
        and(
          eq(bookings.providerId, providerId),
          gte(bookings.startsAt, new Date()),
          inArray(bookings.status, ACTIVE_BOOKING_STATUSES),
        ),
      )
      .orderBy(asc(bookings.startsAt))
      .limit(20);
    const view = publicProfileView(provider);
    return {
      ...this.toSummary(provider, role, offerings, counts),
      profile: {
        description: view.description,
        contactPerson: view.contactPerson,
        mobile: view.mobile,
        email: view.email,
        address: view.address,
        city: view.city,
        area: view.area,
        pricingStartsAt: view.pricingStartsAt,
        workingDays: view.workingDays,
        openingTime: view.openingTime,
        closingTime: view.closingTime,
        modes: view.modes,
      },
      services: offerings.map(o => ({
        categoryId: o.categoryId,
        name: o.name,
        pricingStartsAt: o.pricingStartsAt ?? null,
      })),
      upcomingBookings: upcoming.map(({ booking, customerName }) => ({
        id: booking.id,
        status: booking.status,
        serviceTitle: str(obj(booking.detail).serviceTitle) ?? 'Booking',
        customerName: customerName ?? 'Customer',
        startsAt: booking.startsAt.toISOString(),
        serviceMode: booking.serviceMode,
        amount: booking.amount ?? null,
      })),
    };
  }

  async updateMyBusiness(
    mobileUserId: string,
    providerId: string,
    body: UpdateProviderBusinessRequest,
  ): Promise<ProviderBusinessDetail> {
    await this.requireMembership(mobileUserId, providerId, true);
    await db.transaction(async tx => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${providerId}))`);
      const [result] = await tx.select({ provider: providers, referred: liveReferredProvider }).from(providers)
        .where(eq(providers.id, providerId)).for('update');
      if (!result) throw appError('Business not found', 'not_found', 404);
      const { provider, referred } = result;
      const [membership] = await tx.select({ role: providerMemberships.role }).from(providerMemberships)
        .where(and(eq(providerMemberships.providerId, providerId), eq(providerMemberships.mobileUserId, mobileUserId)));
      if (!membership || !MANAGE_ROLES.has(membership.role)) throw appError('Business management access has changed.', 'forbidden', 403);
      if (provider.status !== 'active' || (provider.listingReviewStatus !== 'approved' && !referred)) {
        throw appError('The listing must be approved before the public profile can be edited.', 'listing_not_approved', 409);
      }
      const pp = obj(provider.publicProfile);
      const common = obj(pp.common);
      const basic = { ...obj(common.basic) };
      const profile = { ...obj(common.profile) };
      const services = { ...obj(common.services) };
      const availability = { ...obj(common.availability) };
      if (body.description !== undefined) profile.description = body.description;
      if (body.contactPerson !== undefined) basic.contactPerson = body.contactPerson;
      if (body.mobile !== undefined) basic.mobile = body.mobile;
      if (body.email !== undefined) basic.email = body.email;
      if (body.pricingStartsAt !== undefined) services.pricingStartsAt = body.pricingStartsAt;
      if (body.openingTime !== undefined) availability.openingTime = body.openingTime;
      if (body.closingTime !== undefined) availability.closingTime = body.closingTime;

      await tx.update(providers).set({
        publicProfile: { ...pp, common: { ...common, basic, profile, services, availability } },
        updatedAt: new Date(),
      }).where(eq(providers.id, providerId));
      if (body.pricingStartsAt !== undefined) {
        await tx.update(providerServiceOfferings)
          .set({ pricingStartsAt: Math.round(body.pricingStartsAt) })
          .where(and(
            eq(providerServiceOfferings.providerId, providerId),
            sql`NOT (coalesce(${providerServiceOfferings.metadata}, '{}'::jsonb) ? 'serviceDetails')`,
          ));
      }
    });
    return this.getMyBusiness(mobileUserId, providerId);
  }
}

export const providerBusinessService = new ProviderBusinessService();
