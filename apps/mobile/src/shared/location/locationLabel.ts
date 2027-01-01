import {
  locationKey, locationPath, locationSelection, restoreLocation, searchLocations, type LocationNode,
} from './locationData';

export function locationLabel(location: LocationNode) {
  return [...new Set([location.name, ...locationPath(location).split(', ')].filter(Boolean))].join(', ');
}

export function restoreLocationLabel(label?: string) {
  if (!label?.trim()) return undefined;
  const key = locationKey(label);
  const match = searchLocations(label).find(area => locationKey(locationLabel(area)) === key);
  return match ? locationSelection(match) : restoreLocation({ area: label, city: label });
}

export function addressInArea(address: string, area?: LocationNode | null) {
  const street = address.trim();
  if (!street || !area || street.split(',').some(part => locationKey(part) === locationKey(area.name))) return street;
  return [street, locationLabel(area)].join(', ');
}
