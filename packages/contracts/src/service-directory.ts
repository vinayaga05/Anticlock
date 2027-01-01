import type { ShopDirectoryProduct, ShopGoogleDetails } from "./shop-discovery.js";
import { z } from "zod";
const web = z
  .string()
  .url()
  .max(2000)
  .refine((value) => {
    const u = new URL(value);
    return (
      ["http:", "https:"].includes(u.protocol) && !u.username && !u.password
    );
  });
const https = web.refine((value) => new URL(value).protocol === "https:");
export const DirectoryImageSchema = z.object({
  url: https.refine(
    (value) => new URL(value).hostname === "upload.wikimedia.org"
  ),
  sourceUrl: https.refine(
    (value) => new URL(value).hostname === "commons.wikimedia.org"
  ),
  author: z.string().max(2000),
  license: z.enum([
    "CC BY 4.0",
    "CC BY-SA 4.0",
    "CC BY 3.0",
    "CC BY-SA 3.0",
    "Public domain",
    "CC0",
  ]),
  licenseUrl: https,
  caption: z.string().max(500),
});
export const DirectoryDetailsSchema = z.object({
  recordType: z.enum([
    "employment_agency",
    "property_business",
    "accommodation_provider",
    "food_business",
    "training_provider",
    "education_provider",
    "sports_location",
    "venue",
    "sports_or_fitness_facility",
    "shop",
    "service_provider",
  ]),
  website: web.nullable().optional(),
  sourceAddressTags: z.record(z.string().max(1000)).optional(),
  openingHours: z.string().max(500).nullable().optional(),
  wheelchair: z.string().max(100).nullable().optional(),
  cuisine: z.string().max(500).nullable().optional(),
  dietary: z.string().max(500).nullable().optional(),
  sourceUpdatedAt: z.string().datetime({ offset: true }).nullable().optional(),
  retrievedAt: z.string().datetime({ offset: true }),
  availability: z.literal("unknown"),
  sourceDates: z.record(z.string().max(500)).optional(),
  classificationEvidence: z.record(z.string().max(1000)),
  image: DirectoryImageSchema.nullable().optional(),
  ratingObservedAt: z.string().datetime({ offset: true }).nullable().optional(),
  ratingAttribution: z
    .array(
      z.object({
        author: z.string().max(1000),
        sourceUrl: https,
        license: z.string().max(100),
        licenseUrl: https,
      })
    )
    .max(100)
    .optional(),
});
export type DirectoryDetails = z.infer<typeof DirectoryDetailsSchema>;
export type DirectoryImage = z.infer<typeof DirectoryImageSchema>;

export type ServiceDirectoryRecord = {
  id: string;
  externalKey: string;
  kind: "business" | "practice";
  name: string;
  category: string;
  subcategory: string | null;
  serviceCategoryIds: string[];
  details: DirectoryDetails | null;
  district: string;
  districtCode: string | null;
  localBody: string | null;
  ward: string | null;
  wardCode: string | null;
  searchArea: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  latitude: number | null;
  longitude: number | null;
  sourceUrl: string;
  sourceName: string;
  sourceLinks: string[];
  license: string;
  locationEvidence: string | null;
  observedAt: string | null;
  updatedAt: string;
  publishable: boolean;
  rating: number | null;
  reviewCount: number | null;
  ratingSourceUrl: string | null;
  ratingSourceName: string | null;
  ratingLicense: string | null;
  distanceKm?: number | null;
  // Detail only. Online merchant offers are separate from service fees.
  merchantProducts?: ShopDirectoryProduct[];
  googleAvailable?: boolean;
  googleDetails?: ShopGoogleDetails;
  googleLookupNeeded?: boolean;
  googleChecked?: boolean;
};
/** Live Places results are transient and never part of the stored directory. */
export type GoogleServiceMatch = {
  placeId: string;
  hasPhoto?: boolean;
  name: string;
  address: string;
  latitude: number;
  longitude: number;
  googleMapsUri: string;
  rating: number | null;
  userRatingCount: number | null;
  attributions: { provider: string; uri: string | null }[];
};
export type ServiceDirectoryPage = {
  googleSearch?: { categoryId: string; district: string };
  googleAvailable?: boolean;
  data: ServiceDirectoryRecord[];
  total: number;
  nextOffset: number | null;
};
export type ServiceDirectoryOptions = {
  googleCategories?: { id: string; name: string }[];
  districts: { district: string; count: number }[];
  sources: { name: string }[];
  coverage: { id: string; name: string; count: number }[];
  totals: {
    total: number;
    rated: number;
    images: number;
    googleChecked?: number;
    googlePhotos?: number;
    googleRated?: number;
    googleCounts?: number;
    oldestFetch: string | null;
    latestFetch: string | null;
  };
};
export const directoryRecordLabel = (
  details?: Pick<DirectoryDetails, "recordType"> | null
) =>
  ({
    employment_agency: "Employment agency",
    property_business: "Property business",
    accommodation_provider: "Accommodation provider",
    food_business: "Food business",
    training_provider: "Training provider",
    education_provider: "Education provider",
    sports_location: "Sports location",
    venue: "Venue",
    sports_or_fitness_facility: "Sports / fitness facility",
    shop: "Shop",
    service_provider: "Service provider",
  }[details?.recordType ?? "service_provider"]);
export const directoryAvailabilityNote = (
  details?: Pick<DirectoryDetails, "recordType"> | null
) =>
  details?.recordType === "employment_agency"
    ? "Agency contact only. No current job vacancy has been sourced."
    : details?.recordType === "property_business"
    ? "Property business contact only. No available rental or property advert has been sourced."
    : "Provider or facility record. Confirm opening hours, services and availability directly before visiting.";
