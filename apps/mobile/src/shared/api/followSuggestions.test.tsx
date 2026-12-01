import type { FollowSuggestion, FollowSuggestionsSurface } from '@anticlock/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import React from 'react';
import Renderer, { act } from 'react-test-renderer';
import { ApiError, apiRequest } from './client';
import { useFollowSuggestionActions, useFollowSuggestions } from './followSuggestions';
import type { ProfileRef } from './profileFollows';

jest.mock('@/shared/publishing/useActiveProfile', () => ({ useActiveProfile: () => ({ active: null }) }));
jest.mock('./client', () => ({ ...jest.requireActual('./client'), apiRequest: jest.fn() }));

const request = jest.mocked(apiRequest);
const viewer = { id: '90000000-0000-4000-8000-000000000001', type: 'personal' } as const;
const business = { id: '90000000-0000-4000-8000-000000000002', type: 'business' } as const;
const item = (ordinal: number): FollowSuggestion => ({
  profile: {
    id: `80000000-0000-4000-8000-00000000000${ordinal}`, type: 'personal',
    displayName: `Suggestion ${ordinal}`, handle: `suggestion${ordinal}`, avatarUrl: null, verified: false,
  },
  followStatus: 'not_following',
});
const first = item(1);
const counts = { followers: 1, following: 1, pendingRequests: 0 };
const choice = (isPrivate: boolean) => ({ data: {
  relationship: {
    followStatus: isPrivate ? 'requested' : 'following', canFollow: true, isBlocked: false,
    isFollowing: !isPrivate, isRequested: isPrivate, canMessage: !isPrivate, canViewContent: !isPrivate,
  },
  followedCounts: counts, followerCounts: counts,
} });

type Snapshot = { list: ReturnType<typeof useFollowSuggestions>; actions: ReturnType<typeof useFollowSuggestionActions> };
const snapshots = new Map<FollowSuggestionsSurface, Snapshot>();
let client: QueryClient;
let tree: Renderer.ReactTestRenderer;

function Probe({ surface, as = viewer, seed }: { surface: FollowSuggestionsSurface; as?: ProfileRef; seed?: ProfileRef }) {
  const list = useFollowSuggestions(as, surface, 8, seed);
  const actions = useFollowSuggestionActions(as);
  snapshots.set(surface, { list, actions });
  return null;
}

const read = (surface: FollowSuggestionsSurface) => snapshots.get(surface)!;
const rows = (surface: FollowSuggestionsSurface) => {
  const { list, actions } = read(surface);
  return actions.visibleItems(list.data?.pages);
};
const page = (items = [first], nextCursor: string | null = null) => ({ items, nextCursor });
const wrap = (children: React.ReactNode) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;

async function settle() {
  await act(async () => {
    for (let i = 0; i < 5; i++) {
      await Promise.resolve();
      jest.advanceTimersByTime(1);
    }
  });
}

async function render(children: React.ReactNode) {
  await act(async () => { tree = Renderer.create(wrap(children)); });
  await settle();
}

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['queueMicrotask'] });
  request.mockReset();
  snapshots.clear();
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } });
});

afterEach(() => {
  act(() => tree?.unmount());
  client.clear();
  jest.useRealTimers();
});

test('similar pages are scoped to the viewer and seed and repeated entries keep their first position', async () => {
  const second = item(2);
  const third = item(3);
  request.mockResolvedValueOnce(page([first, second], 'next+cursor'))
    .mockResolvedValueOnce(page([second, third]));
  await render(<Probe surface="similar" as={business} seed={first.profile} />);
  expect(read('similar').list.hasNextPage).toBe(true);
  await act(async () => { await read('similar').list.fetchNextPage(); });
  await settle();
  const url = new URL(request.mock.calls[1][0], 'https://knock.invalid');
  expect(url.searchParams.get('surface')).toBe('similar');
  expect(url.searchParams.get('viewerProfileType')).toBe('business');
  expect(url.searchParams.get('viewerProfileId')).toBe(business.id);
  expect(url.searchParams.get('seedProfileId')).toBe(first.profile.id);
  expect(url.searchParams.get('seedProfileType')).toBe('personal');
  expect(url.searchParams.get('cursor')).toBe('next+cursor');
  expect(rows('similar')).toEqual([first, second, third]);
});

test.each([[true, 'requested'], [false, 'following']])('preserves a confirmed private=%s card across surfaces until refresh', async (privateAccount, status) => {
  request.mockResolvedValueOnce(page()).mockResolvedValueOnce(page()).mockResolvedValueOnce(choice(privateAccount));
  await render(<><Probe surface="flash" /><Probe surface="search" /></>);
  expect(rows('flash')).toEqual([first]);
  expect(rows('search')).toEqual([first]);
  await act(async () => {
    await Promise.all([read('flash').actions.follow(first.profile), read('search').actions.follow(first.profile)]);
  });
  await settle();
  expect(request.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
  expect(JSON.parse(String(request.mock.calls[2][1]?.body))).toEqual(expect.objectContaining({
    source: 'suggestion', followerProfileId: viewer.id, followedProfileId: first.profile.id,
  }));
  expect(rows('flash').map(row => row.followStatus)).toEqual([status]);
  expect(rows('search').map(row => row.followStatus)).toEqual([status]);
  request.mockResolvedValueOnce(page([]));
  await act(async () => { await read('flash').list.refetch(); });
  await settle();
  expect(rows('flash')).toEqual([]);
  expect(rows('search').map(row => row.followStatus)).toEqual([status]);
});

test('follow errors preserve the button unless stale eligibility makes the suggestion unavailable', async () => {
  request.mockResolvedValueOnce(page()).mockResolvedValueOnce(page())
    .mockRejectedValueOnce(new Error('Offline'))
    .mockRejectedValueOnce(new ApiError(404, 'follow_suggestion_unavailable', 'Unavailable'));
  await render(<><Probe surface="flash" /><Probe surface="search" as={business} /></>);
  await act(async () => { await read('flash').actions.follow(first.profile); });
  await settle();
  expect(rows('flash')).toEqual([first]);
  expect(read('flash').actions.didFollowFail(first.profile)).toBe(true);
  await act(async () => { await read('flash').actions.follow(first.profile); });
  await settle();
  expect(rows('flash')).toEqual([]);
  expect(rows('search')).toEqual([first]);
});

test('hides across surfaces immediately and queues a fast Undo behind the dismissal write', async () => {
  let confirmHide!: (value: { ok: true }) => void;
  request.mockResolvedValueOnce(page()).mockResolvedValueOnce(page())
    .mockImplementationOnce(() => new Promise(resolve => { confirmHide = resolve; }))
    .mockResolvedValueOnce({ ok: true });
  await render(<><Probe surface="flash" /><Probe surface="search" /></>);
  let hide!: Promise<void>;
  await act(async () => { hide = read('flash').actions.dismiss(first.profile); });
  await settle();
  expect(rows('flash')).toEqual([]);
  expect(rows('search')).toEqual([]);
  expect(read('search').actions.notice?.kind).toBe('hidden');
  await act(async () => { await read('search').actions.undo(first.profile); });
  await settle();
  expect(rows('flash')).toEqual([first]);
  expect(rows('search')).toEqual([first]);
  expect(read('search').actions.isUndoing(first.profile)).toBe(true);
  expect(request.mock.calls.filter(([, init]) => init?.method).map(([, init]) => init?.method)).toEqual(['PUT']);
  await act(async () => { confirmHide({ ok: true }); await hide; });
  await settle();
  expect(request.mock.calls.filter(([, init]) => init?.method).map(([, init]) => init?.method)).toEqual(['PUT', 'DELETE']);
  expect(read('search').actions.isUndoing(first.profile)).toBe(false);
});
