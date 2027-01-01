import { readCurrentPosition } from '@/features/provider-onboarding/utils/deviceLocation';
import { reversePlace, type BusinessPlace } from '@/features/provider-onboarding/utils/placeSearch';
import { findLocationDistrict, locationKey, searchLocations, type LocationPoint, type LocationSelection } from './locationData';

export type LocationDetectionResult =
  | { status: 'resolved'; selection: LocationSelection }
  | { status: 'denied' | 'timeout' | 'unavailable' | 'unsupported' };

const isPincode = (value?: string) => value && /^[1-9]\d{5}$/.test(value);

export function resolveDetectedLocation(
  point: LocationPoint,
  place: Pick<BusinessPlace, 'state' | 'district' | 'districtCandidates' | 'city' | 'area' | 'pincode'>,
): LocationSelection | undefined {
  if (!Number.isFinite(point.latitude) || !Number.isFinite(point.longitude) || Math.abs(point.latitude) > 90 ||
    Math.abs(point.longitude) > 180 || (point.latitude === 0 && point.longitude === 0)) return;
  const state = locationKey(place.state ?? '');
  const region = findLocationDistrict(place.state)?.state === 'Puducherry' ? 'Puducherry'
    : ['tamil nadu', 'தமிழ்நாடு', 'தமிழ் நாடு'].includes(state) ? 'Tamil Nadu' : undefined;
  if (!region) return;
  const districtName = [place.district, ...place.districtCandidates ?? []]
    .map(findLocationDistrict)
    .find(item => item?.state === region);
  const cityName = findLocationDistrict(place.city);
  // Geocoders can return the parent union territory for Mahe, Karaikal, or Yanam.
  const district = region === 'Puducherry' && cityName?.state === region &&
      (!districtName || districtName.name === 'Puducherry')
    ? cityName : districtName ?? cityName;
  if (district?.state !== region) return;
  const searchName = place.area?.trim() || (place.city && findLocationDistrict(place.city)?.id !== district.id ? place.city : undefined);
  const key = searchName ? locationKey(searchName) : '';
  const matches = key ? searchLocations(searchName!, [], district).filter(node =>
    node.kind !== 'ward' && [node.name, ...node.aliases ?? []].some(name => locationKey(name) === key)) : [];
  const cityMatch = place.city ? matches.find(node => node.city === place.city || node.parentNames?.includes(place.city!)) : undefined;
  const pinMatch = isPincode(place.pincode) && matches.find(node => node.pincode === place.pincode || node.pincodes?.includes(place.pincode!));
  const match = cityMatch || pinMatch || (matches.length === 1 ? matches[0] : undefined);
  // A confirmed GPS draft can show Google's actual sublocality even when the
  // offline browse index has no corresponding administrative node.
  const draft = !match && searchName && key !== locationKey(district.name) ? {
    ...district,
    id: district.id + '/gps/' + key.replace(/ /g, '-'),
    name: searchName,
    kind: place.area ? 'locality' as const : 'town' as const,
    locality: place.area?.trim(),
    aliases: undefined,
    parentId: district.id,
    ancestorIds: [district.id],
    parentNames: [place.city, district.name].filter((name): name is string => !!name),
  } : district;
  return {
    ...(match ?? draft),
    state: region,
    city: match?.city ?? place.city ?? district.name,
    pincode: isPincode(place.pincode) ? place.pincode : match?.pincode,
    point,
    source: 'gps',
  };
}

export async function detectCurrentLocation(): Promise<LocationDetectionResult> {
  let point: LocationPoint;
  try {
    point = await readCurrentPosition();
  } catch (error) {
    const code = (error as { code?: string } | null)?.code;
    return { status: code === 'denied' || code === 'timeout' ? code : 'unavailable' };
  }
  try {
    const place = await reversePlace(point);
    if (!place) return { status: 'unsupported' };
    const selection = resolveDetectedLocation(point, place);
    return selection ? { status: 'resolved', selection } : { status: 'unsupported' };
  } catch (error) {
    return { status: error instanceof Error && error.name === 'AbortError' ? 'timeout' : 'unavailable' };
  }
}
