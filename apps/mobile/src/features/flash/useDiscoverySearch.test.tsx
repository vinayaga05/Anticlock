import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { apiRequest } from '@/shared/api/client';
import { useDiscoveryCommerce, useDiscoveryPosts, type DiscoveryViewer } from './useDiscoverySearch';

let mockToken: string | undefined = 'token';
jest.mock('@/shared/api/client', () => ({ apiRequest: jest.fn(), getApiToken: () => mockToken }));
jest.mock('@/shared/api/config', () => ({ isApiEnabled: true }));
const request = jest.mocked(apiRequest);
const viewer = { id: 'viewer-a', type: 'personal' as const };
let posts: ReturnType<typeof useDiscoveryPosts>;
let commerce: ReturnType<typeof useDiscoveryCommerce>;
let tree: Renderer.ReactTestRenderer | undefined;
let client: QueryClient;
type Props = { term?: string; viewer?: DiscoveryViewer; filter?: string; mode?: 'posts' | 'commerce'; format?: 'clip' | 'flash'; enabled?: boolean };
function Probe({ term = 'yoga', viewer: active = viewer, filter = 'courses', mode = 'commerce', format = 'clip', enabled = true }: Props) {
  posts = useDiscoveryPosts(format, term, active, enabled && mode === 'posts');
  commerce = useDiscoveryCommerce(term, active, enabled && mode === 'commerce', filter);
  return null;
}
function view(props: Props = {}) { return <QueryClientProvider client={client}><Probe {...props} /></QueryClientProvider>; }
async function flush() {
  for (let index = 0; index < 10; index++) await Promise.resolve();
  jest.advanceTimersByTime(1);
  for (let index = 0; index < 5; index++) await Promise.resolve();
}
async function render(props: Props = {}) {
  await act(async () => {
    if (tree) tree.update(view(props));
    else tree = Renderer.create(view(props));
    await flush();
  });
  await act(async () => { await flush(); });
}
beforeEach(() => {
  jest.useFakeTimers();
  request.mockReset();
  mockToken = 'token';
  tree = undefined;
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
});
afterEach(() => {
  act(() => tree?.unmount());
  client.clear();
  jest.useRealTimers();
});

test('courses map their name and append the next cursor without querying other commerce kinds', async () => {
  request.mockResolvedValueOnce({ courses: [{ id: 'course-1', name: 'Yoga basics' }], nextCursor: 'cursor+2' });
  await render();
  expect(request).toHaveBeenCalledTimes(1);
  expect(String(request.mock.calls[0][0])).toContain('/v1/courses?');
  const first = new URL(String(request.mock.calls[0][0]), 'https://api.test');
  expect(first.searchParams.get('search')).toBe('yoga');
  expect(first.searchParams.get('viewerProfileId')).toBe('viewer-a');
  expect(first.searchParams.get('viewerProfileType')).toBe('personal');
  expect(commerce[2].data?.pages[0].items).toEqual([{ id: 'course-1', title: 'Yoga basics' }]);
  expect(commerce[2].hasNextPage).toBe(true);
  request.mockResolvedValueOnce({ courses: [{ id: 'course-2', name: 'Yoga progression' }], nextCursor: null });
  await act(async () => { await commerce[2].fetchNextPage({ cancelRefetch: false }); await flush(); });
  await act(async () => { await flush(); });
  const second = new URL(String(request.mock.calls[1][0]), 'https://api.test');
  expect(second.searchParams.get('cursor')).toBe('cursor+2');
  expect(commerce[2].data?.pages.flatMap(page => page.items)).toEqual([
    { id: 'course-1', title: 'Yoga basics' }, { id: 'course-2', title: 'Yoga progression' },
  ]);
  expect(commerce[2].hasNextPage).toBe(false);
});

test('commerce cache separates terms and publisher profiles and reuses a fresh prior query', async () => {
  request.mockImplementation(async path => {
    const url = new URL(String(path), 'https://api.test');
    const id = `${url.searchParams.get('viewerProfileId')}:${url.searchParams.get('search')}`;
    return { courses: [{ id, name: id }], nextCursor: null } as any;
  });
  await render();
  expect(commerce[2].data?.pages[0].items[0].id).toBe('viewer-a:yoga');
  await render({ term: 'pilates' });
  expect(commerce[2].data?.pages[0].items[0].id).toBe('viewer-a:pilates');
  await render({ term: 'pilates', viewer: { id: 'viewer-b', type: 'business' } });
  expect(commerce[2].data?.pages[0].items[0].id).toBe('viewer-b:pilates');
  await render();
  expect(commerce[2].data?.pages[0].items[0].id).toBe('viewer-a:yoga');
  expect(request).toHaveBeenCalledTimes(3);
});

test('posts preserve discovery, filter caption and hashtag matches, and forward pagination', async () => {
  const caption = { id: 'caption-match', caption: 'Evening YOGA practice', hashtags: [] };
  const hashtag = { id: 'tag-match', caption: 'Daily practice', hashtags: ['YogaAtHome'] };
  const unrelated = { id: 'unrelated', caption: 'Coffee break', hashtags: ['morning'] };
  request.mockResolvedValueOnce({ items: [caption, hashtag, unrelated], nextCursor: 'page-two' });
  await render({ mode: 'posts', term: 'yOgA' });
  expect(posts.data?.pages[0].items.map(item => item.id)).toEqual(['caption-match', 'tag-match']);
  expect(posts.hasNextPage).toBe(true);
  request.mockResolvedValueOnce({ items: [unrelated], nextCursor: null });
  await act(async () => { await posts.fetchNextPage({ cancelRefetch: false }); await flush(); });
  await act(async () => { await flush(); });
  const next = new URL(String(request.mock.calls[1][0]), 'https://api.test');
  expect(next.searchParams.get('cursor')).toBe('page-two');
  expect(next.searchParams.get('format')).toBe('clip');
  expect(posts.data?.pages[1].items).toEqual([]);
  expect(posts.hasNextPage).toBe(false);
  request.mockResolvedValueOnce({ items: [unrelated], nextCursor: null });
  await render({ mode: 'posts', term: '' });
  expect(posts.data?.pages[0].items).toEqual([unrelated]);
});

test('leading hashtag search matches tags case insensitively even when deployed API ignores search', async () => {
  request.mockResolvedValue({ data: [
    { id: 'match', caption: 'Practice', hashtags: ['TravelYoga'] },
    { id: 'caption', caption: 'Yoga in the park', hashtags: [] },
    { id: 'unrelated', caption: 'Basketball', hashtags: [] },
  ], nextCursor: null });
  await render({ mode: 'posts', term: '#YOGA' });
  expect(posts.data?.pages[0].items.map(item => item.id)).toEqual(['match', 'caption']);
});

test('stops automatic post paging when the server repeats a cursor', async () => {
  request.mockResolvedValueOnce({ items: [], nextCursor: 'repeated-cursor' });
  await render({ mode: 'posts' });
  expect(posts.hasNextPage).toBe(true);

  request.mockResolvedValueOnce({ items: [], nextCursor: 'repeated-cursor' });
  await act(async () => { await posts.fetchNextPage({ cancelRefetch: false }); await flush(); });
  await act(async () => { await flush(); });
  expect(posts.hasNextPage).toBe(false);
});

test('posts cache separates format, term and profile and reuses fresh data on return', async () => {
  request.mockImplementation(async path => {
    const url = new URL(String(path), 'https://api.test');
    const id = `${url.searchParams.get('format')}:${url.searchParams.get('viewerProfileId')}:${url.searchParams.get('search')}`;
    return { items: [{ id, caption: 'Yoga pilates', hashtags: [] }], nextCursor: null } as any;
  });
  await render({ mode: 'posts' });
  expect(posts.data?.pages[0].items[0].id).toBe('clip:viewer-a:yoga');
  await render({ mode: 'posts', format: 'flash' });
  expect(posts.data?.pages[0].items[0].id).toBe('flash:viewer-a:yoga');
  await render({ mode: 'posts', term: 'pilates' });
  expect(posts.data?.pages[0].items[0].id).toBe('clip:viewer-a:pilates');
  await render({ mode: 'posts', viewer: { id: 'viewer-b', type: 'business' } });
  expect(posts.data?.pages[0].items[0].id).toBe('clip:viewer-b:yoga');
  await render({ mode: 'posts' });
  expect(posts.data?.pages[0].items[0].id).toBe('clip:viewer-a:yoga');
  expect(request).toHaveBeenCalledTimes(4);
});

test('irrelevant filters and missing authentication do not start discovery requests', async () => {
  await render({ filter: 'people' });
  expect(request).not.toHaveBeenCalled();
  mockToken = undefined;
  await render({ mode: 'posts' });
  expect(request).not.toHaveBeenCalled();
});
