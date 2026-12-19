import { profileGallery } from './profileMedia.js';
import { sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';
import { ApiError } from '../lib/httpError.js';

export type Query = <T extends Record<string, unknown>>(statement: SQL) => Promise<T[]>;
export const query: Query = async <T extends Record<string, unknown>>(statement: SQL) =>
  Array.from(await db.execute(statement)) as T[];
const name = z.string().trim().min(1).max(150);
const areaId = z.string().trim().min(1).max(100);
const revision = z.number().int().nonnegative();
const latitude = z.number().finite().min(-90).max(90);
const longitude = z.number().finite().min(-180).max(180);
export const areaEdit = z
  .object({
    revision,
    aliases: z.array(name).max(20),
    geometry: z
      .object({
        latitude,
        longitude,
        radiusM: z.number().int().min(100).max(20000),
        source: name,
      })
      .strict()
      .nullable(),
  })
  .strict();

export const doctorVariants = [
  'doctor',
  'clinic',
  'general physician',
  'paediatrician',
  'dermatologist',
  'gynaecologist',
  'dentist',
  'orthopaedic doctor',
  'ENT specialist',
  'eye hospital',
];
export const planRequest = z
  .object({
    categoryId: name,
    variants: z.array(name).min(1).max(30).optional(),
  })
  .strict();
export const taskEdit = z
  .object({
    revision,
    status: z.enum(['collecting', 'reviewed']),
    evidence: z.string().trim().min(3).max(500),
  })
  .strict();

export const activeCategory = sql`c.status = 'published' AND t.status = 'published'
  AND (c.parent_id IS NULL OR EXISTS (SELECT 1 FROM service_categories parent
    WHERE parent.id=c.parent_id AND parent.status='published'))`;

export async function planTasks(input: z.infer<typeof planRequest>, actor: string, run = query) {
  const variants = input.variants ?? (input.categoryId === 'health.doctors' ? doctorVariants : []);
  const [result] = await run<{ enabled: boolean; created: number }>(sql`
    WITH category AS (SELECT c.id, c.name FROM service_categories c JOIN service_trees t ON t.id=c.tree_id
      WHERE c.id=${input.categoryId} AND ${activeCategory}),
    jobs AS (
      INSERT INTO discovery_tasks(area_id,category_id,variant,updated_by)
      SELECT a.id,c.id,lower(btrim(v.label)),${actor}::uuid FROM discovery_areas a CROSS JOIN category c
      CROSS JOIN LATERAL jsonb_array_elements_text(
        ${
          variants.length ? sql`${JSON.stringify(variants)}::jsonb` : sql`jsonb_build_array(c.name)`
        }
      ) AS v(label)
      WHERE a.parent_id='py-pdy-city' AND a.kind='ward'
      ON CONFLICT DO NOTHING RETURNING id
    ) SELECT EXISTS(SELECT FROM category) AS enabled, count(*)::int AS created FROM jobs`);
  if (!result.enabled)
    throw new ApiError(422, 'category_unavailable', 'Select a published service.');
  return result;
}

const normalize = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
const candidate = z
  .object({
    sourceRef: name,
    areaId,
    name,
    address: z.string().trim().min(3).max(500),
    specialty: name.optional(),
    pincode: z
      .string()
      .regex(/^[1-9]\d{5}$/)
      .optional(),
    phone: z
      .string()
      .trim()
      .regex(/^(?:\+?91[ -]?)?\d{10}$/)
      .transform((v) => v.slice(-10))
      .optional(),
    website: z
      .string()
      .url()
      .max(500)
      .refine((value) => {
        const url = new URL(value);
        return ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password;
      })
      .optional(),
    latitude: latitude.optional(),
    longitude: longitude.optional(),
  })
  .strict()
  .refine((v) => (v.latitude == null) === (v.longitude == null), 'Supply both coordinates.')
  .refine((v) => normalize(v.name) && normalize(v.address), 'Enter a valid name and address.');
export const importRequest = z
  .object({
  sourceKind: z.enum(['partner', 'licensed', 'provider', 'public']),
    source: name
      .transform((v) => v.toLowerCase())
      .refine((v) => !/google|places api|maps\.app/i.test(v), 'Unsupported source.'),
    permissionRef: z.string().trim().min(3).max(300),
    observedAt: z
      .string()
      .datetime({ offset: true })
      .refine((v) => Date.parse(v) <= Date.now(), 'Observation is in the future.'),
    categoryId: name,
    records: z.array(candidate).min(1).max(100),
  })
  .strict()
  .refine(
    (v) => new Set(v.records.map((r) => r.sourceRef)).size === v.records.length,
    'Duplicate source reference in batch.'
  );

export async function importCandidates(
  input: z.infer<typeof importRequest>,
  actor: string,
  run = query
) {
  const rows = input.records.map((r) => ({
    ...r,
    nameKey: normalize(r.name),
    addressKey: normalize(r.address),
    website: r.website ? new URL(r.website).href : undefined,
  }));
  // One statement. A missing zone or unpublished category blocks the entire batch.
  const [result] = await run<{ valid: boolean; inserted: number }>(sql`
    WITH batch AS (
      SELECT r.*, c.id AS category FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r(
        "sourceRef" text, "areaId" text, name text, "nameKey" text, specialty text, phone text,
        website text, address text, "addressKey" text, pincode text, latitude float8, longitude float8)
      JOIN discovery_areas a ON a.id=r."areaId" AND a.kind IN ('ward','locality')
      JOIN service_categories c ON c.id=${input.categoryId} JOIN service_trees t ON t.id=c.tree_id
      WHERE ${activeCategory}
    ), checks AS (SELECT count(*)=${rows.length} AS valid FROM batch),
    added AS (
      INSERT INTO provider_candidates(area_id,category_id,source_kind,source,source_ref,permission_ref,
        observed_at,imported_by,name,name_key,specialty,phone,website,address,address_key,pincode,latitude,longitude)
      SELECT "areaId",category,${input.sourceKind},${input.source},"sourceRef",${
    input.permissionRef
  },
        ${
          input.observedAt
        }::timestamptz,${actor}::uuid,name,"nameKey",specialty,phone,website,address,"addressKey",pincode,latitude,longitude
      FROM batch WHERE (SELECT valid FROM checks)
      ON CONFLICT (source_kind,source,source_ref,category_id) DO NOTHING RETURNING id
    ) SELECT (SELECT valid FROM checks) AS valid, count(*)::int AS inserted FROM added`);
  if (!result.valid)
    throw new ApiError(422, 'invalid_coverage', 'Check the category and all area IDs.');
  return { inserted: result.inserted, skipped: rows.length - result.inserted };
}

export const decision = z
  .object({
    status: z.enum(['shortlisted', 'rejected']),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

export function ensureChanged(rows: unknown[]) {
  if (!rows.length)
    throw new ApiError(
      409,
      'stale_review',
      'This record is missing or changed. Refresh and review again.'
    );
}

export async function decideCandidate(
  id: string,
  input: z.infer<typeof decision>,
  actor: string,
  run = query
) {
  ensureChanged(
    await run(sql`UPDATE provider_candidates SET status=${input.status},decision_reason=${input.reason},
    reviewed_by=${actor}::uuid,reviewed_at=now() WHERE id=${id} AND status='candidate' RETURNING id`)
  );
}

export const candidateFilters = z.object({
  search: z.string().trim().max(150).default(''),
  areaId: z.string().trim().max(100).default(''),
  categoryId: z.string().trim().max(150).default(''),
  source: z.string().trim().max(150).default(''),
});
type CandidateFilters = Partial<z.infer<typeof candidateFilters>>;

function candidateWhere(filters: CandidateFilters): SQL {
  const clauses: SQL[] = [sql`true`];
  if (filters.search) {
    if (z.string().uuid().safeParse(filters.search).success) {
      clauses.push(sql`id=${filters.search}::uuid`);
    } else {
      const pattern = '%' + filters.search.replace(/[\\%_]/g, '\\$&') + '%';
      clauses.push(sql`(name ILIKE ${pattern} OR coalesce(specialty,'') ILIKE ${pattern}
        OR address ILIKE ${pattern} OR pincode ILIKE ${pattern})`);
    }
  }
  if (filters.areaId) clauses.push(sql`area_id=${filters.areaId}`);
  if (filters.categoryId) clauses.push(sql`category_id=${filters.categoryId}`);
  if (filters.source) clauses.push(sql`source=${filters.source}`);
  return sql.join(clauses, sql` AND `);
}

export async function candidateCounts(filters: CandidateFilters = {}, run = query) {
  const [counts] = await run<{
    total: number;
    candidate: number;
    shortlisted: number;
    rejected: number;
  }>(sql`SELECT count(*)::int AS total,
    count(*) FILTER(WHERE status='candidate')::int AS candidate,
    count(*) FILTER(WHERE status='shortlisted')::int AS shortlisted,
    count(*) FILTER(WHERE status='rejected')::int AS rejected
    FROM provider_candidates WHERE ${candidateWhere(filters)}`);
  return counts;
}

export async function candidateQueue(
  offset: number,
  run = query,
  status: 'candidate' | 'shortlisted' | 'rejected' = 'candidate',
  filters: CandidateFilters = {}
) {
  return run(sql`WITH page AS (SELECT * FROM provider_candidates WHERE status=${status}
    AND ${candidateWhere(filters)}
      ORDER BY name_key,id LIMIT 26 OFFSET ${offset})
    SELECT p.id,p.name,p.address,p.phone,p.website,p.pincode,p.specialty,p.source,p.source_ref,p.observed_at,
      p.status,p.decision_reason,p.reviewed_at,
      ${profileGallery(sql`p.id`)} AS profile_media,
      p.permission_ref,p.category_id,p.area_id, coalesce(d.photo_url,dp.data->>'profileImageUrl') AS sourced_photo_url,
      coalesce(d.qualification,dp.data->>'qualification') AS sourced_qualification,
      coalesce(d.experience,dp.data->>'experience') AS sourced_experience,
      d.opening_hours AS sourced_opening_hours, coalesce(d.consultation_hours,dp.data->>'consultationHours') AS sourced_consultation_hours,
      d.consultation_source_url,
      coalesce(d.source_url,dp.data->>'sourceUrl') AS detail_source_url, d.observed_at AS detail_observed_at,
      dp.data AS doctor_data, dp.source_type AS doctor_source_type, dp.last_synced_at AS doctor_last_synced_at,
      coalesce(hints.possible,'[]'::jsonb) AS possible
    FROM page p LEFT JOIN provider_candidate_details d ON d.candidate_id=p.id
    LEFT JOIN doctor_import_profiles dp ON dp.doctor_id=p.id LEFT JOIN LATERAL (
      SELECT jsonb_agg(matches) AS possible FROM (
        SELECT other.id,other.name,other.status,other.area_id,
          CASE WHEN p.name_key=other.name_key AND (p.phone=other.phone OR p.address_key=other.address_key) THEN 'name and contact/address'
            WHEN p.name_key=other.name_key AND p.latitude IS NOT NULL AND other.latitude IS NOT NULL
              AND 12742000 * asin(sqrt(least(1.0,power(sin(radians(p.latitude-other.latitude)/2),2)
                +cos(radians(p.latitude))*cos(radians(other.latitude))*power(sin(radians(p.longitude-other.longitude)/2),2)))) <= 100
              THEN 'name and location within 100 m'
            WHEN p.phone=other.phone THEN 'phone' WHEN p.website=other.website THEN 'website'
            WHEN p.address_key=other.address_key THEN 'address' ELSE 'name' END AS reason
        FROM provider_candidates other
        WHERE p.id<>other.id AND (p.phone=other.phone OR p.website=other.website
          OR p.address_key=other.address_key OR p.name_key=other.name_key)
        ORDER BY (p.name_key=other.name_key) DESC,(p.phone=other.phone) DESC NULLS LAST,other.id LIMIT 5
      ) matches
    ) hints ON true ORDER BY p.name_key,p.id`);
}
