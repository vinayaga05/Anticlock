import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';
import { ApiError } from '../lib/httpError.js';
import { query, type Query } from './coverage.js';
import { canonicalDoctorSpecialty, normalizeDoctorIdentity, scoreDoctorIdentity } from './doctorIdentity.js';
import { doctorSources, fetchDoctorSource } from './doctorSources.js';

const field = (max: number) => z.string().trim().min(1).max(max);
const optional = (max: number) => z.preprocess(
  (value) => value == null || (typeof value === 'string' && !value.trim()) ? undefined : value,
  field(max).optional()
);
const link = optional(1000).refine((value) => {
  if (!value) return true;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password &&
      !/(^|\.)(google\.[a-z.]+|googleusercontent\.com|googleapis\.com|gstatic\.com|goo\.gl|maps\.app)$/i.test(url.hostname);
  } catch {
    return false;
  }
}, 'Use a permitted HTTPS source URL.');
const recordSchema = z.object({
  doctorId: z.string().uuid().optional(), sourceRef: optional(250),
  fullName: field(150), specialty: optional(150), subSpecialty: optional(150),
  qualification: optional(300), registrationNumber: optional(100), registrationCouncil: optional(150),
  registrationState: optional(100), clinicName: optional(200), address: optional(500), city: optional(100),
  area: optional(100), state: optional(100), postalCode: optional(6).refine((v) => !v || /^[1-9]\d{5}$/.test(v)),
  latitude: z.number().finite().min(-90).max(90).nullish().transform((v) => v ?? undefined),
  longitude: z.number().finite().min(-180).max(180).nullish().transform((v) => v ?? undefined),
  mobile: optional(50), email: optional(150).refine((v) => !v || z.string().email().safeParse(v).success),
  experience: z.preprocess((v) => typeof v === 'number' && Number.isFinite(v) ? String(v) : v, optional(200)),
  consultationFee: z.number().finite().nonnegative().max(1_000_000).nullish().transform((v) => v ?? undefined),
  consultationHours: optional(300), languages: z.array(field(50)).max(20).nullish().transform((v) => v?.length ? v : undefined),
  profileImageUrl: link, sourceUrl: link,
}).refine((v) => (v.latitude == null) === (v.longitude == null), 'Supply both coordinates.')
  .refine((v) => normalizeDoctorIdentity(v).nameKey.length > 0, 'Enter a valid doctor name.');

type Doctor = z.infer<typeof recordSchema>;
const inlineSources = [
  { id: 'admin', label: 'Admin entry', sourceType: 1, enabled: true },
  { id: 'backend', label: 'Backend import', sourceType: 2, enabled: true },
] as const;
const listSources = () => [...inlineSources, ...doctorSources()];
const scopeSchema = z.object({ city: field(100), area: optional(100), state: optional(100), specialty: optional(150) });
type Scope = z.infer<typeof scopeSchema>;
export const saveDoctorInstructions = z.object({ instructions: field(6000) }).strict();
export const startDoctorImport = scopeSchema.extend({
  sourceId: field(100), areaId: field(100), prompt: z.string().trim().max(2000).default(''),
  records: z.array(z.unknown()).min(1).max(1000).optional(),
}).strict();
export const doctorDuplicateDecision = z.discriminatedUnion('action', [
  z.object({ action: z.literal('link'), doctorId: z.string().uuid() }).strict(),
  z.object({ action: z.literal('create') }).strict(),
  z.object({ action: z.literal('dismiss') }).strict(),
]);
type Work = {
  id: string; source_id: string; source_type: number; area_id: string; scope: Scope;
  prompt: string; actor_id: string; queued_records: unknown[] | null;
};
type Origin = { label: string; permissionRef: string };
type Match = { id: string; name: string; address: string; specialty: string | null;
  phone: string | null; pincode: string | null; area_id: string; data: Doctor | null; status: string };
type Outcome = 'created' | 'updated' | 'unchanged' | 'possible_duplicate' | 'invalid' | 'failed';
const pageSize = 25;
const getPage = <T>(rows: T[], offset: number) => ({
  data: rows.slice(0, pageSize), nextOffset: rows.length > pageSize ? offset + pageSize : null,
});
const runSelect = sql`r.id,r.source_id AS "sourceId",r.source_type AS "sourceType",
  r.area_id AS "areaId",r.scope->>'city' AS city,r.scope->>'area' AS area,
  r.scope->>'state' AS state,r.scope->>'specialty' AS specialty,
  r.instructions,r.prompt,r.status,r.created_at AS "createdAt",r.finished_at AS "finishedAt",r.received,r.error,
  totals.created,totals.updated,totals.unchanged,totals."possibleDuplicates",totals.invalid,totals.failed`;
const runTotals = sql`LEFT JOIN LATERAL (
  SELECT count(*) FILTER (WHERE outcome='created')::int AS created,
    count(*) FILTER (WHERE outcome='updated')::int AS updated,
    count(*) FILTER (WHERE outcome='unchanged')::int AS unchanged,
    count(*) FILTER (WHERE outcome='possible_duplicate')::int AS "possibleDuplicates",
    count(*) FILTER (WHERE outcome='invalid')::int AS invalid,
    count(*) FILTER (WHERE outcome='failed')::int AS failed
  FROM doctor_import_items WHERE run_id=r.id
) totals ON true`;

const inTransaction = <T>(work: (run: Query) => Promise<T>) => db.transaction((tx) =>
  work(async <R extends Record<string, unknown>>(statement: Parameters<Query>[0]) =>
    Array.from(await tx.execute(statement)) as R[]));
async function audit(run: Query, actor: string, action: string, entityId: string, metadata: Record<string, unknown>) {
  await run(sql`INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,metadata)
    VALUES (${actor},${action},'doctor_import',${entityId},${JSON.stringify(metadata)}::jsonb)`);
}

export async function doctorImportSettings(instructions?: string, actor?: string) {
  const [row] = await (instructions === undefined
    ? query<{ instructions: string }>(sql`SELECT instructions FROM doctor_import_settings`)
    : query<{ instructions: string }>(sql`UPDATE doctor_import_settings SET instructions=${instructions},
      updated_by=${actor},updated_at=now() WHERE singleton RETURNING instructions`));
  return { ...row, sources: listSources() };
}

function specialtyFromPrompt(prompt: string) {
  const specialties = [
    [/\bortho(?:pedics?|paedics?|pedists?)?\b/i, 'Orthopedics'],
    [/\bpsychiatr(?:y|ists?)\b/i, 'Psychiatry'],
    [/\bcardiolog(?:y|ists?)\b/i, 'Cardiology'],
    [/\bdermatolog(?:y|ists?)\b/i, 'Dermatology'],
    [/\bp(?:ae|e)diatr(?:ics?|icians?)\b/i, 'Pediatrics'],
    [/\bgeneral physicians?\b/i, 'General Physician'],
    [/\bdent(?:ists?|istry)\b/i, 'Dentistry'],
  ] as const;
  const matched = specialties.filter(([pattern]) => pattern.test(prompt));
  return matched.length === 1 ? matched[0][1] : undefined;
}

export async function enqueueDoctorImport(input: z.infer<typeof startDoctorImport>, actor: string) {
  const source = listSources().find(({ id }) => id === input.sourceId);
  if (!source?.enabled) throw new ApiError(422, 'doctor_source_unavailable', 'Select an enabled import source.');
  const inline = input.sourceId === 'admin' || input.sourceId === 'backend';
  if (inline !== Boolean(input.records)) throw new ApiError(422, 'doctor_source_records',
    inline ? 'Supply doctor records for this source.' : 'This source fetches its own records.');
  const scope = scopeSchema.parse(input);
  if (!inline && !scope.specialty) scope.specialty = specialtyFromPrompt(input.prompt);
  const [row] = await query<{ id: string }>(sql`INSERT INTO doctor_import_runs
    (source_id,source_type,area_id,scope,instructions,prompt,actor_id,queued_records)
    SELECT ${source.id},${source.sourceType},a.id,${JSON.stringify(scope)}::jsonb,s.instructions,
      ${input.prompt},${actor},${input.records ? JSON.stringify(input.records) : null}::jsonb
    FROM discovery_areas a CROSS JOIN doctor_import_settings s
    WHERE a.id=${input.areaId} AND a.kind IN ('city','ward','locality') RETURNING id`);
  if (!row) throw new ApiError(422, 'doctor_area_unavailable', 'Select a city, ward or locality.');
  void processDoctorImports();
  return row;
}

export async function doctorImportRuns(offset: number) {
  return getPage(await query(sql`SELECT ${runSelect} FROM (
    SELECT * FROM doctor_import_runs ORDER BY created_at DESC,id DESC LIMIT ${pageSize + 1} OFFSET ${offset}
  ) r ${runTotals} ORDER BY r.created_at DESC,r.id DESC`), offset);
}

export async function doctorImportRun(id: string, offset: number) {
  const [row] = await query(sql`SELECT ${runSelect}
    FROM doctor_import_runs r ${runTotals} WHERE r.id=${id}`);
  if (!row) throw new ApiError(404, 'not_found', 'Doctor import not found.');
  const page = getPage(await query(sql`SELECT i.name,coalesce(i.doctor_id,d.doctor_id) AS "doctorId",
    i.outcome,i.reason,d.resolution AS "reviewResolution"
    FROM doctor_import_items i LEFT JOIN doctor_import_duplicates d ON d.id=i.review_id
    WHERE i.run_id=${id} ORDER BY i.item_number LIMIT ${pageSize + 1} OFFSET ${offset}`), offset);
  return { ...row, items: page.data, nextOffset: page.nextOffset };
}

const keyed = (doctor: Doctor) => normalizeDoctorIdentity(doctor);
const contactKeys = (kind: string, key: string | null) => key
  ? [kind + ':' + createHash('sha256').update(key).digest('hex')] : [];
const identityKeys = (identity: ReturnType<typeof keyed>) => [...new Set([
  ...identity.strongKeys, ...identity.blockKeys, ...contactKeys('phone', identity.phoneKey),
  ...contactKeys('email', identity.emailKey),
])];
const pgArray = (values: string[]) => sql`ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(values)}::jsonb))`;
const fingerprint = (record: Doctor) => createHash('sha256').update(JSON.stringify(record)).digest('hex');
const legacyCompact = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');

function fromCandidate(row: Match): Doctor {
  return row.data ?? {
    fullName: row.name, address: row.address, mobile: row.phone ?? undefined,
    postalCode: row.pincode ?? undefined, specialty: row.specialty ?? undefined,
    city: row.area_id.startsWith('py-pdy-') ? 'Puducherry' : undefined,
    area: row.area_id.startsWith('py-pdy-') && row.area_id !== 'py-pdy-city' ? row.area_id : undefined,
  } as Doctor;
}

const matchColumns = sql`p.id,p.name,p.address,p.specialty,p.phone,p.pincode,p.area_id,p.status,dp.data`;
async function getMatch(run: Query, id: string) {
  const [match] = await run<Match>(sql`SELECT ${matchColumns} FROM provider_candidates p
    LEFT JOIN doctor_import_profiles dp ON dp.doctor_id=p.id WHERE p.id=${id}
    AND (p.category_id='health.doctors' OR p.category_id LIKE 'health.doctors.%') FOR UPDATE OF p`);
  return match;
}

async function findMatches(run: Query, job: Work, doctor: Doctor, ref: string) {
  const identity = keyed(doctor);
  const compact = legacyCompact(identity.nameKey);
  const rawName = legacyCompact(doctor.fullName);
  const refs = [rawName, compact, ...['dr', 'doctor', 'prof'].map((prefix) => prefix + compact)];
  const [linked] = await run<{ doctor_id: string }>(sql`SELECT doctor_id FROM doctor_import_sources
    WHERE source_id=${job.source_id} AND source_ref=${ref}`);
  const legacyOsm = job.source_id === 'openstreetmap' && /^(node|way|relation)\/\d+$/.test(ref)
    ? await run<{ id: string }>(sql`SELECT id FROM provider_candidates
      WHERE source='openstreetmap' AND source_ref IN (${ref},${'https://www.openstreetmap.org/' + ref})
      AND (category_id='health.doctors' OR category_id LIKE 'health.doctors.%') LIMIT 8`) : [];
  const priorIds = [...new Set([...(linked ? [linked.doctor_id] : []), ...legacyOsm.map(({ id }) => id)])];
  const rows = await run<Match>(sql`WITH matched AS (
    SELECT doctor_id AS id FROM (
      SELECT doctor_id FROM doctor_import_keys WHERE lookup_key=ANY(${pgArray(identityKeys(identity))}) LIMIT 61
    ) indexed
    UNION SELECT id FROM (SELECT id FROM provider_candidates
      WHERE (category_id='health.doctors' OR category_id LIKE 'health.doctors.%')
        AND (name_key=ANY(${pgArray(refs)}) OR phone=${identity.phoneKey ?? null})
      LIMIT 61) legacy
    UNION SELECT unnest(${pgArray(priorIds)}::uuid[])
  ) SELECT ${matchColumns} FROM matched m JOIN provider_candidates p ON p.id=m.id
    LEFT JOIN doctor_import_profiles dp ON dp.doctor_id=p.id`);
  const candidates = rows.flatMap((row) => {
    const existing = keyed(fromCandidate(row));
    const score = scoreDoctorIdentity(identity, existing);
    if (priorIds.includes(row.id)) {
      const conflict = Boolean(identity.registrationKey && existing.registrationKey && identity.registrationKey !== existing.registrationKey);
      return [{ ...row, ...score, confidence: conflict ? 'possible' : 'exact', reason: conflict
        ? 'Source ID has a conflicting registration.' : 'Known source record.' }];
    }
    return score.confidence === 'none' ? [] : [{ ...row, ...score }];
  }).sort((a, b) => b.score - a.score);
  return { candidates, linkedId: linked?.doctor_id, overflow: rows.length >= 61 };
}

function mergeDoctor(existing: Doctor, incoming: Partial<Doctor>, allowReplace: boolean, protectedFields: string[]): Doctor {
  const filled = Object.fromEntries(Object.entries(incoming).filter(([name, value]) =>
    value !== undefined && !protectedFields.includes(name) &&
    (allowReplace || existing[name as keyof Doctor] == null || existing[name as keyof Doctor] === '')));
  return { ...existing, ...filled };
}

async function persistDoctor(run: Query, job: Work, origin: Origin, record: Doctor, ref: string, match?: Match, manual = false) {
  const [profile] = match ? await run<{ primary_source_id: string; admin_fields: string[] }>(sql`SELECT primary_source_id,admin_fields
    FROM doctor_import_profiles WHERE doctor_id=${match.id}`) : [];
  const [prior] = match ? await run<{ doctor_id: string }>(sql`SELECT doctor_id FROM doctor_import_sources
    WHERE source_id=${job.source_id} AND source_ref=${ref}`) : [];
  const { doctorId: _doctorId, sourceRef: _sourceRef, sourceUrl, ...facts } = record;
  const existing = match ? fromCandidate(match) : null;
  const replace = match?.status === 'candidate' && profile?.primary_source_id === job.source_id &&
    prior?.doctor_id === match.id && (job.source_type === 1 || job.source_type === 2 || job.source_type === 4);
  const next = existing ? mergeDoctor(existing, facts, manual || replace, manual ? [] : profile?.admin_fields ?? [])
    : { ...facts, sourceUrl } as Doctor;
  const adminFields = job.source_type === 1
    ? [...new Set([...(profile?.admin_fields ?? []), ...Object.entries(facts)
      .filter(([key, value]) => value !== undefined && (manual || next[key as keyof Doctor] === value))
      .map(([key]) => key)])]
    : profile?.admin_fields ?? [];
  const changed = !existing || !match?.data || Object.entries(next).some(([key, value]) =>
    JSON.stringify(value) !== JSON.stringify(existing[key as keyof Doctor]));
  let id = match?.id;
  if (!id) {
    const identity = keyed(next);
    const [created] = await run<{ id: string }>(sql`INSERT INTO provider_candidates
      (area_id,category_id,source_kind,source,source_ref,permission_ref,observed_at,imported_by,
        name,name_key,specialty,phone,address,address_key,pincode,latitude,longitude)
      VALUES (${job.area_id},'health.doctors',${job.source_type === 3 ? 'public' : job.source_type === 4 ? 'licensed' : 'partner'},
        ${'doctor import: ' + origin.label},${ref},${origin.permissionRef},now(),${job.actor_id},
        ${next.fullName},${legacyCompact(next.fullName)},${next.specialty ?? null},${identity.phoneKey ?? null},
        ${next.address ?? ''},${legacyCompact(next.address ?? '')},${next.postalCode ?? null},
        ${next.latitude ?? null},${next.longitude ?? null}) RETURNING id`);
    id = created.id;
  } else if (changed && match && (manual || match.status === 'candidate')) {
    const identity = keyed(next);
    await run(sql`UPDATE provider_candidates SET name=${next.fullName},name_key=${legacyCompact(next.fullName)},
      specialty=${next.specialty ?? null},phone=${identity.phoneKey ?? match.phone},address=${next.address ?? ''},
      address_key=${legacyCompact(next.address ?? '')},pincode=${next.postalCode ?? null},
      latitude=coalesce(${next.latitude ?? null},latitude),longitude=coalesce(${next.longitude ?? null},longitude)
      WHERE id=${id}`);
  }
  await run(sql`INSERT INTO doctor_import_profiles(doctor_id,data,primary_source_id,source_type,admin_fields)
    VALUES(${id},${JSON.stringify(next)}::jsonb,${job.source_id},${job.source_type},${pgArray(adminFields)})
    ON CONFLICT(doctor_id) DO UPDATE SET data=excluded.data,admin_fields=excluded.admin_fields,last_synced_at=now(),
      updated_at=CASE WHEN doctor_import_profiles.data IS DISTINCT FROM excluded.data THEN now() ELSE doctor_import_profiles.updated_at END`);
  const [linked] = await run(sql`INSERT INTO doctor_import_sources
    (source_id,source_ref,doctor_id,source_type,source_label,permission_ref,source_url)
    VALUES(${job.source_id},${ref},${id},${job.source_type},${origin.label},${origin.permissionRef},${record.sourceUrl ?? null})
    ON CONFLICT(source_id,source_ref) DO UPDATE SET last_synced_at=now(),
      source_url=coalesce(excluded.source_url,doctor_import_sources.source_url)
    WHERE doctor_import_sources.doctor_id=excluded.doctor_id RETURNING doctor_id`);
  if (!linked) throw new ApiError(409, 'doctor_source_conflict', 'This source record is already linked to another doctor.');
  const keys = identityKeys(keyed(next));
  if (changed) {
    await run(sql`DELETE FROM doctor_import_keys WHERE doctor_id=${id} AND NOT (lookup_key=ANY(${pgArray(keys)}))`);
    await run(sql`INSERT INTO doctor_import_keys(lookup_key,doctor_id)
      SELECT unnest(${pgArray(keys)}),${id} ON CONFLICT DO NOTHING`);
  }
  const outcome: Outcome = match ? changed ? 'updated' : 'unchanged' : 'created';
  if (outcome !== 'unchanged') await audit(run, job.actor_id, 'doctor_import.' + outcome, id,
    { runId: job.id, sourceId: job.source_id, sourceType: job.source_type });
  return { id, outcome };
}

const itemLock = (run: Query) => run(sql`SELECT pg_advisory_xact_lock(hashtext('doctor-import-item'))`);
async function recordItem(run: Query, job: Work, index: number, name: string | null,
  doctorId: string | null, outcome: Outcome, reason: string, reviewId: string | null = null) {
  await run(sql`INSERT INTO doctor_import_items(run_id,item_number,name,doctor_id,outcome,reason,review_id)
    SELECT id,${index},${name},${doctorId}::uuid,${outcome},${reason},${reviewId}::uuid
    FROM doctor_import_runs WHERE id=${job.id} AND status='running'`);
}

function rawDoctorName(raw: unknown) {
  return raw && typeof raw === 'object' && 'fullName' in raw && typeof raw.fullName === 'string'
    ? raw.fullName.trim().slice(0, 150) || null : null;
}

async function importOne(job: Work, origin: Origin, raw: unknown, index: number) {
  const parsed = recordSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return recordItem(query, job, index, rawDoctorName(raw), null, 'invalid',
      [issue?.path.join('.'), issue?.message].filter(Boolean).join(': '));
  }
  const record = parsed.data;
  if (record.doctorId && job.source_type !== 1) {
    return recordItem(query, job, index, record.fullName, null, 'invalid', 'Only admin entries can specify a doctor ID.');
  }
  if (!record.doctorId) {
    record.city ??= job.scope.city;
    record.state ??= job.scope.state;
    record.area ??= job.scope.area;
  }
  if (!record.doctorId && !record.sourceRef && !record.sourceUrl && !record.address && !record.clinicName &&
      !keyed(record).registrationNumberKey && !keyed(record).phoneKey && !record.email) {
    return recordItem(query, job, index, record.fullName, null, 'invalid',
      'Supply a source reference, registration, contact, clinic or address to identify the doctor.');
  }
  const ref = record.sourceRef ?? (record.doctorId ? 'doctor:' + record.doctorId : record.sourceUrl
    ? 'url:' + createHash('sha256').update(record.sourceUrl + ':' + keyed(record).compactNameKey).digest('hex')
    : 'record:' + fingerprint(record));
  await inTransaction(async (run) => {
    await itemLock(run);
    const [active] = await run(sql`SELECT id FROM doctor_import_runs WHERE id=${job.id} AND status='running' FOR UPDATE`);
    if (!active) return;
    if (record.doctorId) {
      const target = await getMatch(run, record.doctorId);
      if (!target) return recordItem(run, job, index, record.fullName, null, 'invalid', 'Doctor ID was not found.');
      const { candidates, linkedId } = await findMatches(run, job, record, ref);
      if ((linkedId && linkedId !== target.id) || candidates.some((candidate) =>
        candidate.id !== target.id && candidate.confidence === 'exact')) {
        return recordItem(run, job, index, record.fullName, null, 'failed', 'This update conflicts with another doctor identity.');
      }
      const { id, outcome } = await persistDoctor(run, job, origin, record, ref, target, true);
      return recordItem(run, job, index, record.fullName, id, outcome, 'Admin update by permanent doctor ID.');
    }
    const { candidates, linkedId, overflow } = await findMatches(run, job, record, ref);
    const exact = candidates.filter((match) => match.confidence === 'exact');
    const exactStable = exact[0]?.reason === 'Known source record.' || exact[0]?.score === 100;
    if (exact.length === 1 && (!linkedId || linkedId === exact[0].id) && (!overflow || exactStable)) {
      const { id, outcome } = await persistDoctor(run, job, origin, record, ref, exact[0]);
      const [review] = await run<{ id: string }>(sql`UPDATE doctor_import_duplicates SET resolved_at=now(),
        resolved_by=${job.actor_id},resolution='link',doctor_id=${id},record=NULL WHERE source_id=${job.source_id}
        AND source_ref=${ref} AND resolved_at IS NULL RETURNING id`);
      if (review) await audit(run, job.actor_id, 'doctor_import.review_auto_link', review.id, { runId: job.id, doctorId: id });
      return recordItem(run, job, index, record.fullName, id, outcome, exact[0].reason);
    }
    if (candidates.length || overflow) {
      const hash = fingerprint(record);
      const [dismissed] = await run<{ id: string }>(sql`SELECT id FROM doctor_import_duplicates
        WHERE source_id=${job.source_id} AND source_ref=${ref} AND record_hash=${hash}
        AND resolution='dismiss' LIMIT 1`);
      if (dismissed) return recordItem(run, job, index, record.fullName, null, 'unchanged',
        'An administrator dismissed this same record.', dismissed.id);
      const reason = exact.length > 1 ? 'More than one strong identity match.'
        : overflow ? 'The lookup keys matched too many candidates. Review the identity before saving.'
          : candidates[0].reason;
      const [review] = await run<{ id: string }>(sql`INSERT INTO doctor_import_duplicates
        (run_id,source_id,source_ref,source_label,permission_ref,record,record_hash,name,candidate_ids,reason)
        VALUES (${job.id},${job.source_id},${ref},${origin.label},${origin.permissionRef},
          ${JSON.stringify(record)}::jsonb,${hash},${record.fullName},${pgArray(candidates.slice(0, 8).map((match) => match.id))}::uuid[],${reason})
        ON CONFLICT(source_id,source_ref) WHERE resolved_at IS NULL DO UPDATE SET
          record=excluded.record,record_hash=excluded.record_hash,name=excluded.name,
          candidate_ids=excluded.candidate_ids,reason=excluded.reason
        RETURNING id`);
      await audit(run, job.actor_id, 'doctor_import.possible_duplicate', review.id, { runId: job.id });
      return recordItem(run, job, index, record.fullName, null, 'possible_duplicate', reason, review.id);
    }
    const { id, outcome } = await persistDoctor(run, job, origin, record, ref);
    return recordItem(run, job, index, record.fullName, id, outcome, 'No reliable match found.');
  });
}

export async function doctorImportDuplicates(offset: number) {
  return getPage(await query(sql`SELECT d.id,d.run_id AS "runId",d.name,d.record,d.reason,
    d.created_at AS "createdAt",coalesce(m.matches,'[]'::jsonb) AS matches
    FROM doctor_import_duplicates d LEFT JOIN LATERAL (
      SELECT jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'address',p.address,'specialty',p.specialty)
        ORDER BY ids.rank) AS matches
      FROM unnest(d.candidate_ids) WITH ORDINALITY ids(id,rank) JOIN provider_candidates p ON p.id=ids.id
    ) m ON true WHERE d.resolved_at IS NULL
    ORDER BY d.created_at DESC,d.id DESC LIMIT ${pageSize + 1} OFFSET ${offset}`), offset);
}

export async function resolveDoctorDuplicate(id: string, input: z.infer<typeof doctorDuplicateDecision>, actor: string) {
  return inTransaction(async (run) => {
    await itemLock(run);
    const [row] = await run<Work & { record: Doctor; source_ref: string; source_label: string;
      permission_ref: string; candidate_ids: string[] }>(sql`SELECT r.*,d.record,d.source_ref,d.source_label,d.permission_ref,d.candidate_ids
      FROM doctor_import_duplicates d JOIN doctor_import_runs r ON r.id=d.run_id
      WHERE d.id=${id} AND d.resolved_at IS NULL FOR UPDATE OF d`);
    if (!row) throw new ApiError(404, 'not_found', 'This duplicate has already been reviewed or is unavailable.');
    const job = { ...row, actor_id: actor };
    const origin = { label: row.source_label, permissionRef: row.permission_ref };
    let doctorId: string | null = null;
    if (input.action === 'link') {
      if (!row.candidate_ids.includes(input.doctorId))
        throw new ApiError(422, 'doctor_link_invalid', 'Select one of the matching doctors.');
      const candidate = await getMatch(run, input.doctorId);
      if (!candidate) throw new ApiError(404, 'not_found', 'The selected doctor no longer exists.');
      doctorId = (await persistDoctor(run, job, origin, row.record, row.source_ref, candidate)).id;
    } else if (input.action === 'create') {
      const { candidates } = await findMatches(run, job, row.record, row.source_ref);
      if (candidates.some((candidate) => candidate.confidence === 'exact'))
        throw new ApiError(409, 'doctor_duplicate_changed', 'A strong match now exists. Rerun the import to refresh this review.');
      doctorId = (await persistDoctor(run, job, origin, row.record, row.source_ref)).id;
    }
    await run(sql`UPDATE doctor_import_duplicates SET resolved_at=now(),resolved_by=${actor},
      resolution=${input.action},doctor_id=${doctorId},record=NULL WHERE id=${id}`);
    await audit(run, actor, 'doctor_import.review_' + input.action, id, { runId: row.id, doctorId });
    return { ok: true, doctorId };
  });
}

export async function doctorImportProvenance(id: string) {
  const [profile] = await query(sql`SELECT doctor_id AS id,data,created_at AS "createdAt",
    updated_at AS "updatedAt",last_synced_at AS "lastSyncedAt" FROM doctor_import_profiles WHERE doctor_id=${id}`);
  if (!profile) throw new ApiError(404, 'not_found', 'Imported doctor not found.');
  const sources = await query(sql`SELECT source_id AS "sourceId",source_type AS "sourceType",
    source_label AS "sourceLabel",source_ref AS "sourceRef",source_url AS "sourceUrl",
    permission_ref AS "permissionRef",first_imported_at AS "firstImportedAt",last_synced_at AS "lastSyncedAt"
    FROM doctor_import_sources WHERE doctor_id=${id} ORDER BY last_synced_at DESC LIMIT 50`);
  return { ...profile, sources };
}

async function runDoctorImport(job: Work) {
  try {
    const inline = inlineSources.find((source) => source.id === job.source_id);
    const [area] = await query<{ latitude: number | null; longitude: number | null; radius_m: number | null; kind: string; name: string }>(
      sql`SELECT latitude,longitude,radius_m,kind,name FROM discovery_areas WHERE id=${job.area_id}`);
    const filters = {
      ...job.scope, area: job.scope.area ?? (area?.kind !== 'city' ? area?.name : undefined),
      latitude: area?.latitude ?? undefined, longitude: area?.longitude ?? undefined, radiusM: area?.radius_m ?? undefined,
    };
    job.scope = { ...job.scope, area: filters.area };
    const fetched = inline ? {
      source: { ...inline, permissionRef: 'Supplied by an authorized Anticlock administrator.' },
      records: job.queued_records ?? [],
    } : await fetchDoctorSource(job.source_id, filters);
    const specialty = canonicalDoctorSpecialty(job.scope.specialty);
    const records = specialty && !inline ? fetched.records.filter((raw) => {
      const parsed = recordSchema.safeParse(raw);
      return !parsed.success || canonicalDoctorSpecialty(parsed.data.specialty) === specialty;
    }) : fetched.records;
    await query(sql`UPDATE doctor_import_runs SET received=${records.length} WHERE id=${job.id} AND status='running'`);
    for (const [index, raw] of records.entries()) {
      try {
        await importOne(job, fetched.source, raw, index);
      } catch (error) {
        const reason = error instanceof ApiError ? error.message : 'Could not save this record.';
        await recordItem(query, job, index, rawDoctorName(raw), null, 'failed', reason);
      }
    }
    await query(sql`UPDATE doctor_import_runs SET status='completed',finished_at=now(),queued_records=NULL
      WHERE id=${job.id} AND status='running'`);
  } catch (error) {
    const reason = error instanceof ApiError ? error.message : 'The import stopped due to a database or source error.';
    await query(sql`UPDATE doctor_import_runs SET status='failed',error=${reason},finished_at=now(),queued_records=NULL
      WHERE id=${job.id} AND status='running'`);
  }
}

let processing = false;
export async function processDoctorImports() {
  if (processing) return;
  processing = true;
  try {
    for (;;) {
      const job = await inTransaction(async (run) => {
        await run(sql`SELECT pg_advisory_xact_lock(hashtext('doctor-import-claim'))`);
        await run(sql`UPDATE doctor_import_runs SET status='failed',finished_at=now(),queued_records=NULL,
          error='The import was interrupted. Submit a new run to retry.'
          WHERE status='running' AND started_at < now() - interval '30 minutes'`);
        const [claimed] = await run<Work>(sql`UPDATE doctor_import_runs SET status='running',started_at=now()
          WHERE id=(SELECT id FROM doctor_import_runs WHERE status='queued' ORDER BY created_at,id LIMIT 1)
          AND NOT EXISTS (SELECT FROM doctor_import_runs WHERE status='running') RETURNING *`);
        return claimed;
      });
      if (!job) break;
      await runDoctorImport(job);
    }
  } catch {
    console.error('[doctor-import] Unable to process queue');
  } finally {
    processing = false;
  }
}

export function startDoctorImportWorker() {
  void processDoctorImports();
  setInterval(() => void processDoctorImports(), 30_000).unref();
}
