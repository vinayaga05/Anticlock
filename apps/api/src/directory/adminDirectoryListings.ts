import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { DirectoryDetailsSchema, ShopDirectoryProductSchema, serviceDirectoryCategoryNames } from '@anticlock/contracts';
import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';
import { auditLogs } from '../db/schema.js';
import { activeCategory, query, type Query } from '../discovery/coverage.js';
import { ApiError } from '../lib/httpError.js';
import { shopGoogleColumns } from '../shop/shopDirectoryGoogleCache.js';
import { directoryDistrict, directorySearch } from './regions.js';
import { mappedService } from './serviceDirectory.js';
import { googleCacheColumns, readGoogleCache, type GoogleCacheRow } from './serviceGoogleCache.js';

export type DirectoryListingKind = 'shop' | 'service';

const label = (max: number) => z.string().trim().min(1).max(max);
const optionalText = (max: number) => label(max).nullish();
const webUrl = z.string().trim().max(2000).url().refine(value => {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
}, 'Use an HTTP or HTTPS URL without credentials.');
const observedAt = z.string().datetime({ offset: true });
const categories = z.array(label(150)).max(40).transform(ids => [...new Set(ids)]);
const merchantProducts = z.array(ShopDirectoryProductSchema).max(100)
  .refine(items => new Set(items.map(item => item.url)).size === items.length, 'Use one entry per product URL.');
const district = label(100).transform(directoryDistrict).pipe(label(100));

const editableFields = z.object({
  name: label(250),
  category: label(250),
  district,
  city: optionalText(250),
  locality: optionalText(250),
  ward: optionalText(100),
  address: optionalText(1000),
  latitude: z.number().finite().min(-90).max(90).nullish(),
  longitude: z.number().finite().min(-180).max(180).nullish(),
  phone: optionalText(500),
  email: optionalText(500),
  website: webUrl.nullish(),
  openingHours: optionalText(500),
  visible: z.boolean().optional(),
  tamilName: optionalText(250),
  subcategory: optionalText(250),
  serviceCategoryIds: categories.optional(),
  merchantProducts: merchantProducts.optional(),
  districtCode: optionalText(100),
  wardCode: optionalText(100),
  approximate: z.boolean().optional(),
});

export const directoryListingCreateSchema = editableFields.extend({
  visible: z.boolean().default(false),
  sourceName: label(250),
  sourceUrl: webUrl,
  license: label(1000),
  sourceObservedAt: observedAt.nullish(),
  sourceUpdatedAt: observedAt.nullish(),
  sourceKey: label(300).optional(),
  sourceId: z.string().uuid().optional(),
  serviceKind: z.enum(['business', 'practice']).default('business'),
  sourceLinks: z.array(webUrl).max(16).optional(),
  locationEvidence: optionalText(1000),
  serviceDetails: DirectoryDetailsSchema.nullish(),
  englishName: optionalText(250),
  shopTag: optionalText(100),
}).strict();

export const directoryListingPatchSchema = editableFields.partial().extend({
  version: z.string().regex(/^\d{1,10}$/),
}).strict().refine(value => Object.keys(value).length > 1, 'Provide a field to update.');

export const directoryListingFilters = z.object({
  q: z.string().trim().max(150).default(''),
  district: z.string().trim().max(100).default('').transform(directoryDistrict),
  category: z.string().trim().max(250).default(''),
  visibility: z.enum(['all', 'visible', 'hidden']).default('all'),
  offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

type CreateListing = z.infer<typeof directoryListingCreateSchema>;
type PatchListing = z.infer<typeof directoryListingPatchSchema>;
type ListingFilters = z.infer<typeof directoryListingFilters>;
type Actor = string | { userId: string; email?: string | null };

type ListingRow = GoogleCacheRow & {
  id: string;
  version: string;
  name: string;
  category: string;
  district: string | null;
  city: string | null;
  locality: string | null;
  ward: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  openingHours: string | null;
  visible: boolean;
  tamilName: string | null;
  subcategory: string | null;
  serviceCategoryIds: string[];
  merchantProducts: z.infer<typeof merchantProducts>;
  districtCode: string | null;
  wardCode: string | null;
  approximate: boolean | null;
  sourceName: string;
  sourceUrl: string;
  license: string | null;
  sourceObservedAt: string | null;
  serviceKind: 'business' | 'practice' | null;
  details: Record<string, unknown> | null;
  googleEligible?: boolean;
  recheckKey?: string | null;
};

const tables = { shop: sql.identifier('shop_directory_entries'), service: sql.identifier('local_directory_listings') };
const idColumns = { shop: sql.identifier('source_id'), service: sql.identifier('id') };
const visibilityColumns = { shop: sql.identifier('visible'), service: sql.identifier('publishable') };
const shopColumns = sql`source_id AS id, visible, tamil_name AS "tamilName", city,
  details->>'locality' AS locality, details->>'ward' AS ward,
  details->>'phone' AS phone, details->>'email' AS email,
  details->>'districtCode' AS "districtCode", details->>'wardCode' AS "wardCode",
  CASE WHEN jsonb_typeof(details->'approximate') = 'boolean'
    THEN (details->>'approximate')::boolean END AS approximate,
  retrieved_at AS "sourceObservedAt", merchant_products AS "merchantProducts",
  NULL::text AS subcategory, NULL::text AS "serviceKind", ARRAY[]::text[] AS "serviceCategoryIds", ${shopGoogleColumns}`;
const serviceColumns = sql`id, publishable AS visible, NULL::text AS "tamilName", local_body AS city,
  search_area AS locality, ward, phone, email, district_code AS "districtCode", ward_code AS "wardCode",
  NULL::boolean AS approximate, source_observed_at AS "sourceObservedAt", '[]'::jsonb AS "merchantProducts",
  subcategory, kind AS "serviceKind", service_category_ids AS "serviceCategoryIds",
  ${googleCacheColumns}, google_recheck_key AS "recheckKey"`;
const columns = (kind: DirectoryListingKind) => sql`xmin::text AS version, name, category, district, address, latitude, longitude,
  details, details->>'website' AS website, details->>'openingHours' AS "openingHours",
  source_name AS "sourceName", source_url AS "sourceUrl", license,
  ${kind === 'shop' ? shopColumns : serviceColumns}`;

function renderListing(kind: DirectoryListingKind, row: ListingRow) {
  const { googlePlaceId, googleCache, branchKey, lookupKey, recheckKey: _recheck, details: _details, googleEligible: _eligible, ...record } = row;
  const googleChecked = !!branchKey && lookupKey?.startsWith(branchKey + ':') === true;
  return {
    ...record,
    kind,
    googleChecked,
    googleMatched: googleChecked && !!googlePlaceId,
    googleDetails: readGoogleCache({ googlePlaceId, googleCache, branchKey, lookupKey }) ?? undefined,
  };
}

function listingScope(kind: DirectoryListingKind) {
  return kind === 'shop' ? sql`TRUE` : sql`(${mappedService} OR (kind = 'business' AND external_key LIKE 'admin-directory:%'))`;
}

function listingWhere(kind: DirectoryListingKind, filter: ListingFilters) {
  const clauses = [listingScope(kind)];
  if (filter.district) clauses.push(sql`lower(district) = lower(${filter.district})`);
  if (filter.category) {
    clauses.push(kind === 'shop' ? sql`lower(category) = lower(${filter.category})`
      : sql`service_category_ids @> ARRAY[${filter.category}]::text[]`);
  }
  if (filter.visibility !== 'all') clauses.push(sql`${visibilityColumns[kind]} = ${filter.visibility === 'visible'}`);
  if (filter.q) {
    const search = directorySearch(filter.q);
    const fields = kind === 'shop'
      ? sql`concat_ws(' ', name, tamil_name, category, district, city, address, details->>'locality')`
      : sql`concat_ws(' ', name, category, subcategory, district, local_body, search_area, address)`;
    const candidates = [sql`strpos(lower(${fields}), lower(${filter.q})) > 0`];
    if (search) candidates.push(sql`to_tsvector('pg_catalog.simple', ${fields}) @@ to_tsquery('pg_catalog.simple', ${search})`);
    if (z.string().uuid().safeParse(filter.q).success) {
      candidates.push(sql`${idColumns[kind]} = ${filter.q}::uuid`);
    }
    clauses.push(sql`(${sql.join(candidates, sql` OR `)})`);
  }
  return sql.join(clauses, sql` AND `);
}

export async function listDirectoryListings(kind: DirectoryListingKind, filter: ListingFilters, run: Query = query) {
  const where = listingWhere(kind, filter);
  const [rows, [count]] = await Promise.all([
    run<ListingRow>(sql`SELECT ${columns(kind)} FROM ${tables[kind]} WHERE ${where}
      ORDER BY lower(name), ${idColumns[kind]} LIMIT ${filter.limit} OFFSET ${filter.offset}`),
    run<{ total: number }>(sql`SELECT count(*)::int AS total FROM ${tables[kind]} WHERE ${where}`),
  ]);
  return { entries: rows.map(row => renderListing(kind, row)), total: count?.total ?? 0 };
}

export async function directoryManagementOptions(kind: DirectoryListingKind, run: Query = query) {
  const scope = listingScope(kind);
  const queryCategories = kind === 'shop' ? sql`
    SELECT DISTINCT category AS value, category AS label FROM shop_directory_entries
    WHERE ${scope} AND nullif(btrim(category), '') IS NOT NULL
  ` : sql`
    WITH assigned AS (
      SELECT DISTINCT unnest(service_category_ids) AS value FROM local_directory_listings WHERE ${scope}
    ), catalog AS (
      SELECT c.id AS value, c.name AS label FROM service_categories c JOIN service_trees t ON t.id = c.tree_id
      WHERE (${activeCategory}) OR c.id IN (SELECT value FROM assigned)
      UNION ALL
      SELECT 'tree:' || id AS value, name AS label FROM service_trees
      WHERE status = 'published' OR ('tree:' || id) IN (SELECT value FROM assigned)
    )
    SELECT value, label FROM catalog
    UNION ALL SELECT value, NULL AS label FROM assigned WHERE value NOT IN (SELECT value FROM catalog)
  `;
  const [districts, categories] = await Promise.all([
    run<{ district: string }>(sql`SELECT DISTINCT district FROM ${tables[kind]}
      WHERE ${scope} AND nullif(btrim(district), '') IS NOT NULL ORDER BY district`),
    run<{ value: string; label: string | null }>(queryCategories),
  ]);
  return {
    districts: [...new Set(districts.map(row => directoryDistrict(row.district)).filter(Boolean))],
    categories: categories.map(({ value, label }) => ({
      value, label: label ?? (Object.hasOwn(serviceDirectoryCategoryNames, value) ? serviceDirectoryCategoryNames[value]! : value),
    }))
      .sort((left, right) => left.label.localeCompare(right.label) || left.value.localeCompare(right.value)),
  };
}

async function findListing(kind: DirectoryListingKind, id: string, run: Query, lock = false) {
  const [row] = await run<ListingRow>(sql`SELECT ${columns(kind)} FROM ${tables[kind]}
    WHERE ${idColumns[kind]} = ${id}::uuid AND ${listingScope(kind)} ${lock ? sql`FOR UPDATE` : sql.empty()}`);
  if (!row) throw new ApiError(404, 'not_found', 'Directory listing not found.');
  return row;
}

export async function readDirectoryListing(kind: DirectoryListingKind, id: string, run: Query = query) {
  return renderListing(kind, await findListing(kind, id, run));
}

function ensureCoordinates(kind: DirectoryListingKind, latitude: number | null, longitude: number | null) {
  if ((latitude === null) !== (longitude === null)) {
    throw new ApiError(400, 'coordinate_pair_required', 'Enter both coordinates or leave both empty.');
  }
  if (kind === 'shop' && (latitude === null || (latitude === 0 && longitude === 0))) {
    throw new ApiError(400, 'shop_coordinates_required', 'Enter the shop’s verified coordinates.');
  }
}

const textArray = (values: string[]) => sql`ARRAY[${sql.join(values.map(value => sql`${value}`), sql`, `)}]::text[]`;

async function validateServiceCategories(run: Query, ids: string[]) {
  if (!ids.length) return;
  const selected = textArray(ids);
  const known = await run<{ id: string }>(sql`
    SELECT id FROM service_categories WHERE id = ANY(${selected})
    UNION SELECT 'tree:' || id FROM service_trees WHERE 'tree:' || id = ANY(${selected})
  `);
  if (known.length !== ids.length) {
    throw new ApiError(400, 'unknown_service_category', 'Choose valid Needs categories from the service catalog.');
  }
}

function getOsmFeature(sourceUrl: string) {
  const url = new URL(sourceUrl);
  if (!/^(www\.)?openstreetmap\.org$/i.test(url.hostname)) return null;
  return /^\/(node|way|relation)\/[1-9]\d*\/?$/.test(url.pathname) ? url.pathname.replace(/\/$/, '') : null;
}

function safeSource(input: CreateListing) {
  const url = new URL(input.sourceUrl);
  const osmFeature = getOsmFeature(input.sourceUrl);
  if (osmFeature || /openstreetmap/i.test(input.sourceName)) {
    if (!osmFeature || input.sourceName !== 'OpenStreetMap contributors' || input.license !== 'ODbL-1.0') {
      throw new ApiError(400, 'invalid_source', 'An OpenStreetMap listing needs a feature URL, contributor credit and ODbL-1.0.');
    }
    return `https://www.openstreetmap.org${osmFeature}`;
  }
  if (/google maps|google places/i.test(input.sourceName) ||
    /(^|\.)(google\.[a-z.]+|goo\.gl)$/i.test(url.hostname)) {
    throw new ApiError(400, 'invalid_source', 'Use a documented listing source. Google details are fetched after branch matching.');
  }
  return input.sourceUrl;
}

function serviceDetails(input: CreateListing) {
  const details = input.serviceDetails ?? {
    recordType: 'service_provider',
    retrievedAt: input.sourceObservedAt ?? new Date().toISOString(),
    availability: 'unknown',
    classificationEvidence: {},
  };
  return {
    ...details,
    ...(input.website === undefined ? {} : { website: input.website }),
    ...(input.openingHours === undefined ? {} : { openingHours: input.openingHours }),
    ...(input.sourceUpdatedAt === undefined ? {} : { sourceUpdatedAt: input.sourceUpdatedAt }),
  };
}

function shopDetails(input: CreateListing) {
  return Object.fromEntries(Object.entries({
    phone: input.phone, email: input.email, website: input.website, openingHours: input.openingHours,
    locality: input.locality, ward: input.ward, districtCode: input.districtCode, wardCode: input.wardCode,
    approximate: input.approximate, sourceUpdatedAt: input.sourceUpdatedAt,
    englishName: input.englishName, shopTag: input.shopTag,
  }).filter(([, value]) => value != null));
}

type DirectoryTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

function transactionalQuery(tx: DirectoryTransaction): Query {
  return async <T extends Record<string, unknown>>(statement: SQL) => Array.from(await tx.execute(statement)) as T[];
}

function audit(tx: DirectoryTransaction, actor: Actor, kind: DirectoryListingKind, action: string,
  id: string, metadata: Record<string, unknown>) {
  return tx.insert(auditLogs).values({
    actorId: typeof actor === 'string' ? actor : actor.userId,
    actorEmail: typeof actor === 'string' ? null : actor.email,
    entityType: kind === 'shop' ? 'shop_directory_listing' : 'service_directory_listing',
    entityId: id,
    action: 'directory_listing.' + action,
    metadata,
  });
}

function createSource(kind: DirectoryListingKind, input: CreateListing) {
  const sourceUrl = safeSource(input);
  const latitude = input.latitude ?? null;
  const longitude = input.longitude ?? null;
  ensureCoordinates(kind, latitude, longitude);
  const isPractice = kind === 'service' && input.serviceKind === 'practice';
  if (isPractice && !getOsmFeature(sourceUrl)) {
    throw new ApiError(400, 'invalid_practice_source', 'A mapped practice needs its OpenStreetMap feature URL.');
  }
  const serviceCategoryIds = input.serviceCategoryIds ?? [];
  if (kind === 'service' && !isPractice && !serviceCategoryIds.length) {
    throw new ApiError(400, 'service_category_required', 'Choose at least one Needs category.');
  }
  if (kind === 'service' && input.merchantProducts?.length) {
    throw new ApiError(400, 'shop_products_only', 'Merchant products are available on shop listings.');
  }
  return { sourceUrl, latitude, longitude, serviceCategoryIds };
}

async function findDuplicate(kind: DirectoryListingKind, input: CreateListing, source: ReturnType<typeof createSource>, run: Query) {
  const { sourceUrl, latitude, longitude } = source;
  const sameSource = getOsmFeature(sourceUrl) ? sql`source_url = ${sourceUrl}`
    : sql`source_url = ${sourceUrl} AND lower(name) = lower(${input.name})
      AND lower(district) = lower(${input.district}) AND (
        (latitude IS NOT DISTINCT FROM ${latitude}::double precision AND longitude IS NOT DISTINCT FROM ${longitude}::double precision)
        OR (${input.address ?? null}::text IS NOT NULL AND lower(address) = lower(${input.address ?? null})))`;
  const duplicateKey = kind === 'service' ? sql` OR external_key = ${input.sourceKey ?? null}` : sql.empty();
  const [duplicate] = await run(sql`SELECT 1 FROM ${tables[kind]} WHERE
    ${idColumns[kind]} = ${input.sourceId ?? null}::uuid ${duplicateKey} OR (${sameSource}) LIMIT 1`);
  return !!duplicate;
}

export async function previewDirectoryListingCreate(kind: DirectoryListingKind, input: CreateListing, run: Query = query) {
  const source = createSource(kind, input);
  const duplicate = await findDuplicate(kind, input, source, run);
  if (!duplicate && kind === 'service') await validateServiceCategories(run, source.serviceCategoryIds);
  return { sourceUrl: source.sourceUrl, duplicate };
}

export async function createDirectoryListing(kind: DirectoryListingKind, actor: Actor, input: CreateListing) {
  const source = createSource(kind, input);
  const { sourceUrl, latitude, longitude, serviceCategoryIds } = source;

  return db.transaction(async tx => {
    const run = transactionalQuery(tx);
    const id = input.sourceId ?? randomUUID();
    const sourceKey = input.sourceKey ?? `admin-directory:${id}`;
    // A source URL may be shared by several branches outside OSM. Coordinate
    // duplicate checks per source across callers without holding a table lock.
    await run(sql`SELECT pg_advisory_xact_lock(hashtext(${`admin-directory:${kind}:${sourceUrl}`}))`);
    if (await findDuplicate(kind, input, source, run)) {
      throw new ApiError(409, 'duplicate_listing', 'This source listing already exists. Open it to make changes.');
    }

    if (kind === 'service') await validateServiceCategories(run, serviceCategoryIds);
    const [created] = kind === 'shop' ? await run<{ id: string }>(sql`
      INSERT INTO shop_directory_entries (source_id, name, tamil_name, category, district, city, address,
        latitude, longitude, source_url, source_name, license, retrieved_at, details, merchant_products, visible)
      VALUES (${id}::uuid, ${input.name}, ${input.tamilName ?? null}, ${input.category}, ${input.district},
        ${input.city ?? null}, ${input.address ?? null}, ${latitude}, ${longitude}, ${sourceUrl},
        ${input.sourceName}, ${input.license}, coalesce(${input.sourceObservedAt ?? null}::timestamptz, now()),
        ${JSON.stringify(shopDetails(input))}::jsonb, ${JSON.stringify(input.merchantProducts ?? [])}::jsonb, ${input.visible})
      ON CONFLICT DO NOTHING RETURNING source_id AS id
    `) : await run<{ id: string }>(sql`
      INSERT INTO local_directory_listings (id, external_key, kind, name, category, subcategory, district,
        district_code, local_body, ward, ward_code, search_area, location_evidence, address, phone, email,
        latitude, longitude, source_url, source_name, source_links, license, source_observed_at,
        service_category_ids, details, publishable)
      VALUES (${id}::uuid, ${sourceKey}, ${input.serviceKind}, ${input.name}, ${input.category},
        ${input.subcategory ?? null}, ${input.district}, ${input.districtCode ?? null}, ${input.city ?? null},
        ${input.ward ?? null}, ${input.wardCode ?? null}, ${input.locality ?? null}, ${input.locationEvidence ?? null},
        ${input.address ?? null}, ${input.phone ?? null}, ${input.email ?? null}, ${latitude}, ${longitude},
        ${sourceUrl}, ${input.sourceName}, ${textArray(input.sourceLinks ?? [])}, ${input.license},
        ${input.sourceObservedAt ?? null}::timestamptz, ${textArray(serviceCategoryIds)},
        ${JSON.stringify(serviceDetails(input))}::jsonb, ${input.visible})
      ON CONFLICT DO NOTHING RETURNING id
    `);
    if (!created) throw new ApiError(409, 'duplicate_listing', 'This source listing already exists. Open it to make changes.');
    await audit(tx, actor, kind, 'create', created.id, { visible: input.visible, sourceName: input.sourceName });
    return renderListing(kind, await findListing(kind, created.id, run));
  });
}

const commonColumns = {
  name: 'name', category: 'category', district: 'district', address: 'address', latitude: 'latitude', longitude: 'longitude',
} as const;
const directColumns = {
  shop: { ...commonColumns, tamilName: 'tamil_name', city: 'city', visible: 'visible', merchantProducts: 'merchant_products' },
  service: { ...commonColumns, subcategory: 'subcategory', city: 'local_body', locality: 'search_area', ward: 'ward',
    phone: 'phone', email: 'email', visible: 'publishable', serviceCategoryIds: 'service_category_ids',
    districtCode: 'district_code', wardCode: 'ward_code' },
};
const detailFields = {
  shop: ['phone', 'email', 'website', 'openingHours', 'locality', 'ward', 'districtCode', 'wardCode', 'approximate'],
  service: ['website', 'openingHours'],
} as const;

export async function updateDirectoryListing(kind: DirectoryListingKind, id: string, actor: Actor, input: PatchListing) {
  return db.transaction(async tx => {
    const run = transactionalQuery(tx);
    const row = await findListing(kind, id, run, true);
    if (input.version !== row.version) {
      throw new ApiError(409, 'listing_changed', 'This listing changed since you opened it. Reload it before saving.');
    }
    const { version: _version, ...patch } = input;
    const next = { ...row, ...patch };
    if (patch.latitude !== undefined || patch.longitude !== undefined || (patch.visible && !row.visible)) {
      ensureCoordinates(kind, next.latitude, next.longitude);
    }
    if (kind === 'service') {
      if (patch.merchantProducts?.length) throw new ApiError(400, 'shop_products_only', 'Merchant products are available on shop listings.');
      if (next.visible && !next.license) throw new ApiError(400, 'listing_license_required', 'A documented license is required to publish this listing.');
      if (next.serviceKind === 'business' && !next.serviceCategoryIds.length) {
        throw new ApiError(400, 'service_category_required', 'Choose at least one Needs category.');
      }
      if (patch.serviceCategoryIds) {
        await validateServiceCategories(run, patch.serviceCategoryIds.filter(category => !row.serviceCategoryIds.includes(category)));
      }
    }

    // Keep a geographic code only while it still identifies the named area.
    if (patch.district !== undefined && patch.district !== row.district) {
      if (patch.districtCode === undefined) patch.districtCode = null;
      if (patch.wardCode === undefined) patch.wardCode = null;
    } else if (((patch.ward !== undefined && patch.ward !== row.ward) ||
      (patch.city !== undefined && patch.city !== row.city)) && patch.wardCode === undefined) {
      patch.wardCode = null;
    }
    const changed: string[] = [];
    const assignments: SQL[] = [];
    for (const [field, column] of Object.entries(directColumns[kind])) {
      const key = field as keyof typeof patch;
      const value = patch[key];
      if (value === undefined || isDeepStrictEqual(value, row[key])) continue;
      const encoded = key === 'merchantProducts' ? sql`${JSON.stringify(value)}::jsonb`
        : key === 'serviceCategoryIds' ? textArray(value as string[]) : sql`${value}`;
      changed.push(key);
      assignments.push(sql`${sql.identifier(column)} = ${encoded}`);
    }
    let details = row.details;
    for (const field of detailFields[kind]) {
      const value = patch[field];
      if (value === undefined || isDeepStrictEqual(value, row[field])) continue;
      details = { ...(details ?? (kind === 'shop' ? {} : {
        recordType: 'service_provider', retrievedAt: row.sourceObservedAt ?? new Date().toISOString(),
        availability: 'unknown', classificationEvidence: {},
      })) };
      if (value === null) delete details[field];
      else details[field] = value;
      changed.push(field);
    }
    if (details !== row.details) assignments.push(sql`details = ${JSON.stringify(details)}::jsonb`);
    if (!assignments.length) return renderListing(kind, row);
    if (kind === 'service') assignments.push(sql`updated_at = now()`);

    const [saved] = await run<ListingRow>(sql`UPDATE ${tables[kind]} SET ${sql.join(assignments, sql`, `)}
      WHERE ${idColumns[kind]} = ${id}::uuid RETURNING ${columns(kind)}`);
    if (row.branchKey !== saved!.branchKey && (row.googlePlaceId || row.lookupKey || row.googleCache || row.recheckKey)) {
      // An earlier match belongs to the old branch. Contact and other edits
      // that leave its identity intact retain the saved Google data.
      await run(sql`UPDATE ${tables[kind]} SET google_place_id = NULL, google_details = NULL,
        google_lookup_key = NULL, google_recheck_key = NULL WHERE ${idColumns[kind]} = ${id}::uuid`);
    }
    await audit(tx, actor, kind, 'update', id, { fields: changed, visible: next.visible });
    return renderListing(kind, await findListing(kind, id, run));
  });
}
