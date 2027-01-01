import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import postgres, { type TransactionSql } from 'postgres';
import { z } from 'zod';
import { DirectoryDetailsSchema } from '@anticlock/contracts';

const field = (max: number) => z.string().trim().min(1).max(max);
const optional = (max: number) => field(max).nullish();
const code = z.union([field(100), z.number().int().nonnegative().transform(String)]).nullish();
const webUrl = z.string().trim().max(2000).url().refine((value) => {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password;
  } catch {
    return false;
  }
}, 'Use an HTTP or HTTPS source URL.');

const entrySchema = z.object({
  externalKey: field(300),
  serviceCategoryIds: z.array(field(150)).max(40).optional(),
  details: DirectoryDetailsSchema.nullish(),
  kind: z.enum(['business', 'practice']),
  name: field(250),
  category: field(250),
  subcategory: optional(250),
  district: field(100),
  districtCode: code,
  localBody: optional(250),
  ward: code,
  wardCode: code,
  searchArea: optional(250),
  locationEvidence: optional(1000),
  address: optional(1000),
  phone: optional(500),
  email: optional(500),
  latitude: z.number().min(-90).max(90).nullish(),
  longitude: z.number().min(-180).max(180).nullish(),
  sourceUrl: webUrl,
  sourceName: field(250),
  sourceLinks: z.array(webUrl).max(16).nullish(),
  license: optional(1000),
  observedAt: z.string().datetime({ offset: true }).nullish(),
  registrationNumber: optional(150),
  registrationCouncil: optional(150),
  rating: z.number().min(1).max(5).nullish(),
  reviewCount: z.number().int().min(1).max(2147483647).nullish(),
  ratingSourceUrl: webUrl.nullish(),
  ratingSourceName: optional(250),
  ratingLicense: optional(1000),
  publishable: z.boolean().default(false),
}).strict()
  .refine((v) => (v.latitude == null) === (v.longitude == null), 'Supply both coordinates.')
  .refine((v) => [v.rating, v.reviewCount, v.ratingSourceUrl].every((value) => value == null) ||
    [v.rating, v.reviewCount, v.ratingSourceUrl].every((value) => value != null),
  'Supply rating, review count and rating source URL together.')
  .refine((v) => v.rating != null || (v.ratingSourceName == null && v.ratingLicense == null),
    'Rating attribution requires a rating.')
  .refine((v) => !v.publishable || v.license != null, 'Publication requires a documented license.');

type Entry = z.infer<typeof entrySchema>;

function toDatabase(entry: Entry) {
  return {
    service_category_ids: entry.serviceCategoryIds ?? [], details: entry.details,
    external_key: entry.externalKey, kind: entry.kind, name: entry.name,
    category: entry.category, subcategory: entry.subcategory, district: entry.district,
    district_code: entry.districtCode, local_body: entry.localBody, ward: entry.ward,
    ward_code: entry.wardCode, search_area: entry.searchArea, location_evidence: entry.locationEvidence,
    address: entry.address, phone: entry.phone, email: entry.email,
    latitude: entry.latitude, longitude: entry.longitude,
    source_url: entry.sourceUrl, source_name: entry.sourceName, source_links: entry.sourceLinks ?? [],
    license: entry.license, source_observed_at: entry.observedAt,
    registration_number: entry.registrationNumber, registration_council: entry.registrationCouncil,
    rating: entry.rating, review_count: entry.reviewCount, rating_source_url: entry.ratingSourceUrl,
    rating_source_name: entry.ratingSourceName, rating_license: entry.ratingLicense,
    publishable: entry.publishable,
  };
}

const ratingColumns = ['rating', 'review_count', 'rating_source_url', 'rating_source_name', 'rating_license'];

async function upsertBatch(tx: TransactionSql, entries: Entry[], replaceRating: boolean) {
  if (!entries.length) return 0;
  // Lookup state is owned by the directory API, not the import snapshot.
  const ignoreColumns = ['id', 'updated_at', 'searchable', 'google_place_id', 'google_details', 'google_lookup_key', 'google_recheck_key',
    ...(replaceRating ? [] : ratingColumns),
    ...(!entries.some(e => e.serviceCategoryIds !== undefined) ? ['service_category_ids'] : []),
    ...(!entries.some(e => e.details != null) ? ['details'] : [])];
  const [result] = await tx<{ changed: number }[]>`
    WITH incoming AS (
      SELECT * FROM jsonb_populate_recordset(NULL::local_directory_listings, ${tx.json(entries.map(toDatabase))})
    ), stored AS (
      INSERT INTO local_directory_listings AS current (
        service_category_ids, details, external_key, kind, name, category, subcategory, district, district_code,
        local_body, ward, ward_code, search_area, location_evidence, address, phone, email,
        latitude, longitude, source_url, source_name, source_links, license, source_observed_at,
        registration_number, registration_council, rating, review_count, rating_source_url,
        rating_source_name, rating_license, publishable
      )
      SELECT service_category_ids, details, external_key, kind, name, category, subcategory, district, district_code,
        local_body, ward, ward_code, search_area, location_evidence, address, phone, email,
        latitude, longitude, source_url, source_name, source_links, license, source_observed_at,
        registration_number, registration_council, rating, review_count, rating_source_url,
        rating_source_name, rating_license, publishable
      FROM incoming
      ON CONFLICT (external_key) DO UPDATE SET
        service_category_ids = CASE WHEN ${entries.some(e => e.serviceCategoryIds !== undefined)} THEN excluded.service_category_ids ELSE current.service_category_ids END,
        details = CASE WHEN excluded.details IS NOT NULL THEN excluded.details ELSE current.details END,
        kind = excluded.kind, name = excluded.name, category = excluded.category,
        subcategory = excluded.subcategory, district = excluded.district, district_code = excluded.district_code,
        local_body = excluded.local_body, ward = excluded.ward, ward_code = excluded.ward_code,
        search_area = excluded.search_area, location_evidence = excluded.location_evidence,
        address = excluded.address, phone = excluded.phone, email = excluded.email,
        latitude = excluded.latitude, longitude = excluded.longitude, source_url = excluded.source_url,
        source_name = excluded.source_name, source_links = excluded.source_links, license = excluded.license,
        source_observed_at = excluded.source_observed_at, registration_number = excluded.registration_number,
        registration_council = excluded.registration_council, publishable = excluded.publishable,
        rating = CASE WHEN ${replaceRating} THEN excluded.rating ELSE current.rating END,
        review_count = CASE WHEN ${replaceRating} THEN excluded.review_count ELSE current.review_count END,
        rating_source_url = CASE WHEN ${replaceRating} THEN excluded.rating_source_url ELSE current.rating_source_url END,
        rating_source_name = CASE WHEN ${replaceRating} THEN excluded.rating_source_name ELSE current.rating_source_name END,
        rating_license = CASE WHEN ${replaceRating} THEN excluded.rating_license ELSE current.rating_license END,
        updated_at = now()
      WHERE (to_jsonb(current) - ${ignoreColumns}::text[]) IS DISTINCT FROM
        (to_jsonb(excluded) - ${ignoreColumns}::text[])
      RETURNING 1
    ) SELECT count(*)::int AS changed FROM stored
  `;
  return result.changed;
}

// Keep optional field semantics per record even in a mixed legacy/service batch.
async function upsert(tx: TransactionSql, entries: Entry[], replaceRating: boolean) {
  const groups = new Map<string, Entry[]>();
  for (const entry of entries) {
    const key = String(entry.serviceCategoryIds !== undefined) + ':' + String(entry.details != null);
    groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  let changed = 0;
  for (const rows of groups.values()) changed += await upsertBatch(tx, rows, replaceRating);
  return changed;
}

const batchSize = 1000;

class ImportError extends Error {}

async function processFile(path: string, tx?: TransactionSql, firstServiceImport = false, insertOnly = false) {
  const stream = createReadStream(path, { encoding: 'utf8' });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  const keys = new Set<string>();
  const sources = new Set<string>();
  const report = { records: 0, publishable: 0, staged: 0, rated: 0, changed: 0, unchanged: 0 };
  const withRating: Entry[] = [];
  const withoutRating: Entry[] = [];
  let lineNumber = 0;

  const writeBatch = async () => {
    if (!tx) return;
    // The caller holds a write lock for this mode. Preserve edited and withheld
    // rows, including objects imported under another region's external key.
    if (insertOnly) {
      const batch = [...withRating, ...withoutRating];
      if (!batch.length) return;
      const existing = await tx`SELECT external_key,source_url FROM local_directory_listings
        WHERE external_key IN ${tx(batch.map(e => e.externalKey))}
           OR source_url IN ${tx(batch.map(e => e.sourceUrl))}`;
      const existingKeys = new Set(existing.map(row => row.external_key));
      const existingSources = new Set(existing.map(row => row.source_url));
      for (const rows of [withRating, withoutRating]) {
        for (let i = rows.length - 1; i >= 0; i--) {
          if (existingKeys.has(rows[i]!.externalKey) || existingSources.has(rows[i]!.sourceUrl)) rows.splice(i, 1);
        }
      }
    }
    report.changed += await upsert(tx, withRating, true);
    report.changed += await upsert(tx, withoutRating, false);
    withRating.length = 0;
    withoutRating.length = 0;
  };

  try {
    for await (const line of lines) {
      lineNumber++;
      if (!line.trim()) continue;
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        throw new ImportError(`Line ${lineNumber}: invalid JSON.`);
      }
      const parsed = entrySchema.safeParse(value);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new ImportError(`Line ${lineNumber}: ${issue.path.join('.') || 'record'}: ${issue.message}`);
      }
      const entry = parsed.data;
      if (firstServiceImport && (
        !/^tn-needs-osm:(node|way|relation)\/\d+$/.test(entry.externalKey) ||
        entry.kind !== 'business' || !entry.publishable || !entry.details ||
        !entry.serviceCategoryIds?.length || entry.license !== 'ODbL-1.0' ||
        entry.sourceName !== 'OpenStreetMap contributors' ||
        entry.sourceUrl !== 'https://www.openstreetmap.org/' + entry.externalKey.split(':')[1] ||
        entry.observedAt !== entry.details.retrievedAt || !entry.details.sourceUpdatedAt ||
        entry.rating != null || entry.registrationNumber || entry.registrationCouncil
      )) throw new ImportError(`Line ${lineNumber}: outside the approved service snapshot.`);
      if (keys.has(entry.externalKey)) throw new ImportError(`Line ${lineNumber}: duplicate externalKey.`);
      keys.add(entry.externalKey);
      if (insertOnly) {
        if (sources.has(entry.sourceUrl)) throw new ImportError(`Line ${lineNumber}: duplicate sourceUrl.`);
        sources.add(entry.sourceUrl);
      }
      report.records++;
      if (entry.publishable) report.publishable++;
      else report.staged++;
      if (entry.rating != null) report.rated++;
      if (tx) {
        // An omitted rating leaves a stored aggregate intact. Explicit null clears it.
        (entry.rating === undefined ? withoutRating : withRating).push(entry);
        if (withRating.length + withoutRating.length === batchSize) await writeBatch();
      }
    }
    if (!report.records) throw new ImportError('The input file contains no directory records.');
    await writeBatch();
    if (tx && firstServiceImport && report.changed !== report.records)
      throw new ImportError('First import must insert the entire snapshot.');
    if (tx) report.unchanged = report.records - report.changed;
    return report;
  } finally {
    lines.close();
    stream.destroy();
  }
}

async function main() {
  const { values } = parseArgs({ options: { file: { type: 'string' }, apply: { type: 'boolean' }, 'first-service-import': { type: 'boolean' }, 'insert-only': { type: 'boolean' } } });
  if (!values.file) throw new ImportError('Usage: importLocalDirectory --file <listings.jsonl> [--apply]');
  if (!values.apply) {
    const { changed: _changed, unchanged: _unchanged, ...validation } = await processFile(values.file, undefined, values['first-service-import'], values['insert-only']);
    console.log(JSON.stringify({ dryRun: true, ...validation }));
    return;
  }
  const url = process.env.DATABASE_URL;
  if (!url) throw new ImportError('Set DATABASE_URL explicitly for the target database.');
  const connection = postgres(url, { max: 1 });
  try {
    const path = values.file;
    const report = await connection.begin(async (tx) => {
      await tx`SET LOCAL lock_timeout = '5s'`;
      await tx`SELECT pg_advisory_xact_lock(hashtext('local-directory-import'))`;
      if (values['first-service-import'] || values['insert-only']) {
        await tx`LOCK TABLE local_directory_listings IN SHARE ROW EXCLUSIVE MODE`;
      }
      if (values['first-service-import']) {
        const [existing] = await tx`SELECT EXISTS (SELECT 1 FROM local_directory_listings
          WHERE external_key LIKE 'tn-needs-osm:%' OR cardinality(service_category_ids)>0) AS present`;
        if (existing.present) throw new ImportError('Existing service data found. First import aborted.');
      }
      return processFile(path, tx, values['first-service-import'], values['insert-only']);
    });
    console.log(JSON.stringify({ dryRun: false, ...report }));
  } finally {
    await connection.end();
  }
}

main().catch((error: unknown) => {
  if (error instanceof ImportError) console.error(error.message);
  else {
    const code = (error as { code?: unknown })?.code;
    console.error(`Local directory import failed${typeof code === 'string' ? ` (${code})` : ''}. No batch was committed.`);
  }
  process.exitCode = 1;
});
