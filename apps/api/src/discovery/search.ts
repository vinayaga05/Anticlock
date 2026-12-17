import { sql, type SQL } from 'drizzle-orm';
import type { MarketplaceProviderCard } from '@anticlock/contracts';
import {
  ProviderDiscoverySearchSchema as searchRequest,
  type ProviderDiscoverySearch as Search,
} from '@anticlock/contracts';
import { unblockedBusiness } from '../provider/businessProfileAccess.js';
import { loadMarketplaceMedia, toCard } from '../provider/ProviderBusinessService.js';
import { query } from './coverage.js';
import { configuredEmbedder, documentText, eligibleOfferings, type Embedder } from './embeddings.js';

export { searchRequest };
type Match = {
  id: string;
  name: string;
  providerKind: string;
  publicProfile: Record<string, unknown>;
  createdAt: string;
  categoryId: string;
  categoryName: string;
  treeId: string;
  parentId: string | null;
  actionType: string | null;
  metadata: Record<string, unknown> | null;
  pricingStartsAt: number | null;
  distance: number | null;
  confirmed: boolean;
  reviewCount: number;
  rating: number;
  semantic: number | null;
};
type SearchCard = MarketplaceProviderCard & { distanceKm?: number };

function locationScope(input: Search, postgis: boolean) {
  const filters: SQL[] = [];
  const pin = sql`p.public_profile #>> '{common,location,pincode}'`;
  if (input.pincode) filters.push(sql`${pin}=${input.pincode}`);
  for (const part of input.areaLabel?.split(',') ?? []) {
    const term = part.trim().toLowerCase();
    if (/^\d+$/.test(term)) {
      filters.push(sql`${pin}=${term}`);
      continue;
    }
    const city = sql`lower(btrim(p.public_profile #>> '{common,location,city}'))`;
    const area = sql`lower(btrim(p.public_profile #>> '{common,location,area}'))`;
    filters.push(sql`(${city}=${term} OR ${area}=${term} OR EXISTS (
      SELECT FROM discovery_areas z WHERE z.kind IN ('city','ward','locality')
      AND EXISTS (SELECT FROM unnest(array_prepend(z.name,z.aliases)) v WHERE lower(v)=${term})
      AND EXISTS (SELECT FROM unnest(array_prepend(z.name,z.aliases)) v
        WHERE lower(v)=CASE WHEN z.kind='city' THEN ${city} ELSE ${area} END)
    ))`);
  }
  let distance = sql`NULL::float8`;
  if (input.position) {
    const { latitude: lat, longitude: lng } = input.position;
    const radius = input.radiusKm ?? 25;
    if (postgis) {
      const point = sql`ST_SetSRID(ST_MakePoint(${lng},${lat}),4326)::geography`;
      filters.push(sql`ST_DWithin(discovery_point(p.public_profile),${point},${radius * 1000})`);
      distance = sql`ST_Distance(discovery_point(p.public_profile),${point})/1000`;
    } else {
      const y = sql`discovery_coordinate(p.public_profile,'latitude')`;
      const x = sql`discovery_coordinate(p.public_profile,'longitude')`;
      distance = sql`CASE WHEN ${y} IS NOT NULL AND ${x} IS NOT NULL THEN
        12742 * asin(sqrt(least(1.0,power(sin(radians(${y}-${lat})/2),2)
          +cos(radians(${lat}::float8))*cos(radians(${y}))*power(sin(radians(${x}-${lng})/2),2)))) END`;
      filters.push(sql`(${distance})<=${radius}`);
    }
    if (input.mode === 'home') {
      const range = sql`p.public_profile #>> '{common,location,serviceRadiusKm}'`;
      filters.push(
        sql`(${distance})<=CASE WHEN ${range} ~ '^[0-9]{1,3}([.][0-9]{1,8})?$' THEN (${range})::float8 END`
      );
    }
  }
  return { filters, distance };
}

function openNow(now: Date) {
  const time = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const part = (name: string) => time.find((p) => p.type === name)!.value;
  const hhmm = part('hour') + ':' + part('minute');
  const hours = sql`p.public_profile #> '{common,availability}'`;
  return sql`(${hours}->>'openingTime' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    AND ${hours}->>'closingTime' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    AND ${hours}->>'openingTime' <= ${hhmm} AND ${hours}->>'closingTime' > ${hhmm}
    AND EXISTS (SELECT FROM jsonb_array_elements_text(CASE WHEN jsonb_typeof(${hours}->'workingDays')='array'
      THEN ${hours}->'workingDays' ELSE '[]'::jsonb END) d WHERE lower(left(d,3))=${part(
    'weekday'
  ).toLowerCase()}))`;
}

export async function searchProviders(
  input: Search,
  viewerId?: string,
  run = query,
  embedder: Embedder | undefined = configuredEmbedder(),
  now = new Date()
) {
  const [features] = await run<{ geo: boolean; vectors: boolean }>(sql`
    SELECT to_regprocedure('discovery_point(jsonb)') IS NOT NULL AS geo,
      to_regclass('discovery_embeddings') IS NOT NULL AS vectors`);
  const { filters, distance } = locationScope(input, features.geo);
  filters.push(sql`(c.id=${input.categoryId} OR c.parent_id=${input.categoryId})`);
  if (viewerId)
    filters.push(
      unblockedBusiness(sql`p.id`, sql`p.mobile_user_id`, viewerId, { id: viewerId, type: 'personal' })
    );
  if (input.openNow) filters.push(openNow(now));
  if (input.maxPrice != null) filters.push(sql`o.pricing_starts_at <= ${input.maxPrice}`);
  if (input.minRating != null)
    filters.push(
      sql`(SELECT avg(r.rating) FROM business_reviews r WHERE r.provider_id=p.id)>=${input.minRating}`
    );

  let vector: number[] | undefined;
  if (features.vectors && viewerId && input.intent && embedder && input.sort === 'relevance') {
    try {
      vector = await embedder.embed(input.intent);
    } catch {
      /* Fall back to keyword ranking without relaxing filters. */
    }
  }
  const similarity =
    vector && embedder
      ? sql`(SELECT CASE WHEN vector_dims(e.embedding)=${vector.length}
    THEN 1-(e.embedding <=> ${JSON.stringify(vector)}::vector) END FROM discovery_embeddings e
    WHERE e.offering_id=f.offering AND e.model=${embedder.model} AND e.document_hash=md5(f.doc))`
      : sql`NULL::float8`;
  const order = {
    price: sql`"pricingStartsAt" ASC NULLS LAST`,
    rating: sql`rating DESC,"reviewCount" DESC`,
    closest: sql`distance ASC`,
    relevance: sql`semantic DESC NULLS LAST, lexical DESC`,
  }[input.sort];
  const statement = sql`WITH filtered AS MATERIALIZED (
    SELECT p.id,p.name,p.provider_kind AS "providerKind", p.public_profile AS "publicProfile",p.created_at AS "createdAt",
      c.id AS "categoryId",c.name AS "categoryName",c.tree_id AS "treeId",c.parent_id AS "parentId",
      c.action_type AS "actionType",o.metadata,o.pricing_starts_at AS "pricingStartsAt",
      o.id AS offering, ${documentText} AS doc, ${distance} AS distance,
      discovery_coordinate(p.public_profile,'latitude') IS NOT NULL
        AND discovery_coordinate(p.public_profile,'longitude') IS NOT NULL AS confirmed
    ${eligibleOfferings} AND ${sql.join(filters, sql` AND `)}
  )
  SELECT f.*,stats.rating,stats."reviewCount",${similarity} AS semantic,
    ${
      input.intent
        ? sql`ts_rank(to_tsvector('simple',f.doc),plainto_tsquery('simple',${input.intent}))`
        : sql`0`
    } AS lexical
  FROM filtered f CROSS JOIN LATERAL (
    SELECT coalesce(avg(rating),0)::float8 AS rating,count(*)::int AS "reviewCount" FROM business_reviews WHERE provider_id=f.id
  ) stats ORDER BY ${order},distance ASC NULLS LAST,"createdAt" DESC,id,offering`;

  // Typed offering validation must agree with booking. Continue past unusable and repeated
  // offerings until there is a full page of distinct, eligible businesses.
  const seen = new Set<string>();
  const page: { card: SearchCard; row: Match }[] = [];
  const batchSize = Math.min(500, Math.max(100, input.offset + input.limit + 1));
  for (let start = 0; page.length <= input.limit; start += batchSize) {
    const rows = await run<Match>(sql`${statement} LIMIT ${batchSize} OFFSET ${start}`);
    for (const row of rows) {
      if (seen.has(row.id)) continue;
      const card: SearchCard = toCard(
        { ...row, createdAt: new Date(row.createdAt), listingReviewStatus: 'approved' },
        [{ ...row, providerId: row.id, name: row.categoryName }],
        row,
        undefined,
        { categoryId: row.categoryId }
      );
      if (
        card.temporarilyUnavailable ||
        !card.modes.length ||
        (input.mode && !card.modes.includes(input.mode))
      )
        continue;
      const publicPin =
        row.confirmed &&
        card.modes.includes('center') &&
        card.latitude != null &&
        card.longitude != null;
      if (input.position && !publicPin) continue;
      if (!publicPin) {
        card.latitude = null;
        card.longitude = null;
      }
      if (row.distance != null) card.distanceKm = row.distance;
      seen.add(row.id);
      if (seen.size <= input.offset) continue;
      page.push({ card, row });
      if (page.length > input.limit) break;
    }
    if (rows.length < batchSize) break;
  }
  const result = page.slice(0, input.limit);
  const media = await loadMarketplaceMedia(result.map(({ row }) => ({ ...row, isPrivate: false })));
  return {
    data: result.map(({ card }) => {
      const urls = media.get(card.id);
      return {
        ...card,
        avatarUrl: urls?.avatarUrl ?? card.avatarUrl,
        coverUrl: urls?.coverUrl ?? card.coverUrl,
        introVideoUrl: urls?.introVideoUrl ?? null,
      };
    }),
    meta: {
      nextOffset: page.length > input.limit ? input.offset + input.limit : null,
      semantic: result.some((r) => r.row.semantic != null),
    },
  };
}
