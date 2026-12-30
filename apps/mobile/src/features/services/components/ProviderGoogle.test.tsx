import React from 'react';
import { AppState, Linking, Text, View } from 'react-native';
import Renderer, { act } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiRequest } from '@/shared/api/client';
import { GoogleRating } from '@/shared/components/GoogleRating';
import { ScrollVisibility } from '@/shared/components/ScrollVisibility';
import { LiveDirectoryCard, MarketplaceRating } from './ProviderGoogle';

jest.mock('@/shared/api/client', () => ({ apiRequest: jest.fn() }));
jest.mock('@/shared/api/config', () => ({ isApiEnabled: true }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock(
  '@/shared/hooks/useTheme',
  () => require('@/test/componentMocks').themeModule,
);

const id = 'a0000000-0000-4000-8000-000000000001';
const google = {
  enabled: true,
  rating: 4.1,
  userRatingCount: 4900,
  googleMapsUri: 'https://maps.google.com/?cid=1',
  photo: null,
};
let tree: Renderer.ReactTestRenderer;
beforeEach(() => {
  jest.useFakeTimers();
  Object.defineProperty(AppState, 'currentState', {
    configurable: true,
    value: 'active',
  });
  (apiRequest as jest.Mock).mockReset().mockResolvedValue(google);
});
afterEach(() => {
  act(() => tree?.unmount());
  jest.restoreAllMocks();
  jest.useRealTimers();
});
test('waits until visible, shares a live response by provider ID and opens the correct Maps link', async () => {
  let y = 5000;
  jest
    .spyOn(require('react-native'), 'useWindowDimensions')
    .mockReturnValue({ height: 800, width: 400, scale: 1, fontScale: 1 });
  const listeners = new Set<() => void>();
  const client = new QueryClient();
  act(() => {
    tree = Renderer.create(
      <QueryClientProvider client={client}>
        <ScrollVisibility.Provider value={listeners}>
          <LiveDirectoryCard id={id}>
            {data => <GoogleRating google={data} />}
          </LiveDirectoryCard>
          <LiveDirectoryCard id={id}>
            {data => <GoogleRating google={data} />}
          </LiveDirectoryCard>
        </ScrollVisibility.Provider>
      </QueryClientProvider>,
    );
  });
  for (const node of tree.root.findAllByType(View)) {
    node.instance.measureInWindow = (
      callback: (x: number, y: number, w: number, h: number) => void,
    ) => callback(1, y, 200, 100);
  }
  expect(listeners.size).toBe(2);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(500);
  });
  expect(apiRequest).not.toHaveBeenCalled();
  y = 100;
  await act(async () => {
    listeners.forEach(check => check());
  });
  await act(async () => {
    await jest.advanceTimersByTimeAsync(50);
  });
  expect(apiRequest).toHaveBeenCalledTimes(1);
  expect(apiRequest).toHaveBeenCalledWith(
    '/v1/service-directory/' + id + '/google',
    expect.anything(),
  );
  expect(client.getQueryCache().getAll()[0].meta?.persist).toBe(false);
  expect(JSON.stringify(tree.toJSON())).toContain('4.1 ★ · 4,900 reviews');
  const open = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
  const stopPropagation = jest.fn();
  tree.root.findAllByType(Text)[0].props.onPress({ stopPropagation });
  expect(stopPropagation).toHaveBeenCalled();
  expect(open).toHaveBeenCalledWith(google.googleMapsUri);
});
test('registered profiles use the marketplace identity and omit disabled or absent data', async () => {
  const client = new QueryClient();
  const show = (provider: string) =>
    act(() => {
      const view = (
        <QueryClientProvider client={client}>
          <MarketplaceRating id={provider} detail />
        </QueryClientProvider>
      );
      if (tree?.toJSON()) tree.update(view);
      else tree = Renderer.create(view);
    });
  show(id);
  await act(async () => {
    await jest.advanceTimersByTimeAsync(50);
  });
  expect(apiRequest).toHaveBeenCalledWith(
    '/v1/marketplace/providers/' + id + '/google-reviews',
    expect.anything(),
  );
  expect(JSON.stringify(tree.toJSON())).toContain('Google Maps');
  (apiRequest as jest.Mock).mockResolvedValue({ ...google, enabled: false });
  show(id.replace(/1$/, '2'));
  await act(async () => {
    await jest.advanceTimersByTimeAsync(50);
  });
  expect(tree.toJSON()).toBeNull();
});
