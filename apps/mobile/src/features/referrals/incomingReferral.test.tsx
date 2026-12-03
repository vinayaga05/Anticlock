import React from 'react';
import Renderer from 'react-test-renderer';
import { Alert, Linking, NativeModules, Platform, Text } from 'react-native';
import {
  useIncomingReferralLinks,
  usePendingReferralCode,
  clearPendingReferralCode,
} from './incomingReferral';
import { recordReferralOpen } from './api';

const mockStorage = new Map<string, string>();
jest.mock('@/shared/services/storage', () => ({
  storage: {
    getString: (key: string) => mockStorage.get(key),
    set: (key: string, value: string) => mockStorage.set(key, value),
    remove: (key: string) => mockStorage.delete(key),
  },
}));
jest.mock('./api', () => ({ recordReferralOpen: jest.fn() }));

const originalPlatform = Platform.OS;
const initialUrl = jest.spyOn(Linking, 'getInitialURL');
const addListener = jest.spyOn(Linking, 'addEventListener');
const showAlert = jest.spyOn(Alert, 'alert');
let emit: (event: { url: string }) => void;
let renderer: Renderer.ReactTestRenderer | undefined;
function Harness({
  loading = false,
  signedIn = false,
}: {
  loading?: boolean;
  signedIn?: boolean;
}) {
  useIncomingReferralLinks(loading, signedIn);
  return <Text>{usePendingReferralCode()}</Text>;
}

function pendingCode() {
  return renderer?.root.findByType(Text).props.children;
}

beforeEach(() => {
  mockStorage.clear();
  jest.clearAllMocks();
  initialUrl.mockResolvedValue(null);
  addListener.mockImplementation((_event, listener) => {
    emit = listener;
    return { remove: jest.fn() } as unknown as ReturnType<
      typeof Linking.addEventListener
    >;
  });
  showAlert.mockImplementation(() => {});
});

afterEach(() => {
  Renderer.act(() => renderer?.unmount());
  renderer = undefined;
  Object.defineProperty(Platform, 'OS', { value: originalPlatform });
  delete NativeModules.KnockReferral;
});

test('carries a cold signed-out universal link until signup consumes the code', async () => {
  initialUrl.mockResolvedValue('https://site.anticlock.online/r/knock7f');
  await Renderer.act(async () => {
    renderer = Renderer.create(<Harness />);
  });
  expect(pendingCode()).toBe('KNOCK7F');
  expect(recordReferralOpen).toHaveBeenCalledWith('KNOCK7F');
  Renderer.act(() => clearPendingReferralCode());
  expect(pendingCode()).toBe('');
});

test('uses a warm link opened during authentication bootstrap ahead of a stale cold link', async () => {
  initialUrl.mockResolvedValue('https://site.anticlock.online/r/OLD777');
  await Renderer.act(async () => {
    renderer = Renderer.create(<Harness loading />);
  });
  Renderer.act(() => emit({ url: 'anticlock://r/new777' }));
  expect(pendingCode()).toBe('');
  await Renderer.act(async () => renderer?.update(<Harness />));
  expect(pendingCode()).toBe('NEW777');
  expect(recordReferralOpen).toHaveBeenCalledTimes(1);
});

test('existing accounts see attribution eligibility without overwriting signup storage', async () => {
  initialUrl.mockResolvedValue('https://site.anticlock.online/r/KNOCK7F');
  await Renderer.act(async () => {
    renderer = Renderer.create(<Harness signedIn />);
  });
  expect(pendingCode()).toBe('');
  expect(showAlert).toHaveBeenCalledWith(
    'Knock referral',
    'This invite is for new Knock accounts.',
  );
});

test('fresh Play installs prefill a code once and never recapture it after signup', async () => {
  Object.defineProperty(Platform, 'OS', { value: 'android' });
  const getInstallReferralCode = jest.fn().mockResolvedValue('play777');
  NativeModules.KnockReferral = { getInstallReferralCode };
  await Renderer.act(async () => {
    renderer = Renderer.create(<Harness />);
  });
  expect(pendingCode()).toBe('PLAY777');
  Renderer.act(() => {
    clearPendingReferralCode();
    renderer?.unmount();
  });
  await Renderer.act(async () => {
    renderer = Renderer.create(<Harness />);
  });
  expect(pendingCode()).toBe('');
  expect(getInstallReferralCode).toHaveBeenCalledTimes(1);
  expect(recordReferralOpen).not.toHaveBeenCalled();
});
