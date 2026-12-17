import { mediaMetrics } from './mediaMetrics.js';
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { Query } from './coverage.js';
import { googlePhotosEnabled, livePhotos, liveReviews, lookupPlace, matchesCandidate } from './googlePlaces.js';
import { ApiError } from '../lib/httpError.js';

export const photoSettings = z
  .object({
    automatic: z.boolean(),
    refreshHours: z.number().int().min(0).max(8760),
    retryHours: z.number().int().min(1).max(720),
  })
  .strict();
type Settings = z.infer<typeof photoSettings>;

export async function settings(run: Query, edit?: { data: Settings; actor: string }) {
  const fields = sql`automatic, refresh_hours AS "refreshHours", retry_hours AS "retryHours"`;
  const [row] = await run<Settings>(
    edit
      ? sql`UPDATE discovery_photo_settings SET automatic=${edit.data.automatic},
       refresh_hours=${edit.data.refreshHours},retry_hours=${edit.data.retryHours},
       changed_at=now(),changed_by=${edit.actor} WHERE singleton RETURNING ${fields}`
      : sql`SELECT ${fields} FROM discovery_photo_settings WHERE singleton`
  );
  return { ...row, enabled: googlePhotosEnabled() };
}

type Candidate = {
  name: string;
  address: string;
  pincode: string | null;
  phone: string | null;
  latitude: number | null;
  longitude: number | null;
  input_hash: string | null;
  place_id: string | null;
  checked_at: string | null;
  retry_from: string | null;
};
const empty = { place: null, photos: [] };
const within = (date: string | null, hours: number) =>
  !!date && hours > 0 && Date.now() - Date.parse(date) < hours * 3600000;

type PublicPlace = Pick<Candidate, 'name' | 'address' | 'pincode'>;
async function resolve(
  run: Query,
  id: string,
  mode: 'auto' | 'gallery' | 'refresh',
  provider?: PublicPlace
) {
  const config = await settings(run);
  if (!config.enabled || (mode === 'auto' && !config.automatic)) {
    mediaMetrics.event('disabled');
    return { enabled: false, ...empty };
  }
  const table = provider ? sql`marketplace_place_lookup` : sql`discovery_place_lookup`;
  const column = provider ? sql`provider_id` : sql`candidate_id`;
  const [row] = await run<Candidate>(
    provider
      ? sql`SELECT ${provider.name}::text AS name,
    ${provider.address}::text AS address,${provider.pincode}::text AS pincode,NULL::text AS phone,
    NULL::float8 AS latitude,NULL::float8 AS longitude,
    l.input_hash,l.place_id,l.checked_at,l.retry_from FROM providers p
    LEFT JOIN marketplace_place_lookup l ON l.provider_id=p.id WHERE p.id=${id}`
      : sql`SELECT p.name,p.address,p.pincode,p.phone,p.latitude,p.longitude,
    l.input_hash,l.place_id,l.checked_at,l.retry_from FROM provider_candidates p
    LEFT JOIN discovery_place_lookup l ON l.candidate_id=p.id WHERE p.id=${id}`
  );
  if (!row) throw new ApiError(404, 'not_found', 'Provider not found.');
  const hash = createHash('sha256')
    .update(JSON.stringify(['geo-match-v3', row.name, row.address, row.pincode, row.phone,
      row.latitude, row.longitude]))
    .digest('hex');
  const reuse = mode !== 'refresh' && row.input_hash === hash;
  if (mode === 'auto' && reuse && within(row.retry_from, config.retryHours)) {
    mediaMetrics.event('deferred');
    return { enabled: true, ...empty, deferred: true };
  }
  let placeId = reuse && within(row.checked_at, config.refreshHours) ? row.place_id : null;
  if (placeId) mediaMetrics.event('idReused');
  let checked = placeId ? row.checked_at : null;
  async function record(retry: boolean) {
    await run(sql`INSERT INTO ${table}(${column},input_hash,place_id,checked_at,retry_from)
      VALUES (${id},${hash},${placeId},${checked},${retry ? new Date().toISOString() : null})
      ON CONFLICT(${column}) DO UPDATE SET input_hash=excluded.input_hash,place_id=excluded.place_id,
      checked_at=excluded.checked_at,retry_from=excluded.retry_from`);
  }
  try {
    const gallery = mode === 'gallery';
    let place = await lookupPlace(row.name, row.address, placeId, gallery, row);
    if (placeId && (!place || !matchesCandidate(row, place))) {
      placeId = null;
      place = await lookupPlace(row.name, row.address, null, gallery, row);
    }
    if (!place || !matchesCandidate(row, place)) {
      placeId = null;
      mediaMetrics.event('unmatched');
      await record(true);
      return { enabled: true, ...empty };
    }
    if (!placeId) checked = new Date().toISOString();
    placeId = place.id ?? null;
    const result = await livePhotos(place, gallery);
    if (
      !reuse ||
      row.retry_from ||
      row.checked_at !== checked ||
      row.place_id !== placeId ||
      !result.photos.length
    )
      await record(!result.photos.length);
    mediaMetrics.event(result.photos.length ? 'matched' : 'noPhoto');
    return { enabled: true, ...result };
  } catch (error) {
    if (error instanceof ApiError && error.status === 429) throw error;
    await record(true);
    throw new ApiError(
      503,
      'google_unavailable',
      'Google place photos are temporarily unavailable.'
    );
  }
}

// Share concurrent work only. Drop the promise as soon as the live request finishes.
const pending = new Map<string, ReturnType<typeof resolve>>();
export function candidatePhotos(
  run: Query,
  id: string,
  mode: 'auto' | 'gallery' | 'refresh',
  provider?: PublicPlace
) {
  const key = (provider ? 'public:' : 'review:') + id + ':' + mode;
  const current = pending.get(key);
  if (current) {
    mediaMetrics.event('joined');
    return current;
  }
  const request = resolve(run, id, mode, provider).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}

export async function candidateReviews(run: Query, id: string, provider?: PublicPlace) {
  if (!googlePhotosEnabled()) return { enabled: false, rating: null, userRatingCount: 0, googleMapsUri: null, reviews: [] };
  const config = await settings(run);
  const table = provider ? sql`marketplace_place_lookup` : sql`discovery_place_lookup`;
  const column = provider ? sql`provider_id` : sql`candidate_id`;
  const read = () => run<{ place_id: string | null; checked_at: string | null }>(
    sql`SELECT place_id,checked_at FROM ${table} WHERE ${column}=${id}`
  );
  let [row] = await read();
  // Reuse the verified Place ID while current; resolve a missing or stale ID
  // only for this detail request. Ratings and review content are never saved.
  if (!row?.place_id || !within(row.checked_at, config.refreshHours)) {
    await candidatePhotos(run, id, 'auto', provider);
    [row] = await read();
  }
  if (!row?.place_id) return { enabled: true, rating: null, userRatingCount: 0, googleMapsUri: null, reviews: [] };
  return { enabled: true, ...await liveReviews(row.place_id) };
}
