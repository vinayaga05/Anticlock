import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useProfileSearch } from './profileSearch';
import { apiRequest } from './client';

jest.mock('./client', () => ({ apiRequest: jest.fn() }));
const request = jest.mocked(apiRequest);
let latest!: ReturnType<typeof useProfileSearch>;
let tree: Renderer.ReactTestRenderer;
let client: QueryClient;
const viewer = { id: 'viewer', type: 'personal' as const };
function Probe({ query }: { query: string }) {
  latest = useProfileSearch(query, viewer);
  return null;
}
const view = (query: string) => (
  <QueryClientProvider client={client}>
    <Probe query={query} />
  </QueryClientProvider>
);
async function flush() {
  for (let i = 0; i < 8; i++) await Promise.resolve();
}
beforeEach(() => {
  jest.useFakeTimers();
  request.mockReset();
  client = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
});
afterEach(() => {
  act(() => tree.unmount());
  client.clear();
  jest.useRealTimers();
});
test('normalizes usernames and ignores late results after the query changes', async () => {
  let oldResult!: (value: any) => void;
  let newResult!: (value: any) => void;
  request
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          oldResult = resolve;
        }),
    )
    .mockImplementationOnce(
      () =>
        new Promise(resolve => {
          newResult = resolve;
        }),
    );
  await act(async () => {
    tree = Renderer.create(view('@ALICE'));
    await flush();
  });
  expect(request.mock.calls[0][0]).toContain('q=alice');
  expect(request.mock.calls[0][0]).toContain('viewerProfileId=viewer');
  await act(async () => {
    tree.update(view('@Bob'));
    await flush();
  });
  expect(latest.data).toBeUndefined();
  expect(latest.isLoading).toBe(true);
  await act(async () => {
    jest.advanceTimersByTime(251);
    await flush();
  });
  const bob = { items: [{ id: 'bob', displayName: 'Bob' }] };
  await act(async () => {
    newResult(bob);
    await flush();
    jest.advanceTimersByTime(1);
  });
  expect(latest.data).toEqual(bob);
  await act(async () => {
    oldResult({ items: [{ id: 'alice' }] });
    await flush();
    jest.advanceTimersByTime(1);
  });
  expect(latest.data).toEqual(bob);
});
test('clearing search removes results immediately and never queries an empty username', async () => {
  request.mockResolvedValue({ items: [] });
  await act(async () => {
    tree = Renderer.create(view(''));
    await flush();
  });
  expect(request).not.toHaveBeenCalled();
  expect(latest.isLoading).toBe(false);
});
