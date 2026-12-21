import { TurboModuleRegistry } from 'react-native';
import { analyticsPayload, type EventParams } from './events';
import {
  checkoutAnalyticsAttribution, installCrashTelemetry, setTelemetryPreference, setTelemetryUser,
  setVisibleTelemetryScreen, track,
} from '.';

const mockStored = new Map<string, string>();
const mockLog = jest.fn<Promise<void>, [string, unknown]>().mockResolvedValue(undefined);
const mockScreen = jest.fn().mockResolvedValue(undefined);
const mockAnalyticsCollection = jest.fn().mockResolvedValue(undefined);
const mockAnalyticsUser = jest.fn().mockResolvedValue(undefined);
const mockCrashCollection = jest.fn().mockResolvedValue(undefined);
const mockCrashUser = jest.fn().mockResolvedValue(undefined);
const mockRevoke = jest.fn().mockResolvedValue({});

jest.mock('@/shared/services/storage', () => ({
  storage: {
    getString: (key: string) => mockStored.get(key),
    set: (key: string, value: string) => mockStored.set(key, value),
    remove: (key: string) => mockStored.delete(key),
  },
}));
jest.mock('@/shared/api/client', () => ({
  apiRequest: (...args: unknown[]) => mockRevoke(...args),
  getApiToken: () => 'token',
}));
jest.mock('@react-native-firebase/analytics', () => ({
  getAnalytics: () => ({ app: { options: { appId: '1:123:ios:abc' } }, logEvent: mockLog }),
  setAnalyticsCollectionEnabled: (...args: unknown[]) => mockAnalyticsCollection(...args),
  setUserId: (...args: unknown[]) => mockAnalyticsUser(...args),
  setConsent: jest.fn().mockResolvedValue(undefined),
  logScreenView: (...args: unknown[]) => mockScreen(...args),
  getAppInstanceId: jest.fn().mockResolvedValue('installation'),
  getSessionId: jest.fn().mockResolvedValue(123456),
}));
jest.mock('@react-native-firebase/crashlytics', () => ({
  getCrashlytics: () => ({}),
  setCrashlyticsCollectionEnabled: (...args: unknown[]) => mockCrashCollection(...args),
  setUserId: (...args: unknown[]) => mockCrashUser(...args),
  deleteUnsentReports: jest.fn().mockResolvedValue(undefined),
  sendUnsentReports: jest.fn(),
  setAttributes: jest.fn().mockResolvedValue(undefined),
  setAttribute: jest.fn().mockResolvedValue(undefined),
}));

const flush = () => new Promise(resolve => setImmediate(resolve));
const first = 'a0000000-0000-4000-8000-000000000001';
const next = 'a0000000-0000-4000-8000-000000000002';

test('isolates independent preferences, deduplicates screens and clears identity and attribution', async () => {
  setTelemetryUser(null);
  setVisibleTelemetryScreen('Login', 'route-1');
  track('otp_requested', { method: 'phone_otp' });
  await flush();
  expect(mockLog).not.toHaveBeenCalled();
  expect(mockScreen).not.toHaveBeenCalled();

  setTelemetryPreference('analytics', true);
  setVisibleTelemetryScreen('Login', 'route-1');
  track('otp_requested', { method: 'phone_otp' });
  setTelemetryUser(first);
  track('login', { method: 'phone_otp' });
  setVisibleTelemetryScreen('PlayFeed', 'route-2');
  setVisibleTelemetryScreen('PlayFeed', 'route-2');
  setVisibleTelemetryScreen('Login', 'route-1');
  await flush();
  expect(mockScreen.mock.calls.map(([, screen]) => screen.screen_name)).toEqual(['sign_in', 'clips', 'sign_in']);
  expect(mockLog.mock.calls.map(([name]) => name)).toEqual(['otp_requested', 'login']);
  expect(mockCrashCollection.mock.calls.every(([, setting]) => !setting)).toBe(true);
  expect(checkoutAnalyticsAttribution()).toEqual({
    firebaseAppId: '1:123:ios:abc', appInstanceId: 'installation', sessionId: 123456,
  });

  setTelemetryPreference('crashReports', true);
  setTelemetryUser(next);
  setTelemetryUser(null);
  await flush();
  expect(mockCrashUser.mock.calls.map(([, id]) => id)).toEqual(expect.arrayContaining([first, next, '']));
  expect(mockAnalyticsUser.mock.calls.slice(-3).map(([, id]) => id)).toEqual([first, next, null]);
  expect(checkoutAnalyticsAttribution()).toBeUndefined();

  setTelemetryUser(first);
  mockLog.mockRejectedValueOnce(new Error('SDK failure'));
  track('otp_requested', { method: 'phone_otp' });
  track('otp_requested', { method: 'phone_otp' });
  await flush();
  expect(mockLog).toHaveBeenCalledTimes(4);
  mockRevoke.mockRejectedValueOnce(new Error('offline'));
  setTelemetryPreference('analytics', false);
  track('otp_requested', { method: 'phone_otp' });
  await flush();
  expect(mockLog).toHaveBeenCalledTimes(4);
  expect(mockAnalyticsCollection).toHaveBeenLastCalledWith(expect.anything(), false);
  expect(mockCrashCollection).toHaveBeenLastCalledWith(expect.anything(), true);
  setTelemetryPreference('analytics', true);
  expect(checkoutAnalyticsAttribution()).toBeUndefined();
  await flush();
  expect(mockRevoke).toHaveBeenCalledTimes(2);
  expect(mockRevoke).toHaveBeenLastCalledWith('/v1/payments/analytics-attribution', {
    method: 'DELETE', body: JSON.stringify({ firebaseAppId: '1:123:ios:abc', appInstanceId: 'installation' }),
  });
});

test('validates bounded fields and strips extras from event and item payloads', () => {
  const data = {
    commerce_type: 'shop', currency: 'INR', value: 35,
    address: 'private address',
    items: [{ item_id: first, price: 17.5, quantity: 2, item_name: 'private product title' }],
  } satisfies EventParams<'begin_checkout'> & { address: string; items: ({ item_name: string } & EventParams<'begin_checkout'>['items'][number])[] };
  expect(analyticsPayload('begin_checkout', data)).toEqual({
    commerce_type: 'shop', currency: 'INR', value: 35,
    items: [{ item_id: first, price: 17.5, quantity: 2 }],
  });
  expect(analyticsPayload('clip_start', { entry_point: 'clips_feed', content_id: '+911234567890' })).toEqual({ entry_point: 'clips_feed' });
  expect(analyticsPayload('clip_watch_summary', { entry_point: 'clips_feed', watch_ms: -5 })).toBeNull();
});

test('hands a sanitized fatal error to Crashlytics and the React Native handler', async () => {
  type FatalHandler = (error: Error, fatal: boolean) => Promise<void>;
  const runtime = globalThis as typeof globalThis & {
    __DEV__: boolean;
    ErrorUtils: { getGlobalHandler(): unknown; setGlobalHandler(handler: FatalHandler): void };
  };
  const originalUtils = runtime.ErrorUtils;
  const originalDev = runtime.__DEV__;
  const recordErrorPromise = jest.fn().mockResolvedValue(undefined);
  const bridge = jest.spyOn(TurboModuleRegistry, 'get').mockReturnValue({ recordErrorPromise } as never);
  const originalHandler = jest.fn();
  let fatalHandler: FatalHandler | undefined;
  runtime.__DEV__ = false;
  runtime.ErrorUtils = {
    getGlobalHandler: () => originalHandler,
    setGlobalHandler: handler => { fatalHandler = handler; },
  };
  try {
    setTelemetryPreference('crashReports', true);
    installCrashTelemetry();
    const error = new Error('private details');
    error.stack = 'Error: private details\n    at rawContentName (address at /private/app/main.jsbundle:1:42)';
    await fatalHandler?.(error, true);
    expect(recordErrorPromise).toHaveBeenCalledWith({
      message: 'javascript_fatal', isUnhandledRejection: false,
      frames: [{ src: 'main.jsbundle', fn: 'anonymous', file: 'main.jsbundle:1:42', line: 1, col: 42 }],
    });
    expect(originalHandler).toHaveBeenCalledWith(expect.objectContaining({
      message: 'javascript_fatal',
      stack: 'KnockDiagnostic: javascript_fatal\n    at anonymous (main.jsbundle:1:42)',
    }), true);
  } finally {
    runtime.ErrorUtils = originalUtils;
    runtime.__DEV__ = originalDev;
    bridge.mockRestore();
  }
});
