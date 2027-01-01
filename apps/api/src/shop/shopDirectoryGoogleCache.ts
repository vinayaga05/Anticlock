import { sql } from 'drizzle-orm';
import type { ShopDirectoryEntry } from '@anticlock/contracts';
import {
  lookupKey,
  missingFields,
  readGoogleCache,
  type GoogleCacheRow,
} from '../directory/serviceGoogleCache.js';

export type ShopGoogleCacheRow = GoogleCacheRow & {
  recheckKey?: string | null;
  googleEligible?: boolean;
};

export const shopGoogleEligible = sql`nullif(btrim(name), '') IS NOT NULL
  AND latitude BETWEEN -90 AND 90 AND longitude BETWEEN -180 AND 180
  AND (latitude <> 0 OR longitude <> 0)`;

const shopBranchKey = sql`md5(jsonb_build_array(source_id, name, tamil_name,
  details->>'englishName', details->>'locality', address, city, district,
  latitude, longitude, source_url)::text)`;

export const shopGoogleChecked = sql`(${shopGoogleEligible}) AND
  split_part(coalesce(google_lookup_key, ''), ':', 1) = ${shopBranchKey}`;
export const shopGoogleMatched = sql`(${shopGoogleChecked}) AND
  nullif(google_place_id, '') IS NOT NULL`;
const shopGoogleSaved = sql`(${shopGoogleMatched}) AND
  google_details->>'placeId' = google_place_id AND
  google_details->>'branchKey' = ${shopBranchKey}`;
export const shopGoogleHasPhoto = sql`coalesce((${shopGoogleSaved}) AND
  google_details#>>'{photo,src}' IS NOT NULL, false)`;
export const shopGoogleHasRating = sql`coalesce((${shopGoogleSaved}) AND
  google_details->>'rating' IS NOT NULL, false)`;
export const shopGoogleHasCount = sql`coalesce((${shopGoogleSaved}) AND
  google_details->>'userRatingCount' IS NOT NULL, false)`;
export const shopGoogleComplete = sql`(${shopGoogleHasPhoto}) AND (${shopGoogleHasRating}) AND (${shopGoogleHasCount})`;

export const shopGoogleColumns = sql`
  google_place_id AS "googlePlaceId", google_details AS "googleCache",
  google_lookup_key AS "lookupKey", google_recheck_key AS "recheckKey",
  ${shopBranchKey} AS "branchKey", (${shopGoogleEligible}) AS "googleEligible"`;

export function shopNeedsGoogleLookup(row: ShopGoogleCacheRow, addressPass = false) {
  if (!row.googleEligible || !row.branchKey) return false;
  const cached = readGoogleCache(row);
  const fields = missingFields({}, cached);
  const placeId = row.googlePlaceId ?? null;
  if (placeId && !Object.values(fields).some(Boolean)) return false;
  const key = lookupKey(row.branchKey, placeId, fields);
  if (addressPass && !placeId) return row.recheckKey !== key;
  return row.lookupKey !== key;
}

export function shopWithGoogleDetails(row: ShopDirectoryEntry & ShopGoogleCacheRow, automatic: boolean): ShopDirectoryEntry {
  const { googlePlaceId, googleCache, branchKey, lookupKey: checked, recheckKey, ...entry } = row;
  const googleChecked = !!branchKey && checked?.startsWith(branchKey + ':') === true;
  return {
    ...entry,
    googleChecked,
    googleMatched: googleChecked && !!googlePlaceId,
    googleDetails: entry.googleEligible ? readGoogleCache(row) ?? undefined : undefined,
    googleLookupNeeded: automatic && shopNeedsGoogleLookup(row),
  };
}
