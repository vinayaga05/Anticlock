import { isIP } from 'node:net';
import { ApiError } from '../lib/httpError.js';

export type DoctorSourceFilters = {
  city: string;
  area?: string;
  state?: string;
  specialty?: string;
  latitude?: number;
  longitude?: number;
  radiusM?: number;
};

type DoctorSource = {
  id: 'openstreetmap' | 'licensed-feed';
  label: string;
  sourceType: 3 | 4;
  enabled: boolean;
};

const osmPermission = '© OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright)';
const maxResponseBytes = 8 * 1024 * 1024;
const maxRecords = 2000;

// Only an operator can configure network destinations. Admin inputs are data
// filters, and no redirect can change the configured destination.
function configuredUrl(value: string | undefined) {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    const host = url.hostname;
    if (
      url.protocol !== 'https:' || url.username || url.password || url.hash ||
      !host.includes('.') || host.endsWith('.') || isIP(host.replace(/^\[|\]$/g, '')) ||
      /\.(?:localhost|local|internal|test|invalid|onion)$/.test(host) ||
      /(?:^|\.)(?:google\.com|googleapis\.com|googleusercontent\.com|maps\.app\.goo\.gl|goo\.gl)$/.test(host)
    ) return null;
    return url;
  } catch {
    return null;
  }
}

function configuredSources() {
  const overpassUrl = configuredUrl(process.env.DOCTOR_INGESTION_OVERPASS_URL);
  const feedUrl = configuredUrl(process.env.DOCTOR_INGESTION_FEED_URL);
  const feedPermission = process.env.DOCTOR_INGESTION_FEED_PERMISSION?.trim().slice(0, 300);
  return { overpassUrl, feedUrl, feedPermission };
}

export function doctorSources(): DoctorSource[] {
  const { overpassUrl, feedUrl, feedPermission } = configuredSources();
  return [
    { id: 'openstreetmap', label: 'OpenStreetMap', sourceType: 3, enabled: Boolean(overpassUrl) },
    {
      id: 'licensed-feed',
      label: process.env.DOCTOR_INGESTION_FEED_LABEL?.trim().slice(0, 80) || 'Licensed doctor feed',
      sourceType: 4,
      enabled: Boolean(feedUrl && feedPermission),
    },
  ];
}

const asObject = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

const field = (obj: Record<string, unknown>, key: string) =>
  typeof obj[key] === 'string' ? obj[key].trim() || undefined : undefined;

function tooManyRecords() {
  return new ApiError(422, 'doctor_source_limit', 'This source returned too many records for one run. Narrow the area or split the feed.');
}

async function fetchJson(fetcher: typeof fetch, url: URL, init: RequestInit) {
  let response: Response;
  try {
    response = await fetcher(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    throw new ApiError(503, 'doctor_source_unavailable', 'The doctor source did not respond. Try again later.');
  }
  if (!response.ok || !response.body) {
    throw new ApiError(
      503,
      'doctor_source_unavailable',
      'The doctor source is temporarily unavailable. Try again later.'
    );
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let bytes = 0;
  const chunks: string[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > maxResponseBytes) {
        await reader.cancel();
        throw tooManyRecords();
      }
      chunks.push(decoder.decode(value, { stream: true }));
    }
    chunks.push(decoder.decode());
    return JSON.parse(chunks.join('')) as unknown;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError(503, 'doctor_source_invalid', 'The doctor source returned an unreadable response.');
  } finally {
    reader.releaseLock();
  }
}

const normalize = (value: string) => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
const puducherryAliases = new Set(['puducherry', 'pondicherry', 'pondy']);
const locationKey = (value: string) => {
  const key = normalize(value);
  return puducherryAliases.has(key) ? 'puducherry' : key;
};

function matchFeedLocation(value: unknown, filters: DoctorSourceFilters) {
  const record = asObject(value);
  const locations = ['city', 'state', 'area'] as const;
  // Keep malformed inputs so ingestion can count and report them. A valid
  // record must prove any location restrictions the operator explicitly sets.
  if (!field(record, 'fullName')) return true;
  return locations.every((key) => {
    if (!filters[key]) return true;
    const location = field(record, key);
    return location && locationKey(location) === locationKey(filters[key]!);
  });
}

function osmBounds(filters: DoctorSourceFilters) {
  const { latitude, longitude, radiusM = 5000 } = filters;
  if (latitude == null && longitude == null && !filters.area && locationKey(filters.city) === 'puducherry' &&
      (!filters.state || locationKey(filters.state) === 'puducherry')) {
    return '11.865,79.751,11.966,79.850';
  }
  if (
    latitude == null || longitude == null || !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
    Math.abs(latitude) > 85 || Math.abs(longitude) > 180 ||
    !Number.isFinite(radiusM) || radiusM < 100 || radiusM > 20000
  ) {
    throw new ApiError(422, 'doctor_source_area', 'Provide a map center and a radius of 100 to 20,000 m for this OpenStreetMap search.');
  }
  return `around:${Math.round(radiusM)},${latitude.toFixed(6)},${longitude.toFixed(6)}`;
}

function doctorFromOsm(value: unknown) {
  const element = asObject(value);
  const tags = asObject(element.tags);
  const type = typeof element.type === 'string' ? element.type : '';
  const { id } = element;
  if (!['node', 'way', 'relation'].includes(type) || !Number.isSafeInteger(id) || Number(id) <= 0) return null;

  const fullName = field(tags, 'name');
  const profession = field(tags, 'health_person:type') ?? '';
  const isIdentifiedPerson = /^(doctor|physician)$/i.test(profession);
  // OSM's doctors tag normally refers to an office. Only capture a named
  // practitioner when the record gives a personal title or profession.
  if (!fullName || (
    !isIdentifiedPerson && (
      !/^(?:dr\.?|doctor|docteur)\s+\p{L}/iu.test(fullName) ||
      /\b(?:clinics?|hospital|centre|center|healthcare|pharmacy|laboratory|association|college)\b/i.test(fullName)
    )
  )) return null;

  const streetAddress = [field(tags, 'addr:housenumber'), field(tags, 'addr:street') ?? field(tags, 'addr:place')]
    .filter(Boolean).join(' ');
  const address = field(tags, 'addr:full') ?? (streetAddress || undefined);
  const center = asObject(element.center);
  const latitude = element.lat ?? center.lat;
  const longitude = element.lon ?? center.lon;
  const specialty = field(tags, 'healthcare:speciality')?.split(';').map((value) => value.trim()).filter(Boolean);
  const sourceRef = `${type}/${id}`;
  return {
    sourceRef,
    fullName,
    specialty: specialty?.[0],
    subSpecialty: specialty?.[1],
    address,
    city: field(tags, 'addr:city'),
    area: field(tags, 'addr:suburb'),
    state: field(tags, 'addr:state'),
    postalCode: field(tags, 'addr:postcode'),
    ...(typeof latitude === 'number' && typeof longitude === 'number' ? { latitude, longitude } : {}),
    sourceUrl: 'https://www.openstreetmap.org/' + sourceRef,
  };
}

export async function fetchDoctorSource(
  sourceId: string,
  filters: DoctorSourceFilters,
  fetcher = fetch
) {
  const source = doctorSources().find((entry) => entry.id === sourceId);
  if (!source?.enabled) {
    throw new ApiError(422, 'doctor_source_disabled', 'This doctor source has not been configured.');
  }
  const { overpassUrl, feedUrl, feedPermission } = configuredSources();
  const headers = { Accept: 'application/json', 'User-Agent': 'Anticlock Provider Discovery (https://anticlock.online)' };
  if (source.id === 'licensed-feed' && feedUrl && feedPermission) {
    // Feed format: an array of normalized field objects, or { records: [...] }.
    // The configured data owner and licence apply to every record in this feed.
    const payload = await fetchJson(fetcher, feedUrl, { headers });
    const rows = Array.isArray(payload) ? payload : asObject(payload).records;
    if (!Array.isArray(rows)) throw new ApiError(503, 'doctor_source_invalid', 'The licensed feed must return a records array.');
    const records = rows.filter((row) => matchFeedLocation(row, filters));
    if (records.length > maxRecords) throw tooManyRecords();
    return { source: { ...source, permissionRef: feedPermission }, records: records as unknown[] };
  }
  if (source.id === 'openstreetmap' && overpassUrl) {
    const scope = osmBounds(filters);
    const data = `[out:json][timeout:20];(
      nwr["amenity"~"^(doctors|dentist)$"]["name"](${scope});
      nwr["healthcare"~"^(doctor|dentist)$"]["name"](${scope});
      nwr["health_person:type"~"^(doctor|physician)$"]["name"](${scope});
    );out center ${maxRecords + 1};`;
    const payload = asObject(await fetchJson(fetcher, overpassUrl, {
      method: 'POST',
      headers,
      body: new URLSearchParams({ data }),
    }));
    const { elements, remark } = payload;
    if (remark || !Array.isArray(elements)) {
      throw new ApiError(503, 'doctor_source_invalid', 'OpenStreetMap could not complete the search.');
    }
    if (elements.length > maxRecords) throw tooManyRecords();
    const records = elements
      .map(doctorFromOsm)
      .filter((record) => record !== null);
    return { source: { ...source, permissionRef: osmPermission }, records };
  }
  throw new ApiError(422, 'doctor_source_disabled', 'This doctor source has not been configured.');
}
