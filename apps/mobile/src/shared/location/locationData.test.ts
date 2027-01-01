import {
  areaLocationNodes,
  findLocationDistrict,
  hasLocationChildren,
  locationChildren,
  locationDistricts,
  locationPath,
  locationSelection,
  preferredLocationIds,
  restoreLocation,
  searchLocations,
  shopLocationNodes,
} from './locationData';

test('retains all districts and the separately supported Puducherry regions', () => {
  expect(locationDistricts).toHaveLength(42);
  expect(new Set(locationDistricts.map(node => node.id)).size).toBe(42);
  expect(preferredLocationIds.every(id => locationDistricts.some(node => node.id === id))).toBe(true);
  expect(searchLocations('Pondy')[0]).toMatchObject({ id: 'py-puducherry', kind: 'district' });
  expect(searchLocations('Pondicherry')[0]).toMatchObject({ id: 'py-puducherry' });
  expect(searchLocations('கோவை')[0]).toMatchObject({ id: 'tn-coimbatore' });
  expect(findLocationDistrict('Mahé district')?.id).toBe('py-mahe');
});

test('keeps ambiguous villages under their actual parent and supports direct leaf search', () => {
  const puducherry = findLocationDistrict('Puducherry')!;
  const bahour = locationChildren(puducherry).find(node => node.name === 'Bahour')!;
  expect(hasLocationChildren(bahour)).toBe(true);
  expect(locationChildren(bahour)).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: 'Pillayarkuppam', kind: 'village', parentId: bahour.id }),
  ]));
  const duplicates = searchLocations('Pillayarkuppam').filter(node => node.name === 'Pillayarkuppam');
  expect(duplicates.map(locationPath)).toEqual(['Bahour, Puducherry', 'Villianur, Puducherry']);
  expect(duplicates[0].id).not.toBe(duplicates[1].id);
  expect(searchLocations('Pillayarkuppam Villianur')[0].id).toBe(duplicates[1].id);
  expect(searchLocations('Pillayarkuppam', [], bahour)).toHaveLength(1);
});

test('recovers sourced PINs and keeps ward codes independent of the displayed numbers', () => {
  const chennai = findLocationDistrict('Chennai')!;
  const extra = areaLocationNodes(chennai, [
    { localBody: 'Chennai', searchArea: 'Saidapet', latitude: 13.0246739, longitude: 80.2203223, ward: '142', wardCode: '2007' },
  ]);
  expect(searchLocations('600015', extra, chennai)).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: 'Saidapet', pincodes: expect.arrayContaining(['600015']) }),
  ]));
  const ward = searchLocations('LGD 2007', extra, chennai)[0];
  expect(locationSelection(ward)).toMatchObject({ district: 'Chennai', ward: '2007', wardLabel: '142', source: 'manual' });
  expect(searchLocations('0142', extra, chennai)[0].id).toBe(ward.id);
  expect(searchLocations('605001')).toEqual(expect.arrayContaining([
    expect.objectContaining({ district: 'Puducherry' }),
  ]));
  const colony = searchLocations('PIN 600004').find(node => node.name === 'CIT Colony');
  expect(colony && locationPath(colony)).toBe('Mylapore, Chennai');
});

test('keeps an observed locality underneath its reported town without guessing a civic type', () => {
  const chennai = findLocationDistrict('Chennai')!;
  const extra = areaLocationNodes(chennai, [{ localBody: 'Ambattur', searchArea: 'Vijayalakshmipuram' }]);
  const area = searchLocations('Vijayalakshmipuram Ambattur', extra, chennai)[0];
  expect(area).toMatchObject({ name: 'Vijayalakshmipuram', city: 'Ambattur', kind: 'locality' });
  expect(locationPath(area)).toBe('Ambattur, Chennai');
});

test('restores existing selections without guessing the parent of an old free-text address', () => {
  const selected = restoreLocation({ district: 'Pondicherry', locality: 'Manavely', city: 'Ariyankuppam', radiusKm: 3 });
  expect(selected).toMatchObject({
    name: 'Manavely', kind: 'village', district: 'Puducherry', city: 'Ariyankuppam', radiusKm: 3,
  });
  expect(restoreLocation({ city: 'Jaipur', area: 'Saved area' })).toMatchObject({
    locality: 'Saved area', city: 'Jaipur', source: 'manual',
  });
  expect(restoreLocation({ city: 'Pondicherry', area: 'Pondicherry' })?.id).toBe('py-puducherry');
  const qualified = restoreLocation({ area: 'Pillayarkuppam, Villianur, Puducherry' });
  expect(qualified && locationPath(qualified)).toBe('Villianur, Puducherry');
  expect(restoreLocation({})).toBeUndefined();
  expect(restoreLocation({ current: true, point: { latitude: 13, longitude: 80 } })).toMatchObject({
    name: 'Current location', source: 'gps', point: { latitude: 13, longitude: 80 },
  });
  expect(shopLocationNodes([{ city: 'Jaipur', area: 'Malviya Nagar' }])[0]).toMatchObject({
    city: 'Jaipur', locality: 'Malviya Nagar', kind: 'locality',
  });
});
