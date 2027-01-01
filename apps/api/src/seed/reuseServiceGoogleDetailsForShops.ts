import { sql } from 'drizzle-orm';
import {
  googleCacheColumns,
  googleCacheValue,
  readGoogleCache,
  type GoogleCacheRow,
} from '../directory/serviceGoogleCache.js';
import { query, type Query } from '../discovery/coverage.js';
import { shopGoogleColumns, shopGoogleEligible } from '../shop/shopDirectoryGoogleCache.js';

type Reusable = GoogleCacheRow & {
  shopId: string;
  shopVersion: string;
  shopBranch: string;
  providerId: string;
  providerVersion: string;
  googlePlaceId: string;
};

export async function reuseServiceGoogleDetailsForShops(ids: string[], run: Query = query) {
  if (!ids.length) return 0;
  const rows = await run<Reusable>(sql`
    WITH shops AS (
      SELECT source_id, source_url, name, district, latitude, longitude,
             xmin::text AS version, ${shopGoogleColumns}
      FROM shop_directory_entries
      WHERE visible AND ${shopGoogleEligible} AND google_place_id IS NULL
        AND source_id IN (SELECT value::uuid FROM jsonb_array_elements_text(${JSON.stringify(ids)}::jsonb))
    ), providers AS (
      SELECT id, source_url, name, district, latitude, longitude,
             xmin::text AS version, ${googleCacheColumns}
      FROM local_directory_listings
      WHERE publishable AND nullif(google_place_id, '') IS NOT NULL
        AND source_url ~ '^https://www[.]openstreetmap[.]org/(node|way|relation)/[0-9]+$'
    )
    SELECT s.source_id AS "shopId", s.version AS "shopVersion", s."branchKey" AS "shopBranch",
           p.id AS "providerId", p.version AS "providerVersion", p."branchKey",
           p."googlePlaceId", p."lookupKey", p."googleCache"
    FROM shops s
    JOIN providers p ON s.source_url = p.source_url AND lower(btrim(s.name)) = lower(btrim(p.name))
      AND lower(btrim(s.district)) IS NOT DISTINCT FROM lower(btrim(p.district))
      AND s.latitude = p.latitude AND s.longitude = p.longitude
    WHERE split_part(p."lookupKey", ':', 1) = p."branchKey"
      AND split_part(p."lookupKey", ':', 2) = p."googlePlaceId"
    ORDER BY p.id
  `);

  // A disagreement between confirmed provider rows requires a fresh shop lookup.
  const matches = new Map<string, { row: Reusable; score: number } | null>();
  for (const row of rows) {
    const previous = matches.get(row.shopId);
    if (previous === null) continue;
    if (previous && previous.row.googlePlaceId !== row.googlePlaceId) {
      matches.set(row.shopId, null);
      continue;
    }
    const details = readGoogleCache(row);
    const score = Number(!!details?.photo) + Number(details?.rating != null) +
      Number(details?.userRatingCount != null) + Number(!!details?.googleMapsUri);
    if (!previous || score > previous.score) matches.set(row.shopId, { row, score });
  }
  const updates = Array.from(matches.values()).flatMap((match) => {
    if (!match) return [];
    const { row } = match;
    const details = readGoogleCache(row);
    return [{
      id: row.shopId,
      version: row.shopVersion,
      providerId: row.providerId,
      providerVersion: row.providerVersion,
      placeId: row.googlePlaceId,
      key: [row.shopBranch, row.googlePlaceId, 'reused'].join(':'),
      details: details ? googleCacheValue({ branchKey: row.shopBranch }, row.googlePlaceId, details, true) : null,
    }];
  });
  if (!updates.length) return 0;
  const saved = await run(sql`
    UPDATE shop_directory_entries s SET google_place_id = r."placeId",
      google_lookup_key = r.key, google_details = r.details
    FROM jsonb_to_recordset(${JSON.stringify(updates)}::jsonb)
      AS r(id uuid, version text, "providerId" uuid, "providerVersion" text, "placeId" text, key text, details jsonb),
         local_directory_listings p
    WHERE s.source_id = r.id AND s.xmin::text = r.version AND s.visible AND s.google_place_id IS NULL
      AND p.id = r."providerId" AND p.xmin::text = r."providerVersion"
    RETURNING s.source_id
  `);
  return saved.length;
}
