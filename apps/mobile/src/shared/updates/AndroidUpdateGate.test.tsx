import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import {
  AppState,
  AppStateStatus,
  BackHandler,
  NativeModules,
  Platform,
  Text,
} from 'react-native';

const mockEvents: Record<string, (value: unknown) => void> = {};
jest.mock('react-native/Libraries/EventEmitter/NativeEventEmitter', () => ({
  __esModule: true,
  default: class {
    addListener(name: string, callback: (value: unknown) => void) {
      mockEvents[name] = callback;
      return { remove: jest.fn() };
    }
  },
}));
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
}));
jest.mock('@/shared/hooks/useTheme', () => ({
  useTheme: () => ({
    colors: { background: '#fff', primary: '#0047AB', textPrimary: '#111' },
  }),
}));
const policy = { enabled: true, minimumVersionCode: 25, storeUrl: '' };
let root: Renderer.ReactTestRenderer;
let foreground: (state: AppStateStatus) => void;
let back: () => boolean;
let Gate: typeof import('./AndroidUpdateGate').AndroidUpdateGate;
const bridge = {
  installedVersionCode: 24,
  packageName: 'com.anticlock.app',
  cachedPolicy: policy,
  refresh: jest.fn(),
  addListener: jest.fn(),
  removeListeners: jest.fn(),
};
beforeAll(() => {
  Object.defineProperty(Platform, 'OS', {
    configurable: true,
    value: 'android',
  });
  NativeModules.KnockUpdate = bridge;
  Gate = require('./AndroidUpdateGate').AndroidUpdateGate;
});
beforeEach(() => {
  jest.useFakeTimers();
  bridge.cachedPolicy = policy;
  bridge.refresh.mockReset();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, callback) => {
    foreground = callback;
    return { remove: jest.fn() };
  });
  jest
    .spyOn(BackHandler, 'addEventListener')
    .mockImplementation((_, callback) => {
      back = callback as () => boolean;
      return { remove: jest.fn() };
    });
});
afterEach(() => {
  act(() => root?.unmount());
  jest.restoreAllMocks();
  jest.useRealTimers();
});
const mount = () =>
  act(() => {
    root = Renderer.create(
      <Gate>
        <Text>Protected app</Text>
      </Gate>,
    );
  });
const visible = () => JSON.stringify(root.toJSON());
it('blocks offline with cached policy, consumes Back and stays blocked on return', async () => {
  bridge.refresh.mockRejectedValue(new Error('offline'));
  await act(async () => {
    mount();
  });
  expect(visible()).toContain('Update required');
  expect(visible()).not.toContain('Protected app');
  expect(back()).toBe(true);
  await act(async () => foreground('active'));
  expect(bridge.refresh).toHaveBeenCalledTimes(2);
  expect(visible()).not.toContain('Protected app');
});
it('lifts the gate on an activated disabled policy and reapplies it in real time', async () => {
  bridge.refresh.mockResolvedValue(policy);
  await act(async () => {
    mount();
  });
  act(() => mockEvents.KnockUpdatePolicy({ ...policy, enabled: false }));
  expect(visible()).toContain('Protected app');
  act(() => mockEvents.KnockUpdatePolicy(policy));
  expect(visible()).not.toContain('Protected app');
});
it('caps startup wait and applies a late blocking result', async () => {
  bridge.cachedPolicy = { enabled: false, minimumVersionCode: 0, storeUrl: '' };
  let resolve!: (value: typeof policy) => void;
  bridge.refresh.mockImplementation(
    () =>
      new Promise(done => {
        resolve = done;
      }),
  );
  mount();
  expect(visible()).not.toContain('Protected app');
  act(() => jest.advanceTimersByTime(3500));
  expect(visible()).toContain('Protected app');
  await act(async () => resolve(policy));
  expect(visible()).not.toContain('Protected app');
});
it('allows first offline launch without a saved policy', async () => {
  bridge.cachedPolicy = { enabled: false, minimumVersionCode: 0, storeUrl: '' };
  bridge.refresh.mockRejectedValue(new Error('offline'));
  await act(async () => {
    mount();
  });
  expect(visible()).toContain('Protected app');
});
