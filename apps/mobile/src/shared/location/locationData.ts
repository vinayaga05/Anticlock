import directoryAreas from '@/features/needs/directoryAreas.json';
import doctorGeography from '@/features/needs/doctorGeography.json';
import locationAddressIndex from './locationAddressIndex.json';
import { CIVIC_PLACES, DISTRICT_NAMES, PUDUCHERRY_REGION_NAMES } from './locationCatalog';

export type LocationPoint = { latitude: number; longitude: number };
export type LocationKind = 'district' | 'municipality' | 'town' | 'panchayat' | 'village' | 'locality' | 'ward';
export type LocationNode = {
  id: string;
  name: string;
  kind: LocationKind;
  district: string;
  state?: string;
  city?: string;
  locality?: string;
  ward?: string;
  wardLabel?: string;
  pincode?: string;
  pincodes?: readonly string[];
  point?: LocationPoint;
  aliases?: readonly string[];
  parentId?: string;
  ancestorIds?: readonly string[];
  parentNames?: readonly string[];
};
export type LocationSelection = LocationNode & { source: 'manual' | 'gps'; radiusKm?: number };
export type LocationAreaRow = {
  latitude?: number | null;
  longitude?: number | null;
  searchArea?: string | null;
  localBody?: string | null;
  ward?: string | null;
  wardCode?: string | null;
  pincodes?: readonly string[];
  aliases?: readonly string[];
};

const compare = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
const validPin = (value?: string | null) => value && /^[1-9]\d{5}$/.test(value) ? value : undefined;
const unique = <T,>(values: readonly T[]) => [...new Set(values)];

export function locationKey(text: string) {
  return text.normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

function readable(value?: string | null) {
  const name = value?.trim().replace(/\s+/g, ' ');
  return name && name.length <= 100 && /\p{L}/u.test(name) ? name : undefined;
}

function pointOf(value: LocationAreaRow): LocationPoint | undefined {
  const { latitude, longitude } = value;
  return typeof latitude === 'number' && Number.isFinite(latitude) && Math.abs(latitude) <= 90 &&
    typeof longitude === 'number' && Number.isFinite(longitude) && Math.abs(longitude) <= 180 &&
    (latitude !== 0 || longitude !== 0)
    ? { latitude, longitude } : undefined;
}

const slug = (value: string) => locationKey(value).replace(/ /g, '-');
const makeDistrict = (region: 'tn' | 'py') => ([name, ...aliases]: readonly [string, ...string[]]): LocationNode => ({
  id: region + '-' + slug(name), name, kind: 'district', district: name, aliases,
  state: region === 'tn' ? 'Tamil Nadu' : 'Puducherry',
});
export const locationDistricts = [
  ...DISTRICT_NAMES.map(makeDistrict('tn')),
  ...PUDUCHERRY_REGION_NAMES.map(makeDistrict('py')),
];
export const preferredLocationIds = [
  'tn-ariyalur', 'tn-chengalpattu', 'tn-chennai', 'tn-coimbatore', 'tn-cuddalore',
  'tn-dharmapuri', 'tn-kanniyakumari', 'tn-madurai', 'py-puducherry',
] as const;

export function findLocationDistrict(value?: string | null) {
  const key = value ? locationKey(value).replace(/\s+district$/, '') : '';
  return key ? locationDistricts.find(node => [node.name, ...node.aliases ?? []].some(name => locationKey(name) === key)) : undefined;
}

function labelsOf(node: LocationNode) {
  return unique([node.name, ...node.aliases ?? []].map(locationKey));
}

function lineage(parent: LocationNode) {
  return {
    parentId: parent.id,
    ancestorIds: [parent.id, ...parent.ancestorIds ?? []],
    parentNames: [parent.name, ...parent.parentNames ?? []],
  };
}

function childOf(parent: LocationNode, node: Omit<LocationNode, 'id' | 'district'>): LocationNode {
  return { ...node, ...lineage(parent), district: parent.district, state: parent.state,
    id: [parent.id, node.kind, slug(node.kind === 'ward' ? node.ward ?? node.name : node.name)].join('/') };
}

type CivicEntry = (typeof CIVIC_PLACES)[string][number];
function civicNodes(entries: readonly CivicEntry[], parent: LocationNode): LocationNode[] {
  return entries.flatMap(entry => {
    const city = entry.kind === 'municipality' || entry.kind === 'town' || entry.kind === 'panchayat'
      ? entry.name : parent.city;
    const node = childOf(parent, {
      name: entry.name, kind: entry.kind, aliases: entry.aliases, city, pincode: entry.pincode,
      locality: entry.kind === 'locality' || entry.kind === 'village' ? entry.name : undefined,
    });
    return [node, ...civicNodes(entry.children ?? [], node)];
  });
}

const civic = locationDistricts.flatMap(root => civicNodes(CIVIC_PLACES[root.name] ?? [], root));
const coordinateKey = (point: LocationPoint) => point.latitude + ':' + point.longitude;
const postalByPoint = new Map<string, Set<string>>();
for (const value of Object.values(doctorGeography.points) as { lat: number; lng: number; pin?: string }[]) {
  const pin = validPin(value.pin);
  if (!pin) continue;
  const key = coordinateKey({ latitude: value.lat, longitude: value.lng });
  const matches = postalByPoint.get(key) ?? new Set<string>();
  matches.add(pin);
  postalByPoint.set(key, matches);
}

function firstMatchingNode(nodes: readonly LocationNode[], name: string) {
  const key = locationKey(name);
  return nodes.find(node => labelsOf(node).includes(key));
}

function civicMatch(district: LocationNode, name?: string, parent?: LocationNode) {
  if (!name) return;
  const scoped = civic.filter(node => node.district === district.district &&
    (!parent || node.ancestorIds?.includes(parent.id)));
  return firstMatchingNode(scoped, name);
}

export function areaLocationNodes(district: LocationNode, rows: readonly LocationAreaRow[]) {
  const nodes = new Map<string, LocationNode>();
  function add(node: LocationNode) {
    const existing = nodes.get(node.id);
    nodes.set(node.id, combineNode(existing, node));
  }
  for (const row of rows) {
    const point = pointOf(row);
    const pins = unique([
      ...(point ? Array.from(postalByPoint.get(coordinateKey(point)) ?? []) : []),
      ...row.pincodes?.filter(pin => validPin(pin)) ?? [],
    ]);
    const data = { point, pincodes: pins, pincode: pins.length === 1 ? pins[0] : undefined };
    const localBody = readable(row.localBody);
    const searchArea = readable(row.searchArea);
    const knownBody = civicMatch(district, localBody);
    const observedBody = !knownBody && localBody && searchArea &&
      locationKey(localBody) !== locationKey(searchArea) && !findLocationDistrict(localBody)
      ? childOf(district, { name: localBody, kind: 'locality', city: localBody, locality: localBody })
      : undefined;
    if (observedBody) add(observedBody);
    const parent = knownBody && ['municipality', 'town', 'panchayat'].includes(knownBody.kind)
      ? knownBody : observedBody ?? district;
    const ward = row.wardCode?.trim() || row.ward?.trim();
    const wardLabel = row.ward?.trim();
    if (ward && /^\d+$/.test(ward)) {
      add(childOf(parent, {
        ...data,
        name: 'Ward ' + (wardLabel || ward), kind: 'ward', city: parent.city,
        ward, wardLabel, aliases: unique([ward, 'LGD ' + ward, ...(wardLabel ? [wardLabel] : [])]),
      }));
    }
    for (const name of unique([searchArea, localBody])) {
      if (!name) continue;
      const aliases = name === searchArea ? row.aliases ?? [] : [];
      const localDistrict = findLocationDistrict(name);
      const existing = (name === localBody ? observedBody : undefined) ??
        (parent.id !== district.id ? civicMatch(district, name, parent) : undefined) ??
        (knownBody?.name === name ? knownBody : civicMatch(district, name));
      if (existing) {
        add({ ...data, ...existing, point: existing.point ?? point, pincode: data.pincode,
          aliases: unique([...(existing.aliases ?? []), ...aliases]) });
        continue;
      }
      if (localDistrict) continue;
      add(childOf(parent, { ...data, aliases, name, kind: 'locality', city: parent.city, locality: name }));
    }
  }
  return [...nodes.values()];
}

function combineNode(existing: LocationNode | undefined, next: LocationNode): LocationNode {
  if (!existing) return next;
  const pincodes = unique([
    ...(existing.pincodes ?? []), ...(next.pincodes ?? []),
    ...(existing.pincode ? [existing.pincode] : []), ...(next.pincode ? [next.pincode] : []),
  ]);
  return {
    ...existing,
    aliases: unique([...(existing.aliases ?? []), ...(next.aliases ?? [])]),
    point: existing.point ?? next.point,
    pincodes,
    pincode: pincodes.length === 1 ? pincodes[0] : undefined,
  };
}

const cachedAreas = [
  ...Object.entries(directoryAreas).flatMap(([name, rows]) => {
    const district = findLocationDistrict(name);
    return district ? areaLocationNodes(district, rows) : [];
  }),
  ...Object.entries(locationAddressIndex.districts).flatMap(([name, rows]) => {
    const district = findLocationDistrict(name);
    return district ? areaLocationNodes(district, rows) : [];
  }),
];

function availableNodes(extra: readonly LocationNode[]) {
  const byId = new Map<string, LocationNode>();
  for (const node of [...locationDistricts, ...civic, ...cachedAreas, ...extra]) {
    byId.set(node.id, combineNode(byId.get(node.id), node));
  }
  return [...byId.values()];
}

export function locationChildren(parent?: LocationNode, extra: readonly LocationNode[] = []) {
  if (!parent) return locationDistricts;
  return availableNodes(extra)
    .filter(node => node.parentId === parent.id)
    .sort((a, b) => Number(a.kind === 'ward') - Number(b.kind === 'ward') || compare.compare(a.name, b.name));
}

export function hasLocationChildren(node: LocationNode, extra: readonly LocationNode[] = []) {
  // Even without a bundled sample, a district can reveal current API areas.
  if (node.kind === 'district') return true;
  return [civic, cachedAreas, extra].some(children => children.some(child => child.parentId === node.id));
}

export function locationPath(node: LocationNode) {
  const parentNames = node.parentNames ?? (node.kind === 'district' ? [] : [node.city, node.district]);
  const result = new Map<string, string>();
  for (const name of parentNames) if (name && !result.has(locationKey(name))) result.set(locationKey(name), name);
  return [...result.values()].join(', ');
}

export function searchLocations(query: string, extra: readonly LocationNode[] = [], parent?: LocationNode) {
  const term = locationKey(query)
    .replace(/^(?:pin(?: code)?|pincode|postal code) (?=\d{6}$)/, '')
    .replace(/^((?:ward|lgd) )?0+(?=\d+$)/, '$1');
  if (!term) return locationChildren(parent, extra);
  const tokens = term.split(' ');
  const compact = term.replace(/ /g, '');
  const rank = (node: LocationNode) => {
    const names = labelsOf(node);
    if (/^[1-9]\d{5}$/.test(term) && (node.pincodes?.includes(term) || node.pincode === term)) return 0;
    if (node.kind === 'district' && names.includes(term)) return 1;
    if (tokens.length > 1 && (node.ancestorIds?.length ?? 0) > 1) {
      const qualified = locationKey(node.name + ' ' + locationPath(node));
      if (qualified === term || qualified.startsWith(term + ' ')) return 1;
    }
    if (names.includes(term)) return 2;
    if (compact.length > 2 && names.some(name => name.replace(/ /g, '') === compact)) return 2;
    if (names.some(name => name.startsWith(term))) return 3;
    if (names.some(name => name.includes(term))) return 4;
    const context = [...names, locationKey(locationPath(node))];
    return tokens.every(token => context.some(name => name.split(' ').some(word => word.startsWith(token)))) ? 5 : -1;
  };
  return availableNodes(extra)
    .filter(node => !parent || node.ancestorIds?.includes(parent.id))
    .map(node => ({ node, rank: rank(node) }))
    .filter(item => item.rank >= 0)
    .sort((a, b) => a.rank - b.rank || compare.compare(a.node.name, b.node.name) ||
      compare.compare(locationPath(a.node), locationPath(b.node)))
    .map(item => item.node);
}

export function locationSelection(node: LocationNode): LocationSelection {
  return { ...node, source: 'manual' };
}

/** Preserve older screen selections even when that exact free-text choice is not in the index. */
export function restoreLocation(value: {
  district?: string;
  state?: string;
  city?: string;
  area?: string;
  locality?: string;
  ward?: string;
  wardLabel?: string;
  point?: LocationPoint;
  radiusKm?: number;
  current?: boolean;
}) {
  const rawLocality = readable(value.locality ?? value.area);
  const qualified = rawLocality?.split(',').map(part => part.trim()).filter(Boolean) ?? [];
  const areaDistrict = findLocationDistrict(qualified[qualified.length - 1]);
  const district = findLocationDistrict(value.district ?? value.city) ?? areaDistrict;
  const hasQualifiedDistrict = qualified.length > 1 && !!areaDistrict && areaDistrict.id === district?.id;
  const locality = district && qualified.length === 1 && areaDistrict?.id === district.id ? undefined
    : hasQualifiedDistrict ? qualified[0] : rawLocality;
  const city = hasQualifiedDistrict && value.city === rawLocality ? undefined : readable(value.city);
  const cityOnly = city && (!district || findLocationDistrict(city)?.id !== district.id) ? city : undefined;
  const name = value.ward ? 'Ward ' + (value.wardLabel ?? value.ward) : locality ?? cityOnly;
  const matches = name ? searchLocations(name, [], district) : [];
  const exact = matches.filter(node => labelsOf(node).includes(locationKey(name!)) &&
    (!value.ward || node.kind === 'ward' && (node.ward === value.ward || node.wardLabel === value.ward)));
  const parent = hasQualifiedDistrict && qualified.length > 2 ? qualified[1] : city;
  const known = (parent && exact.find(node => parent === node.city || node.parentNames?.includes(parent)))
    || (exact.length === 1 ? exact[0] : undefined)
    || (!(value.ward || locality || cityOnly) ? district : undefined);
  const fallbackKind = value.ward ? 'ward' : locality ? 'locality' : 'town';
  const node = known ?? (name ? {
    id: [district?.id ?? 'saved-location', fallbackKind, slug(name)].join('/'),
    name, kind: fallbackKind, district: district?.name ?? value.district ?? '', state: district?.state ?? value.state,
    city, locality, ward: value.ward, wardLabel: value.wardLabel,
    ...(district ? lineage(district) : {}),
  } satisfies LocationNode : undefined);
  if (node) return { ...node, point: value.point ?? node.point, radiusKm: value.radiusKm,
    source: value.current ? 'gps' as const : 'manual' as const };
  const point = value.point && pointOf(value.point);
  return value.current && point ? {
    id: 'saved-location/gps', name: 'Current location', kind: 'locality' as const,
    district: value.district ?? '', state: value.state, point, radiusKm: value.radiusKm,
    source: 'gps' as const,
  } : undefined;
}

/** Storefront suggestions already carry actual city/area pairs and may cover other regions. */
export function shopLocationNodes(rows: readonly { city: string; area: string | null }[]) {
  return rows.flatMap(row => {
    const city = readable(row.city);
    if (!city) return [];
    const district = findLocationDistrict(city);
    const exact = district ? civicMatch(district, city) : firstMatchingNode(civic, city);
    const inferredDistrict = district ?? findLocationDistrict(exact?.district);
    const knownCity = exact && ['municipality', 'town', 'panchayat'].includes(exact.kind) ? exact : undefined;
    const area = readable(row.area);
    if (!area && (district || knownCity)) return [];
    if (!inferredDistrict) {
      return [{
        id: ['shop', slug(city), area ? slug(area) : null].filter(Boolean).join('/'),
        name: area ?? city, kind: area ? 'locality' : 'town', district: '', city, locality: area,
        parentNames: area ? [city] : undefined,
      } satisfies LocationNode];
    }
    const parent = knownCity ?? inferredDistrict;
    const existing = area ? civicMatch(inferredDistrict, area, parent) : undefined;
    return [existing ?? childOf(parent, { name: area ?? city, kind: area ? 'locality' : 'town', city, locality: area })];
  });
}
