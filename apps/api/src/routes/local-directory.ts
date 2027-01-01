import { sql, type SQL } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';
import { query, type Query } from '../discovery/coverage.js';
import { httpError } from '../lib/httpError.js';
import { directoryDistrict, directorySearch } from '../directory/regions.js';

const searchInput = z.object({
  q: z.string().trim().max(150).optional(),
  district: z.string().trim().max(100).transform(directoryDistrict).optional(),
  ward: z.string().trim().max(100).optional(),
  category: z.string().trim().max(150).optional(),
  kind: z.enum(['business', 'practice']).optional(),
  license: z.string().trim().max(1000).optional(),
  offset: z.coerce.number().int().min(0).max(1000000).default(0),
  limit: z.coerce.number().int().min(1).max(50).default(25),
});

type LocalDirectoryListing = {
  id: string;
  kind: 'business' | 'practice';
  name: string;
  category: string;
  subcategory: string | null;
  district: string;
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
  rating: number | null;
  reviewCount: number | null;
  ratingSourceUrl: string | null;
  ratingSourceName: string | null;
  ratingLicense: string | null;
  externalKey?: string;
  districtCode?: string | null;
  locationEvidence?: string | null;
  observedAt?: Date | null;
};

export function createLocalDirectoryRoutes(run: Query = query) {
  const routes = new Hono();
  routes.get('/', async (c) => {
    try {
      const input = searchInput.parse(c.req.query());
      // Service snapshots have their own API, clients and complete licensed export.
      const filters: SQL[] = [sql`publishable`, sql`external_key NOT LIKE 'tn-needs-osm:%'`,
        sql`(kind='practice' OR external_key NOT LIKE 'py-needs-osm:%')`];
      if (input.district) filters.push(sql`lower(district) = lower(${input.district})`);
      if (input.category) filters.push(sql`lower(category) = lower(${input.category})`);
      if (input.ward) filters.push(sql`(lower(ward) = lower(${input.ward}) OR ward_code = ${input.ward})`);
      if (input.kind) filters.push(sql`kind = ${input.kind}`);
      if (input.license) filters.push(sql`license = ${input.license}`);
      if (input.q) {
        const search = directorySearch(input.q);
        if (!search) return c.json({ data: [], nextOffset: null });
        filters.push(sql`searchable @@ to_tsquery('pg_catalog.simple', ${search})`);
      }
      // Include the source key and geographic derivation in the ODbL data download.
      const exportFields = input.license === 'ODbL-1.0' ? sql`, external_key AS "externalKey",
        district_code AS "districtCode", location_evidence AS "locationEvidence",
        source_observed_at AS "observedAt"` : sql.empty();
      const rows = await run<LocalDirectoryListing>(sql`
        SELECT id, kind, name, category, subcategory, district,
          local_body AS "localBody", ward, ward_code AS "wardCode", search_area AS "searchArea",
          address, phone, email, latitude, longitude, source_url AS "sourceUrl",
          source_name AS "sourceName", source_links AS "sourceLinks", license, rating, review_count AS "reviewCount",
          rating_source_url AS "ratingSourceUrl", rating_source_name AS "ratingSourceName",
          rating_license AS "ratingLicense"${exportFields}
        FROM local_directory_listings
        WHERE ${sql.join(filters, sql` AND `)}
        ORDER BY lower(name), id
        LIMIT ${input.limit + 1} OFFSET ${input.offset}
      `);
      return c.json({
        data: rows.slice(0, input.limit),
        nextOffset: rows.length > input.limit ? input.offset + input.limit : null,
      });
    } catch (error) {
      const response = httpError(error, 'local-directory');
      return c.json(response.body, response.status);
    }
  });
  return routes;
}

export const localDirectoryRoutes = createLocalDirectoryRoutes();
