import { DirectoryDetailsSchema } from '@anticlock/contracts';
import { z } from 'zod';
import { ApiError } from '../lib/httpError.js';
import {
  createDirectoryListing,
  directoryListingCreateSchema,
  previewDirectoryListingCreate,
  type DirectoryListingKind,
} from './adminDirectoryListings.js';

export const directoryImportLimit = 100;
export const directoryImportBodyLimit = 1024 * 1024;

export const directoryImportRequest = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('preview'), text: z.string().min(1).max(directoryImportBodyLimit) }).strict(),
  z.object({
    mode: z.literal('apply'),
    text: z.string().min(1).max(directoryImportBodyLimit),
    lines: z.array(z.number().int().positive()).min(1).max(directoryImportLimit)
      .refine(lines => new Set(lines).size === lines.length, 'Choose each line once.'),
  }).strict(),
]);

const optionalText = z.string().nullish();
const areaCode = z.union([z.string(), z.number().int().nonnegative().transform(String)]).nullish();
const osmIdentity = {
  name: z.string(),
  district: z.string(),
  category: z.string(),
  address: optionalText,
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  sourceUrl: z.string().regex(/^https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/\d+$/),
  sourceName: z.literal('OpenStreetMap contributors'),
  license: z.literal('ODbL-1.0'),
};

const shopSnapshot = z.object({
  ...osmIdentity,
  sourceId: z.string().uuid(),
  tamilName: optionalText,
  city: optionalText,
  retrievedAt: z.string(),
  details: z.object({
    districtCode: areaCode,
    ward: optionalText,
    wardCode: areaCode,
    sourceUpdatedAt: optionalText,
    shopTag: optionalText,
    approximate: z.boolean().optional(),
    phone: optionalText,
    email: optionalText,
    website: optionalText,
    openingHours: optionalText,
    locality: optionalText,
    englishName: optionalText,
  }).strict(),
}).strict();

const serviceSnapshot = z.object({
  ...osmIdentity,
  externalKey: z.string(),
  kind: z.enum(['business', 'practice']),
  subcategory: optionalText,
  localBody: optionalText,
  searchArea: optionalText,
  districtCode: areaCode,
  ward: areaCode,
  wardCode: areaCode,
  phone: optionalText,
  email: optionalText,
  sourceLinks: z.array(z.string()).nullish(),
  observedAt: optionalText,
  locationEvidence: optionalText,
  publishable: z.boolean().optional(),
  serviceCategoryIds: z.array(z.string()),
  details: DirectoryDetailsSchema.nullish(),
}).strict();

type ListingInput = z.output<typeof directoryListingCreateSchema>;
type Actor = Parameters<typeof createDirectoryListing>[1];
type ImportRequest = z.output<typeof directoryImportRequest>;
type RowStatus = 'ready' | 'duplicate' | 'invalid' | 'created' | 'failed';
type ImportRow = { line: number; name?: string; district?: string; status: RowStatus; message?: string };

export function readDirectoryImportLine(kind: DirectoryListingKind, value: unknown): ListingInput {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError(400, 'invalid_row', 'Each line must contain one listing object.');
  }
  if (kind === 'shop' && 'retrievedAt' in value) {
    const { retrievedAt, details, ...record } = shopSnapshot.parse(value);
    return directoryListingCreateSchema.parse({
      ...record, ...details, sourceObservedAt: retrievedAt, visible: false,
    });
  }
  if (kind === 'service' && 'externalKey' in value) {
    const { externalKey, kind: serviceKind, localBody, searchArea, observedAt, details, publishable: _publishable, ...record } = serviceSnapshot.parse(value);
    return directoryListingCreateSchema.parse({
      ...record, sourceKey: externalKey, serviceKind, city: localBody, locality: searchArea,
      sourceObservedAt: observedAt, website: details?.website, openingHours: details?.openingHours,
      serviceDetails: details, visible: false,
    });
  }
  return directoryListingCreateSchema.parse({ ...value, visible: false });
}

export async function importDirectoryListings(kind: DirectoryListingKind, actor: Actor, request: ImportRequest) {
  const lines = request.text.replace(/^\uFEFF/, '').split(/\r?\n/)
    .map((text, index) => ({ text: text.trim(), number: index + 1 }))
    .filter(line => line.text);
  if (lines.length === 0 || lines.length > directoryImportLimit) {
    throw new ApiError(400, 'invalid_batch', `Provide 1–${directoryImportLimit} listings per import.`);
  }
  const selected = request.mode === 'apply' ? new Set(request.lines) : undefined;
  if (selected && lines.filter(line => selected.has(line.number)).length !== selected.size) {
    throw new ApiError(400, 'invalid_batch', 'One or more selected lines are missing from the file.');
  }

  const rows: ImportRow[] = [];
  const recordsBySource = new Map<string, ListingInput[]>();
  const sourceKeys = new Set<string>();
  for (const line of lines) {
    if (selected && !selected.has(line.number)) continue;
    let record: ListingInput;
    try {
      record = readDirectoryImportLine(kind, JSON.parse(line.text));
    } catch (error) {
      const issue = error instanceof z.ZodError ? error.issues[0] : undefined;
      const message = issue ? [issue.path.join('.'), issue.message].filter(Boolean).join(' · ')
        : error instanceof ApiError ? error.message : 'Invalid JSON.';
      rows.push({ line: line.number, status: 'invalid', message });
      continue;
    }

    const row: ImportRow = { line: line.number, name: record.name, district: record.district, status: 'ready' };
    rows.push(row);
    try {
      if (request.mode === 'apply') {
        await createDirectoryListing(kind, actor, record);
        row.status = 'created';
        continue;
      }
      const { sourceUrl, duplicate } = await previewDirectoryListingCreate(kind, record);
      const sameSource = recordsBySource.get(sourceUrl) ?? [];
      const keys = [record.sourceId && 'id:' + record.sourceId.toLowerCase(), record.sourceKey && 'key:' + record.sourceKey]
        .filter((key): key is string => Boolean(key));
      if (duplicate) {
        row.status = 'duplicate';
        row.message = 'A listing is already saved for this source.';
      } else if (keys.some(key => sourceKeys.has(key)) || sameSource.some(saved => sameBranch(sourceUrl, saved, record))) {
        row.status = 'duplicate';
        row.message = 'Source already appears in this file.';
      }
      for (const key of keys) sourceKeys.add(key);
      sameSource.push(record);
      recordsBySource.set(sourceUrl, sameSource);
    } catch (error) {
      if (error instanceof ApiError) {
        row.status = error.status === 409 ? 'duplicate' : error.status === 400 ? 'invalid' : 'failed';
        row.message = error.message;
      } else {
        row.status = 'failed';
        row.message = request.mode === 'preview' ? 'Preview failed. Retry this row.' : 'Save failed. Retry this row.';
        console.error('[directory-management] import row failed', row.line, error instanceof Error ? error.name : 'unknown');
      }
    }
  }
  return { rows, maxRows: directoryImportLimit };
}

function sameBranch(sourceUrl: string, a: ListingInput, b: ListingInput) {
  return sourceUrl.startsWith('https://www.openstreetmap.org/') || (
    a.name.toLowerCase() === b.name.toLowerCase() && a.district.toLowerCase() === b.district.toLowerCase() && (
      ((a.latitude ?? null) === (b.latitude ?? null) && (a.longitude ?? null) === (b.longitude ?? null)) ||
      Boolean(a.address && b.address && a.address.toLowerCase() === b.address.toLowerCase())
    )
  );
}
