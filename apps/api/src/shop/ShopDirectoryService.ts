import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type {
  ShopDirectoryOptions,
  ShopDirectoryPage,
} from '@anticlock/contracts';
import { query } from '../discovery/coverage.js';

const term = z.string().trim().max(120).optional();
const coordinate = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .pipe(z.coerce.number().finite().min(-max).max(max))
    .optional();
export const directoryFilters = z
  .object({
    search: term,
    district: term,
    city: term,
    area: term,
    category: term,
    source: term,
    products: z.enum(['all', 'available']).default('all'),
    latitude: coordinate(90),
    longitude: coordinate(180),
    offset: z.coerce.number().int().min(0).max(1000000).default(0),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .refine(
    (v) => (v.latitude == null) === (v.longitude == null),
    'Supply both coordinates'
  );

const aliases = new Map(
  Object.entries({
    nilgiris: 'the nilgiris',
    thoothukudi: 'tuticorin',
    tiruvallur: 'thiruvallur',
    tiruvarur: 'thiruvarur',
    viluppuram: 'villupuram',
    kancheepuram: 'kanchipuram',
    kanyakumari: 'kanniyakumari',
    trichy: 'tiruchirappalli',
    pudukottai: 'pudukkottai',
    tirupattur: 'tirupathur',
  })
);

export async function listShopDirectory(
  v: z.infer<typeof directoryFilters>
): Promise<ShopDirectoryPage> {
  const { latitude: lat, longitude: lng, offset, limit } = v;
  const conditions: SQL[] = [sql`visible`];
  const distance =
    lat != null && lng != null
      ? sql`12742 * asin(sqrt(least(1.0, greatest(0.0,
      power(sin(radians(latitude-${lat})/2),2)+cos(radians(${lat}::float8))*cos(radians(latitude))*
      power(sin(radians(longitude-${lng})/2),2)))))`
      : sql`NULL::float8`;
  if (v.district || v.city) {
    const key = (v.district || v.city)!
      .toLowerCase()
      .replace(/\s+district$/, '');
    const district = sql`lower(district) IN (${key}, ${
      aliases.get(key) ?? key
    })`;
    // The existing Shop picker passes both district names and towns as city.
    conditions.push(
      v.district ? district : sql`(${district} OR lower(city)=${key})`
    );
  }
  if (v.area)
    conditions.push(
      sql`(lower(details->>'locality')=lower(${v.area}) OR lower(city)=lower(${v.area}) OR strpos(lower(address),lower(${v.area}))>0)`
    );
  if (v.category) conditions.push(sql`category=${v.category}`);
  if (v.source) conditions.push(sql`source_name=${v.source}`);
  if (v.products === 'available')
    conditions.push(sql`jsonb_array_length(merchant_products)>0`);
  if (v.search) {
    const words = v.search.normalize('NFKC').match(/[\p{L}\p{M}\p{N}]+/gu) ?? [
      v.search,
    ];
    const document = sql`lower(concat_ws(' ', name, tamil_name, details->>'englishName', category, details->>'shopTag',
        district, city, address, details->>'locality',
        CASE WHEN category IN ('Clothing','Fabrics','Textiles') THEN 'textiles and garments clothes' END,
        (SELECT string_agg(p->>'name',' ') FROM jsonb_array_elements(merchant_products) p)))`;
    for (const word of words)
      conditions.push(sql`strpos(${document},lower(${word}))>0`);
  }
  // Rank the entire result before paging. Match the native Shop discovery radius.
  const [page] = await query<Pick<ShopDirectoryPage, 'entries' | 'total'>>(sql`
    WITH eligible AS (
      SELECT source_id AS id, name, tamil_name AS "tamilName", category, city, district, address,
        latitude, longitude, hours, details, source_name AS "sourceName", license,
        source_url AS "sourceUrl", retrieved_at AS "retrievedAt", merchant_products AS "merchantProducts",
        ${distance} AS "distanceKm"
      FROM shop_directory_entries WHERE ${sql.join(conditions, sql` AND `)}
    ), matches AS (
      SELECT * FROM eligible ${
        lat != null ? sql`WHERE "distanceKm"<=25` : sql``
      }
    ), page AS (
      SELECT * FROM matches ORDER BY "distanceKm" ASC NULLS LAST, lower(name), id LIMIT ${limit} OFFSET ${offset}
    )
    SELECT (SELECT count(*)::int FROM matches) AS total, coalesce(json_agg(page),'[]'::json) AS entries FROM page`);
  // Some OSM address fields already include the separately published PIN.
  for (const entry of page!.entries) {
    if (entry.address)
      entry.address = entry.address.replace(/\b(\d{6}),\s*\1$/, '$1');
  }
  return { ...page!, offset, limit };
}

export async function shopDirectoryOptions(): Promise<ShopDirectoryOptions> {
  const [options] = await query<ShopDirectoryOptions>(sql`
    SELECT count(*)::int AS total, count(*) FILTER (WHERE jsonb_array_length(merchant_products)>0)::int AS "withProducts",
      coalesce(array_agg(DISTINCT district ORDER BY district) FILTER (WHERE district IS NOT NULL),'{}') AS districts,
      coalesce(array_agg(DISTINCT category ORDER BY category),'{}') AS categories,
      coalesce(array_agg(DISTINCT source_name ORDER BY source_name),'{}') AS sources
    FROM shop_directory_entries WHERE visible`);
  return options!;
}
