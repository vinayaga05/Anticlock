import type { HealthcareOffer, HealthcareOfferSearch } from '@anticlock/contracts';
import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { Query } from '../discovery/coverage.js';
import { ApiError } from '../lib/httpError.js';
import { unblockedBusiness } from '../provider/businessProfileAccess.js';
import { loadMarketplaceMedia, publicProfileView } from '../provider/ProviderBusinessService.js';

const text = (max: number) => z.string().trim().min(1).max(max);
const uuid = z.string().uuid();
const timestamp = z.string().datetime({ offset: true });
export const healthcareOfferSearch = z.object({
  categoryId: text(120).optional(),
  scope: z.enum(['doctors', 'hospitals']).optional(),
  search: text(200).optional(),
  district: text(120).optional(),
  locality: text(120).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  radiusKm: z.number().positive().max(100).optional(),
  sort: z.enum(['near', 'rating', 'price']).optional(),
}).strict().refine(
  ({ latitude, longitude }) => (latitude == null) === (longitude == null),
  { message: 'Both latitude and longitude are required for a nearby search.' },
);

export const healthcareOfferInput = z.object({
  offeringId: uuid,
  title: z.string().trim().min(3).max(120),
  terms: z.string().trim().min(3).max(2000),
  badge: text(32).optional(),
  startsAt: timestamp,
  endsAt: timestamp,
}).strict().refine(({ startsAt, endsAt }) => Date.parse(endsAt) > Date.parse(startsAt), {
  path: ['endsAt'],
  message: 'The offer must end after it starts.',
});

const department = 'health.doctors';
const hospitalCategory = 'health.hospitals';
const offeringJoins = sql`JOIN providers p ON p.id = o.provider_id
  JOIN mobile_users owner ON owner.id = p.mobile_user_id
  JOIN service_categories c ON c.id = o.category_id
  JOIN service_trees t ON t.id = c.tree_id`;
const isHospital = sql`(c.id = ${hospitalCategory} OR c.parent_id IS NOT DISTINCT FROM ${hospitalCategory}
  OR starts_with(c.id, ${hospitalCategory + '.'}))`;

const canPublish = sql`c.tree_id = 'health' AND c.status = 'published' AND t.status = 'published'
  AND (c.id = ${department} OR c.parent_id = ${department} OR starts_with(c.id, ${department + '.'})
    OR ${isHospital})
  AND (c.parent_id IS NULL OR EXISTS (SELECT 1 FROM service_categories parent
    WHERE parent.id = c.parent_id AND parent.status = 'published'))
  AND o.metadata ->> 'available' IS DISTINCT FROM 'false'
  AND p.business_type = 'SERVICE_PROVIDER' AND p.status = 'active'
  AND p.listing_review_status = 'approved' AND NOT p.is_private AND owner.is_active
  AND EXISTS (SELECT 1 FROM provider_applications application
    WHERE application.id = p.source_application_id AND application.mobile_user_id = p.mobile_user_id
      AND application.status = 'approved' AND application.business_type = 'SERVICE_PROVIDER')`;

const city = sql`p.public_profile #>> '{common,location,city}'`;
const area = sql`p.public_profile #>> '{common,location,area}'`;
const coordinate = (axis: 'latitude' | 'longitude', bound: number) => {
  const raw = sql`p.public_profile -> 'common' -> 'location' ->> ${axis}::text`;
  return sql`CASE WHEN ${raw} ~ ${'^-?[0-9]{1,3}([.][0-9]{1,16})?$'}
    THEN CASE WHEN abs((${raw})::double precision) <= ${bound}
      THEN (${raw})::double precision END END`;
};
const cityKey = (value: SQL) => sql`replace(replace(lower(btrim(${value})), 'pondicherry', 'puducherry'), 'pondy', 'puducherry')`;

type OfferRow = Omit<HealthcareOffer, 'endsAt' | 'imageUrl'> & {
  endsAt: Date | string;
  publicProfile: Record<string, unknown> | null;
};

export async function findHealthcareOffers(
  run: Query,
  filters: HealthcareOfferSearch,
  viewerId?: string,
  loadMedia = loadMarketplaceMedia,
): Promise<HealthcareOffer[]> {
  const { categoryId, scope, search, district, locality, latitude, longitude, radiusKm, sort } = filters;
  const hasPoint = latitude != null && longitude != null;
  if (!district && !locality && !hasPoint) return [];

  const distance = hasPoint ? sql`CASE WHEN geo.latitude IS NOT NULL AND geo.longitude IS NOT NULL
    THEN 12742 * asin(sqrt(least(1.0,
      power(sin(radians(geo.latitude - ${latitude}::double precision) / 2), 2)
      + cos(radians(${latitude}::double precision)) * cos(radians(geo.latitude))
      * power(sin(radians(geo.longitude - ${longitude}::double precision) / 2), 2)))) END` : sql`NULL::double precision`;
  const districtMatch = district ? sql`${cityKey(city)} = ${cityKey(sql`${district}::text`)}` : sql`TRUE`;
  const nearby = hasPoint ? sql`km.distance <= ${radiusKm ?? 25}` : sql`FALSE`;
  const localityMatch = locality
    ? sql`(lower(btrim(${area})) = lower(${locality}) OR ${radiusKm != null ? nearby : sql`FALSE`})`
    : !district || (hasPoint && radiusKm != null) ? nearby : sql`TRUE`;
  const rank = sort === 'rating' ? sql`(SELECT avg(rating) FROM business_reviews WHERE provider_id = p.id) DESC NULLS LAST,`
    : sort === 'price' ? sql`o.pricing_starts_at ASC NULLS LAST,` : sql``;
  const rows = await run<OfferRow>(sql`
    SELECT offer.id, p.id AS "providerId", c.id AS "categoryId", p.name AS "providerName",
      offer.title, offer.terms, offer.badge, offer.ends_at AS "endsAt", p.public_profile AS "publicProfile"
    FROM healthcare_offers offer
    JOIN provider_service_offerings o ON o.id = offer.offering_id
    ${offeringJoins}
    CROSS JOIN LATERAL (SELECT ${coordinate('latitude', 90)} AS latitude,
      ${coordinate('longitude', 180)} AS longitude) geo
    CROSS JOIN LATERAL (SELECT ${distance} AS distance) km
    WHERE offer.disabled_at IS NULL AND offer.starts_at <= now() AND offer.ends_at > now()
      AND ${canPublish} AND ${districtMatch} AND ${localityMatch}
      ${scope === 'hospitals' ? sql`AND ${isHospital}` : scope === 'doctors' ? sql`AND NOT ${isHospital}` : sql``}
      ${categoryId && categoryId !== department ? sql`AND (c.id = ${categoryId}
        OR c.parent_id = ${categoryId} OR starts_with(c.id, ${categoryId + '.'}))` : sql``}
      ${search ? sql`AND strpos(lower(concat_ws(' ', p.name, c.name, offer.title, offer.terms)), lower(${search})) > 0` : sql``}
      ${viewerId ? sql`AND ${unblockedBusiness(sql`p.id`, sql`p.mobile_user_id`, viewerId, { type: 'personal', id: viewerId })}` : sql``}
    ORDER BY ${rank} km.distance ASC NULLS LAST, offer.published_at DESC, offer.id
    LIMIT 50`);

  const media = await loadMedia(rows.map(({ providerId, publicProfile }) => ({
    id: providerId, publicProfile, isPrivate: false,
  })));
  return rows.map(({ publicProfile, endsAt, ...offer }) => {
    const view = publicProfileView({ publicProfile });
    const resolved = media.get(offer.providerId);
    return {
      ...offer,
      endsAt: new Date(endsAt).toISOString(),
      imageUrl: resolved?.coverUrl ?? view.coverUrl ?? resolved?.avatarUrl ?? view.avatarUrl,
    };
  });
}

export async function listManagedHealthcareOffers(run: Query) {
  return run(sql`
    SELECT offer.id, offer.offering_id AS "offeringId", p.id AS "providerId", p.name AS "providerName",
      o.category_id AS "categoryId", offer.title, offer.terms, offer.badge,
      offer.starts_at AS "startsAt", offer.ends_at AS "endsAt",
      offer.published_at AS "publishedAt", offer.disabled_at AS "disabledAt"
    FROM healthcare_offers offer JOIN provider_service_offerings o ON o.id = offer.offering_id
    JOIN providers p ON p.id = o.provider_id ORDER BY offer.published_at DESC, offer.id LIMIT 100`);
}

export async function publishHealthcareOffer(run: Query, actorId: string, input: z.infer<typeof healthcareOfferInput>) {
  const [result] = await run<{ id: string | null; eligible: boolean }>(sql`
    WITH eligible AS (
      SELECT o.id FROM provider_service_offerings o ${offeringJoins}
      WHERE o.id = ${input.offeringId} AND ${canPublish}
    ), published AS (
      INSERT INTO healthcare_offers (offering_id, title, terms, badge, starts_at, ends_at, published_by)
      SELECT id, ${input.title}, ${input.terms}, ${input.badge ?? null},
        ${input.startsAt}::timestamptz, ${input.endsAt}::timestamptz, ${actorId}::uuid
      FROM eligible
      ON CONFLICT (offering_id, title, starts_at) DO NOTHING
      RETURNING id
    ), audit AS (
      INSERT INTO audit_logs (actor_id, action, entity_type, entity_id)
      SELECT ${actorId}::uuid, 'healthcare_offer.publish', 'healthcare_offer', id::text FROM published
    )
    SELECT (SELECT id FROM published) AS id, EXISTS(SELECT 1 FROM eligible) AS eligible`);
  if (!result?.eligible) throw new ApiError(422, 'ineligible_offering', 'Select a published service from an approved healthcare provider.');
  if (!result.id) throw new ApiError(409, 'offer_already_exists', 'An offer with the same service, title and start already exists.');
  return { id: result.id };
}

export async function disableHealthcareOffer(run: Query, actorId: string, offerId: string) {
  const [result] = await run<{ found: boolean }>(sql`
    WITH disabled AS (
      UPDATE healthcare_offers SET disabled_at = now()
      WHERE id = ${offerId} AND disabled_at IS NULL
      RETURNING id
    ), audit AS (
      INSERT INTO audit_logs (actor_id, action, entity_type, entity_id)
      SELECT ${actorId}::uuid, 'healthcare_offer.disable', 'healthcare_offer', id::text FROM disabled
    )
    SELECT EXISTS(SELECT 1 FROM healthcare_offers WHERE id = ${offerId}) AS found`);
  if (!result?.found) throw new ApiError(404, 'not_found', 'Offer not found.');
}
