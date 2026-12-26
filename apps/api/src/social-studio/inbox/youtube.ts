import { z } from 'zod';

const minute = 60_000;
const hour = 60 * minute;
const recentInterval = 5 * minute;
const recentOverlap = 15 * minute;
const deepInterval = 24 * hour;
const pageSize = 40;
const maxSnapshotIds = 2_000;
const maxScanPages = 250;
const maxRequestsPerRun = 8;
const never = new Date(0).toISOString();

const accountOrVideoId = z.string().regex(/^[A-Za-z0-9_-]{1,180}$/);
const id = z.string().regex(/^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,179}$/);
const timestamp = z.string().datetime({ offset: true });
const pageToken = z.string().min(1).max(2048);
const snapshot = z.array(id).max(maxSnapshotIds).nullable();

const replyState = z.object({
  parentId: id,
  startedAt: timestamp,
  next: pageToken.nullable(),
  pages: z.number().int().min(0).max(maxScanPages),
  seen: snapshot,
});
const scanState = z.object({
  startedAt: timestamp,
  cutoff: timestamp.nullable(),
  next: pageToken.nullable(),
  pages: z.number().int().min(0).max(maxScanPages),
  topDone: z.boolean(),
  seen: snapshot,
  pending: z.array(id).max(pageSize),
  reply: replyState.nullable(),
});
const pollState = z.object({
  version: z.literal(1),
  watermark: timestamp.nullable(),
  recentDueAt: timestamp,
  deepDueAt: timestamp,
  recent: scanState.nullable(),
  deep: scanState.nullable(),
  failures: z.number().int().min(0).max(10),
});
type Scan = z.infer<typeof scanState>;
export type YoutubePollState = z.infer<typeof pollState>;

export type YoutubeComment = {
  id: string;
  providerThreadId?: string;
  parentId: string | null;
  authorId: string | null;
  authorName: string;
  text: string;
  publishedAt: string;
  updatedAt: string;
};
export type YoutubeReconcile = {
  parentId: string | null;
  seenIds: string[];
  startedAt: string;
};
type SyncStatus = 'ready' | 'disabled' | 'needs_reconnect' | 'missing' | 'rate_limited' | 'retry';
export type YoutubePollResult = {
  state: YoutubePollState;
  comments: YoutubeComment[];
  reconcile: YoutubeReconcile[];
  removedIds: string[];
  requests: number;
  nextPollAt: string;
  status: SyncStatus;
};
export type YoutubePollInput = {
  videoId: string;
  channelId: string;
  accessToken: string;
  state: YoutubePollState | null;
  now: Date;
  maxRequests: number;
  takeQuota?: () => Promise<boolean>;
};

const comment = z.object({
  id,
  snippet: z.object({
    channelId: id.optional(),
    videoId: id.optional(),
    parentId: id.optional(),
    textDisplay: z.string().max(32_768),
    authorDisplayName: z.string().max(1024),
    authorChannelId: z.object({ value: id }).optional(),
    publishedAt: timestamp,
    updatedAt: timestamp,
    moderationStatus: z.string().max(64).optional(),
  }),
});
const thread = z.object({
  id: id.optional(),
  snippet: z.object({
    channelId: id,
    videoId: id,
    topLevelComment: comment,
    totalReplyCount: z.number().int().nonnegative(),
    isPublic: z.boolean().optional(),
  }),
  replies: z.object({ comments: z.array(comment).max(5) }).optional(),
});
const threadPage = z.object({
  items: z.array(thread).max(pageSize),
  nextPageToken: pageToken.optional(),
});
const replyPage = z.object({
  items: z.array(comment).max(pageSize),
  nextPageToken: pageToken.optional(),
});
type Item = z.infer<typeof comment>;

const commentFields =
  'id,snippet(channelId,videoId,parentId,textDisplay,authorDisplayName,authorChannelId(value),publishedAt,updatedAt,moderationStatus)';

function after(now: number, delay: number) {
  return new Date(now + delay).toISOString();
}

function initialState(input: YoutubePollState | null): YoutubePollState {
  const saved = pollState.safeParse(input);
  if (saved.success) return saved.data;
  return {
    version: 1,
    watermark: null,
    recentDueAt: never,
    deepDueAt: never,
    recent: null,
    deep: null,
    failures: 0,
  };
}

function beginScan(state: YoutubePollState, lane: 'recent' | 'deep', now: number): Scan {
  const startedAt = after(now, 0);
  const cutoff =
    lane === 'recent'
      ? state.watermark
        ? after(Date.parse(state.watermark), -recentOverlap)
        : after(now, -deepInterval)
      : null;
  return {
    startedAt,
    cutoff,
    next: null,
    pages: 0,
    topDone: false,
    seen: lane === 'deep' ? [] : null,
    pending: [],
    reply: null,
  };
}

class PollError extends Error {
  constructor(
    readonly status: Exclude<SyncStatus, 'ready'> | 'parent_missing' | 'invalid_cursor',
    readonly delay = 0,
  ) {
    super('YouTube comment read unavailable');
  }
}

const googleError = z.object({
  error: z.object({
    errors: z.array(z.object({ reason: z.string().max(100) })).optional(),
    status: z.string().optional(),
  }),
});

function retryDelay(response: Response, now: number) {
  const header = response.headers.get('retry-after')?.trim();
  const retryAfter = header && /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header ?? '') - now;
  return Number.isFinite(retryAfter) ? Math.max(0, Math.min(24 * hour, retryAfter)) : 0;
}

function classifyError(response: Response, data: unknown, now: number, parentId?: string): never {
  const parsed = googleError.safeParse(data);
  const reasons = parsed.success ? parsed.data.error.errors?.map((error) => error.reason) ?? [] : [];
  const has = (...values: string[]) => values.some((reason) => reasons.includes(reason));
  const wait = retryDelay(response, now);
  if (has('quotaExceeded', 'dailyLimitExceeded')) throw new PollError('rate_limited', Math.max(wait, hour));
  if (response.status === 429 || has('rateLimitExceeded', 'userRateLimitExceeded')) {
    throw new PollError('rate_limited', Math.max(wait, 5 * minute));
  }
  if (has('commentsDisabled')) throw new PollError('disabled', 6 * hour);
  if (response.status === 404 && has('videoNotFound')) throw new PollError('missing', deepInterval);
  if (response.status === 404 && parentId && has('commentNotFound')) throw new PollError('parent_missing');
  if (response.status === 400 && has('invalidPageToken')) throw new PollError('invalid_cursor', minute);
  if (response.status === 401 || response.status === 403) throw new PollError('needs_reconnect', hour);
  throw new PollError('retry', wait);
}

function publicComment(item: Item) {
  const status = item.snippet.moderationStatus;
  return status === undefined || status === 'published';
}

function normalized(item: Item, input: YoutubePollInput, parentId: string | null): YoutubeComment {
  const { snippet } = item;
  if (
    (snippet.parentId ?? null) !== parentId ||
    (snippet.videoId !== undefined && snippet.videoId !== input.videoId) ||
    (snippet.channelId !== undefined && snippet.channelId !== input.channelId)
  )
    throw new PollError('retry');
  return {
    id: item.id,
    parentId,
    authorId: snippet.authorChannelId?.value ?? null,
    authorName: snippet.authorDisplayName,
    text: snippet.textDisplay,
    publishedAt: snippet.publishedAt,
    updatedAt: snippet.updatedAt,
  };
}

function appendSnapshot(previous: string[] | null, ids: string[]) {
  if (!previous || previous.length + ids.length > maxSnapshotIds) return null;
  const combined = new Set([...previous, ...ids]);
  // Repeated IDs across pages indicate the listing may have moved during the scan.
  // Keep the upserts and wait for another complete pass before inferring removals.
  return combined.size === previous.length + ids.length ? [...combined] : null;
}

function finishReply(scan: Scan, result: YoutubePollResult) {
  const reply = scan.reply;
  if (!reply) return;
  if (reply.seen)
    result.reconcile.push({ parentId: reply.parentId, startedAt: reply.startedAt, seenIds: reply.seen });
  scan.reply = null;
}

function ingestReplies(
  scan: Scan,
  page: z.infer<typeof replyPage>,
  input: YoutubePollInput,
  result: YoutubePollResult,
) {
  const reply = scan.reply!;
  const items = page.items.map((item) => ({
    comment: normalized(item, input, reply.parentId),
    visible: publicComment(item),
  }));
  for (const item of items) {
    if (item.visible) result.comments.push(item.comment);
    else result.removedIds.push(item.comment.id);
  }
  reply.seen = appendSnapshot(
    reply.seen,
    items.filter((item) => item.visible).map((item) => item.comment.id),
  );
  reply.pages += 1;
  const next = page.nextPageToken;
  if (next && (next === reply.next || reply.pages >= maxScanPages)) {
    // A repeated cursor or a very large thread cannot establish removals.
    scan.reply = null;
    return;
  }
  reply.next = next ?? null;
  if (!next) finishReply(scan, result);
}

function ingestThreads(
  scan: Scan,
  page: z.infer<typeof threadPage>,
  input: YoutubePollInput,
  result: YoutubePollResult,
) {
  const items = page.items.map(({ id: threadId, snippet, replies }) => {
    if (snippet.videoId !== input.videoId || snippet.channelId !== input.channelId)
      throw new PollError('retry');
    const top = {
      ...normalized(snippet.topLevelComment, input, null),
      ...(threadId ? { providerThreadId: threadId } : {}),
    };
    const children = (replies?.comments ?? []).map((item) => ({
      comment: normalized(item, input, top.id),
      visible: publicComment(item),
    }));
    return {
      top,
      children,
      totalReplyCount: snippet.totalReplyCount,
      visible: snippet.isPublic !== false && publicComment(snippet.topLevelComment),
    };
  });
  const tops: string[] = [];
  for (const item of items) {
    if (!item.visible) {
      result.removedIds.push(item.top.id);
      continue;
    }
    tops.push(item.top.id);
    result.comments.push(item.top);
    const replies = item.children.filter((child) => child.visible).map((child) => child.comment);
    result.comments.push(...replies);
    for (const child of item.children) if (!child.visible) result.removedIds.push(child.comment.id);
    const embedded = new Set(item.children.map((child) => child.comment.id));
    if (embedded.size === item.totalReplyCount) {
      // YouTube documents the embedded list as exhaustive only when the reply count matches.
      result.reconcile.push({
        parentId: item.top.id,
        seenIds: replies.map((reply) => reply.id),
        startedAt: scan.startedAt,
      });
    } else if (
      (!scan.cutoff ||
        Date.parse(item.top.publishedAt) > Date.parse(scan.cutoff) ||
        Date.parse(item.top.updatedAt) > Date.parse(scan.cutoff)) &&
      !scan.pending.includes(item.top.id)
    ) {
      scan.pending.push(item.top.id);
    }
  }
  scan.seen = appendSnapshot(scan.seen, tops);
  scan.pages += 1;
  const next = page.nextPageToken;
  const overlapped =
    scan.cutoff !== null &&
    items.length > 0 &&
    items.every((item) => Date.parse(item.top.publishedAt) <= Date.parse(scan.cutoff!));
  if (next && (next === scan.next || scan.pages >= maxScanPages)) {
    scan.seen = null;
    scan.topDone = true;
    return;
  }
  scan.next = next ?? null;
  scan.topDone = !next || overlapped;
}

async function boundedJson(response: Response) {
  const maximum = 12 * 1024 * 1024;
  if (Number(response.headers.get('content-length')) > maximum) {
    await response.body?.cancel();
    throw new PollError('retry');
  }
  const reader = response.body?.getReader();
  if (!reader) return null;
  const text = new TextDecoder();
  let size = 0;
  let body = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maximum) throw new PollError('retry');
      body += text.decode(value, { stream: true });
    }
    return JSON.parse(body + text.decode()) as unknown;
  } catch (error) {
    if (error instanceof PollError) throw error;
    return null;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function nextLane(state: YoutubePollState, now: number) {
  if (Date.parse(state.recentDueAt) <= now) return 'recent';
  if (Date.parse(state.deepDueAt) <= now) return 'deep';
  return null;
}

export async function pollYoutube(input: YoutubePollInput): Promise<YoutubePollResult> {
  const now = input.now.getTime();
  const state = initialState(input.state);
  const result: YoutubePollResult = {
    state,
    comments: [],
    reconcile: [],
    removedIds: [],
    requests: 0,
    status: 'ready',
    nextPollAt: after(now, recentInterval),
  };
  const limit = Number.isSafeInteger(input.maxRequests)
    ? Math.min(maxRequestsPerRun, Math.max(0, input.maxRequests))
    : 0;
  if (
    !accountOrVideoId.safeParse(input.videoId).success ||
    !accountOrVideoId.safeParse(input.channelId).success ||
    !input.accessToken
  ) {
    return { ...result, status: 'needs_reconnect', nextPollAt: after(now, hour) };
  }
  let deferUntil = now;
  while (true) {
    const lane = nextLane(state, now);
    if (!lane) break;
    const scan = state[lane] ?? (state[lane] = beginScan(state, lane, now));
    if (scan.topDone && !scan.reply && !scan.pending.length) {
      if (scan.seen) result.reconcile.push({ parentId: null, seenIds: scan.seen, startedAt: scan.startedAt });
      if (lane === 'recent') {
        state.watermark = scan.startedAt;
        state.recentDueAt = after(now, recentInterval);
      } else {
        state.deepDueAt = after(now, deepInterval);
      }
      state[lane] = null;
      continue;
    }
    if (result.requests >= limit) break;
    if (!scan.reply && scan.pending.length) {
      scan.reply = {
        parentId: scan.pending.shift()!,
        startedAt: after(now, 0),
        next: null,
        pages: 0,
        seen: [],
      };
    }
    const reply = scan.reply;
    const cursor = reply ? reply.next : scan.next;
    const params = new URLSearchParams({ maxResults: String(pageSize), textFormat: 'plainText' });
    if (cursor) params.set('pageToken', cursor);
    const path = reply ? 'comments' : 'commentThreads';
    if (reply) {
      params.set('part', 'snippet');
      params.set('parentId', reply.parentId);
      params.set('fields', 'nextPageToken,items(' + commentFields + ')');
    } else {
      params.set('part', 'snippet,replies');
      params.set('videoId', input.videoId);
      params.set('order', 'time');
      params.set('moderationStatus', 'published');
      params.set(
        'fields',
        'nextPageToken,items(id,snippet(channelId,videoId,totalReplyCount,isPublic,topLevelComment(' +
          commentFields +
          ')),replies(comments(' +
          commentFields +
          ')))',
      );
    }
    try {
      if (input.takeQuota && !(await input.takeQuota())) throw new PollError('rate_limited', 15 * minute);
      result.requests += 1;
      const response = await fetch(
        new URL('https://youtube.googleapis.com/youtube/v3/' + path + '?' + params),
        {
          headers: { authorization: 'Bearer ' + input.accessToken, accept: 'application/json' },
          redirect: 'error',
          signal: AbortSignal.timeout(12_000),
        },
      );
      const data = await boundedJson(response);
      if (!response.ok) classifyError(response, data, now, reply?.parentId);
      if (reply) ingestReplies(scan, replyPage.parse(data), input, result);
      else ingestThreads(scan, threadPage.parse(data), input, result);
      state.failures = 0;
    } catch (error) {
      if (error instanceof PollError && error.status === 'parent_missing' && reply) {
        result.removedIds.push(reply.parentId);
        scan.reply = null;
        continue;
      }
      if (error instanceof PollError && error.status === 'invalid_cursor' && cursor) {
        if (reply) {
          scan.reply = { ...reply, startedAt: after(now, 0), next: null, pages: 0, seen: [] };
        } else {
          state[lane] = beginScan(state, lane, now);
        }
      }
      const status =
        error instanceof PollError && error.status !== 'invalid_cursor' && error.status !== 'parent_missing'
          ? error.status
          : 'retry';
      result.status = status;
      state.failures = Math.min(state.failures + 1, 10);
      const backoff = Math.min(hour, 2 ** (state.failures - 1) * minute);
      deferUntil = now + Math.max(backoff, error instanceof PollError ? error.delay : 0);
      if (status === 'missing' || status === 'disabled') {
        state.recent = null;
        state.deep = null;
        state.recentDueAt = after(deferUntil, 0);
        state.deepDueAt = state.recentDueAt;
      }
      break;
    }
  }

  // Schedule pending pages soon, while maintaining the high-priority recent pass.
  const nextDue = Math.min(Date.parse(state.recentDueAt), Date.parse(state.deepDueAt));
  result.nextPollAt = after(Math.max(nextDue, deferUntil, now + 15_000), 0);
  const removed = new Set(result.removedIds);
  const uniqueComments = new Map<string, YoutubeComment>();
  for (const comment of result.comments) {
    if (removed.has(comment.id) || (comment.parentId && removed.has(comment.parentId))) continue;
    const prior = uniqueComments.get(comment.id);
    if (!prior || Date.parse(prior.updatedAt) <= Date.parse(comment.updatedAt))
      uniqueComments.set(comment.id, comment);
  }
  result.comments = [...uniqueComments.values()];
  result.removedIds = [...removed];
  return result;
}
