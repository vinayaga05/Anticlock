import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { DirectoryDetailsSchema, type ServiceDirectoryRecord, type ShopGoogleDetails } from "@anticlock/contracts";
import { googlePhotosEnabled, type PlaceFields } from "../discovery/googlePlaces.js";

const link = z.string().refine(value => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" && !url.username && !url.password;
});
// Keep only the permitted display fields and attribution, including when
// upstream adds properties to its response.
const displayFields = z.object({
  rating: z.number().min(1).max(5).nullable().catch(null),
  userRatingCount: z.number().int().safe().nonnegative().nullable().catch(null),
  googleMapsUri: link.nullable().catch(null),
  photo: z.object({
    src: link,
    googleMapsUri: link.nullable().catch(null),
    authorAttributions: z.array(z.object({
      displayName: z.string().optional(),
      uri: link.optional().catch(undefined),
    })),
  }).nullable().catch(null),
});
const storedFields = displayFields.extend({ placeId: z.string(), branchKey: z.string() });

export type GoogleCacheRow = {
  googlePlaceId?: string | null;
  branchKey?: string;
  googleCache?: unknown;
  lookupKey?: string | null;
};

// Imports can change the branch represented by an existing listing UUID.
export const branchKeySql = sql`md5(jsonb_build_array(id, kind, name, address, local_body, search_area,
                        district, latitude, longitude, source_url)::text)`;
export const googleCacheColumns = sql`
  google_place_id AS "googlePlaceId", google_details AS "googleCache",
  google_lookup_key AS "lookupKey", ${branchKeySql} AS "branchKey"`;

// Remember which gaps Google could not fill. A branch edit or a newly missing
// field should allow a new lookup. An ordinary repeat view should not.
export function lookupKey(branch: string, id: string | null, fields: PlaceFields) {
  return [branch, id ?? "", +fields.photo, +fields.rating, +fields.userRatingCount].join(":");
}

export function readGoogleCache(row: GoogleCacheRow) {
  if (!row.googlePlaceId || !row.googleCache) return null;
  const result = storedFields.safeParse(row.googleCache);
  if (!result.success) return null;
  const { placeId, branchKey, ...details } = result.data;
  if (placeId !== row.googlePlaceId || branchKey !== row.branchKey) return null;
  const photo = details.photo;
  return {
    ...details,
    photo: photo && {
      ...photo,
      revision: createHash("sha256").update(photo.src).digest("hex").slice(0, 24),
    },
  };
}

export function missingFields(
  local: { image?: unknown; rating?: number | null; reviewCount?: number | null },
  cached: ShopGoogleDetails | null
): PlaceFields {
  return {
    photo: !cached?.photo &&
      (local.image == null || !DirectoryDetailsSchema.shape.image.safeParse(local.image).success),
    rating: local.rating == null && cached?.rating == null,
    userRatingCount: local.reviewCount == null && cached?.userRatingCount == null,
  };
}

export function serviceWithGoogleDetails(
  row: ServiceDirectoryRecord & GoogleCacheRow & { automatic?: boolean }
): ServiceDirectoryRecord {
  const { googlePlaceId, branchKey, googleCache, lookupKey: checked, automatic, ...listing } = row;
  if (!automatic || !googlePhotosEnabled() || !listing.publishable ||
      listing.latitude == null || listing.longitude == null ||
      (listing.kind === "practice" &&
        !/^https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/\d+$/.test(listing.sourceUrl)))
    return { ...listing, googleLookupNeeded: false };
  const cached = readGoogleCache({ googlePlaceId, branchKey, googleCache });
  const missing = missingFields({ ...listing, image: listing.details?.image }, cached);
  return {
    ...listing,
    googleDetails: cached ?? undefined,
    googleLookupNeeded: (!googlePlaceId || Object.values(missing).some(Boolean)) &&
      checked !== lookupKey(branchKey!, googlePlaceId ?? null, missing),
    googleChecked: !!checked && checked.startsWith(branchKey + ":"),
  };
}

export function googleCacheValue(
  row: GoogleCacheRow,
  placeId: string,
  details: ShopGoogleDetails,
  includeMapsLink = false
) {
  if (!row.branchKey) return null;
  const value = storedFields.safeParse({
    ...details,
    placeId,
    branchKey: row.branchKey,
  });
  if (!value.success) return null;
  const { photo, rating, userRatingCount } = value.data;
  return photo || rating != null || userRatingCount != null ||
    (includeMapsLink && value.data.googleMapsUri) ? value.data : null;
}
