import type { DirectoryListing } from '@/shared/api/localDirectory';
import type { MarketplaceProvider } from '@/shared/data/services/serviceTypes';
import {
  currentDistrict,
  districtMatches,
  doctorQuery,
  districtName,
  matchingDoctors,
  rankDoctors,
  withDoctorWard,
} from './doctorSearch';

test('matches Pondicherry aliases and resolves individual Puducherry regions', () => {
  expect(districtMatches('Puducherry', 'PonDi')).toBe(true);
  expect(districtName('Pondicherry District')).toBe('Puducherry');
  expect(districtName('Pondy')).toBe('Puducherry');
  const local = { ...clinic, category: 'Doctors', district: 'Puducherry' };
  expect(matchingDoctors([local], [], 'Pondy Test', {})).toHaveLength(1);
  for (const district of ['Karaikal', 'Mahe', 'Yanam', 'Puducherry']) {
    expect(currentDistrict({ state: 'Pondicherry', district })).toBe(district);
  }
  expect(
    currentDistrict({
      state: 'Puducherry',
      district: 'Puducherry',
      city: 'Mahé',
    }),
  ).toBe('Mahe');
  expect(currentDistrict({ state: 'Puducherry', city: 'Pondicherry' })).toBe(
    'Puducherry',
  );
  expect(
    currentDistrict({ state: 'Tamil Nadu', district: 'Puducherry' }),
  ).toBeUndefined();
  expect(
    currentDistrict({ state: 'Puducherry', district: 'Cuddalore' }),
  ).toBeUndefined();
  expect(currentDistrict({ state: 'Puducherry' })).toBeUndefined();
});

const origin = { latitude: 13.038, longitude: 80.26 };
const clinic = {
  id: 'clinic',
  name: 'Dr. Test Doctor',
  category: 'Doctors',
  district: 'Chennai',
  latitude: 13.037733,
  longitude: 80.261316,
  address: 'Mylapore, Chennai',
  sourceUrl: 'https://www.openstreetmap.org/node/7823415077',
  sourceLinks: [],
  ward: null,
  wardCode: null,
} as unknown as DirectoryListing;
const registration = {
  id: 'record',
  name: 'TEST DOCTOR',
  category: 'TNMC registration record',
  district: 'Chennai',
  sourceName: 'Tamil Nadu Government Gazette',
  latitude: null,
  longitude: null,
} as DirectoryListing;

test('sorts across marketplace and imported clinics, then shows records without a point', () => {
  const provider = {
    id: 'p',
    location: { latitude: 13.041, longitude: 80.26 },
  } as MarketplaceProvider;
  const other = { ...clinic, id: 'far', latitude: 13.08 };
  const rows = rankDoctors([provider], [registration, other, clinic], origin);
  expect(
    rows.map(row => ('listing' in row ? row.listing.id : row.provider.id)),
  ).toEqual(['clinic', 'p', 'far', 'record']);
  expect(rows[0].distanceKm).toBeCloseTo(0.146, 3);
  expect(rows[3].distanceKm).toBeUndefined();
  expect(
    rankDoctors([], [clinic, other], { latitude: 13.08, longitude: 80.26 })[0],
  ).toMatchObject({ listing: other });
});

test('combines doctor name with district, numeric ward or LGD code and removes duplicate pages', () => {
  const ward = withDoctorWard(clinic);
  expect(ward).toMatchObject({ ward: '123', wardCode: '1988' });
  expect(ward.sourceLinks).toHaveLength(2);
  for (const value of ['123', '1988']) {
    expect(
      matchingDoctors([clinic], [registration, clinic], 'Dr Test', {
        district: 'Chennai',
        ward: value,
      }),
    ).toEqual([ward]);
  }
  expect(
    matchingDoctors([clinic], [registration], '', { district: 'Chennai' }),
  ).toHaveLength(2);
  expect(
    matchingDoctors([clinic], [registration], '', { district: 'Salem' }),
  ).toHaveLength(0);
  expect(
    matchingDoctors([clinic], [registration], '', { ward: '121' }),
  ).toHaveLength(0);
  expect(matchingDoctors([clinic], [], 'Other', { ward: '123' })).toHaveLength(
    0,
  );
  expect(
    matchingDoctors([clinic], [registration], '', { areaLabel: 'Mylapore' }),
  ).toEqual([ward]);
});

test('preserves a published ward and does not reuse the lookup after a practice moves', () => {
  expect(withDoctorWard({ ...clinic, ward: '91' }).ward).toBe('91');
  expect(withDoctorWard({ ...clinic, latitude: 13.1 }).ward).toBeNull();
  expect(
    withDoctorWard({
      ...clinic,
      sourceUrl: 'https://example.org/node/7823415077',
    }).ward,
  ).toBeNull();
});
test('a nearby radius excludes distant and unlocated doctors', () => {
  const far = { ...clinic, id: 'far', latitude: 13.9 };
  expect(
    matchingDoctors(
      [far, clinic],
      [registration],
      '',
      { nearby: true, radiusKm: 1 },
      origin,
    ),
  ).toEqual([withDoctorWard(clinic)]);
});
test('normalizes common district spellings and optional titles', () => {
  expect(districtName(' Kancheepuram district ')).toBe('Kanchipuram');
  expect(districtName('Tirupattur')).toBe('Tirupathur');
  expect(doctorQuery(' Dr. Aarthi P ')).toBe('Aarthi P');
});

test('ward includes nearby mapped practices and excludes other districts and distant points', () => {
  const mapped = [
    clinic,
    { ...clinic, id: 'close', latitude: 13.04, ward: '124' },
    { ...clinic, id: 'far', latitude: 13.2, ward: '125' },
    { ...clinic, id: 'outside', district: 'Salem' },
  ];
  const rows = matchingDoctors(
    mapped,
    [registration],
    '',
    { district: 'Chennai', ward: '123', radiusKm: 2 },
    origin,
  );
  expect(rows.map(row => row.id)).toEqual(['clinic', 'close']);
  expect(rows[1].ward).toBe('124');
});
