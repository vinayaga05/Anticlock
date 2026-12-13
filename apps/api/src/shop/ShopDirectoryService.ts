import { sql } from 'drizzle-orm';
import type { ShopDirectoryEntry } from '@anticlock/contracts';
import { db } from '../db/client.js';

export async function listShopDirectory(query: { city?: string; area?: string; search?: string; latitude?: number; longitude?: number }) {
  const { city, area, search, latitude, longitude } = query;
  const distance = latitude != null && longitude != null ? sql`12742 * asin(sqrt(least(1.0,
    power(sin(radians(latitude - ${latitude}) / 2), 2) +
    cos(radians(${latitude}::double precision)) * cos(radians(latitude)) *
    power(sin(radians(longitude - ${longitude}) / 2), 2))))` : undefined;
  return Array.from(await db.execute<ShopDirectoryEntry>(sql`
    SELECT source_id AS id, name, tamil_name AS "tamilName", category, city, address, latitude, longitude, hours,
      source_url AS "sourceUrl", retrieved_at AS "retrievedAt",
      ${distance ?? sql`NULL::double precision`} AS "distanceKm"
    FROM shop_directory_entries WHERE visible
      ${city ? sql`AND lower(city) = lower(${city})` : sql``}
      ${area ? sql`AND (lower(city) = lower(${area}) OR strpos(lower(address), lower(${area})) > 0)` : sql``}
      ${search ? sql`AND strpos(lower(concat_ws(' ', name, tamil_name, category, address)), lower(${search})) > 0` : sql``}
      ${distance ? sql`AND ${distance} <= 25` : sql``}
    ORDER BY ${distance ? sql`${distance},` : sql``} name, source_id LIMIT 20
  `));
}
