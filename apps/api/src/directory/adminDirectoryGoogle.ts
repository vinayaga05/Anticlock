import { isDeepStrictEqual } from 'node:util';
import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { db, sql as database } from '../db/client.js';
import type { Query } from '../discovery/coverage.js';
import { settings } from '../discovery/photoLookup.js';
import { ApiError } from '../lib/httpError.js';
import { directoryGoogleVisibility, fillAdminListingGoogleDetails } from '../shop/ShopGoogleDetails.js';
import { shopGoogleColumns, shopGoogleEligible, shopNeedsGoogleLookup, type ShopGoogleCacheRow } from '../shop/shopDirectoryGoogleCache.js';
import { directoryDistrict } from './regions.js';
import { mappedService } from './serviceDirectory.js';
import { googleCacheColumns, lookupKey, missingFields, readGoogleCache } from './serviceGoogleCache.js';

const batchSize = 4;
const previewSize = 40;

export const adminDirectoryGoogleInput = z.object({
  kind: z.enum(['shop', 'service']),
  district: z.string().trim().min(1).max(100).transform(directoryDistrict).pipe(z.string().min(1)),
  category: z.string().trim().min(1).max(250).optional(),
  visibility: z.enum(['visible', 'hidden', 'all']).default('visible'),
  ids: z.array(z.string().uuid().transform(id => id.toLowerCase())).min(1).max(batchSize).optional(),
  excludeIds: z.array(z.string().uuid().transform(id => id.toLowerCase())).max(200).optional(),
  recheckUnmatched: z.boolean().default(false),
  preview: z.boolean(),
}).strict().refine(input => input.preview || Boolean(input.ids?.length), {
  path: ['ids'], message: 'Select up to four listings from the preview.',
}).refine(input => input.kind === 'service' || !input.recheckUnmatched, {
  path: ['recheckUnmatched'], message: 'Shop lookups already use the address check.',
}).refine(input => !input.excludeIds?.length || (input.preview && !input.ids), {
  path: ['excludeIds'], message: 'Listings can only be excluded when previewing a district batch.',
});

type Input = z.output<typeof adminDirectoryGoogleInput>;
type Candidate = ShopGoogleCacheRow & {
  id: string;
  name: string;
  district: string;
  category: string;
  visible: boolean;
  image?: unknown;
  rating?: number | null;
  reviewCount?: number | null;
};
type Outcome = 'complete' | 'partial' | 'unmatched' | 'conflict' | 'unavailable' | 'skipped';

function needsLookup(row: Candidate, scope: Pick<Input, 'kind' | 'recheckUnmatched'>) {
  if (scope.kind === 'shop') return shopNeedsGoogleLookup(row, true);
  if (!row.branchKey) return false;
  const placeId = row.googlePlaceId ?? null;
  const fields = missingFields(row, readGoogleCache(row));
  const key = lookupKey(row.branchKey, placeId, fields);
  if (scope.recheckUnmatched) return !placeId && row.lookupKey === key && row.recheckKey !== key;
  return (!placeId || Object.values(fields).some(Boolean)) && row.lookupKey !== key;
}

function preservesSavedGoogleDetails(before: ShopGoogleCacheRow, after: ShopGoogleCacheRow) {
  if (!before.googlePlaceId) return true;
  if (before.googlePlaceId !== after.googlePlaceId) return false;
  const existing = readGoogleCache(before);
  const saved = readGoogleCache(after);
  // A refresh can fill gaps, including a missing photo with its attribution.
  // Roll back if the fallback matcher drops or changes an existing field.
  return (['photo', 'rating', 'userRatingCount', 'googleMapsUri'] as const).every(key =>
    existing?.[key] == null || isDeepStrictEqual(existing[key], saved?.[key]));
}

function candidates(run: Query, scope: Input, ids?: string[], lockRow = false) {
  const shop = scope.kind === 'shop';
  const table = shop ? sql`shop_directory_entries` : sql`local_directory_listings`;
  const id = shop ? sql`source_id` : sql`id`;
  const category = scope.category ? sql`AND (lower(category) = lower(${scope.category})
    ${shop ? sql.empty() : sql`OR service_category_ids @> ARRAY[${scope.category}]::text[]`})` : sql.empty();
  return run<Candidate>(sql`SELECT ${id} AS id, name, district, category, ${shop ? sql`visible` : sql`publishable AS visible`},
    ${shop ? shopGoogleColumns : sql`
      details->'image' AS image, rating, review_count AS "reviewCount",
      google_recheck_key AS "recheckKey", ${googleCacheColumns}`}
    FROM ${table} WHERE lower(district) = lower(${scope.district}) ${category}
    AND ${directoryGoogleVisibility(scope.kind, scope.visibility)}
    AND ${shop ? sql`(${shopGoogleEligible})` : sql`${mappedService}
      AND latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180
      AND (latitude <> 0 OR longitude <> 0)`}
    ${ids ? sql`AND ${id} IN (${sql.join(ids.map(value => sql`${value}::uuid`), sql`, `)})` : sql.empty()}
    ORDER BY (google_place_id IS NOT NULL) DESC, ${id}
    ${lockRow ? sql`FOR UPDATE SKIP LOCKED` : sql.empty()}`);
}

function result(id: string, status: Outcome, row?: Candidate) {
  const cached = row && readGoogleCache(row);
  return { id, status, photo: Boolean(cached?.photo), rating: cached?.rating != null,
    reviewCount: cached?.userRatingCount != null };
}

class GoogleConflict extends Error {
  constructor(readonly row: Candidate) { super('Confirmed Google details would change'); }
}

async function enrich(input: Input, id: string, actorId: string) {
  try {
    return await db.transaction(async tx => {
      const run: Query = async <T extends Record<string, unknown>>(statement: SQL) =>
        Array.from(await tx.execute(statement)) as T[];
      const [before] = await candidates(run, input, [id], true);
      if (!before || !needsLookup(before, input)) return result(id, 'skipped', before);
      await fillAdminListingGoogleDetails(input.kind, id, run, {
        visibility: input.visibility, recheckUnmatched: input.recheckUnmatched,
      });
      const [after] = await candidates(run, input, [id]);
      if (!after || !preservesSavedGoogleDetails(before, after)) throw new GoogleConflict(before);
      if (needsLookup(after, input))
        throw new ApiError(503, 'directory_google_unavailable', 'Google lookup did not complete.');
      const details = readGoogleCache(after);
      const complete = details?.photo && details.rating != null && details.userRatingCount != null;
      const outcome = result(id, after.googlePlaceId ? (complete ? 'complete' : 'partial') : 'unmatched', after);
      const { status, photo, rating, reviewCount } = outcome;
      await run(sql`INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, metadata)
        VALUES (${actorId}::uuid, 'directory.google_lookup',
          ${input.kind === 'shop' ? 'shop_directory_entry' : 'local_directory_listing'}, ${id},
          ${JSON.stringify({ status, photo, rating, reviewCount })}::jsonb)`);
      return outcome;
    });
  } catch (error) {
    if (error instanceof GoogleConflict) return result(id, 'conflict', error.row);
    if (error instanceof ApiError && (error.status === 429 || error.status === 503)) return result(id, 'unavailable');
    throw error;
  }
}

export async function manageDirectoryGoogle(run: Query, input: Input, actorId: string) {
  const config = await settings(run);
  const available = config.enabled && config.automatic === true;
  const ids = input.ids && [...new Set(input.ids)];
  const excluded = new Set(input.excludeIds);
  const pending = (await candidates(run, input, ids)).filter(row =>
    !excluded.has(row.id) && needsLookup(row, input));
  const selected = pending.slice(0, input.preview ? previewSize : batchSize);
  const rows = selected.map(({ id, name, district, category, visible }) => ({ id, name, district, category, visible }));
  let results: ReturnType<typeof result>[] = [];
  let hasMore = pending.length > selected.length;
  if (!input.preview) {
    if (!available) throw new ApiError(422, 'directory_google_disabled', 'Google directory lookups are disabled.');
    if (selected.length) {
      const connection = await database.reserve();
      try {
        const [lock] = await connection`SELECT pg_try_advisory_lock(hashtext('service-directory-google-import')) AS acquired`;
        if (!lock?.acquired) throw new ApiError(409, 'directory_google_running', 'A directory Google lookup is already running.');
        try {
          const completed = await Promise.allSettled(selected.map(row => enrich(input, row.id, actorId)));
          results = completed.map((entry, index) => {
            if (entry.status === 'fulfilled') return entry.value;
            // Preserve outcomes for listings already committed by the batch.
            console.error('Directory Google lookup failed for listing', selected[index]!.id);
            return result(selected[index]!.id, 'unavailable');
          });
        } finally {
          await connection`SELECT pg_advisory_unlock(hashtext('service-directory-google-import'))`;
        }
      } finally {
        connection.release();
      }
    }
    const reported = new Map(results.map(row => [row.id, row]));
    results = ids!.map(id => reported.get(id) ?? result(id, 'skipped'));
    hasMore = (await candidates(run, input)).some(row => needsLookup(row, input));
  }
  const count = (status: Outcome) => results.filter(row => row.status === status).length;
  const complete = count('complete');
  const matched = complete + count('partial');
  return { available, candidates: rows, results, processed: matched + count('unmatched'), matched, complete,
    conflicts: count('conflict'), unavailable: count('unavailable'), skipped: count('skipped'), hasMore };
}
