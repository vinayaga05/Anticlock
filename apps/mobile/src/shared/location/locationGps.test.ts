import { readCurrentPosition } from '@/features/provider-onboarding/utils/deviceLocation';
import { reversePlace } from '@/features/provider-onboarding/utils/placeSearch';
import { detectCurrentLocation, resolveDetectedLocation } from './locationGps';

jest.mock('@/features/provider-onboarding/utils/deviceLocation', () => ({ readCurrentPosition: jest.fn() }));
jest.mock('@/features/provider-onboarding/utils/placeSearch', () => ({ reversePlace: jest.fn() }));

const read = jest.mocked(readCurrentPosition);
const reverse = jest.mocked(reversePlace);
const point = { latitude: 11.96, longitude: 79.81 };

beforeEach(() => jest.resetAllMocks());

test('proposes a canonical GPS leaf with the device coordinate and actual postal code', async () => {
  read.mockResolvedValue(point);
  reverse.mockResolvedValue({ ...point, address: '', state: 'Puducherry', district: 'Pondicherry',
    city: 'Oulgaret', area: 'Lawspet', pincode: '605008' });
  await expect(detectCurrentLocation()).resolves.toMatchObject({
    status: 'resolved',
    selection: { name: 'Lawspet', district: 'Puducherry', city: 'Oulgaret', pincode: '605008', source: 'gps', point },
  });
});

test('a parent territory response keeps the distinct supported region', () => {
  expect(resolveDetectedLocation(point, {
    state: 'Puducherry', district: 'Puducherry', city: 'Mahé',
  })).toMatchObject({ id: 'py-mahe', district: 'Mahe' });
  expect(resolveDetectedLocation(point, { state: 'Kerala', district: 'Ernakulam', city: 'Kochi' })).toBeUndefined();
});

test('preserves a geocoded sublocality inside a recognized district for confirmation', () => {
  expect(resolveDetectedLocation(point, {
    state: 'Tamil Nadu', district: 'Coimbatore', city: 'Coimbatore', area: 'Kuniyamuthur',
  })).toMatchObject({ name: 'Kuniyamuthur', locality: 'Kuniyamuthur', district: 'Coimbatore', source: 'gps', point });
});

test('recognizes the actual administrative district ahead of a metro city label', () => {
  expect(resolveDetectedLocation(point, {
    state: 'Tamil Nadu', district: 'Ambattur', districtCandidates: ['Ambattur', 'Tiruvallur'],
    city: 'Chennai', area: 'Attipattu',
  })).toMatchObject({ locality: 'Attipattu', district: 'Tiruvallur', source: 'gps' });
});

test.each(['denied', 'timeout', 'unavailable'])('reports %s without reverse geocoding', async code => {
  read.mockRejectedValue(Object.assign(new Error('No position'), { code }));
  await expect(detectCurrentLocation()).resolves.toEqual({ status: code });
  expect(reverse).not.toHaveBeenCalled();
});

test('an unrecognized region gives a manual fallback state', async () => {
  read.mockResolvedValue(point);
  reverse.mockResolvedValue({ ...point, address: '', state: 'Karnataka', district: 'Bengaluru', city: 'Bengaluru' });
  await expect(detectCurrentLocation()).resolves.toEqual({ status: 'unsupported' });
});
