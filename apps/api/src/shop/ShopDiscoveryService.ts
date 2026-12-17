import { and, asc, desc, eq, inArray, isNotNull, lte, sql, type SQL } from 'drizzle-orm';
import type { ShopDiscoveryResponse, ShopDiscoveryService, ShopDiscoveryShop, ShopLocalitiesResponse } from '@anticlock/contracts';
import { z } from 'zod';
import { db } from '../db/client.js';
import { businessReviews, productCategories, products, providers, providerServiceOfferings, serviceCategories, serviceTrees } from '../db/schema.js';
import { ApiError } from '../lib/httpError.js';
import { mediaService } from '../media/MediaService.js';
import { businessPublicFields } from '../provider/BusinessProfileService.js';
import { unblockedBusiness } from '../provider/businessProfileAccess.js';
import { serviceOfferingView } from '../provider/serviceOfferingView.js';
import type { PublisherRef } from '../publishing/publisher.js';
import { productCondition, productService } from './ProductService.js';
import { shopProviderArea, shopProviderCity, shopProviderVisibility } from './shopDiscoveryVisibility.js';

type Viewer = { userId: string; profile: PublisherRef };
type DiscoveryQuery = {
  search?: string;
  city?: string;
  area?: string;
  latitude?: number;
  longitude?: number;
  providerId?: string;
  categoryId?: string;
  condition?: 'new' | 'used';
  maxPrice?: number;
  productSort?: 'low' | 'high';
  productCursor?: string;
  limit: number;
};

const NEARBY_RADIUS_KM = 25;
const cityKey = sql`lower(${shopProviderCity})`;
const areaKey = sql`lower(${shopProviderArea})`;
const shopSearch = sql`to_tsvector('simple', coalesce(${providers.name}, '') || ' ' || coalesce(${providers.publicProfile} #>> '{common,profile,description}', ''))`;
const productSearch = sql`to_tsvector('simple', coalesce(${products.name}, '') || ' ' || coalesce(${products.description}, '') || ' ' || coalesce((${products.metadata}->'tags')::text, ''))`;
const serviceSearch = sql`to_tsvector('simple', coalesce(${serviceCategories.name}, '') || ' ' || coalesce(${serviceCategories.description}, ''))`;

function matchesSearch(document: SQL, name: SQL, term?: string) {
  if (!term) return undefined;
  // Each word is a literal lexeme. Prefixes support partial words in suggestions.
  const words = term.match(/[\p{L}\p{N}\p{M}]+/gu)?.slice(0, 12) ?? [];
  if (!words.length) return sql`strpos(lower(${name}), lower(${term})) > 0`;
  const expression = words.map(word => `'${word}':*`).join(' & ');
  return sql`${document} @@ to_tsquery('simple', ${expression})`;
}

function locationMatch(city?: string, area?: string) {
  if (city && area) return sql`${cityKey} = lower(${city}) AND ${areaKey} = lower(${area})`;
  if (city) return sql`${cityKey} = lower(${city})`;
  if (area) return sql`(${cityKey} = lower(${area}) OR ${areaKey} = lower(${area}))`;
  return undefined;
}

function shopCoordinate(axis: 'latitude' | 'longitude', limit: number) {
  const raw = sql`btrim(${providers.publicProfile} #>> ${`{common,location,${axis}}`}::text[])`;
  return sql`CASE WHEN ${raw} ~ '^[+-]?[0-9]{1,3}([.][0-9]{1,20})?$'
    THEN CASE WHEN abs(${raw}::double precision) <= ${limit} THEN ${raw}::double precision END
    END`;
}

function publicDistance(latitude?: number, longitude?: number): SQL<number | null> {
  if (latitude == null || longitude == null) return sql<number | null>`NULL::double precision`;
  const shopLatitude = shopCoordinate('latitude', 90);
  const shopLongitude = shopCoordinate('longitude', 180);
  const haversine = sql`power(sin(radians(${shopLatitude} - ${latitude}) / 2), 2)
    + cos(radians(${latitude}::double precision)) * cos(radians(${shopLatitude}))
    * power(sin(radians(${shopLongitude} - ${longitude}) / 2), 2)`;
  return sql<number | null>`CASE WHEN ${providers.publicProfile} #> '{common,location,pinConfirmed}' = 'true'::jsonb
    AND ${providers.publicProfile} #> '{common,services,atLocation}' = 'true'::jsonb
    AND ${shopLatitude} IS NOT NULL AND ${shopLongitude} IS NOT NULL
    THEN 12742 * asin(sqrt(least(1.0, greatest(0.0, ${haversine})))) ELSE NULL END`;
}

function scopedShops(query: DiscoveryQuery, viewer: Viewer, distance: SQL<number | null>) {
  return and(
    shopProviderVisibility(viewer.userId, viewer.profile),
    locationMatch(query.city, query.area),
    query.providerId ? eq(providers.id, query.providerId) : undefined,
    query.latitude != null && !query.city && !query.area ? lte(distance, NEARBY_RADIUS_KM) : undefined,
  );
}

function shopOrCatalogMatch(term?: string) {
  if (!term) return undefined;
  const businessMatch = matchesSearch(shopSearch, sql`${providers.name}`, term);
  const catalogMatch = matchesSearch(productSearch, sql`${products.name}`, term);
  // Shop discovery is intentionally business-first. A product term broadens the
  // businesses that are returned, but never turns the discovery response into a
  // product catalogue. The buyer sees the product catalogue after opening a shop.
  return sql`(${businessMatch}) OR EXISTS (
    SELECT 1 FROM ${products}
    INNER JOIN ${productCategories} ON ${productCategories.id} = ${products.categoryId}
    WHERE ${products.authorProviderId} = ${providers.id}
      AND ${products.status} = 'published'
      AND ${products.reviewStatus} = 'approved'
      AND ${products.requestedVisibility} = 'public'
      AND ${productCategories.status} = 'published'
      AND coalesce(${products.metadata}->>'isTestProduct', 'false') <> 'true'
      AND NOT starts_with(${products.slug}, 'knock-test-')
      AND (${catalogMatch})
  )`;
}

function readLocality(value: unknown) {
  return typeof value === 'string' ? value.trim() || null : null;
}

async function listShops(query: DiscoveryQuery, scope: SQL | undefined, distance: SQL<number | null>): Promise<ShopDiscoveryShop[]> {
  const rows = await db.select({ id: providers.id, name: providers.name, publicProfile: providers.publicProfile, distance })
    .from(providers)
    .where(and(scope, shopOrCatalogMatch(query.search)))
    .orderBy(sql`${distance} ASC NULLS LAST`, desc(providers.createdAt), asc(providers.id)).limit(query.limit);
  if (!rows.length) return [];

  const ratingRows = await db.select({
    id: businessReviews.providerId,
    average: sql<number | null>`avg(${businessReviews.rating})::double precision`,
    count: sql<number>`count(*)::int`,
  }).from(businessReviews).where(inArray(businessReviews.providerId, rows.map(row => row.id)))
    .groupBy(businessReviews.providerId);
  const ratings = new Map(ratingRows.map(({ id, ...rating }) => [id, rating]));
  const imageLookups = new Map<string, Promise<string | null>>();
  return Promise.all(rows.map(async ({ id, name, publicProfile, distance: distanceKm }) => {
    const fields = businessPublicFields({ publicProfile });
    let imageUrl: string | null = null;
    const candidates = [...fields.coverIds, fields.logoId, ...fields.galleryIds];
    for (const imageId of candidates) {
      if (!imageId) continue;
      const request = imageLookups.get(imageId) ?? mediaService.getPublicContentDeliveryUrl(imageId, 'image').catch(() => null);
      imageLookups.set(imageId, request);
      imageUrl = await request;
      if (imageUrl) break;
    }
    return {
      id, name, imageUrl, businessType: 'ECOMMERCE_SELLER' as const,
      city: readLocality(fields.location.city), area: readLocality(fields.location.area),
      openingTime: fields.openingTime, closingTime: fields.closingTime, workingDays: fields.workingDays,
      rating: ratings.get(id) ?? { average: null, count: 0 },
      distanceKm: distanceKm == null ? null : Math.round(distanceKm * 10) / 10,
    };
  }));
}

const cursorSchema = z.tuple([
  z.union([z.literal(0), z.literal(1)]),
  z.number().int(),
  z.string().datetime(),
  z.string().uuid(),
]);

function decodeProductCursor(cursor: string) {
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')));
  } catch {
    throw new ApiError(400, 'invalid_cursor', 'Invalid Shop product cursor.');
  }
}

async function listProducts(query: DiscoveryQuery, shopScope: SQL | undefined, viewer: Viewer) {
  const needsStore = query.providerId || query.city || query.area || query.latitude != null;
  const personalAuthor = sql`coalesce(${products.authorMobileUserId}, ${products.ownerMobileUserId})`;
  const unblockedPersonal = unblockedBusiness(sql`NULL::uuid`, personalAuthor, viewer.userId, viewer.profile);
  const publicPersonalOrOperator = sql`${products.authorProviderId} IS NULL
    AND (${personalAuthor} IS NULL OR (EXISTS (
      SELECT 1 FROM mobile_users author WHERE author.id = ${personalAuthor} AND author.is_active
    ) AND (${unblockedPersonal})))`;
  const exactMatch = query.search ? sql`lower(btrim(${products.name})) = lower(${query.search})` : undefined;
  const exactRank = exactMatch && !query.productSort
    ? sql<0 | 1>`CASE WHEN ${exactMatch} THEN 1 ELSE 0 END`
    : sql<0 | 1>`0::integer`;
  const priceRank = query.productSort === 'low' ? sql<number>`-${products.price}`
    : query.productSort === 'high' ? sql<number>`${products.price}` : sql<number>`0::integer`;
  const preciseCreatedAt = sql<string>`to_char(${products.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
  const allowed = and(
    sql`coalesce(${products.metadata}->>'isTestProduct', 'false') <> 'true'`,
    sql`NOT starts_with(${products.slug}, 'knock-test-')`,
    eq(products.status, 'published'), eq(products.reviewStatus, 'approved'), eq(products.requestedVisibility, 'public'),
    eq(productCategories.status, 'published'),
    needsStore ? shopScope : sql`((${shopScope}) OR (${publicPersonalOrOperator}))`,
    query.categoryId ? eq(products.categoryId, query.categoryId) : undefined,
    query.condition ? eq(productCondition, query.condition) : undefined,
    query.maxPrice != null ? lte(products.price, query.maxPrice) : undefined,
  );
  const position = query.productCursor ? decodeProductCursor(query.productCursor) : undefined;
  const afterCursor = position ? sql`(${exactRank}, ${priceRank}, ${products.createdAt}, ${products.id})
    < (${position[0]}::integer, ${position[1]}::integer, ${position[2]}::timestamptz, ${position[3]}::uuid)` : undefined;

  // Exact availability must stay stable across sort order and result pages.
  const [rows, exactRows] = await Promise.all([
    db.select({ product: products, condition: productCondition, exactRank, priceRank, preciseCreatedAt }).from(products)
      .innerJoin(productCategories, eq(productCategories.id, products.categoryId))
      .leftJoin(providers, eq(providers.id, products.authorProviderId))
      .where(and(allowed, matchesSearch(productSearch, sql`${products.name}`, query.search), afterCursor))
      .orderBy(desc(exactRank), desc(priceRank), desc(products.createdAt), desc(products.id)).limit(query.limit + 1),
    exactMatch ? db.select({ id: products.id }).from(products)
      .innerJoin(productCategories, eq(productCategories.id, products.categoryId))
      .leftJoin(providers, eq(providers.id, products.authorProviderId)).where(and(allowed, exactMatch)).limit(1) : [],
  ]);
  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    products: await productService.discoveryProducts(page, viewer.userId),
    hasExactProductMatch: exactRows.length > 0,
    nextProductCursor: rows.length > query.limit && last ? Buffer.from(JSON.stringify([
      last.exactRank, last.priceRank, last.preciseCreatedAt, last.product.id,
    ])).toString('base64url') : null,
  };
}

async function listServices(query: DiscoveryQuery, scope: SQL | undefined, distance: SQL<number | null>): Promise<ShopDiscoveryService[]> {
  if (!query.search && !query.providerId) return [];
  const categoryMatch = matchesSearch(serviceSearch, sql`${serviceCategories.name}`, query.search);
  const businessMatch = matchesSearch(shopSearch, sql`${providers.name}`, query.search);
  const rows = await db.select({
    offering: providerServiceOfferings,
    name: serviceCategories.name,
    treeId: serviceCategories.treeId,
    providerId: providers.id,
    providerName: providers.name,
    publicProfile: providers.publicProfile,
  }).from(providerServiceOfferings)
    .innerJoin(providers, eq(providers.id, providerServiceOfferings.providerId))
    .innerJoin(serviceCategories, eq(serviceCategories.id, providerServiceOfferings.categoryId))
    .innerJoin(serviceTrees, eq(serviceTrees.id, serviceCategories.treeId))
    .where(and(scope, eq(serviceCategories.status, 'published'), eq(serviceTrees.status, 'published'),
      sql`${providerServiceOfferings.metadata}->'available' IS DISTINCT FROM 'false'::jsonb`,
      categoryMatch && businessMatch ? sql`((${categoryMatch}) OR (${businessMatch}))` : undefined))
    .orderBy(sql`${distance} ASC NULLS LAST`, asc(serviceCategories.name), asc(providerServiceOfferings.id)).limit(query.limit);

  return rows.flatMap(({ offering, name, treeId, providerId, providerName, publicProfile }) => {
    const { modes } = businessPublicFields({ publicProfile });
    const { publicTerms } = serviceOfferingView(offering, modes);
    return publicTerms.available ? [{ id: offering.id, name, treeId, providerId, providerName,
      categoryId: offering.categoryId, description: publicTerms.description }] : [];
  });
}

export async function discoverShops(query: DiscoveryQuery, viewer: Viewer): Promise<ShopDiscoveryResponse> {
  const distance = publicDistance(query.latitude, query.longitude);
  const scope = scopedShops(query, viewer, distance);
  const [shops, catalog, services] = await Promise.all([
    query.productCursor ? [] : listShops(query, scope, distance),
    listProducts(query, scope, viewer),
    [], // Service offerings belong to Needs, including legacy mixed records.
  ]);
  return { shops, ...catalog, services };
}

export async function getPublicStorefront(providerId: string) {
  const [shop] = await listShops({ limit: 1 }, and(shopProviderVisibility(), eq(providers.id, providerId)), publicDistance());
  if (!shop) throw new ApiError(404, 'not_found', 'Shop not found.');
  return shop;
}

function literalPrefix(term: string) {
  return `${term.replace(/[\\%_]/g, '\\$&')}%`;
}

export async function listShopLocalities(search: string | undefined, viewer: Viewer): Promise<ShopLocalitiesResponse> {
  const words = search?.split(',').map(word => word.trim()).filter(Boolean) ?? [];
  const matches = words.map(word => {
    const prefix = literalPrefix(word);
    return sql`(${cityKey} LIKE lower(${prefix}) OR ${areaKey} LIKE lower(${prefix}))`;
  });
  const wholeCity = sql`grouping(${areaKey}) = 1`;
  const rows = await db.select({
    city: sql<string>`min(${shopProviderCity})`,
    area: sql<string | null>`CASE WHEN ${wholeCity} THEN NULL ELSE min(${shopProviderArea}) END`,
  })
    .from(providers).where(and(shopProviderVisibility(viewer.userId, viewer.profile), isNotNull(shopProviderCity), ...matches))
    .groupBy(sql`GROUPING SETS ((${cityKey}), (${cityKey}, ${areaKey}))`)
    .having(sql`${wholeCity} OR ${areaKey} IS NOT NULL`)
    .orderBy(cityKey, sql`${wholeCity} DESC`, areaKey).limit(30);
  return { localities: rows };
}
