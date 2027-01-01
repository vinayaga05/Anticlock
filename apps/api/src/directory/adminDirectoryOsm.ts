import { createHash } from 'node:crypto';
import { serviceDirectoryCategoryNames } from '@anticlock/contracts';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Query } from '../discovery/coverage.js';
import { ApiError } from '../lib/httpError.js';
import { directoryListingCreateSchema } from './adminDirectoryListings.js';
import { directoryDistrict } from './regions.js';

const endpoint = 'https://overpass-api.de/api/interpreter';
const sourceName = 'OpenStreetMap contributors';
const license = 'ODbL-1.0';
const limit = 40;
const maxResponseBytes = 1024 * 1024;

// Same regional bounds already guarded by the Puducherry shop import. Combine
// them with the Union Territory area so neighboring states aren't searched.
const regions = {
  Puducherry: { code: '600', bounds: [11.8, 79.6, 12.1, 79.9] },
  Karaikal: { code: '598', bounds: [10.85, 79.73, 11.05, 79.91] },
  Mahe: { code: '599', bounds: [11.65, 75.49, 11.78, 75.60] },
  Yanam: { code: '601', bounds: [16.69, 82.17, 16.8, 82.26] },
} as const;

const shopCategories: Record<string, string> = {
  bakery: 'Bakery', clothes: 'Clothing', confectionery: 'Confectionery', electronics: 'Electronics',
  fabric: 'Fabrics', furniture: 'Furniture', grocery: 'Grocery', hardware: 'Hardware',
  jewelry: 'Jewellery', mobile_phone: 'Mobile phones', optician: 'Optician',
  shoes: 'Shoes', sports: 'Sports', supermarket: 'Supermarket', textiles: 'Textiles',
};

// Use explicit tags from the directory imports. An unclassified restaurant,
// for example, is insufficient evidence to call it vegetarian.
const serviceTags: Record<string, readonly (readonly [string, string])[]> = {
  'rooms.hotel': [['tourism', 'hotel'], ['tourism', 'resort']],
  'rooms.lodge': [['tourism', 'guest_house'], ['tourism', 'motel']],
  'rooms.fast_food': [['amenity', 'fast_food']],
  'rooms.cafe_juice_bar': [['amenity', 'cafe']],
  'rooms.cake_sweet_stall': [['shop', 'bakery'], ['shop', 'confectionery'], ['shop', 'pastry']],
  'health.doctors': [['amenity', 'doctors'], ['healthcare', 'doctor']],
  'health.hospitals': [['amenity', 'hospital'], ['healthcare', 'hospital']],
  'health.clinic': [['amenity', 'clinic'], ['healthcare', 'clinic']],
  'health.doctors.dentist': [['amenity', 'dentist'], ['healthcare', 'dentist']],
  'health.pharmacy': [['amenity', 'pharmacy'], ['healthcare', 'pharmacy']],
  'health.physiotherapist': [['healthcare', 'physiotherapist']],
  'health.laboratory': [['healthcare', 'laboratory']],
  'fitness.gym': [['leisure', 'fitness_centre']],
  'sports.facility_booking': [['leisure', 'sports_centre']],
  'tours.venues': [['amenity', 'events_venue']],
  'wellness.psychologist': [['healthcare', 'psychotherapist']],
  'beauty.tattoo': [['shop', 'tattoo']],
  'beauty.piercing': [['shop', 'piercing']],
  'beauty.massage': [['shop', 'massage']],
  'course.language': [['amenity', 'language_school']],
  'course.music': [['amenity', 'music_school']],
  'home.electrician': [['craft', 'electrician']],
  'home.plumber': [['craft', 'plumber']],
  'home.carpenter': [['craft', 'carpenter']],
  'home.automotive': [['shop', 'car_repair'], ['shop', 'motorcycle_repair']],
  'services.documents': [['shop', 'copyshop']],
};

export function directoryOsmOptions() {
  return {
    districts: Object.keys(regions),
    shopCategories: Object.entries(shopCategories).map(([id, name]) => ({ id, name })),
    serviceCategories: Object.keys(serviceTags).map(id => ({ id, name: serviceDirectoryCategoryNames[id] ?? id })),
  };
}

export const adminDirectoryOsmInput = z.object({
  kind: z.enum(['shop', 'service']),
  district: z.string().trim().max(100).transform(input => {
    const district = directoryDistrict(input).toLowerCase();
    return Object.keys(regions).find(name => name.toLowerCase() === district) ?? '';
  }).pipe(z.enum(['Puducherry', 'Karaikal', 'Mahe', 'Yanam'])),
  category: z.string().trim().toLowerCase().min(1).max(90),
  updatedSince: z.string().date().optional(),
}).strict().refine(input => input.kind === 'shop'
  ? /^[a-z][a-z0-9_]{0,63}$/.test(input.category) && !['no', 'vacant', 'closed', 'disused', 'abandoned', 'demolished'].includes(input.category)
  : Object.hasOwn(serviceTags, input.category), {
  path: ['category'], message: 'Choose a supported service category or provide a valid OpenStreetMap shop tag.',
});

type Input = z.output<typeof adminDirectoryOsmInput>;

const element = z.object({
  id: z.number().int().positive().safe(),
  type: z.enum(['node', 'way', 'relation']),
  lat: z.number().finite().optional(),
  lon: z.number().finite().optional(),
  center: z.object({ lat: z.number().finite(), lon: z.number().finite() }).optional(),
  timestamp: z.string().datetime({ offset: true }).optional().catch(undefined),
  tags: z.record(z.string()),
});

function osmQuery(input: Input, tags: readonly (readonly [string, string])[]) {
  const bounds = regions[input.district].bounds.join(',');
  const newer = input.updatedSince ? `(newer:"${input.updatedSince}T00:00:00Z")` : '';
  const selections = tags.map(([key, value]) =>
    `nwr(area.py)["${key}"="${value}"][~"^name(:en|:ta)?$"~"."](${bounds})${newer};`);
  return `[out:json][timeout:16];area["ISO3166-2"="IN-PY"]->.py;(${selections.join('')});out center meta ${limit + 1};`;
}

async function sourceElements(fetcher: typeof fetch, data: string): Promise<unknown[]> {
  try {
    const response = await fetcher(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20_000),
      headers: { Accept: 'application/json', 'User-Agent': 'Anticlock Directory Management (https://anticlock.online)' },
      body: new URLSearchParams({ data }),
    });
    if (!response.ok || !response.body) throw new Error('Invalid response');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    let raw = '';
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > maxResponseBytes) {
          await reader.cancel();
          throw new Error('Response is too large');
        }
        raw += decoder.decode(value, { stream: true });
      }
    } finally {
      reader.releaseLock();
    }
    const payload = JSON.parse(raw + decoder.decode()) as { elements?: unknown; remark?: unknown };
    if (payload.remark || !Array.isArray(payload.elements)) throw new Error('Incomplete response');
    return payload.elements;
  } catch {
    throw new ApiError(503, 'directory_source_unavailable', 'OpenStreetMap could not complete this search. Try again or narrow the category and date.');
  }
}

function optionalText(value: string | undefined, max: number) {
  const text = value?.trim();
  return text && text.length <= max ? text : undefined;
}

function websiteUrl(value: string | undefined) {
  if (!value || value.length > 500 || /[\s\\]/.test(value)) return;
  try {
    const url = new URL(value);
    if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password && url.hostname.includes('.')) return value;
  } catch { /* Leave an invalid public website blank. */ }
}

function osmId(url: string) {
  // UUID v5 in the URL namespace, as in the original shop imports.
  const namespace = Buffer.from('6ba7b8119dad11d180b400c04fd430c8', 'hex');
  const hex = createHash('sha1').update(namespace).update(url).digest().subarray(0, 16);
  hex[6] = (hex[6]! & 0x0f) | 0x50;
  hex[8] = (hex[8]! & 0x3f) | 0x80;
  const value = hex.toString('hex');
  return [value.slice(0, 8), value.slice(8, 12), value.slice(12, 16), value.slice(16, 20), value.slice(20)].join('-');
}

const inactive = /^(yes|private|vacant|closed|disused|abandoned|demolished)$/i;

function toRecord(value: unknown, input: Input, selector: readonly (readonly [string, string])[], sourceObservedAt: string) {
  const parsed = element.safeParse(value);
  if (!parsed.success) return null;
  const { id, tags, type, center, timestamp } = parsed.data;
  const region = regions[input.district];
  const latitude = center?.lat ?? parsed.data.lat;
  const longitude = center?.lon ?? parsed.data.lon;
  const [bottom, left, top, right] = region.bounds;
  if (latitude == null || longitude == null || latitude < bottom || latitude > top || longitude < left || longitude > right) return null;
  if (!selector.some(([key, expected]) => tags[key] === expected)) return null;
  const name = optionalText(tags.name || tags['name:en'] || tags['name:ta'], 200);
  if (!name || !/[\p{L}\p{N}]/u.test(name) || /^(no name|shop|unknown|n\/a)$/i.test(name)) return null;
  if (tags.access === 'private' || tags.access === 'no' ||
      ['disused', 'closed', 'abandoned', 'demolished', 'operational_status'].some(key => inactive.test(tags[key] ?? ''))) return null;
  if (tags['addr:state'] && directoryDistrict(tags['addr:state']).toLowerCase() !== 'puducherry') return null;
  const namedDistrict = directoryDistrict(tags['addr:district'] ?? '').toLowerCase();
  // Official Puducherry district includes Mahe and Yanam. A generic official
  // district label can coexist with the more precise four-way regional scope.
  if (namedDistrict && ![input.district.toLowerCase(), 'puducherry'].includes(namedDistrict)) return null;

  const addressParts = ['housenumber', 'housename', 'unit', 'street', 'place', 'neighbourhood', 'suburb', 'village', 'town', 'city', 'postcode'];
  const address = optionalText(tags['addr:full'] || [...new Set(addressParts.map(key => tags['addr:' + key]).filter(Boolean))].join(', '), 500);
  const sourceUrl = `https://www.openstreetmap.org/${type}/${id}`;
  const shared = {
    name,
    category: input.kind === 'shop'
      ? shopCategories[input.category] ?? (input.category.charAt(0).toUpperCase() + input.category.slice(1).replaceAll('_', ' '))
      : serviceDirectoryCategoryNames[input.category] ?? input.category,
    district: input.district, districtCode: region.code, latitude, longitude, address,
    city: optionalText(tags['addr:city'] || tags['addr:town'] || tags['addr:village'], 100),
    locality: optionalText(tags['addr:suburb'] || tags['addr:neighbourhood'] || tags['addr:place'], 100),
    phone: optionalText(tags['contact:phone'] || tags.phone || tags['phone:mobile'], 70),
    email: z.string().max(180).email().safeParse(tags['contact:email'] || tags.email).data,
    website: websiteUrl(tags['contact:website'] || tags.website),
    openingHours: optionalText(tags.opening_hours, 200),
    sourceUrl, sourceName, license, sourceObservedAt, sourceUpdatedAt: timestamp,
    approximate: type !== 'node',
  };
  if (input.kind === 'shop') return {
    ...shared, sourceId: osmId(sourceUrl), shopTag: input.category,
    englishName: optionalText(tags['name:en'], 200), tamilName: optionalText(tags['name:ta'], 200),
  };
  return {
    ...shared,
    sourceKey: `py-needs-osm:${type}/${id}`,
    serviceCategoryIds: [input.category],
    locationEvidence: type === 'node' ? 'OpenStreetMap mapped point' : 'Approximate center of an OpenStreetMap feature',
  };
}

export async function previewDirectoryOsm(run: Query, input: Input, fetcher = fetch) {
  const tags = input.kind === 'shop' ? [['shop', input.category]] as const : serviceTags[input.category]!;
  const elements = await sourceElements(fetcher, osmQuery(input, tags));
  const limited = elements.length > limit;
  const retrievedAt = new Date().toISOString();
  const records = new Map<string, z.output<typeof directoryListingCreateSchema>>();
  for (const raw of elements.slice(0, limit)) {
    const draft = directoryListingCreateSchema.safeParse(toRecord(raw, input, tags, retrievedAt));
    if (draft.success) records.set(draft.data.sourceUrl, draft.data);
  }
  const urls = [...records.keys()];
  const existing = new Map<string, string>();
  if (urls.length) {
    const table = input.kind === 'shop' ? sql`shop_directory_entries` : sql`local_directory_listings`;
    const id = input.kind === 'shop' ? sql`source_id` : sql`id`;
    const rows = await run<{ id: string; sourceUrl: string }>(sql`
      SELECT DISTINCT ON (source_url) ${id} AS id, source_url AS "sourceUrl" FROM ${table}
      WHERE source_url IN (${sql.join(urls.map(url => sql`${url}`), sql`, `)}) ORDER BY source_url, ${id}`);
    for (const row of rows) existing.set(row.sourceUrl, row.id);
  }
  return {
    source: 'OpenStreetMap' as const, license, attribution: `© ${sourceName}`,
    limited, skipped: Math.min(elements.length, limit) - records.size,
    candidates: [...records.values()].map(record => ({ record, existingId: existing.get(record.sourceUrl) })),
  };
}
