import { QueryClient, useInfiniteQuery, useMutation } from '@tanstack/react-query';
import { apiRequest } from './client';
import { patchClipBookmark, useSavedClipsQuery, useSetClipSavedMutation } from './clipSaves';

let mockClient: QueryClient;
let mockAccount = 'viewer-1';
jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useInfiniteQuery: jest.fn(options => options),
  useQuery: jest.fn(options => options),
  useMutation: jest.fn(options => options),
  useQueryClient: () => mockClient,
}));
jest.mock('./client', () => ({ apiRequest: jest.fn(), getApiToken: () => `token-${mockAccount}` }));
jest.mock('./config', () => ({ isApiEnabled: true }));
jest.mock('@/shared/services/auth/authService', () => ({ readStoredSession: () => ({ token: `token-${mockAccount}`, user: { id: mockAccount } }) }));
const mutation = () => (useMutation as jest.Mock).mock.calls.at(-1)[0];
beforeEach(() => { jest.clearAllMocks(); mockAccount = 'viewer-1'; mockClient = new QueryClient(); });
afterEach(() => mockClient.clear());

test('bookmark cache changes preserve media/source objects and rollback only the affected clip', async () => {
  const source = { hlsUrl: 'https://media.test/one.m3u8' };
  const feed = { pages: [{ items: [{ id: 'one', saved: false, playback: source }, { id: 'two', saved: true }] }] };
  mockClient.setQueryData(['reels', 'feed'], feed);
  mockClient.setQueryData(['clip-save-status', mockAccount, 'one'], { saved: false });
  useSetClipSavedMutation();
  const input = { id: 'one', saved: true, previousSaved: false };
  await mutation().onMutate(input);
  const optimistic: any = mockClient.getQueryData(['reels', 'feed']);
  expect(optimistic.pages[0].items[0].saved).toBe(true);
  expect(optimistic.pages[0].items[0].playback).toBe(source);
  expect(optimistic.pages[0].items[1]).toBe(feed.pages[0].items[1]);
  expect(patchClipBookmark(feed, 'missing', true)).toBe(feed);
  mutation().onError(new Error('offline'), input);
  const rolledBack: any = mockClient.getQueryData(['reels', 'feed']);
  expect(rolledBack.pages[0].items.map((item: any) => item.saved)).toEqual([false, true]);
  expect(mockClient.getQueryData(['clip-save-status', mockAccount, 'one'])).toEqual({ saved: false });
});

test('server-acknowledged unsave removes the item from every cached saved page and updates the bookmark', async () => {
  mockClient.setQueryData(['saved-clips', mockAccount, 'personal'], { pages: [{ items: [{ id: 'one' }, { id: 'two' }], nextCursor: 'next' }], pageParams: [undefined] });
  (apiRequest as jest.Mock).mockResolvedValue({ saved: false });
  useSetClipSavedMutation();
  const input = { id: 'one', saved: false, previousSaved: true };
  const result = await mutation().mutationFn(input);
  mutation().onSuccess(result, input);
  const cached: any = mockClient.getQueryData(['saved-clips', mockAccount, 'personal']);
  expect(cached.pages[0].items.map((item: any) => item.id)).toEqual(['two']);
  expect(cached.pages[0].nextCursor).toBe('next');
  expect(apiRequest).toHaveBeenCalledWith('/v1/content/posts/one/save?', expect.objectContaining({ method: 'PUT', body: '{"saved":false}' }));
});

test('saved queries include account, viewer and cursor and ignore a late response from another session', async () => {
  useSavedClipsQuery({ type: 'business', id: 'business-1' });
  const options = (useInfiniteQuery as jest.Mock).mock.calls.at(-1)[0];
  expect(options.queryKey).toEqual(['saved-clips', 'viewer-1', 'business', 'business-1']);
  (apiRequest as jest.Mock).mockResolvedValue({ items: [], nextCursor: null });
  await options.queryFn({ pageParam: 'next+page', signal: new AbortController().signal });
  expect((apiRequest as jest.Mock).mock.calls[0][0]).toContain('cursor=next%2Bpage');
  (apiRequest as jest.Mock).mockImplementation(async () => { mockAccount = 'viewer-2'; return { items: [], nextCursor: null }; });
  await expect(options.queryFn({ signal: new AbortController().signal })).rejects.toThrow('account changed');
});

test('a queued action cannot save to a different account after account switching', async () => {
  useSetClipSavedMutation();
  const options = mutation();
  mockAccount = 'viewer-2';
  const input = { id: 'one', saved: true, previousSaved: false };
  await expect(options.onMutate(input)).rejects.toThrow('Sign in');
  await expect(options.mutationFn(input)).rejects.toThrow('Sign in');
  expect(apiRequest).not.toHaveBeenCalled();
});
