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

const placesUrl = 'https://places.googleapis.com/v1/places';
const endpoint = placesUrl + ':searchText';

export type GooglePhoto = {
  name: string;
  authorAttributions: { displayName?: string; uri?: string; photoUri?: string }[];
  googleMapsUri: string | null;
};

type GooglePlace = {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  businessStatus?: string;
  googleMapsUri?: string;
  websiteUri?: string;
  nationalPhoneNumber?: string;
  rating?: number;
  userRatingCount?: number;
  regularOpeningHours?: { weekdayDescriptions?: string[] };
  photos?: GooglePhoto[];
};

function key() {
  return process.env.GOOGLE_PLACES_API_KEY?.trim() || null;
}

export function googlePhotosEnabled() {
  return process.env.GOOGLE_PLACES_DIRECTORY_PERMITTED === 'true' && Boolean(key());
}

type ServicePlace = GooglePlace & {
  addressComponents?: { longText?: string; shortText?: string; types?: string[] }[];
  attributions?: { provider?: string; providerUri?: string }[];
};

// One category search, with the same quota backoff as other Places calls.
export async function searchServicePlaces(textQuery: string): Promise<ServicePlace[]> {
  if (!googlePhotosEnabled()) throw new ApiError(503, 'places_disabled', 'Google Maps is unavailable.');
  try {
    const response = await placesFetch('Google search', endpoint, {
      method: 'POST',
      signal: AbortSignal.timeout(8000),
      headers: {
        'Cache-Control': 'no-store',
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': key()!,
        'X-Goog-FieldMask': [
          'id', 'displayName', 'formattedAddress', 'addressComponents', 'businessStatus',
          'location', 'rating', 'userRatingCount', 'attributions', 'photos',
        ].map(f => 'places.' + f).join(','),
      },
      body: JSON.stringify({ textQuery, languageCode: 'en', regionCode: 'IN', pageSize: 10 }),
    });
    if (!response.ok) throw new Error('Places query failed');
    const data = await response.json() as { places?: ServicePlace[] };
    return data.places ?? [];
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError(503, 'places_unavailable', 'Google Maps is temporarily unavailable.');
  }
}

// Fetch current photo metadata only when a result is shown. The transient
// photo names from Text Search never leave the server or get saved for reuse.
export async function servicePlacePhoto(id: string) {
  if (!googlePhotosEnabled()) return null;
  const response = await placesFetch('Google details', placesUrl + '/' + encodeURIComponent(id), {
    signal: AbortSignal.timeout(6000),
    headers: {
      'Cache-Control': 'no-store',
      'X-Goog-Api-Key': key()!,
      'X-Goog-FieldMask': 'id,photos',
    },
  });
  if (!response.ok) return null;
  const place = await response.json() as GooglePlace;
  if (place.id !== id || !place.photos?.length) return null;
  const { photos } = await livePhotos(place, false);
  return photos[0] ?? null;
}

const normalized = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
export type PlaceCandidate = {
  name: string; address: string; pincode: string | null; phone: string | null;
  latitude?: number | null; longitude?: number | null;
  shop?: boolean; practice?: boolean; city?: string | null; district?: string | null;
};
export function matchesCandidate(
  row: PlaceCandidate,
  place: GooglePlace
) {
  const address = place.formattedAddress ?? '';
  const name = normalized(row.name);
  const remoteName = normalized(place.displayName?.text ?? '');
  if (!place.id || !name) return false;
  const pin = row.pincode || row.address.match(/\b[1-9]\d{5}\b/)?.[0];
  const remotePin = address.match(/\b[1-9]\d{5}\b/)?.[0];
  if (pin && remotePin && pin !== remotePin) return false;
  let nearby = false;
  if (row.latitude != null && row.longitude != null &&
      place.location?.latitude != null && place.location.longitude != null) {
    const lat1 = row.latitude * Math.PI / 180;
    const lat2 = place.location.latitude * Math.PI / 180;
    const dLat = lat2 - lat1;
    const dLng = (place.location.longitude - row.longitude) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
    nearby = 12742000 * Math.asin(Math.sqrt(Math.min(1, a))) <= 150;
  }
  // A hospital or a similarly named practitioner cannot stand in for a practice.
  if (row.practice) return nearby && name === remoteName;
  // Google often appends specialties or facilities to the saved business name.
  // A longer name is accepted only when its place pin confirms the same location.
  const localitySuffix = row.shop && [row.city, row.district].some(
    (area) => area && remoteName === name + normalized(area)
  );
  if (name !== remoteName && !localitySuffix && !(name.length >= 14 && remoteName.startsWith(name) && nearby))
    return false;
  // Chain shops may share a phone and district. Require the actual branch location.
  if (row.shop) return nearby;
  const digits = (value: string) => value.replace(/\D/g, '').slice(-10);
  if (row.phone && place.nationalPhoneNumber && digits(row.phone).length === 10 &&
      digits(row.phone) === digits(place.nationalPhoneNumber)) return true;
  if (nearby) return true;
  if (row.phone && place.nationalPhoneNumber && digits(row.phone).length === 10) return false;
  const local = normalized(row.address);
  const remote = normalized(address);
  return (
    Math.min(local.length, remote.length) >= 10 &&
    (remote.includes(local) || local.includes(remote))
  );
}

export type PlaceFields = {
  photo: boolean;
  rating: boolean;
  userRatingCount: boolean;
};

function placeLookupFields(
  gallery: boolean,
  candidate?: PlaceCandidate,
  requested?: PlaceFields
) {
  return [
    'id',
    'displayName',
    'formattedAddress',
    'location',
    ...(candidate?.shop ? [] : ['nationalPhoneNumber']),
    ...(candidate?.shop && requested?.rating !== false ? ['rating'] : []),
    ...(candidate?.shop && requested?.userRatingCount !== false ? ['userRatingCount'] : []),
    ...(!requested || requested.photo || requested.rating || requested.userRatingCount ? ['googleMapsUri'] : []),
    ...(requested?.photo !== false ? ['photos'] : []),
    ...(gallery ? ['websiteUri', 'regularOpeningHours'] : []),
  ];
}

async function placeLookupRequest(id: string | null, fields: string[], body?: object) {
  const response = await placesFetch(
    id ? 'Google details' : 'Google search',
    id ? placesUrl + '/' + encodeURIComponent(id) : endpoint,
    {
      method: id ? 'GET' : 'POST',
      signal: AbortSignal.timeout(8000),
      headers: {
        'Cache-Control': 'no-store',
        'Content-Type': 'application/json',
        'X-Goog-Api-Key': key()!,
        'X-Goog-FieldMask': fields.map((f) => (id ? f : 'places.' + f)).join(','),
      },
      body: id ? undefined : JSON.stringify(body),
    }
  );
  if (id && response.status === 404) return null;
  if (!response.ok)
    throw new ApiError(
      503,
      'google_places_unavailable',
      'Google photo search is temporarily unavailable.'
    );
  return await response.json() as GooglePlace & { places?: GooglePlace[] };
}

export async function lookupPlace(
  name: string,
  address: string,
  id: string | null,
  gallery: boolean,
  candidate?: PlaceCandidate,
  requested?: PlaceFields
) {
  if (!googlePhotosEnabled()) return null;
  const data = await placeLookupRequest(id, placeLookupFields(gallery, candidate, requested), {
    textQuery: name + ', ' + (address.includes('mapped point only') ? 'Puducherry' : address),
    languageCode: 'en',
    maxResultCount: candidate ? 5 : 1,
    ...(candidate?.latitude != null && candidate.longitude != null ? {
      locationBias: { circle: {
        center: { latitude: candidate.latitude, longitude: candidate.longitude },
        radius: 1000,
      } },
    } : {}),
  });
  if (!data) return null;
  if (candidate?.shop) {
    if (id && data.id !== id) return null;
    const matches = (id ? [data] : data.places ?? []).filter((place) =>
      matchesCandidate(candidate, place)
    );
    return matches.length === 1 ? matches[0] : null;
  }
  return id ? data : candidate
    ? data.places?.find((place) => matchesCandidate(candidate, place)) ?? null
    : data.places?.[0] ?? null;
}

type AddressCandidate = PlaceCandidate & { sourceAddress?: string | null };

function streetName(address: string) {
  for (const segment of address.split(',')) {
    const match = segment.trim().match(/^(.*?)[ .]+(?:street|st|road|rd|lane|ln|avenue|ave|salai|theru)\b/i);
    if (!match) continue;
    const name = normalized(match[1]!.replace(/^(?:no[. ]+)?\d+[a-z]?[ .\/-]+/i, ''));
    if (name.length >= 4) return name;
  }
  return '';
}

function alternateName(name: string, practice: boolean) {
  const value = name.normalize('NFKC').trim().replace(/&/g, ' and ');
  return (practice ? value.replace(/^dr(?:\s+|\.\s*)/i, '') : value)
    .toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '');
}

function matchesAddressCandidate(row: AddressCandidate, place: GooglePlace) {
  if (place.businessStatus === 'CLOSED_PERMANENTLY') return false;
  const localStreet = streetName(row.sourceAddress ?? '');
  const googleStreet = streetName(place.formattedAddress ?? '');
  const sameStreet = !!(localStreet && googleStreet &&
    (localStreet.includes(googleStreet) || googleStreet.includes(localStreet)));
  if (localStreet && googleStreet && !sameStreet) return false;
  const localName = alternateName(row.name, !!row.practice);
  const googleName = alternateName(place.displayName?.text ?? '', !!row.practice);
  if (!localName || !googleName) return false;
  const localitySuffix = !row.practice && [row.city, row.district].some(
    area => area && googleName === localName + alternateName(area, false)
  );
  const extendedName = !row.practice && sameStreet &&
    localName.length >= 14 && googleName.startsWith(localName);
  if (localName !== googleName && !localitySuffix && !extendedName) return false;
  return matchesCandidate(
    { ...row, shop: true },
    { ...place, displayName: { text: row.name } }
  );
}

// The first pass searches the full address with a broad bias. A second pass
// can recover results obscured by district/state text or long OSM addresses.
// Verify the branch locally because Google may return results outside the bias.
export async function lookupPlaceNearAddress(
  row: AddressCandidate,
  requested?: PlaceFields,
  id: string | null = null
) {
  if (!googlePhotosEnabled() || row.latitude == null || row.longitude == null ||
      !Number.isFinite(row.latitude) || !Number.isFinite(row.longitude)) return null;
  const name = row.name.trim();
  if (!normalized(name)) return null;
  const addressParts = (row.sourceAddress ?? '')
    .split(',')
    .map(part => part.trim())
    .filter(part => part && !/mapped point only|^india$|^tamil nadu$/i.test(part) &&
      normalized(part) !== normalized(name));
  const streetIndex = addressParts.findIndex(part => !!streetName(part));
  const addressHint = streetIndex < 0
    ? addressParts.slice(0, 2)
    : addressParts.slice(Math.max(0, streetIndex - 1), streetIndex + 1);
  const candidate = { ...row, shop: true };
  const data = await placeLookupRequest(id, [
    ...placeLookupFields(false, candidate, requested), 'businessStatus',
  ], {
    textQuery: [name, ...addressHint].join(', '),
    languageCode: 'en',
    regionCode: 'IN',
    pageSize: 20,
    locationBias: { circle: {
      center: { latitude: row.latitude, longitude: row.longitude },
      radius: 250,
    } },
  });
  if (id) return data?.id === id && matchesAddressCandidate(candidate, data) ? data : null;
  const matches = new Map((data?.places ?? [])
    .filter(place => matchesAddressCandidate(candidate, place))
    .map(place => [place.id, place]));
  return matches.size === 1 ? matches.values().next().value ?? null : null;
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
export async function livePhotos(place: GooglePlace, gallery: boolean, requireResponse = false) {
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
    if (!response.ok) {
      if (requireResponse && response.status !== 400 && response.status !== 404)
        throw new ApiError(503, 'google_photo_unavailable', 'Google photo lookup failed.');
      return null;
    }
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
          if (requireResponse || (err instanceof ApiError && err.status === 429)) throw err;
          return null;
        })
      )
    );
    for (const result of results) if (result) photos.push(result);
    if (!gallery && photos.length) break;
  }
  return { place: describePlace(place), photos };
}

// This separate full-review response is live only. Review bodies are never cached.
export async function liveReviews(id: string) {
  if (!googlePhotosEnabled()) throw new Error('Disabled');
  const response = await placesFetch(
    'Google details',
    'https://places.googleapis.com/v1/places/' + encodeURIComponent(id),
    {
      signal: AbortSignal.timeout(8000),
      headers: {
        'Cache-Control': 'no-store',
        'X-Goog-Api-Key': key()!,
        'X-Goog-FieldMask': 'id,googleMapsUri,rating,userRatingCount,reviews',
      },
    }
  );
  if (!response.ok) throw new ApiError(503, 'google_reviews_unavailable', 'Google reviews are temporarily unavailable.');
  const place = await response.json() as {
    id?: string;
    googleMapsUri?: string;
    rating?: number;
    userRatingCount?: number;
    reviews?: Array<{
      rating?: number;
      text?: { text?: string };
      relativePublishTimeDescription?: string;
      googleMapsUri?: string;
      authorAttribution?: { displayName?: string; uri?: string; photoUri?: string };
    }>;
  };
  if (place.id !== id) throw new ApiError(503, 'google_reviews_unavailable', 'Google reviews are temporarily unavailable.');
  return {
    rating: place.rating ?? null,
    userRatingCount: place.userRatingCount ?? 0,
    googleMapsUri: place.googleMapsUri ?? null,
    reviews: (place.reviews ?? []).filter((review) =>
      review.googleMapsUri?.startsWith('https://')
    ).slice(0, 5).map((review) => ({
      rating: review.rating ?? null,
      text: review.text?.text ?? '',
      published: review.relativePublishTimeDescription ?? null,
      googleMapsUri: review.googleMapsUri ?? null,
      author: {
        name: review.authorAttribution?.displayName ?? 'Google Maps contributor',
        uri: review.authorAttribution?.uri ?? null,
        photoUri: review.authorAttribution?.photoUri ?? null,
      },
    })),
  };
}
