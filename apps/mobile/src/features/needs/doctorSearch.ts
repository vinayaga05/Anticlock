import type { DirectoryListing } from '@/shared/api/localDirectory';
import type { MarketplaceProvider } from '@/shared/data/services/serviceTypes';
import type { SearchFilters } from '@/features/assistant/search/searchState';
import { businessDistanceKm } from '@/features/business-profile/businessProfileModel';
import geography from './doctorGeography.json';

export type Point = { latitude: number; longitude: number };
type Area = {
  lat: number;
  lng: number;
  pin?: string;
  ward?: string;
  code?: string;
  boundary?: number;
  lgd?: number;
};
const points: Record<string, Area> = geography.points;
const districtAliases: Record<string, string> = {
  kancheepuram: 'Kanchipuram',
  kanyakumari: 'Kanniyakumari',
  'the nilgiris': 'Nilgiris',
  pondicherry: 'Puducherry',
  pondichery: 'Puducherry',
  pondy: 'Puducherry',
  mahé: 'Mahe',
  pudukottai: 'Pudukkottai',
  thiruvallur: 'Tiruvallur',
  thiruvarur: 'Tiruvarur',
  tirupattur: 'Tirupathur',
  trichy: 'Tiruchirappalli',
  villupuram: 'Viluppuram',
  tuticorin: 'Thoothukudi',
};
const puducherryRegions = ['Puducherry', 'Karaikal', 'Mahe', 'Yanam'];
export const districts = [
  ...puducherryRegions,
  'Ariyalur',
  'Chengalpattu',
  'Chennai',
  'Coimbatore',
  'Cuddalore',
  'Dharmapuri',
  'Dindigul',
  'Erode',
  'Kallakurichi',
  'Kanchipuram',
  'Kanniyakumari',
  'Karur',
  'Krishnagiri',
  'Madurai',
  'Mayiladuthurai',
  'Nagapattinam',
  'Namakkal',
  'Nilgiris',
  'Perambalur',
  'Pudukkottai',
  'Ramanathapuram',
  'Ranipet',
  'Salem',
  'Sivaganga',
  'Tenkasi',
  'Thanjavur',
  'Theni',
  'Thoothukudi',
  'Tiruchirappalli',
  'Tirunelveli',
  'Tirupathur',
  'Tiruppur',
  'Tiruvallur',
  'Tiruvannamalai',
  'Tiruvarur',
  'Vellore',
  'Viluppuram',
  'Virudhunagar',
].sort();

export function districtMatches(name: string, input: string) {
  const term = input.trim().toLowerCase();
  return (
    name.toLowerCase().includes(term) ||
    Object.keys(districtAliases).some(
      alias => districtAliases[alias] === name && alias.includes(term),
    )
  );
}

export function currentDistrict(
  place?: { state?: string; district?: string; city?: string } | null,
) {
  if (!place?.state) return;
  const district = districtName(place.district);
  if (districtName(place.state) === 'Puducherry') {
    // Mahe and Yanam can be returned under the larger Puducherry district.
    const city = districtName(place.city);
    if (
      city &&
      puducherryRegions.includes(city) &&
      (!district || district === 'Puducherry')
    )
      return city;
    return district && puducherryRegions.includes(district)
      ? district
      : undefined;
  }
  if (
    place.state === 'Tamil Nadu' &&
    district &&
    !puducherryRegions.includes(district)
  )
    return district;
}

export function districtName(text?: string) {
  const key = text
    ?.trim()
    .toLowerCase()
    .replace(/\s+district$/, '');
  if (!key) return undefined;
  return Object.hasOwn(districtAliases, key)
    ? districtAliases[key]
    : districts.find(name => name.toLowerCase() === key);
}

export function doctorQuery(query: string) {
  return query
    .trim()
    .replace(/^(?:dr\.?|doctor)\s+/i, '')
    .trim()
    .slice(0, 150);
}

type GeographyRow = Pick<
  DirectoryListing,
  'latitude' | 'longitude' | 'ward' | 'wardCode'
> & { sourceUrl?: string | null };
function geographyFor(row: GeographyRow) {
  if (!row.sourceUrl?.startsWith('https://www.openstreetmap.org/')) return;
  const key = row.sourceUrl.slice('https://www.openstreetmap.org/'.length);
  const point = points[key];
  if (point && point.lat === row.latitude && point.lng === row.longitude)
    return point;
}

export function mappedWard(row: GeographyRow) {
  if (row.ward || row.wardCode) return;
  const point = geographyFor(row);
  if (point?.ward && point.code && point.boundary != null && point.lgd != null)
    return {
      ward: point.ward,
      wardCode: point.code,
      boundary: point.boundary,
      lgd: point.lgd,
    };
}

export function withDoctorWard(row: DirectoryListing): DirectoryListing {
  const point = mappedWard(row);
  if (!point) return row;
  return {
    ...row,
    ward: point.ward,
    wardCode: point.wardCode,
    sourceLinks: [
      ...new Set([
        ...(row.sourceLinks ?? []),
        geography.sources[point.boundary],
        geography.sources[point.lgd],
      ]),
    ],
  };
}

export type DoctorRow =
  | { provider: MarketplaceProvider; distanceKm?: number }
  | { listing: DirectoryListing; distanceKm?: number };

function distanceFrom(
  origin: Point | undefined,
  location: { latitude?: number | null; longitude?: number | null },
) {
  if (!origin || location.latitude == null || location.longitude == null)
    return;
  return (
    businessDistanceKm(origin, {
      latitude: location.latitude,
      longitude: location.longitude,
    }) ?? undefined
  );
}

export function rankDoctors(
  providers: MarketplaceProvider[],
  listings: DirectoryListing[],
  origin?: Point,
) {
  const rows: DoctorRow[] = providers.map(provider => {
    const distanceKm =
      distanceFrom(origin, provider.location) ?? provider.location.distanceKm;
    return {
      provider:
        distanceKm == null
          ? provider
          : { ...provider, location: { ...provider.location, distanceKm } },
      distanceKm,
    };
  });
  for (const listing of listings) {
    rows.push({ listing, distanceKm: distanceFrom(origin, listing) });
  }
  return origin
    ? rows.sort(
        (a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity),
      )
    : rows;
}

export function matchingDoctors(
  mapped: DirectoryListing[],
  page: DirectoryListing[],
  query: string,
  filters: SearchFilters,
  origin?: Point,
) {
  const district = districtName(filters.district ?? filters.areaLabel);
  const area = !district
    ? filters.areaLabel
        ?.toLowerCase()
        .split(',')
        .map(x => x.trim())
    : undefined;
  const tokens = doctorQuery(query).toLowerCase().split(/\s+/);
  const found = new Map<string, DirectoryListing>();
  for (const entry of [...mapped, ...page]) {
    if (found.has(entry.id)) continue;
    const row = withDoctorWard(entry);
    if (district && districtName(row.district) !== district) continue;
    if (filters.ward || filters.locality) {
      const exact = filters.ward
        ? row.ward === filters.ward || row.wardCode === filters.ward
        : [row.searchArea, row.localBody].some(
            value => value?.toLowerCase() === filters.locality?.toLowerCase(),
          );
      if (
        !exact &&
        (!filters.radiusKm ||
          (distanceFrom(origin, row) ?? Infinity) > filters.radiusKm)
      )
        continue;
    }
    if (
      filters.nearby &&
      (distanceFrom(origin, row) ?? Infinity) > (filters.radiusKm ?? 25)
    )
      continue;
    if (entry.category === 'Doctors' || area) {
      const place = [
        row.district,
        row.localBody,
        row.searchArea,
        row.address,
        geographyFor(row)?.pin,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (area && !area.every(term => place.includes(term))) continue;
      const haystack = [
        row.name,
        row.subcategory,
        row.category,
        place,
        row.ward,
        row.wardCode,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (
        !tokens.every(
          token =>
            haystack.includes(token) ||
            (Object.hasOwn(districtAliases, token) &&
              districtAliases[token] === row.district),
        )
      )
        continue;
    }
    found.set(row.id, row);
  }
  return [...found.values()];
}

// Registration numbers and qualifications are not specialties.
export function practiceSpecialty(row: DirectoryListing) {
  const value = row.subcategory?.trim();
  if (
    !value ||
    /^(tnmc\b|doctor[s]?$|clinic$|hospital$)/i.test(value) ||
    row.sourceName === 'Tamil Nadu Government Gazette'
  )
    return;
  return value.replace(/_/g, ' ').toLowerCase();
}
