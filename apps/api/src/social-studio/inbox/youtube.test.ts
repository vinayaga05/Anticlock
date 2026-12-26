import assert from 'node:assert/strict';
import test from 'node:test';
import { pollYoutube, type YoutubePollInput, type YoutubePollState } from './youtube.js';

const clock = new Date('2026-12-26T03:10:00Z');
const recentDate = '2026-12-26T03:07:30Z';
const olderDate = '2026-12-11T04:00:00Z';
const connection = {
  videoId: 'tracked-video',
  channelId: 'UC_business',
  accessToken: 'private-access-token',
};
const time = (offset: number) => new Date(clock.getTime() + offset);
const input = (
  state: YoutubePollState | null = null,
  overrides: Partial<YoutubePollInput> = {},
): YoutubePollInput => ({
  ...connection,
  maxRequests: 4,
  now: clock,
  state,
  ...overrides,
});
const deepState = (): YoutubePollState => ({
  version: 1,
  recentDueAt: time(300_000).toISOString(),
  deepDueAt: clock.toISOString(),
  watermark: clock.toISOString(),
  recent: null,
  deep: null,
  failures: 0,
});
const rawComment = (id: string, parentId?: string, date = recentDate) => ({
  id,
  snippet: {
    channelId: connection.channelId,
    videoId: connection.videoId,
    ...(parentId ? { parentId } : {}),
    textDisplay: 'Text for ' + id,
    authorDisplayName: 'Channel viewer',
    authorChannelId: { value: 'UC_viewer' },
    publishedAt: date,
    updatedAt: date,
  },
});
const rawThread = (id: string, totalReplyCount: number, replies = [], date = recentDate) => ({
  snippet: {
    channelId: connection.channelId,
    videoId: connection.videoId,
    isPublic: true,
    topLevelComment: rawComment(id, undefined, date),
    totalReplyCount,
  },
  replies: { comments: replies },
});
const failure = (status: number, reason: string, headers?: HeadersInit) =>
  Response.json(
    { error: { code: status, errors: [{ reason }], message: 'sensitive provider body' } },
    { status, headers },
  );

test('resumes page and reply cursors from persisted state, and only reconciles complete replies', async (t) => {
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (target: URL, init: RequestInit) => {
    const params = target.searchParams;
    assert.equal(target.origin, 'https://youtube.googleapis.com');
    assert.equal(params.get('textFormat'), 'plainText');
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + connection.accessToken);
    assert.equal(init.redirect, 'error');
    assert.ok(!target.href.includes(connection.accessToken));
    if (target.pathname.endsWith('/commentThreads')) {
      assert.equal(params.get('videoId'), connection.videoId);
      assert.equal(params.get('order'), 'time');
      assert.equal(params.get('moderationStatus'), 'published');
      if (params.get('pageToken') === 'threads-page-2') {
        calls.push('threads next');
        return Response.json({ items: [rawThread('older', 0, [], olderDate)] });
      }
      calls.push('threads first');
      return Response.json({ items: [rawThread('root', 3)], nextPageToken: 'threads-page-2' });
    }
    assert.equal(params.get('parentId'), 'root');
    if (params.get('pageToken') === 'replies-page-2') {
      calls.push('replies next');
      return Response.json({ items: [rawComment('r3', 'root')] });
    }
    calls.push('replies first');
    return Response.json({
      items: [rawComment('r1', 'root'), rawComment('r2', 'root')],
      nextPageToken: 'replies-page-2',
    });
  });

  const first = await pollYoutube(input(null, { maxRequests: 2 }));
  assert.deepEqual(
    first.comments.map((item) => item.id),
    ['root', 'r1', 'r2'],
  );
  assert.deepEqual(first.reconcile, []);
  assert.equal(first.state.recent?.reply?.next, 'replies-page-2');
  assert.equal(first.state.recent?.next, 'threads-page-2');

  const second = await pollYoutube(
    input(JSON.parse(JSON.stringify(first.state)), { maxRequests: 2, now: time(15_000) }),
  );
  assert.deepEqual(calls, ['threads first', 'replies first', 'replies next', 'threads next']);
  assert.deepEqual(
    second.comments.map((item) => item.id),
    ['r3', 'older'],
  );
  assert.deepEqual(second.reconcile.find((item) => item.parentId === 'root')?.seenIds, ['r1', 'r2', 'r3']);
  assert.ok(second.reconcile.every((item) => item.parentId !== null));
  assert.equal(second.state.watermark, clock.toISOString());
  assert.equal(second.state.recent, null);
});

test('keeps the provider thread ID and accepts dotted reply IDs without relaxing video ID validation', async (t) => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    calls++;
    assert.match(url.searchParams.get('fields') ?? '', /items\(id,snippet/);
    return Response.json({
      items: [
        {
          ...rawThread('top', 1),
          id: 'provider_thread',
          replies: { comments: [rawComment('top.reply_5', 'top')] },
        },
      ],
    });
  });
  const invalid = await pollYoutube(input(deepState(), { videoId: '../unrelated' }));
  assert.equal(invalid.status, 'needs_reconnect');
  assert.equal(calls, 0);
  const result = await pollYoutube(input(deepState(), { maxRequests: 1 }));
  assert.equal(calls, 1);
  assert.equal(result.comments[0]?.providerThreadId, 'provider_thread');
  assert.equal(result.comments[1]?.id, 'top.reply_5');
  assert.equal(result.comments[1]?.parentId, 'top');
  assert.equal(result.comments[1]?.providerThreadId, undefined);
});

test('overlap repairs a recent arrival and a complete deeper pass finds late replies on old threads', async (t) => {
  const state = deepState();
  state.recentDueAt = clock.toISOString();
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    calls += 1;
    if (url.pathname.endsWith('/comments')) {
      assert.equal(url.searchParams.get('parentId'), 'old-root');
      return Response.json({ items: [rawComment('late-reply', 'old-root')] });
    }
    // old-root has more replies than the embedded page. Avoid fanning out in the
    // recent scan and let the deeper pass explicitly reconcile its replies.
    return Response.json({
      items: [
        rawThread('late-arrival', 0, [], '2026-12-26T03:02:00Z'),
        rawThread('old-root', 6, [], olderDate),
      ],
    });
  });
  const result = await pollYoutube(input(state, { maxRequests: 3 }));
  assert.equal(calls, 3);
  assert.ok(result.comments.some((item) => item.id === 'late-arrival'));
  assert.ok(result.comments.some((item) => item.id === 'late-reply' && item.parentId === 'old-root'));
  assert.equal(result.comments.filter((item) => item.id === 'late-arrival').length, 1);
  assert.deepEqual(result.reconcile.find((item) => item.parentId === 'old-root')?.seenIds, ['late-reply']);
  assert.deepEqual(result.reconcile.find((item) => item.parentId === null)?.seenIds, [
    'late-arrival',
    'old-root',
  ]);
  assert.equal(result.nextPollAt, time(300_000).toISOString());
});

test('budget and rate-limit exits preserve completed pages without generating top-level deletions', async (t) => {
  let calls = 0;
  const quotaStub = t.mock.method(globalThis, 'fetch', async () => {
    calls += 1;
    return Response.json({ items: [rawThread('observed', 0)], nextPageToken: 'valid-cursor' });
  });
  let quota = 1;
  const first = await pollYoutube(input(deepState(), { takeQuota: async () => quota-- > 0 }));
  assert.equal(calls, 1);
  assert.equal(first.status, 'rate_limited');
  assert.equal(first.requests, 1);
  assert.equal(first.state.deep?.next, 'valid-cursor');
  assert.ok(first.reconcile.every((item) => item.parentId !== null));

  quotaStub.mock.mockImplementation(async (url: URL) => {
    assert.equal(url.searchParams.get('pageToken'), 'valid-cursor');
    return failure(429, 'userRateLimitExceeded', { 'Retry-After': '1200' });
  });
  const resumeAt = new Date(first.nextPollAt);
  const resumed = await pollYoutube(
    input(
      {
        ...first.state,
        recentDueAt: new Date(resumeAt.getTime() + 60_000).toISOString(),
      },
      { now: resumeAt },
    ),
  );
  assert.equal(resumed.status, 'rate_limited');
  assert.equal(resumed.state.deep?.next, 'valid-cursor');
  assert.ok(Date.parse(resumed.nextPollAt) >= resumeAt.getTime() + 1_200_000);
  assert.doesNotMatch(JSON.stringify(resumed), /sensitive provider body|private-access-token/);
});

test('rejects comments for a different video and never treats commentsDisabled as an empty snapshot', async (t) => {
  const otherVideo = rawThread('it-belongs-to-someone-else', 0);
  otherVideo.snippet.videoId = 'another-video';
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({ items: [otherVideo] }));
  const invalid = await pollYoutube(input(deepState(), { maxRequests: 1 }));
  assert.equal(invalid.status, 'retry');
  assert.deepEqual(invalid.comments, []);
  assert.deepEqual(invalid.reconcile, []);

  fetchMock.mock.mockImplementation(async () => failure(403, 'commentsDisabled'));
  const disabled = await pollYoutube(input(deepState()));
  assert.equal(disabled.status, 'disabled');
  assert.deepEqual(disabled.reconcile, []);
  assert.deepEqual(disabled.removedIds, []);
});

test('omits held comments and removes a root only on an explicit provider parent 404', async (t) => {
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    if (url.pathname.endsWith('/comments')) {
      assert.equal(url.searchParams.get('parentId'), 'gone');
      return failure(404, 'commentNotFound');
    }
    const moderated = rawThread('held', 0);
    Object.assign(moderated.snippet.topLevelComment.snippet, { moderationStatus: 'heldForReview' });
    return Response.json({ items: [moderated, rawThread('gone', 10)] });
  });
  const result = await pollYoutube(input(deepState(), { maxRequests: 2 }));
  assert.deepEqual(result.removedIds, ['held', 'gone']);
  assert.deepEqual(result.comments, []);
});

test('invalid and repeated cursors retain imports without treating a partial scan as complete', async (t) => {
  let state = deepState();
  const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ items: [rawThread('visible', 0)], nextPageToken: 'first-page-cursor' }),
  );
  state = (await pollYoutube(input(state, { maxRequests: 1 }))).state;
  fetchMock.mock.mockImplementation(async () => failure(400, 'invalidPageToken'));
  const reset = await pollYoutube(input(state, { maxRequests: 1, now: time(15_000) }));
  assert.equal(reset.state.deep?.next, null);
  assert.equal(reset.status, 'retry');
  assert.deepEqual(reset.reconcile, []);

  fetchMock.mock.mockImplementation(async () =>
    Response.json({ items: [rawThread('visible', 0)], nextPageToken: 'first-page-cursor' }),
  );
  const repeated = await pollYoutube(input(reset.state, { maxRequests: 2, now: time(80_000) }));
  assert.deepEqual(
    repeated.comments.map((item) => item.id),
    ['visible'],
  );
  assert.ok(repeated.reconcile.every((item) => item.parentId !== null));
});
