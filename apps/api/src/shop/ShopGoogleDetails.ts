import { sql } from "drizzle-orm";
import type { ShopGoogleDetails } from "@anticlock/contracts";
import { query, type Query } from "../discovery/coverage.js";
import {
  googlePhotosEnabled,
  livePhotos,
  lookupPlace,
  lookupPlaceNearAddress,
  type PlaceFields,
} from "../discovery/googlePlaces.js";
import {
  googleCacheColumns,
  googleCacheValue,
  lookupKey,
  missingFields,
  readGoogleCache,
} from "../directory/serviceGoogleCache.js";
import { settings } from "../discovery/photoLookup.js";
import { ApiError } from "../lib/httpError.js";
import { isPuducherryRegion } from "../directory/regions.js";
import {
  shopGoogleColumns,
  shopNeedsGoogleLookup,
  type ShopGoogleCacheRow,
} from "./shopDirectoryGoogleCache.js";

type Directory = "shop" | "service";
export type DirectoryGoogleVisibility = "visible" | "hidden" | "all";
type ResolveOptions = {
  bulk?: boolean;
  recheckUnmatched?: boolean;
  visibility?: DirectoryGoogleVisibility;
};

export function directoryGoogleVisibility(directory: Directory, visibility: DirectoryGoogleVisibility) {
  if (visibility === "all") return sql`true`;
  const column = directory === "shop" ? sql`visible` : sql`publishable`;
  return sql`${column} = ${visibility === "visible"}`;
}

type Branch = ShopGoogleCacheRow & {
  practice?: boolean;
  image?: unknown;
  rating?: number | null;
  reviewCount?: number | null;
  rowVersion?: string;
  recheckKey?: string | null;
  name: string;
  address: string | null;
  city: string | null;
  district: string | null;
  locality?: string | null;
  latitude: number;
  longitude: number;
};

// Persist lookup state on the row, with a short process-local guard while handling failures.
const matches = new Map<string, { placeId: string | null; checked: number }>();
const pending = new Map<string, Promise<ShopGoogleDetails | null>>();
const starts: number[] = [];
const repairs = new Map<string, number>();

// A display URL can stop working even when other fields remain valid. A delayed
// error for an old URL must never replace a newer photo or force a retry loop.
function repairPhoto(id: string, now: number, revision?: string, failed?: string) {
  if (!failed || failed !== revision || now - (repairs.get(id) ?? 0) < 300_000)
    return false;
  if (repairs.size >= 4096) repairs.delete(repairs.keys().next().value!);
  repairs.set(id, now);
  return true;
}

async function displayDetails(
  place: NonNullable<Awaited<ReturnType<typeof lookupPlace>>>,
  cached: ShopGoogleDetails | null,
  requested?: PlaceFields
): Promise<ShopGoogleDetails> {
  const photos = requested?.photo !== false
    ? await livePhotos(place, false, true)
    : null;
  const { rating, userRatingCount: count } = place;
  return {
    googleMapsUri: cached?.googleMapsUri ?? place.googleMapsUri ?? null,
    rating: cached?.rating ?? (requested?.rating !== false &&
      typeof rating === "number" && rating >= 1 && rating <= 5 ? rating : null),
    userRatingCount: cached?.userRatingCount ?? (requested?.userRatingCount !== false &&
      typeof count === "number" && Number.isSafeInteger(count) && count >= 0 ? count : null),
    photo: photos?.photos[0] ?? cached?.photo ?? null,
  };
}

async function resolve(
  directory: Directory,
  id: string,
  run: Query,
  failedPhoto?: string,
  { bulk = false, recheckUnmatched = false, visibility = "visible" }: ResolveOptions = {},
): Promise<ShopGoogleDetails | null> {
  if (!googlePhotosEnabled()) return null;
  const config = await settings(run);
  if (!config.automatic) return null;
  const [row] = await run<Branch>(
    directory === "shop"
      ? sql`
    SELECT name, address, city, district, latitude, longitude, details->>'locality' AS locality,
           ${shopGoogleColumns}, xmin::text AS "rowVersion"
    FROM shop_directory_entries WHERE source_id = ${id} AND ${directoryGoogleVisibility(directory, visibility)}
  `
      : sql`
    SELECT name, address, coalesce(search_area,local_body) AS city, district,
           latitude, longitude, kind='practice' AS practice,
           details->'image' AS image, rating, review_count AS "reviewCount",
           ${googleCacheColumns}, google_recheck_key AS "recheckKey",
           xmin::text AS "rowVersion"
    FROM local_directory_listings WHERE id=${id}::uuid AND ${directoryGoogleVisibility(directory, visibility)} AND
      ((kind='business' AND cardinality(service_category_ids)>0) OR
       (kind='practice' AND source_url ~ '^https://www[.]openstreetmap[.]org/(node|way|relation)/[0-9]+$'
        AND registration_number IS NULL))
  `
  );
  if (!row) throw new ApiError(404, "not_found", "Listing not found.");
  if (row.latitude == null || row.longitude == null ||
      (directory === "shop" && !row.googleEligible)) return null;
  const region = isPuducherryRegion(row.district) ? "Puducherry" : "Tamil Nadu";
  const address = [
    ...new Set(
      [row.address, row.locality, row.city, row.district, region, "India"].filter(
        Boolean
      )
    ),
  ].join(", ");
  const candidate = { ...row, address, phone: null, pincode: null, shop: true };
  const key = JSON.stringify([
    directory,
    id,
    row.practice,
    row.name,
    address,
    row.latitude,
    row.longitude,
  ]);
  const last = matches.get(key);
  const now = Date.now();
  const shop = directory === "shop";
  let cached = readGoogleCache(row);
  if (shop && bulk && !shopNeedsGoogleLookup(row, true)) return cached;
  let requested = missingFields(row, cached);
  const recheckKey = recheckUnmatched && row.branchKey
    ? lookupKey(row.branchKey, null, requested)
    : null;
  if (recheckUnmatched && (!recheckKey || row.googlePlaceId ||
      row.lookupKey !== recheckKey || row.recheckKey === recheckKey)) return cached;
  const repair = repairPhoto(directory + ":" + id, now, cached?.photo?.revision, failedPhoto);
  if (repair) requested.photo = true;
  if (!bulk && !repair && row.branchKey &&
      row.lookupKey === lookupKey(row.branchKey, row.googlePlaceId ?? null, requested)) return cached;
  if (row.googlePlaceId && !Object.values(requested).some(Boolean))
    return cached;
  const hours = last?.placeId ? config.refreshHours : config.retryHours;
  const recent = last && now - last.checked < hours * 3600000 ? last : null;
  const knownId = row.googlePlaceId ?? recent?.placeId ?? null;
  const matchedByAddress = !!row.branchKey &&
    (row.recheckKey?.startsWith(row.branchKey + ":") === true ||
      (shop && row.lookupKey?.endsWith(":reused") === true));
  const preferAddress = recheckUnmatched || matchedByAddress || (shop && bulk);
  if (!preferAddress && recent && !knownId) return null;

  // Cap sustained traffic to this public route in addition to the shared
  // Places concurrency and quota backoff for visible listings.
  while (starts.length && starts[0]! <= now - 60000) starts.shift();
  if (!bulk && starts.length >= 120)
    throw new ApiError(429, "places_busy", "Google Maps is busy.");
  if (!bulk) starts.push(now);
  try {
    const find = (placeId: string | null, addressSearch: boolean) =>
      addressSearch
        ? lookupPlaceNearAddress({ ...candidate, sourceAddress: row.address ?? row.locality }, requested, placeId)
        : lookupPlace(row.name, address, placeId, false, candidate, requested);
    let usedAddress = preferAddress && !knownId;
    let place = await find(knownId, usedAddress || matchedByAddress);
    if (!recheckUnmatched && !place && knownId) {
      cached = null;
      requested = missingFields(row, null);
      usedAddress = preferAddress;
      place = await find(null, usedAddress);
    }
    const confirmedId = place?.id ?? null;
    if ((directory === "shop" || !place) && (!recent || confirmedId !== recent.placeId)) {
      if (matches.size >= 4096) matches.delete(matches.keys().next().value!);
      matches.set(key, { placeId: confirmedId, checked: now });
    }
    const details = place ? await displayDetails(place, cached, requested) : null;
    const value = confirmedId && details
      ? googleCacheValue(row, confirmedId, details, shop)
      : null;
    const filled = value && (!cached || value.photo?.src !== cached.photo?.src ||
      value.rating !== cached.rating || value.userRatingCount !== cached.userRatingCount ||
      value.googleMapsUri !== cached.googleMapsUri);
    const checked = row.branchKey
      ? lookupKey(row.branchKey, confirmedId, missingFields(row, value))
      : null;
    const addressChecked = usedAddress && row.branchKey
      ? lookupKey(row.branchKey, null, requested)
      : null;
    if (row.branchKey && (addressChecked || filled || confirmedId !== (row.googlePlaceId ?? null) ||
        checked !== (row.lookupKey ?? null))) {
      // The remote lookup may have overlapped an import, an admin edit or
      // another API worker. Only update the version of the branch we matched.
      const saved = await run(sql`
        UPDATE ${sql.identifier(shop ? "shop_directory_entries" : "local_directory_listings")}
        SET google_place_id=${confirmedId}, google_lookup_key=${checked},
            google_details=${value ? JSON.stringify(value) : null}::jsonb
            ${addressChecked ? sql`, google_recheck_key=${addressChecked}` : sql.empty()}
        WHERE ${sql.identifier(shop ? "source_id" : "id")}=${id}::uuid AND xmin::text=${row.rowVersion}
        RETURNING 1
      `);
      if (!saved.length) return null;
    }
    if (!row.branchKey) return details;
    return readGoogleCache({ ...row, googlePlaceId: confirmedId, googleCache: value });
  } catch (error) {
    if (cached && !bulk) return cached;
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      503,
      "places_unavailable",
      "Google Maps is unavailable."
    );
  }
}

function details(directory: Directory, id: string, run: Query, failedPhoto?: string) {
  const key = directory + ":" + id;
  const current = pending.get(key);
  if (current) return current;
  const request = resolve(directory, id, run, failedPhoto).finally(() =>
    pending.delete(key)
  );
  pending.set(key, request);
  return request;
}

export function shopGoogleDetails(id: string, run: Query = query, failedPhoto?: string) {
  return details("shop", id, run, failedPhoto);
}

export function serviceGoogleDetails(id: string, run: Query = query, failedPhoto?: string) {
  return details("service", id, run, failedPhoto);
}

// The operator CLI continues to look up published listings only.
export function fillServiceGoogleDetails(id: string, recheckUnmatched = false, run: Query = query) {
  return resolve("service", id, run, undefined, { bulk: true, recheckUnmatched });
}

export function fillShopGoogleDetails(id: string, run: Query = query) {
  return resolve("shop", id, run, undefined, { bulk: true });
}

// Used only by the authorized management queue, with its row lock and audit.
export function fillAdminListingGoogleDetails(
  directory: Directory,
  id: string,
  run: Query,
  scope: { visibility: DirectoryGoogleVisibility; recheckUnmatched: boolean },
) {
  return resolve(directory, id, run, undefined, { ...scope, bulk: true });
}
