import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { GoogleServiceMatch } from '@anticlock/contracts';
import type { Query } from '../discovery/coverage.js';
import { googlePhotosEnabled, searchServicePlaces, servicePlacePhoto } from '../discovery/googlePlaces.js';
import { ApiError } from '../lib/httpError.js';
import { directoryDistrict } from './regions.js';
import type { ServiceFilters } from './serviceDirectory.js';

// Server-owned phrases. Never forward arbitrary user text or a user's GPS location.
const searches = new Map(Object.entries({
  "rooms.lodge": "Lodges and guest houses",
  "rooms.cloud_kitchen": "Cloud kitchens",
  "rooms.food_truck": "Food trucks",
  "health.special_educator": "Special education centres",
  "health.nursing": "Home nursing services",
  "health.medical_transport": "Ambulance services",
  "fitness.aerobics_zumba": "Zumba and aerobics classes",
  "fitness.yoga": "Yoga and meditation centres",
  "fitness.sports_fitness": "Sports fitness training centres",
  "sports.traditional": "Traditional sports academies",
  "sports.indoor": "Indoor sports centres",
  "sports.kids": "Sports academies for children",
  "wellness.alternate_medicine": "Siddha and Ayurveda clinics",
  "wellness.nutrition_clinical": "Dietitians and nutritionists",
  "wellness.nutrition_sports": "Sports nutritionists",
  "wellness.psychologist": "Counselling psychologists",
  "wellness.reiki": "Reiki practitioners",
  "wellness.spiritual": "Spiritual meditation centres",
  "wellness.acupuncture": "Acupuncture and reflexology clinics",
  "tours.devotional": "Pilgrimage tour operators",
  "tours.adventure": "Adventure tour operators",
  "tours.india": "Travel agencies and tour operators",
  "tours.party": "Party organisers",
  "tours.transport": "Minibus and van rental agencies",
  "beauty.makeup": "Bridal makeup artists",
  "beauty.massage": "Spas and massage centres",
  "course.school_tuition": "School tuition centres",
  "course.design": "Professional skills training institutes",
  "course.app_dev": "Computer and IT training institutes",
  "home.cleaning": "Home cleaning services",
  "home.agriculture": "Agricultural services",
  "ecom.property": "Rental property agencies",
  "home.jobs": "Employment agencies",
  "fitness.body_wellness": "Weight management centres",
  "course.competitive_exams": "Competitive exam coaching centres",
  "course.sports_coaching": "Sports coaching academies",
  "course.online_certifications": "Online certification training centres",
  "course.career_guidance": "Career counselling and training centres",
  "sports.facility_booking": "Sports grounds and turf rentals",
  "sports.professionals": "Sports coaches",
  "tours.photography": "Event photographers and videographers",
  "tours.venues": "Exhibition and event halls",
  "tours.event_management": "Event management companies",
  "tours.entertainment": "DJ and live music services",
  "wellness.homeopathy_unani": "Homeopathy and Unani clinics",
  "wellness.naturopathy": "Naturopathy centres",
  "wellness.varma_cupping": "Varma and cupping therapy centres",
  "wellness.mental_wellness": "Stress management counselling centres",
  "services.e_sevai": "Common Service Centres for government certificates",
  "services.finance": "Gold loan providers",
  "services.banner_printing": "Flex banner printers",
  "services.signage": "Sign board and ID card printers",
  "services.solar_cctv": "Solar panel and CCTV installers"
}));
const regions = ['Puducherry', 'Karaikal', 'Mahe', 'Yanam'];
const region = (raw: string) => regions.find(r => r.toLowerCase() === directoryDistrict(raw).toLowerCase());

export const googleSearchParams = z.object({
  categoryId: z.string().refine(id => searches.has(id)),
  district: z.string().max(100).transform(region).pipe(z.string()),
}).strict();

export function serviceSearchOffer(filters: ServiceFilters) {
  if (!googlePhotosEnabled() || filters.offset || filters.q || filters.ward || filters.locality ||
      filters.source || filters.radiusKm || filters.visibility === 'withheld' || filters.location !== 'all') return;
  const parsed = googleSearchParams.safeParse({ district: filters.district, categoryId: filters.categoryId });
  return parsed.success ? parsed.data : undefined;
}

export async function googleCategories(run: Query) {
  if (!googlePhotosEnabled()) return [];
  return run<{id: string; name: string}>(sql`
    SELECT c.id, c.name FROM service_categories c JOIN service_trees t ON t.id = c.tree_id
    WHERE c.id IN (${sql.join([...searches.keys()].map(id => sql`${id}`), sql`, `)})
      AND c.status='published' AND t.status='published' ORDER BY c.name`);
}

// The search budget bounds the number of IDs eligible for visible-card lookups.
// Keep only recent Place IDs for each viewer, never photo names or URLs.
const starts: { viewer: string; at: number }[] = [];
const photoOffers = new Map<string, number>();
function checkBudget(viewer: string) {
  const now = Date.now();
  for (const [key, expiry] of photoOffers) if (expiry <= now) photoOffers.delete(key);
  while (starts.length && now - starts[0]!.at >= 60_000) starts.shift();
  if (starts.length >= 60 || starts.filter(s => s.viewer === viewer).length >= 10)
    throw new ApiError(429, 'places_busy', 'Please wait a minute before searching again.');
  starts.push({ viewer, at: now });
}

export async function googleServicePhoto(viewer: string, id: string) {
  const key = viewer + ':' + id;
  if (!googlePhotosEnabled() || (photoOffers.get(key) ?? 0) <= Date.now()) {
    throw new ApiError(404, 'unavailable', 'Photo is unavailable.');
  }
  // One exchange per visible result per search. A failed photo should not
  // break the listing or cause automatic retries against Places.
  photoOffers.delete(key);
  return servicePlacePhoto(id).catch(() => null);
}

type Place = Awaited<ReturnType<typeof searchServicePlaces>>[number];
function inRegion(place: Place, district: string) {
  const parts = place.addressComponents ?? [];
  const component = (type: string) => parts.find(c => c.types?.includes(type));
  if (component('country')?.shortText !== 'IN' ||
      region(component('administrative_area_level_1')?.longText ?? '') !== 'Puducherry') return false;
  // The territory also has three geographically separate enclaves. A state name alone
  // cannot distinguish them. Use an explicit district or locality from the result.
  for (const type of ['administrative_area_level_2', 'administrative_area_level_3', 'locality']) {
    const found = region(component(type)?.longText ?? '');
    if (found) return found === district;
  }
  return false;
}

export async function searchGoogleServices(run: Query, viewer: string, params: Record<string, string>) {
  const { categoryId, district } = googleSearchParams.parse(params);
  if (!(await googleCategories(run)).some(c => c.id === categoryId))
    throw new ApiError(404, 'unavailable', 'Google search is unavailable for this category.');
  checkBudget(viewer);
  const location = district === 'Puducherry' ? district : district + ', Puducherry';
  const places = await searchServicePlaces(searches.get(categoryId) + ' in ' + location + ', India');
  const results = new Map<string, GoogleServiceMatch>();
  for (const place of places) {
    const { latitude, longitude } = place.location ?? {};
    const name = place.displayName?.text?.trim(), address = place.formattedAddress?.trim();
    const { id, rating, userRatingCount: count } = place;
    if (!id || results.has(id) || !name || !address || place.businessStatus !== 'OPERATIONAL' ||
        latitude == null || longitude == null || !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
        Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || !inRegion(place, district)) continue;
    const link = new URL('https://www.google.com/maps/search/');
    link.searchParams.set('api', '1');
    link.searchParams.set('query', name + ', ' + address);
    link.searchParams.set('query_place_id', id);
    const hasPhoto = !!place.photos?.length;
    if (hasPhoto) photoOffers.set(viewer + ':' + id, Date.now() + 10 * 60_000);
    results.set(id, {
      hasPhoto,
      placeId: id, name, address, latitude, longitude, googleMapsUri: link.href,
      rating: rating != null && rating >= 1 && rating <= 5 ? rating : null,
      userRatingCount: count != null && Number.isSafeInteger(count) && count >= 0 ? count : null,
      attributions: (place.attributions ?? []).flatMap(({ provider, providerUri }) =>
        provider ? [{ provider, uri: providerUri?.startsWith('https://') ? providerUri : null }] : []),
    });
  }
  return { data: [...results.values()] };
}
