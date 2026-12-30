import { onlineProducts } from "../shop/onlineProducts.js";
import {
  serviceDirectoryCategoryNames,
  type ServiceDirectoryRecord,
} from "@anticlock/contracts";
import { sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { Query } from "../discovery/coverage.js";
import { ApiError } from "../lib/httpError.js";

export const serviceFilters = z
  .object({
    q: z.string().trim().max(150).default(""),
    categoryId: z.string().max(150).default(""),
    treeId: z.string().max(150).default(""),
    district: z.string().trim().max(100).default(""),
    ward: z.string().trim().max(100).default(""),
    locality: z.string().trim().max(100).default(""),
    radiusKm: z.coerce.number().positive().max(100).optional(),
    source: z.string().max(250).default(""),
    visibility: z.enum(["all", "published", "withheld"]).default("published"),
    location: z
      .enum(["all", "located", "unlocated", "ward-coded"])
      .default("all"),
    sort: z.enum(["name", "nearest", "rating"]).default("name"),
    lat: z.coerce.number().finite().min(-90).max(90).optional(),
    lng: z.coerce.number().finite().min(-180).max(180).optional(),
    offset: z.coerce.number().int().min(0).max(1000000).default(0),
    limit: z.coerce.number().int().min(1).max(100).default(25),
  })
  .refine((v) => (v.lat == null) === (v.lng == null), "Supply both coordinates")
  .refine(
    (v) => (v.sort !== "nearest" && !v.radiusKm) || v.lat != null,
    "Nearest order needs a location"
  );
export type ServiceFilters = z.infer<typeof serviceFilters>;
const columns = sql`id, external_key AS "externalKey", kind, name, category, subcategory,
 service_category_ids AS "serviceCategoryIds", details, district, district_code AS "districtCode",
 local_body AS "localBody", ward, ward_code AS "wardCode", search_area AS "searchArea", address,
 phone, email, latitude, longitude, source_url AS "sourceUrl", source_name AS "sourceName",
 source_links AS "sourceLinks", license, location_evidence AS "locationEvidence",
 source_observed_at AS "observedAt", updated_at AS "updatedAt", publishable,
 rating, review_count AS "reviewCount", rating_source_url AS "ratingSourceUrl",
 rating_source_name AS "ratingSourceName", rating_license AS "ratingLicense"`;
function distanceSql(v: ServiceFilters) {
  return v.lat != null && v.lng != null
    ? sql`CASE WHEN latitude IS NOT NULL AND longitude IS NOT NULL THEN
      6371 * 2 * asin(sqrt(least(1.0,
      power(sin(radians(latitude-${v.lat})/2),2)+cos(radians(${v.lat}))*cos(radians(latitude))*
      power(sin(radians(longitude-${v.lng})/2),2)))) END`
    : sql`NULL::double precision`;
}

function exactArea(v: ServiceFilters) {
  if (v.ward) return sql`(ward=${v.ward} OR ward_code=${v.ward})`;
  if (v.locality)
    return sql`(lower(search_area)=lower(${v.locality}) OR lower(local_body)=lower(${v.locality}))`;
}

function where(v: ServiceFilters, admin: boolean, areas = false) {
  const conditions: SQL[] = areas
    ? []
    : [sql`kind='business'`, sql`cardinality(service_category_ids)>0`];
  if (!admin || v.visibility === "published") conditions.push(sql`publishable`);
  if (admin && v.visibility === "withheld")
    conditions.push(sql`NOT publishable`);
  if (v.categoryId)
    conditions.push(
      sql`service_category_ids @> ARRAY[${v.categoryId}]::text[]`
    );
  if (v.treeId)
    conditions.push(
      sql`service_category_ids @> ARRAY[${"tree:" + v.treeId}]::text[]`
    );
  if (v.district) {
    const key = v.district.toLowerCase().replace(/\s+district$/, "");
    const aliases: Record<string, string> = {
      nilgiris: "The Nilgiris",
      thoothukudi: "Tuticorin",
      tiruvallur: "Thiruvallur",
      tiruvarur: "Thiruvarur",
      viluppuram: "Villupuram",
      kancheepuram: "Kanchipuram",
      kanyakumari: "Kanniyakumari",
      trichy: "Tiruchirappalli",
      pudukottai: "Pudukkottai",
      tirupattur: "Tirupathur",
    };
    const alias = Object.hasOwn(aliases, key) ? aliases[key] : key;
    conditions.push(sql`lower(district) IN (${key},lower(${alias}))`);
  }
  const exact = exactArea(v);
  if (v.radiusKm) {
    const nearby = sql`${distanceSql(v)} <= ${v.radiusKm}`;
    conditions.push(exact ? sql`(${exact} OR ${nearby})` : nearby);
  } else if (exact) conditions.push(exact);
  if (v.source) conditions.push(sql`source_name=${v.source}`);
  if (v.location === "located")
    conditions.push(sql`latitude IS NOT NULL AND longitude IS NOT NULL`);
  if (v.location === "unlocated")
    conditions.push(sql`latitude IS NULL OR longitude IS NULL`);
  if (v.location === "ward-coded") conditions.push(sql`ward_code IS NOT NULL`);
  if (v.q) {
    const tokens = v.q.normalize("NFKC").match(/[\p{L}\p{M}\p{N}]+/gu);
    conditions.push(
      tokens
        ? sql`searchable @@ to_tsquery('pg_catalog.simple',${tokens
            .map((x) => x + ":*")
            .join(" & ")})`
        : sql`false`
    );
  }
  return sql.join(
    conditions.map((x) => sql`(${x})`),
    sql` AND `
  );
}
export async function serviceList(
  run: Query,
  v: ServiceFilters,
  admin = false
) {
  const filter = where(v, admin);
  const distance = distanceSql(v);
  const exact = exactArea(v);
  const priority =
    exact && v.radiusKm
      ? sql`CASE WHEN ${exact} THEN 0 ELSE 1 END,`
      : sql.empty();
  const order =
    v.sort === "nearest"
      ? sql`"distanceKm" ASC NULLS LAST, lower(name), id`
      : v.sort === "rating"
      ? sql`rating DESC NULLS LAST, review_count DESC NULLS LAST, lower(name), id`
      : sql`lower(name), id`;
  const [data, counts] = await Promise.all([
    run(sql`SELECT ${columns}, ${distance} AS "distanceKm" FROM local_directory_listings
    WHERE ${filter} ORDER BY ${priority} ${order} LIMIT ${v.limit} OFFSET ${v.offset}`),
    run<{ total: number }>(
      sql`SELECT count(*)::int AS total FROM local_directory_listings WHERE ${filter}`
    ),
  ]);
  const total = counts[0]?.total ?? 0;
  return {
    data,
    total,
    nextOffset:
      data.length && v.offset + data.length < total
        ? v.offset + data.length
        : null,
  };
}
export async function serviceOptions(run: Query, admin = false) {
  const filter = where(
    serviceFilters.parse({ visibility: admin ? "all" : "published" }),
    admin
  );
  const [districts, sources, coverage, totals] = await Promise.all([
    run(
      sql`SELECT district,count(*)::int AS count FROM local_directory_listings WHERE ${filter} GROUP BY district ORDER BY district`
    ),
    run(
      sql`SELECT DISTINCT source_name AS name FROM local_directory_listings WHERE ${filter} ORDER BY name`
    ),
    run(sql`SELECT category_id AS id,count(*)::int AS count FROM local_directory_listings,
    unnest(service_category_ids) AS category_id WHERE ${filter} GROUP BY category_id ORDER BY category_id`),
    run(sql`SELECT count(*)::int AS total,count(*) FILTER(WHERE rating IS NOT NULL)::int AS rated,
    count(*) FILTER(WHERE details->'image' IS NOT NULL AND details->'image'<>'null'::jsonb)::int AS images,
    min(source_observed_at) AS "oldestFetch",max(source_observed_at) AS "latestFetch"
    FROM local_directory_listings WHERE ${filter}`),
  ]);
  return {
    districts,
    sources,
    coverage: coverage.map((c) => ({
      ...c,
      name: serviceDirectoryCategoryNames[String(c.id)] ?? String(c.id),
    })),
    totals: totals[0],
  };
}
export async function serviceDetail(run: Query, id: string, admin = false) {
  const [row] =
    await run<ServiceDirectoryRecord>(sql`SELECT ${columns} FROM local_directory_listings WHERE id=${id}::uuid
  AND kind='business' AND cardinality(service_category_ids)>0 AND (${admin} OR publishable)`);
  if (!row) throw new ApiError(404, "not_found", "Service record not found");
  const merchantProducts =
    row.publishable && row.externalKey.startsWith("tn-needs-osm:")
      ? await onlineProducts(run, row.name, row.details?.website, row.sourceUrl)
      : [];
  return { ...row, merchantProducts };
}

// Offer only published locations. A recorded point can anchor a nearby search,
// but is never assigned to another record as its ward or address.
export function serviceAreas(run: Query, district: string) {
  const filter = where(serviceFilters.parse({ district }), false, true);
  // Retain each mapped practice for the mobile ward crosswalk. Otherwise
  // one recorded point per area is enough, even for large districts.
  return run(sql`
    WITH locations AS (
      SELECT ward, ward_code, search_area, local_body, latitude, longitude,
        CASE WHEN kind='practice' AND source_url LIKE 'https://www.openstreetmap.org/%'
          THEN source_url END AS practice
      FROM local_directory_listings WHERE ${filter}
        AND (cardinality(service_category_ids)>0 OR ward IS NOT NULL OR ward_code IS NOT NULL
          OR (kind='practice' AND source_url LIKE 'https://www.openstreetmap.org/%'))
    )
    SELECT DISTINCT ON (ward,ward_code,search_area,local_body,practice)
      ward, ward_code AS "wardCode", search_area AS "searchArea",
      local_body AS "localBody", latitude, longitude, practice AS "sourceUrl"
    FROM locations
    WHERE coalesce(ward,ward_code,search_area,local_body) IS NOT NULL
      OR (practice IS NOT NULL AND latitude IS NOT NULL)
    ORDER BY ward,ward_code,search_area,local_body,practice,latitude NULLS LAST,longitude`);
}
