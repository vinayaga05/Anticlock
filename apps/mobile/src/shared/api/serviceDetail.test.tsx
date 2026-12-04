import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useServiceDetail } from './serviceDetail';
import { apiRequest } from './client';

let mockFocused = true;
jest.mock('@react-navigation/native', () => ({
  useIsFocused: () => mockFocused,
}));
jest.mock('./client', () => ({ apiRequest: jest.fn() }));
jest.mock('./config', () => ({ isApiEnabled: true }));

test('confirms ads by service ID and clears stale ads while checking a reopened service', async () => {
  jest.useFakeTimers();
  const client = new QueryClient();
  const request = jest.mocked(apiRequest);
  const ad = {
    id: 'banner',
    title: 'Published banner',
    imageUrl: 'https://example.test/ad.jpg',
  };
  let reopen!: (response: unknown) => void;
  request
    .mockResolvedValueOnce({ data: { id: 'service-a', ad } })
    .mockResolvedValueOnce({ data: { id: 'service-b', ad: null } })
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          reopen = resolve as typeof reopen;
        }),
    );

  let current!: ReturnType<typeof useServiceDetail>;
  function Probe({ id }: { id: string }) {
    current = useServiceDetail(id);
    return null;
  }
  const view = (id: string) => (
    <QueryClientProvider client={client}>
      <Probe id={id} />
    </QueryClientProvider>
  );
  async function flush() {
    await act(async () => {
      for (let i = 0; i < 8; i++) await Promise.resolve();
      jest.advanceTimersByTime(1);
    });
  }

  let renderer!: Renderer.ReactTestRenderer;
  try {
    act(() => {
      renderer = Renderer.create(view('service-a'));
    });
    await flush();
    expect(current.ad).toEqual(ad);
    act(() => renderer.update(view('service-b')));
    expect(current.ad).toBeNull();
    await flush();
    expect(current.ad).toBeNull();

    act(() => renderer.update(view('service-a')));
    expect(current.ad).toBeNull();
    expect(request.mock.calls.map(([path]) => path)).toEqual([
      '/v1/catalog/categories/service-a',
      '/v1/catalog/categories/service-b',
      '/v1/catalog/categories/service-a',
    ]);
    reopen({ data: { id: 'service-a', ad: null } });
    await flush();
    expect(current.ad).toBeNull();
  } finally {
    act(() => renderer?.unmount());
    client.clear();
    jest.useRealTimers();
  }
});
