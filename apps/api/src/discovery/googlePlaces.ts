import { mediaMetrics } from './mediaMetrics.js';
import { ApiError } from '../lib/httpError.js';

// Bound simultaneous outbound requests across admin galleries and mobile clients.
// Pause briefly on upstream quota errors instead of retrying each photo.
let busy = 0;
let resumeAt = 0;
async function placesFetch(
  operation: 'Google search' | 'Google details' | 'Google photo',
  url: string,
  init: RequestInit
) {
  if (Date.now() < resumeAt || busy >= 12) {
    mediaMetrics.event('throttled');
    throw new ApiError(429, 'places_busy', 'Place photos are temporarily busy.');
  }
  const start = performance.now();
  let status = 503;
  busy++;
  try {
    const response = await fetch(url, init);
    status = response.status;
    if (status === 429) {
      const seconds = Number(response.headers.get('retry-after')) || 60;
      resumeAt = Date.now() + Math.max(1, Math.min(3600, seconds)) * 1000;
      throw new ApiError(429, 'places_busy', 'Place photos are temporarily busy.');
    }
    return response;
  } finally {
    busy--;
    mediaMetrics.record(operation, status, Math.round(performance.now() - start));
  }
}

const endpoint = 'https://places.googleapis.com/v1/places:searchText';

export type GooglePhoto = {
  name: string;
  authorAttributions: { displayName?: string; uri?: string; photoUri?: string }[];
  googleMapsUri: string | null;
};

type GooglePlace = {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  googleMapsUri?: string;
  websiteUri?: string;
  nationalPhoneNumber?: string;
  regularOpeningHours?: { weekdayDescriptions?: string[] };
  photos?: GooglePhoto[];
};

function key() {
  return process.env.GOOGLE_PLACES_API_KEY?.trim() || null;
}

export function googlePhotosEnabled() {
  return process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED === 'true' && Boolean(key());
}

const normalized = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
export function matchesCandidate(
  row: { name: string; address: string; pincode: string | null; phone: string | null },
  place: GooglePlace
) {
  const address = place.formattedAddress ?? '';
  const name = normalized(row.name);
  if (!place.id || !name || name !== normalized(place.displayName?.text ?? '')) return false;
  const pin = row.pincode || row.address.match(/\b[1-9]\d{5}\b/)?.[0];
  const remotePin = address.match(/\b[1-9]\d{5}\b/)?.[0];
  if (pin && remotePin && pin !== remotePin) return false;
  const digits = (value: string) => value.replace(/\D/g, '').slice(-10);
  if (row.phone && place.nationalPhoneNumber && digits(row.phone).length === 10)
    return digits(row.phone) === digits(place.nationalPhoneNumber);
  const local = normalized(row.address);
  const remote = normalized(address);
  return (
    Math.min(local.length, remote.length) >= 10 &&
    (remote.includes(local) || local.includes(remote))
  );
}

export async function lookupPlace(
  name: string,
  address: string,
  id: string | null,
  gallery: boolean,
  candidate?: { name: string; address: string; pincode: string | null; phone: string | null }
) {
  if (!googlePhotosEnabled()) return null;
  const fields = [
    'id',
    'displayName',
    'formattedAddress',
    'nationalPhoneNumber',
    'googleMapsUri',
    'photos',
    ...(gallery ? ['websiteUri', 'regularOpeningHours'] : []),
  ];
  const response = await placesFetch(
    id ? 'Google details' : 'Google search',
    id ? 'https://places.googleapis.com/v1/places/' + encodeURIComponent(id) : endpoint,
    {
      method: id ? 'GET' : 'POST',
      signal: AbortSignal.timeout(8000),
      headers: {
        'Cache-Control': 'no-store',
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': key()!,
        'X-Goog-FieldMask': fields.map((f) => (id ? f : 'places.' + f)).join(','),
      },
      body: id
        ? undefined
        : JSON.stringify({
            textQuery: name + ', ' + address,
            languageCode: 'en',
            maxResultCount: candidate ? 5 : 1,
          }),
    }
  );
  if (id && response.status === 404) return null;
  if (!response.ok)
    throw new ApiError(
      503,
      'google_places_unavailable',
      'Google photo search is temporarily unavailable.'
    );
  const data = (await response.json()) as GooglePlace & { places?: GooglePlace[] };
  return id ? data : candidate
    ? data.places?.find((place) => matchesCandidate(candidate, place)) ?? null
    : data.places?.[0] ?? null;
}
function describePlace(place: GooglePlace) {
  return {
    name: place.displayName?.text ?? '',
    address: place.formattedAddress ?? '',
    googleMapsUri: place.googleMapsUri ?? null,
    websiteUri: place.websiteUri ?? null,
    phone: place.nationalPhoneNumber ?? null,
    openingHours: place.regularOpeningHours?.weekdayDescriptions ?? [],
  };
}

// Exchange names immediately. Only temporary display URLs and attribution reach the browser.
export async function livePhotos(place: GooglePlace, gallery: boolean) {
  const photos = [];
  if (!googlePhotosEnabled()) throw new Error('Disabled');
  const items = (place.photos ?? []).slice(0, gallery ? 6 : 2);
  async function resolve(photo: GooglePhoto) {
    if (!/^places\/[A-Za-z0-9_-]+\/photos\/[A-Za-z0-9_-]+$/.test(photo.name)) return null;
    const response = await placesFetch(
      'Google photo',
      'https://places.googleapis.com/v1/' +
        photo.name +
        '/media?skipHttpRedirect=true&maxWidthPx=' +
        (gallery ? 900 : 480),
      {
        headers: { 'Cache-Control': 'no-store', 'X-Goog-Api-Key': key()! },
        signal: AbortSignal.timeout(6000),
      }
    );
    if (!response.ok) return null;
    const { photoUri } = (await response.json()) as { photoUri?: string };
    if (!photoUri?.startsWith('https://')) return null;
    return {
      src: photoUri,
      googleMapsUri: photo.googleMapsUri || place.googleMapsUri || null,
      authorAttributions: (photo.authorAttributions ?? []).map(({ displayName, uri }) => ({
        displayName,
        uri,
      })),
    };
  }
  const batch = gallery ? 3 : 1;
  for (let i = 0; i < items.length; i += batch) {
    const results = await Promise.all(
      items.slice(i, i + batch).map((item) =>
        resolve(item).catch((err) => {
          if (err instanceof ApiError && err.status === 429) throw err;
          return null;
        })
      )
    );
    for (const result of results) if (result) photos.push(result);
    if (!gallery && photos.length) break;
  }
  return { place: describePlace(place), photos };
}
