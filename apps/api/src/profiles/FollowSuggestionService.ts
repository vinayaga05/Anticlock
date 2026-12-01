import { and, eq, gt, isNull, sql } from 'drizzle-orm';
import type { FollowSuggestion, FollowSuggestionsPage, FollowSuggestionsSurface, ProfileRef } from '@anticlock/contracts';
import { db } from '../db/client.js';
import { followSuggestionDismissals, followSuggestionPages } from '../db/schema.js';
import { ApiError } from '../lib/httpError.js';
import { loadPublishers, publisherKey } from '../publishing/publisher.js';
import { lockProfiles } from '../social/ProfileFollowService.js';
import { followSuggestionReason, rankFollowSuggestions } from './FollowSuggestionRanking.js';

type Scope = { userId: string; viewer: ProfileRef; surface: FollowSuggestionsSurface; seed?: ProfileRef };
type Rank = Awaited<ReturnType<typeof rankFollowSuggestions>>[number];

let nextPrune = 0;
async function pruneExpiredRows() {
  if (Date.now() < nextPrune) return;
  nextPrune = Date.now() + 60_000;
  await Promise.all([
    db.execute(sql`DELETE FROM follow_suggestion_pages WHERE id IN (
      SELECT id FROM follow_suggestion_pages WHERE expires_at <= now()
      ORDER BY expires_at LIMIT 200 FOR UPDATE SKIP LOCKED
    )`),
    db.execute(sql`DELETE FROM follow_suggestion_dismissals WHERE ctid IN (
      SELECT ctid FROM follow_suggestion_dismissals WHERE expires_at <= now()
      ORDER BY expires_at LIMIT 200 FOR UPDATE SKIP LOCKED
    )`),
  ]).catch(() => console.error('[Follow suggestions] Could not prune expired rows'));
}

async function cards(rows: Rank[]): Promise<FollowSuggestion[]> {
  const profiles = await loadPublishers(rows);
  return rows.flatMap(row => {
    const item = profiles.get(publisherKey(row));
    if (!item) return [];
    const { id, displayName, handle, avatarUrl, verified } = item;
    const reason = followSuggestionReason(row);
    return [{ profile: { id, type: row.type, displayName, handle, avatarUrl, verified }, followStatus: 'not_following' as const, ...(reason ? { reason } : {}) }];
  });
}

async function readPage(scope: Scope, cursor: string, limit: number): Promise<FollowSuggestionsPage> {
  const [id, encodedOffset] = cursor.split('.');
  const offset = Number(encodedOffset);
  const [page] = await db.select({ items: followSuggestionPages.items }).from(followSuggestionPages).where(and(
    eq(followSuggestionPages.id, id!),
    eq(followSuggestionPages.viewerUserId, scope.userId),
    eq(followSuggestionPages.viewerProfileId, scope.viewer.id),
    eq(followSuggestionPages.viewerProfileType, scope.viewer.type),
    eq(followSuggestionPages.surface, scope.surface),
    scope.seed ? eq(followSuggestionPages.seedProfileId, scope.seed.id) : isNull(followSuggestionPages.seedProfileId),
    scope.seed ? eq(followSuggestionPages.seedProfileType, scope.seed.type) : isNull(followSuggestionPages.seedProfileType),
    gt(followSuggestionPages.expiresAt, sql`now()`),
  ));
  if (!page || offset < 1 || offset >= page.items.length) {
    throw new ApiError(400, 'follow_suggestions_cursor_expired', 'Refresh suggestions to see more accounts.');
  }
  const ranked = await rankFollowSuggestions(scope.userId, scope.viewer, scope.seed, { items: page.items.slice(offset), limit });
  const visible = ranked.slice(0, limit);
  const last = visible.at(-1)?.position;
  return {
    items: await cards(visible),
    nextCursor: ranked.length > limit && last != null ? `${id}.${offset + last + 1}` : null,
  };
}

export async function getFollowSuggestions(scope: Scope, limit: number, cursor?: string): Promise<FollowSuggestionsPage> {
  if (cursor) return readPage(scope, cursor, limit);
  await pruneExpiredRows();
  const ranked = await rankFollowSuggestions(scope.userId, scope.viewer, scope.seed);
  const items = await cards(ranked.slice(0, limit));
  if (ranked.length <= limit) return { items, nextCursor: null };

  // Preserve order across pages even when connection scores change. Only IDs
  // are saved. The next read checks eligibility and derives reasons again.
  const [page] = await db.insert(followSuggestionPages).values({
    viewerUserId: scope.userId,
    viewerProfileId: scope.viewer.id,
    viewerProfileType: scope.viewer.type,
    surface: scope.surface,
    seedProfileId: scope.seed?.id,
    seedProfileType: scope.seed?.type,
    items: ranked.map(({ id, type }) => ({ id, type })),
    expiresAt: sql`now() + interval '30 minutes'`,
  }).returning({ id: followSuggestionPages.id });
  return { items, nextCursor: `${page!.id}.${limit}` };
}

export async function dismissFollowSuggestion(viewer: ProfileRef, target: ProfileRef) {
  if (viewer.id === target.id && viewer.type === target.type) return;
  const expiresAt = sql`now() + interval '30 days'`;
  const targets = target.type === 'personal' ? sql`mobile_users` : sql`providers`;
  await db.transaction(async tx => {
    await lockProfiles(tx, viewer, target);
    // A stale card may have been deactivated, but invented or deleted IDs do
    // not need a persisted dismissal.
    const [exists] = await tx.execute(sql`SELECT 1 FROM ${targets} WHERE id = ${target.id}`);
    if (!exists) return;
    await tx.insert(followSuggestionDismissals).values({
      viewerProfileType: viewer.type, viewerProfileId: viewer.id,
      targetProfileType: target.type, targetProfileId: target.id,
      expiresAt,
    }).onConflictDoUpdate({
      target: [followSuggestionDismissals.viewerProfileType, followSuggestionDismissals.viewerProfileId,
        followSuggestionDismissals.targetProfileType, followSuggestionDismissals.targetProfileId],
      set: { expiresAt },
    });
  });
}

export async function undoFollowSuggestionDismissal(viewer: ProfileRef, target: ProfileRef) {
  await db.transaction(async tx => {
    await lockProfiles(tx, viewer, target);
    await tx.delete(followSuggestionDismissals).where(and(
      eq(followSuggestionDismissals.viewerProfileType, viewer.type), eq(followSuggestionDismissals.viewerProfileId, viewer.id),
      eq(followSuggestionDismissals.targetProfileType, target.type), eq(followSuggestionDismissals.targetProfileId, target.id),
    ));
  });
}
