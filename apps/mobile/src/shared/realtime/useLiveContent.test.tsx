import React from 'react';
import { QueryClient, QueryClientProvider, QueryObserver } from '@tanstack/react-query';
import { AppState, type AppStateStatus } from 'react-native';
import Renderer, { act } from 'react-test-renderer';
import { useLiveContentSync } from './useLiveContent';

jest.mock('@/shared/api/client', () => ({ getApiToken: () => 'test-token' }));
jest.mock('@/shared/api/config', () => ({ getApiBaseUrl: () => 'https://example.test', isApiEnabled: true }));
jest.mock('@/shared/services/auth/authService', () => ({ readStoredSession: () => null }));
jest.mock('@/features/messages/groupInbox', () => ({ groupChatKeys: {} }));

class TestStream {
  responseText = '';
  onprogress?: () => void;
  open = jest.fn();
  setRequestHeader = jest.fn();
  send = jest.fn();
  abort = jest.fn();

  emit(event: string, data: Record<string, unknown> = {}) {
    this.responseText += `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    this.onprogress?.();
  }
}

function Sync() {
  useLiveContentSync(true);
  return null;
}

test('reconnects once and retains loaded Clips while the server rechecks them', async () => {
  const streams: TestStream[] = [];
  const originalXhr = global.XMLHttpRequest;
  global.XMLHttpRequest = class extends TestStream {
    constructor() {
      super();
      streams.push(this);
    }
  } as unknown as typeof XMLHttpRequest;
  let stateChanged!: (state: AppStateStatus) => void;
  const previousState = AppState.currentState;
  AppState.currentState = 'active';
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
    stateChanged = listener;
    return { remove: jest.fn() };
  });

  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } });
  const key = ['reels', 'feed', 'test'];
  const loaded = { pages: [{ items: [{ id: 'one' }, { id: 'two' }] }], pageParams: [null] };
  client.setQueryData(key, loaded);
  let complete!: (data: typeof loaded) => void;
  const queryFn = jest.fn().mockResolvedValueOnce(loaded).mockImplementationOnce(
    () => new Promise<typeof loaded>(resolve => { complete = resolve; }),
  );
  const observer = new QueryObserver(client, { queryKey: key, queryFn, staleTime: Infinity });
  const unsubscribe = observer.subscribe(() => undefined);
  let renderer!: Renderer.ReactTestRenderer;
  try {
    await act(async () => {
      renderer = Renderer.create(<QueryClientProvider client={client}><Sync /></QueryClientProvider>);
    });
    await act(async () => { streams[0].emit('ready'); });
    expect(queryFn).toHaveBeenCalledTimes(1);

    stateChanged('inactive');
    stateChanged('background');
    stateChanged('active');
    expect(streams).toHaveLength(2);
    expect(queryFn).toHaveBeenCalledTimes(1);
    streams[1].emit('ready');
    streams[1].emit('ready');
    expect(queryFn).toHaveBeenCalledTimes(2);
    expect(observer.getCurrentResult()).toMatchObject({ data: loaded, isRefetching: true, isLoading: false });
    await act(async () => { complete(loaded); });
    expect(client.getQueryData(key)).toBe(loaded);
  } finally {
    act(() => renderer?.unmount());
    unsubscribe();
    client.clear();
    global.XMLHttpRequest = originalXhr;
    AppState.currentState = previousState;
    jest.restoreAllMocks();
  }
});

test('post removal aborts stale discovery requests and evicts every matching tile while retaining other media and cursors', async () => {
  let stream!: TestStream;
  const originalXhr = global.XMLHttpRequest;
  global.XMLHttpRequest = class extends TestStream {
    constructor() { super(); stream = this; }
  } as unknown as typeof XMLHttpRequest;
  const previousState = AppState.currentState;
  AppState.currentState = 'active';
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } });
  const key = ['content', 'posts', 'clip', 'discovery', '', 'personal', 'viewer'];
  const otherKey = ['content', 'posts', 'flash', 'discovery', 'caption', 'business', 'other'];
  const item = { id: 'keep', media: [{ url: 'https://media/signed' }] };
  const loaded = { pages: [{ items: [item, { id: 'deleted' }], nextCursor: 'next' }], pageParams: [undefined] };
  client.setQueryData(key, loaded);
  client.setQueryData(otherKey, loaded);
  const unaffectedKey = ['content', 'posts', 'clip', 'discovery', 'unrelated', 'personal', 'viewer'];
  const unaffected = { pages: [{ items: [item], nextCursor: null }] };
  client.setQueryData(unaffectedKey, unaffected);
  let signal!: AbortSignal;
  const olderRequest = client.fetchQuery({
    queryKey: key,
    queryFn: context => {
      signal = context.signal;
      return new Promise<typeof loaded>(() => undefined);
    },
  }).catch(() => undefined);
  let renderer!: Renderer.ReactTestRenderer;
  try {
    await act(async () => { renderer = Renderer.create(<QueryClientProvider client={client}><Sync /></QueryClientProvider>); });
    await act(async () => { stream.emit('post.removed', { id: 'deleted', format: 'clip' }); });
    expect(signal.aborted).toBe(true);
    await olderRequest;
    for (const queryKey of [key, otherKey]) {
      expect(client.getQueryData<any>(queryKey)).toMatchObject({ pages: [{ items: [item], nextCursor: 'next' }], pageParams: [undefined] });
      expect(client.getQueryData<any>(queryKey).pages[0].items[0]).toBe(item);
    }
    expect(client.getQueryData(unaffectedKey)).toBe(unaffected);
    const flashKey = ['content', 'posts', 'flash', 'api', 'personal', 'viewer'];
    client.setQueryData(flashKey, [item]);
    client.setQueryData(key, client.getQueryData(key));
    await act(async () => { stream.emit('post.published', { id: 'new', format: 'flash' }); });
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    expect(client.getQueryState(flashKey)?.isInvalidated).toBe(false);
  } finally {
    act(() => renderer?.unmount());
    client.clear();
    global.XMLHttpRequest = originalXhr;
    AppState.currentState = previousState;
    jest.restoreAllMocks();
  }
});
