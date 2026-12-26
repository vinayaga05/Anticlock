import { z } from 'zod';
import { ApiError } from '../../lib/httpError.js';
import type { Credentials } from '../oauth/providers.js';
import { listMetaComments, type MetaComment } from './meta-client.js';
import type { Post, Snapshot } from './store.js';

const cursor = z.object({
  alias: z.string().max(160),
  after: z.string().max(8192).nullable(),
  startedAt: z.string().datetime(),
  seen: z.array(z.string().max(160)).max(2000),
  rootComplete: z.boolean(),
  exhausted: z.boolean(),
  roots: z.array(z.string().max(160)).max(50),
  replyAfter: z.string().max(8192).nullable(),
  replyStartedAt: z.string().datetime().nullable(),
  replySeen: z.array(z.string().max(160)).max(2000),
});
type Scan = z.infer<typeof cursor>;
const nextAlias = (aliases: string[], current: string) =>
  aliases[(aliases.indexOf(current) + 1) % aliases.length];

function fresh(alias: string, now: string): Scan {
  return {
    alias,
    after: null,
    startedAt: now,
    seen: [],
    rootComplete: false,
    exhausted: false,
    roots: [],
    replyAfter: null,
    replyStartedAt: null,
    replySeen: [],
  };
}

export async function scanMeta(post: Post, aliases: string[], credentials: Credentials, observedAt: string) {
  if (post.provider === 'youtube') throw new Error('Expected a Meta provider.');
  if (!aliases.length) throw new ApiError(404, 'alias_missing', 'Tracked object unavailable.');
  const parsed = cursor.safeParse(post.cursor);
  const state =
    parsed.success && aliases.includes(parsed.data.alias) ? parsed.data : fresh(aliases[0], observedAt);
  const snapshots: Snapshot[] = [];
  let comments: MetaComment[];
  const credentialsForPost = {
    provider: post.provider,
    accountId: post.account_id,
    postId: state.alias,
    credentials,
    observedAt,
  } as const;
  async function readPage(parentId: string | null, after: string | null) {
    try {
      return await listMetaComments({ ...credentialsForPost, parentId, cursor: after });
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  }
  if (state.roots.length) {
    const parentId = state.roots[0];
    state.replyStartedAt ??= observedAt;
    const page = await readPage(parentId, state.replyAfter);
    comments = page?.comments ?? [];
    state.replySeen = [...new Set([...state.replySeen, ...(page?.seenIds ?? [])])];
    const cap = state.replySeen.length > 2000 || (!!page?.next && page.next === state.replyAfter);
    if (!page?.next || cap) {
      if (page && !page.next && !cap)
        snapshots.push({ parentId, seenIds: state.replySeen, startedAt: state.replyStartedAt });
      state.roots.shift();
      state.replySeen = [];
      state.replyStartedAt = null;
      state.replyAfter = null;
    } else state.replyAfter = page.next;
  } else {
    const page = await readPage(null, state.after);
    if (!page) {
      const alias = nextAlias(aliases, state.alias);
      const due = new Date(
        Date.parse(observedAt) + (alias === aliases[0] ? 30 * 60 : 5) * 1000,
      ).toISOString();
      return { cursor: fresh(alias, due), comments: [], snapshots, due, status: 'delayed' as const };
    }
    comments = page.comments;
    state.seen = [...new Set([...state.seen, ...page.seenIds])];
    const cap = state.seen.length > 2000 || (!!page.next && page.next === state.after);
    state.exhausted ||= cap;
    state.rootComplete = !page.next || cap;
    state.after = page.next;
    if (cap) state.seen = [];
    state.roots = comments
      .filter((comment) => !comment.deleted && !comment.parentId)
      .map((comment) => comment.id);
  }
  if (state.rootComplete && !state.roots.length) {
    // Absence from only one Facebook alias doesn't prove deletion.
    if (!state.exhausted && aliases.length === 1)
      snapshots.push({ parentId: null, seenIds: state.seen, startedAt: state.startedAt });
    const alias = nextAlias(aliases, state.alias);
    const delay = alias === aliases[0] ? 30 * 60000 : 5000;
    const due = new Date(Date.parse(observedAt) + delay).toISOString();
    return { cursor: fresh(alias, due), comments, snapshots, due, status: 'ready' as const };
  }
  return {
    cursor: state,
    comments,
    snapshots,
    due: new Date(Date.parse(observedAt) + 3000).toISOString(),
    status: 'ready' as const,
  };
}
