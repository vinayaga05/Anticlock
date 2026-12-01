import { createContentLikeCoordinator } from './contentLikeCoordinator';

type Result = { liked: boolean; likeCount: number };
const baseline = { reaction: null, count: 4 };
const target = { id: 'post', key: 'account:post', remote: true, matchesSession: () => true };
const timeout = new Error('timeout');

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((success, failure) => { resolve = success; reject = failure; });
  return { promise, resolve, reject };
}

function setup() {
  const write = jest.fn<Promise<Result>, [typeof target, boolean]>();
  const read = jest.fn<Promise<Result>, [typeof target]>();
  const { request, store, beginRead } = createContentLikeCoordinator({ write, read, uncertain: error => error === timeout });
  return { write, read, request, beginRead, state: () => store.getState()[target.key] };
}

async function flush() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

it('coalesces Like, Unlike, Like and repeated explicit likes while the first write is pending', async () => {
  const pending = deferred<Result>();
  const { write, request, state } = setup();
  write.mockReturnValue(pending.promise);
  request(target, baseline, 'like');
  request(target, baseline, null);
  expect(state()).toMatchObject({ liked: false, count: 4, pending: true });
  request(target, baseline, 'like');
  request(target, baseline, 'like');
  expect(state()).toMatchObject({ liked: true, count: 5, pending: true });
  expect(write).toHaveBeenCalledTimes(1);
  pending.resolve({ liked: true, likeCount: 7 });
  await flush();
  const confirmed = state();
  request(target, baseline, 'like');
  expect(write).toHaveBeenCalledTimes(1);
  expect(state()).toBe(confirmed);
  expect(state()).toMatchObject({ liked: true, count: 7, pending: false, failed: false });
});

it('serializes a newer Unlike behind Like and never displays the older liked state again', async () => {
  const first = deferred<Result>();
  const second = deferred<Result>();
  const { write, request, state } = setup();
  write.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  request(target, baseline, 'like');
  request(target, baseline, null);
  expect(write.mock.calls.map(([, liked]) => liked)).toEqual([true]);
  first.resolve({ liked: true, likeCount: 7 });
  await flush();
  expect(write.mock.calls.map(([, liked]) => liked)).toEqual([true, false]);
  expect(state()).toMatchObject({ liked: false, count: 6, pending: true });
  second.resolve({ liked: false, likeCount: 6 });
  await flush();
  expect(state()).toMatchObject({ liked: false, count: 6, pending: false });
});

it('rolls a failed latest action back to the confirmed icon and count', async () => {
  const first = deferred<Result>();
  const second = deferred<Result>();
  const { write, read, request, state } = setup();
  write.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  request(target, baseline, 'like');
  request(target, baseline, null);
  first.resolve({ liked: true, likeCount: 7 });
  await flush();
  second.reject(new Error('rejected'));
  await flush();
  expect(read).not.toHaveBeenCalled();
  expect(state()).toMatchObject({ liked: true, count: 7, pending: false, failed: true });
});

it('reads the post before sending newer intent when the previous write timed out', async () => {
  const first = deferred<Result>();
  const refreshed = deferred<Result>();
  const { write, read, request, state } = setup();
  write.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ liked: false, likeCount: 7 });
  read.mockReturnValueOnce(refreshed.promise);
  request(target, baseline, 'like');
  first.reject(timeout);
  await flush();
  request(target, baseline, null);
  expect(read).toHaveBeenCalledTimes(1);
  expect(write).toHaveBeenCalledTimes(1);
  refreshed.resolve({ liked: true, likeCount: 8 });
  await flush();
  expect(write.mock.calls.map(([, liked]) => liked)).toEqual([true, false]);
  expect(state()).toMatchObject({ liked: false, count: 7, pending: false, failed: false });
});

it('requires a fresh read on retry when the first recovery attempt could not reach the server', async () => {
  const { write, read, request, state } = setup();
  write.mockRejectedValueOnce(timeout).mockResolvedValueOnce({ liked: true, likeCount: 7 });
  read.mockRejectedValueOnce(timeout).mockResolvedValueOnce({ liked: false, likeCount: 6 });
  request(target, baseline, 'like');
  await flush();
  expect(state()).toMatchObject({ liked: false, count: 4, pending: false, failed: true });
  request(target, baseline, 'like');
  expect(read).toHaveBeenCalledTimes(2);
  expect(write).toHaveBeenCalledTimes(1);
  await flush();
  expect(state()).toMatchObject({ liked: true, count: 7, pending: false, failed: false });
});

it('preserves the Flash reaction kind without moving the total or writing the same like bit again', () => {
  const { write, request, state } = setup();
  request(target, { reaction: 'like', count: 4 }, 'support');
  expect(write).not.toHaveBeenCalled();
  expect(state()).toMatchObject({ reaction: 'support', liked: true, count: 4, pending: false });
});

it('uses fresh feed counts without applying reads that started before the latest confirmation', async () => {
  const pending = deferred<Result>();
  const { write, request, beginRead, state } = setup();
  write.mockReturnValue(pending.promise);
  const staleFeed = beginRead();
  request(target, baseline, 'like');
  const inFlightFeed = beginRead();
  inFlightFeed(target, { liked: false, likeCount: 4 });
  expect(state()).toMatchObject({ liked: true, count: 5, pending: true });
  pending.resolve({ liked: true, likeCount: 5 });
  await flush();

  const slowFeed = beginRead();
  const freshFeed = beginRead();
  freshFeed(target, { liked: true, likeCount: 8 });
  staleFeed(target, { liked: false, likeCount: 4 });
  inFlightFeed(target, { liked: false, likeCount: 4 });
  slowFeed(target, { liked: true, likeCount: 6 });
  expect(state()).toMatchObject({ liked: true, count: 8, pending: false, failed: false });

  beginRead()(target, { liked: false, likeCount: 7 });
  expect(state()).toMatchObject({ liked: false, count: 7, pending: false, failed: false });
});
