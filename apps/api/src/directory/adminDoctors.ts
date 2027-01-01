import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import type { AdminDoctor, AdminDoctorPage, AdminDoctorOptions } from '@anticlock/contracts';
import type { Query } from '../discovery/coverage.js';
import { ApiError } from '../lib/httpError.js';
import { directoryDistrict, directorySearch } from './regions.js';

export const doctorFilters = z.object({
  q: z.string().trim().max(150).default(''),
  district: z.string().trim().max(100).default('').transform(directoryDistrict),
  ward: z.string().trim().max(100).default(''),
  source: z.string().trim().max(250).default(''),
  visibility: z.enum(['all', 'published', 'withheld']).default('all'),
  location: z.enum(['all', 'located', 'unlocated', 'ward-coded']).default('all'),
  offset: z.coerce.number().int().min(0).max(1000000).default(0),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
export type DoctorFilters = z.infer<typeof doctorFilters>;

// Explicit columns keep private future schema additions out of this read model.
const columns = sql`id, external_key AS "externalKey", name, category, subcategory,
  registration_number AS "registrationNumber", registration_council AS "registrationCouncil",
  district, district_code AS "districtCode", local_body AS "localBody",
  ward, ward_code AS "wardCode", search_area AS "searchArea", address, phone, email,
  latitude, longitude, source_url AS "sourceUrl", source_name AS "sourceName",
  source_links AS "sourceLinks", license, location_evidence AS "locationEvidence",
  source_observed_at AS "observedAt", updated_at AS "updatedAt", publishable,
  rating, review_count AS "reviewCount", rating_source_url AS "ratingSourceUrl",
  rating_source_name AS "ratingSourceName", rating_license AS "ratingLicense"`;

function where(input: DoctorFilters) {
  const filters: SQL[] = [sql`kind = 'practice'`];
  if (input.district) filters.push(sql`lower(district) = lower(${input.district})`);
  if (input.ward) filters.push(sql`(lower(ward) = lower(${input.ward}) OR ward_code = ${input.ward})`);
  if (input.source) filters.push(sql`source_name = ${input.source}`);
  if (input.visibility !== 'all') filters.push(sql`publishable = ${input.visibility === 'published'}`);
  if (input.location === 'located') filters.push(sql`latitude IS NOT NULL AND longitude IS NOT NULL`);
  if (input.location === 'unlocated') filters.push(sql`(latitude IS NULL OR longitude IS NULL)`);
  if (input.location === 'ward-coded') filters.push(sql`ward_code IS NOT NULL`);
  if (input.q) {
    const text = input.q.normalize('NFKC').replace(/^(dr\.?|doctor)\s+/i, '');
    const search = directorySearch(text);
    if (!search) filters.push(sql`false`);
    else {
      filters.push(sql`(searchable @@ to_tsquery('pg_catalog.simple', ${search})
        OR registration_number = ${text})`);
    }
  }
  return sql.join(filters, sql` AND `);
}

export async function listAdminDoctors(run: Query, input: DoctorFilters): Promise<AdminDoctorPage> {
  const filter = where(input);
  const [data, counts] = await Promise.all([
    run<AdminDoctor>(sql`SELECT ${columns} FROM local_directory_listings
      WHERE ${filter} ORDER BY lower(name), id LIMIT ${input.limit} OFFSET ${input.offset}`),
    run<{ total: number }>(sql`SELECT count(*)::int AS total FROM local_directory_listings WHERE ${filter}`),
  ]);
  const total = counts[0]?.total ?? 0;
  return { data, total, nextOffset: input.offset + data.length < total && data.length > 0
    ? input.offset + data.length : null };
}

export async function adminDoctorOptions(run: Query): Promise<AdminDoctorOptions> {
  const [counts, districts, sources] = await Promise.all([
    run<AdminDoctorOptions['counts']>(sql`SELECT count(*)::int AS total,
      count(*) FILTER (WHERE publishable)::int AS published,
      count(*) FILTER (WHERE latitude IS NOT NULL AND longitude IS NOT NULL)::int AS located,
      count(*) FILTER (WHERE ward_code IS NOT NULL)::int AS "wardCoded"
      FROM local_directory_listings WHERE kind = 'practice'`),
    run<{ district: string }>(sql`SELECT DISTINCT district FROM local_directory_listings WHERE kind = 'practice' ORDER BY district`),
    run<{ source: string }>(sql`SELECT DISTINCT source_name AS source FROM local_directory_listings WHERE kind = 'practice' ORDER BY source_name`),
  ]);
  return { counts: counts[0] ?? { total: 0, published: 0, located: 0, wardCoded: 0 },
    districts: districts.map(row => row.district), sources: sources.map(row => row.source) };
}

export async function getAdminDoctor(run: Query, id: string): Promise<AdminDoctor> {
  const [row] = await run<AdminDoctor>(sql`SELECT ${columns} FROM local_directory_listings
    WHERE id = ${id}::uuid AND kind = 'practice'`);
  if (!row) throw new ApiError(404, 'not_found', 'Doctor record not found');
  return row;
}
