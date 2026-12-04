import { and, desc, eq, getTableColumns, lt, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';
import { exploreSaves } from '../db/schema.js';
import { getVisiblePost } from './ContentPublishingService.js';
import { clipPlaybackVideo } from './clipVideoPost.js';
import type { PublisherRef } from '../publishing/publisher.js';

const cursorSchema = z.object({ at: z.string().datetime(), id: z.string().uuid() });
function cursorValue(cursor?: string) {
  if (!cursor) return undefined;
  try { return cursorSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString())); }
  catch { throw Object.assign(new Error('Invalid saved Clips cursor'), { status: 400, code: 'validation_error' }); }
}

export async function clipSaved(userId: string, postId: string) {
  const [row] = await db.select({ id: exploreSaves.id }).from(exploreSaves).where(and(
    eq(exploreSaves.mobileUserId, userId), eq(exploreSaves.entityType, 'clip'), eq(exploreSaves.entityId, postId),
  )).limit(1);
  return Boolean(row);
}

export async function setClipSaved(userId: string, postId: string, saved: boolean, viewerProfile?: PublisherRef) {
  if (saved) {
    const post = await getVisiblePost(userId, postId, viewerProfile);
    if (!clipPlaybackVideo(post)) throw Object.assign(new Error('Clip not found'), { status: 404, code: 'not_found' });
    await db.insert(exploreSaves).values({ mobileUserId: userId, entityType: 'clip', entityId: postId }).onConflictDoNothing();
  } else {
    // Unsave remains possible after deletion, blocking, or a privacy change.
    await db.delete(exploreSaves).where(and(eq(exploreSaves.mobileUserId, userId), eq(exploreSaves.entityType, 'clip'), eq(exploreSaves.entityId, postId)));
  }
  return { saved };
}

export async function savedClips(userId: string, limit: number, cursor?: string, viewerProfile?: PublisherRef) {
  const after = cursorValue(cursor);
  const rows = await db.select({
    ...getTableColumns(exploreSaves),
    // Retain Postgres microseconds across page boundaries; Date truncates them.
    cursorTimestamp: sql<string>`to_char(${exploreSaves.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
  }).from(exploreSaves).where(and(
    eq(exploreSaves.mobileUserId, userId), eq(exploreSaves.entityType, 'clip'),
    after ? or(lt(exploreSaves.createdAt, sql`${after.at}::timestamptz`), and(eq(exploreSaves.createdAt, sql`${after.at}::timestamptz`), lt(exploreSaves.id, after.id))) : undefined,
  )).orderBy(desc(exploreSaves.createdAt), desc(exploreSaves.id)).limit(limit + 1);
  const page = rows.slice(0, limit);
  const items = await Promise.all(page.map(async row => {
    try {
      const post = await getVisiblePost(userId, row.entityId, viewerProfile);
      return clipPlaybackVideo(post) ? { ...post, viewerHasSaved: true, savedAt: row.createdAt.toISOString() } : null;
    } catch (error) {
      if ((error as { status?: number }).status === 404) return null;
      throw error;
    }
  }));
  const last = page.at(-1);
  return {
    items: items.filter((item): item is NonNullable<typeof item> => item !== null),
    nextCursor: rows.length > limit && last ? Buffer.from(JSON.stringify({ at: last.cursorTimestamp, id: last.id })).toString('base64url') : null,
  };
}
