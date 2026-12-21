import { Platform } from 'react-native';
import { reportDiagnostic, track } from '@/shared/analytics';
import { reportCheckoutError } from './paymentTelemetry';

jest.mock('@/shared/analytics', () => ({
  reportDiagnostic: jest.fn(),
  track: jest.fn(),
}));

afterEach(() => {
  jest.restoreAllMocks();
  jest.clearAllMocks();
});

test.each([
  ['ios', 2, 0, 1],
  ['android', 0, 2, 3],
] as const)('classifies %s callbacks using native Checkout codes', (platform, canceled, network, initialization) => {
  jest.replaceProperty(Platform, 'OS', platform);
  reportCheckoutError('shop', { code: canceled, description: 'private data' });
  reportCheckoutError('booking', { code: network });
  reportCheckoutError('booking', { code: initialization });
  reportCheckoutError('business_publication', { code: canceled });

  expect(jest.mocked(track).mock.calls).toEqual([
    ['payment_canceled', { commerce_type: 'shop', reason_code: 'user_canceled' }],
    ['payment_failed', { commerce_type: 'paid_booking', reason_code: 'network' }],
    ['payment_failed', { commerce_type: 'paid_booking', reason_code: 'sdk_error' }],
  ]);
  expect(reportDiagnostic).toHaveBeenCalledTimes(1);
  expect(reportDiagnostic).toHaveBeenCalledWith('payment_sdk_error');
});
