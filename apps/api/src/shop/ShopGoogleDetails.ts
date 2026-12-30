import { sql } from "drizzle-orm";
import type { ShopGoogleDetails } from "@anticlock/contracts";
import { query, type Query } from "../discovery/coverage.js";
import {
  googlePhotosEnabled,
  livePhotos,
  lookupPlace,
} from "../discovery/googlePlaces.js";
import { settings } from "../discovery/photoLookup.js";
import { ApiError } from "../lib/httpError.js";

type Directory = "shop" | "service";
type Branch = {
  practice?: boolean;
  name: string;
  address: string | null;
  city: string | null;
  district: string | null;
  latitude: number;
  longitude: number;
};

// Keep only the matched place ID or a failed match deadline, never photos or ratings.
const matches = new Map<string, { placeId: string | null; checked: number }>();
const pending = new Map<string, Promise<ShopGoogleDetails | null>>();
const starts: number[] = [];

async function resolve(
  directory: Directory,
  id: string,
  run: Query
): Promise<ShopGoogleDetails | null> {
  if (!googlePhotosEnabled()) return null;
  const config = await settings(run);
  if (!config.automatic) return null;
  const [row] = await run<Branch>(
    directory === "shop"
      ? sql`
    SELECT name, address, city, district, latitude, longitude
    FROM shop_directory_entries WHERE source_id = ${id} AND visible
  `
      : sql`
    SELECT name, address, coalesce(search_area,local_body) AS city, district,
           latitude, longitude, kind='practice' AS practice
    FROM local_directory_listings WHERE id=${id}::uuid AND publishable AND
      ((kind='business' AND cardinality(service_category_ids)>0) OR
       (kind='practice' AND source_url ~ '^https://www[.]openstreetmap[.]org/(node|way|relation)/[0-9]+$'
        AND registration_number IS NULL))
  `
  );
  if (!row) throw new ApiError(404, "not_found", "Listing not found.");
  if (row.latitude == null || row.longitude == null) return null;
  const address = [
    ...new Set(
      [row.address, row.city, row.district, "Tamil Nadu", "India"].filter(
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
  const hours = last?.placeId ? config.refreshHours : config.retryHours;
  const recent = last && now - last.checked < hours * 3600000 ? last : null;
  if (recent && !recent.placeId) return null;

  // Cap sustained traffic to this public route in addition to the shared
  // Places concurrency and quota backoff. Listing pages never fan out here.
  while (starts.length && starts[0]! <= now - 60000) starts.shift();
  if (starts.length >= 120)
    throw new ApiError(429, "places_busy", "Google Maps is busy.");
  starts.push(now);
  try {
    const find = (placeId: string | null) =>
      lookupPlace(row.name, address, placeId, false, candidate);
    let place = await find(recent?.placeId ?? null);
    if (!place && recent?.placeId) place = await find(null);
    if (!recent || place?.id !== recent.placeId) {
      if (matches.size >= 4096) matches.delete(matches.keys().next().value!);
      matches.set(key, { placeId: place?.id ?? null, checked: now });
    }
    if (!place) return null;
    // A failed image exchange must not hide a verified rating.
    const photos = await livePhotos(place, false).catch(() => null);
    return {
      googleMapsUri: place.googleMapsUri ?? null,
      rating:
        typeof place.rating === "number" &&
        place.rating >= 1 &&
        place.rating <= 5
          ? place.rating
          : null,
      userRatingCount:
        Number.isSafeInteger(place.userRatingCount) &&
        place.userRatingCount! >= 0
          ? place.userRatingCount!
          : null,
      photo: photos?.photos[0] ?? null,
    };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(
      503,
      "places_unavailable",
      "Google Maps is unavailable."
    );
  }
}

function details(directory: Directory, id: string, run: Query) {
  const key = directory + ":" + id;
  const current = pending.get(key);
  if (current) return current;
  const request = resolve(directory, id, run).finally(() =>
    pending.delete(key)
  );
  pending.set(key, request);
  return request;
}

export function shopGoogleDetails(id: string, run: Query = query) {
  return details("shop", id, run);
}

export function serviceGoogleDetails(id: string, run: Query = query) {
  return details("service", id, run);
}
