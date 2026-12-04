let mockNetworkChanged: (network: any) => void;
const mockUnsubscribe = jest.fn();
jest.mock('@react-native-community/netinfo', () => ({ addEventListener: (listener: any) => {
  mockNetworkChanged = listener;
  return mockUnsubscribe;
} }));
import React from 'react';
import Renderer from 'react-test-renderer';
import { canPrepareAdjacentClip, useClipPreload } from './useClipPreload';

test('prepares on Wi-Fi and metered 4G/5G, and stops offline', () => {
  const network = { type: 'wifi', isConnected: true, isInternetReachable: true, details: { strength: 90 } };
  expect(canPrepareAdjacentClip(network as any)).toBe(true);
  expect(canPrepareAdjacentClip({ ...network, isConnected: false } as any)).toBe(false);
  expect(canPrepareAdjacentClip({ ...network, type: 'cellular', details: { cellularGeneration: '5g', isConnectionExpensive: true } } as any)).toBe(true);
});

test('subscribes to connectivity, gates background playback and releases the listener', () => {
  let allowed = false;
  const Probe = ({ enabled }: { enabled: boolean }) => { allowed = useClipPreload(enabled); return null; };
  let tree: Renderer.ReactTestRenderer;
  Renderer.act(() => { tree = Renderer.create(React.createElement(Probe, { enabled: true })); });
  expect(allowed).toBe(false);
  Renderer.act(() => mockNetworkChanged({ type: 'wifi', isConnected: true, details: {} }));
  expect(allowed).toBe(true);
  Renderer.act(() => tree.update(React.createElement(Probe, { enabled: false })));
  expect(allowed).toBe(false);
  Renderer.act(() => tree.unmount());
  expect(mockUnsubscribe).toHaveBeenCalled();
});

