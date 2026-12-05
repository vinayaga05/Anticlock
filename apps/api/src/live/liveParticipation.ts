import { and, count, desc, eq, gte, isNotNull, isNull, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import {
  liveComments, liveModerationEvents, liveParticipants, liveReactions, liveReports, liveSessions, liveViewerConnections,
  type LiveProfile, type LiveReaction,
} from '../db/liveSchema.js';
import { ApiError } from '../lib/httpError.js';
import { loadPublishers, publisherKey } from '../publishing/publisher.js';
import {
  canModerateLive, canViewLive, liveRow, liveUnavailable, requireLiveInteraction, resolveLiveViewer, revokeLiveViewer,
} from './liveService.js';

type LiveCommentRow = typeof liveComments.$inferSelect;
type ModerationAction = 'enable_comments' | 'disable_comments' | 'pin_comment' | 'delete_comment' | 'restrict_viewer' | 'remove_viewer';

const commentProfile = (comment: LiveCommentRow): LiveProfile => ({ id: comment.profileId, type: comment.profileType });

async function presentComments(rows: LiveCommentRow[], readerUserId: string, canModerate: boolean) {
  const profiles = await loadPublishers(rows.map(commentProfile));
  return rows.map(comment => ({
    id: comment.id,
    userId: canModerate || readerUserId === comment.userId || comment.profileType === 'personal' ? comment.userId : null,
    displayName: profiles.get(publisherKey(commentProfile(comment)))?.displayName ?? 'Live viewer',
    body: comment.body,
    createdAt: comment.createdAt.toISOString(),
    pinned: comment.pinnedAt !== null,
  }));
}

export async function listLiveComments(userId: string, id: string, ref?: LiveProfile) {
  const [viewer, session] = await Promise.all([resolveLiveViewer(userId, ref), liveRow(id)]);
  await requireLiveInteraction(session, userId, viewer);
  const [recent, [pinned], canModerate] = await Promise.all([
    db.select().from(liveComments).where(and(eq(liveComments.sessionId, id), isNull(liveComments.deletedAt), isNull(liveComments.pinnedAt)))
      .orderBy(desc(liveComments.createdAt), desc(liveComments.id)).limit(45),
    db.select().from(liveComments).where(and(eq(liveComments.sessionId, id), isNull(liveComments.deletedAt), isNotNull(liveComments.pinnedAt))).limit(1),
    canModerateLive(session, userId),
  ]);
  recent.reverse();
  return { enabled: session.commentsEnabled, items: await presentComments(pinned ? [...recent, pinned] : recent, userId, canModerate) };
}

const rateError = () => new ApiError(429, 'live_rate_limited', 'Slow down and try again.');

export async function sendLiveComment(userId: string, id: string, input: { body: string; clientRequestId: string; viewerProfile?: LiveProfile }) {
  const viewer = await resolveLiveViewer(userId, input.viewerProfile);
  const row = await db.transaction(async tx => {
    const session = await liveRow(id, tx);
    const participant = await requireLiveInteraction(session, userId, viewer, tx);
    const condition = and(eq(liveComments.sessionId, id), eq(liveComments.userId, userId));
    const [existing] = await tx.select().from(liveComments)
      .where(and(condition, eq(liveComments.clientRequestId, input.clientRequestId))).limit(1);
    if (existing) {
      if (existing.body !== input.body) throw new ApiError(409, 'live_request_conflict', 'This request ID already belongs to another comment.');
      return existing;
    }
    if (!session.commentsEnabled || participant?.restrictedAt) {
      throw new ApiError(403, 'live_comments_disabled', 'Comments are unavailable to you in this Live session.');
    }
    const [recent] = await tx.select({ value: count() }).from(liveComments)
      .where(and(condition, gte(liveComments.createdAt, new Date(Date.now() - 10_000))));
    if ((recent?.value ?? 0) >= 5) throw rateError();
    const profile = session.hostUserId === userId ? { id: session.hostProfileId, type: session.hostProfileType } : viewer;
    const [comment] = await tx.insert(liveComments).values({
      sessionId: id, userId, body: input.body, clientRequestId: input.clientRequestId,
      profileId: profile.id, profileType: profile.type,
    }).returning();
    await tx.update(liveSessions).set({ commentCount: sql`${liveSessions.commentCount} + 1` }).where(eq(liveSessions.id, id));
    return comment!;
  });
  const [comment] = await presentComments([row], userId, false);
  return comment!;
}

export async function sendLiveReaction(userId: string, id: string, input: {
  reaction: LiveReaction; clientRequestId: string; viewerProfile?: LiveProfile;
}) {
  const viewer = await resolveLiveViewer(userId, input.viewerProfile);
  await db.transaction(async tx => {
    const session = await liveRow(id, tx);
    const participant = await requireLiveInteraction(session, userId, viewer, tx);
    const condition = and(eq(liveReactions.sessionId, id), eq(liveReactions.userId, userId));
    const [existing] = await tx.select({ reaction: liveReactions.reaction }).from(liveReactions)
      .where(and(condition, eq(liveReactions.clientRequestId, input.clientRequestId))).limit(1);
    if (existing) {
      if (existing.reaction !== input.reaction) throw new ApiError(409, 'live_request_conflict', 'This request ID already belongs to another reaction.');
      return;
    }
    if (participant?.restrictedAt) throw new ApiError(403, 'live_restricted', 'You cannot send reactions in this Live session.');
    const [recent] = await tx.select({ value: count() }).from(liveReactions)
      .where(and(condition, gte(liveReactions.createdAt, new Date(Date.now() - 10_000))));
    if ((recent?.value ?? 0) >= 12) throw rateError();
    await tx.insert(liveReactions).values({
      sessionId: id, userId, reaction: input.reaction, clientRequestId: input.clientRequestId,
    });
    await tx.update(liveSessions).set({ reactionCount: sql`${liveSessions.reactionCount} + 1` }).where(eq(liveSessions.id, id));
  });
}

export async function reportLive(userId: string, id: string, input: { reason: string; commentId?: string; viewerProfile?: LiveProfile }) {
  const viewer = await resolveLiveViewer(userId, input.viewerProfile);
  await db.transaction(async tx => {
    const session = await liveRow(id, tx);
    if (!await canViewLive(session, userId, viewer, tx)) throw liveUnavailable();
    if (input.commentId) {
      const [comment] = await tx.select({ id: liveComments.id }).from(liveComments)
        .where(and(eq(liveComments.id, input.commentId), eq(liveComments.sessionId, id))).limit(1);
      if (!comment) throw liveUnavailable();
    }
    await tx.insert(liveReports).values({ sessionId: id, reporterUserId: userId, reason: input.reason, commentId: input.commentId })
      .onConflictDoNothing();
  });
}

export async function listLiveViewers(userId: string, id: string, ref?: LiveProfile) {
  const [viewer, session] = await Promise.all([resolveLiveViewer(userId, ref), liveRow(id)]);
  await requireLiveInteraction(session, userId, viewer);
  if (!await canModerateLive(session, userId)) throw liveUnavailable();
  const participants = await db.select().from(liveParticipants).where(and(
    eq(liveParticipants.sessionId, id), isNotNull(liveParticipants.firstJoinedAt),
  )).orderBy(sql`${liveParticipants.leaseExpiresAt} desc nulls last`, liveParticipants.userId).limit(150);
  const profiles = await loadPublishers(participants.map(row => ({ id: row.profileId, type: row.profileType })));
  return participants.map(row => ({
    userId: row.userId,
    displayName: profiles.get(publisherKey({ id: row.profileId, type: row.profileType }))?.displayName ?? 'Live viewer',
    restricted: row.restrictedAt !== null,
    removed: row.removedAt !== null,
  }));
}

export async function moderateLive(actorId: string, id: string, input: {
  action: ModerationAction;
  commentId?: string;
  userId?: string;
  viewerProfile?: LiveProfile;
}) {
  const viewer = await resolveLiveViewer(actorId, input.viewerProfile);
  await db.transaction(async tx => {
    const session = await liveRow(id, tx);
    await requireLiveInteraction(session, actorId, viewer, tx);
    if (!await canModerateLive(session, actorId, tx)) throw liveUnavailable();

    const now = new Date();
    switch (input.action) {
      case 'enable_comments':
      case 'disable_comments': {
        const enabled = input.action === 'enable_comments';
        if (session.commentsEnabled === enabled) return;
        await tx.update(liveSessions).set({ commentsEnabled: enabled }).where(eq(liveSessions.id, id));
        break;
      }
      case 'pin_comment':
      case 'delete_comment': {
        const condition = and(eq(liveComments.sessionId, id), eq(liveComments.id, input.commentId!));
        const [comment] = await tx.select().from(liveComments).where(condition).limit(1);
        if (!comment) throw liveUnavailable();
        if (input.action === 'pin_comment') {
          if (comment.deletedAt) throw liveUnavailable();
          if (comment.pinnedAt) return;
          await tx.update(liveComments).set({ pinnedAt: null })
            .where(and(eq(liveComments.sessionId, id), isNotNull(liveComments.pinnedAt)));
          await tx.update(liveComments).set({ pinnedAt: now }).where(condition);
        } else {
          if (comment.deletedAt) return;
          await tx.update(liveComments).set({ pinnedAt: null, deletedAt: now }).where(condition);
        }
        break;
      }
      case 'remove_viewer':
      case 'restrict_viewer': {
        const condition = and(eq(liveParticipants.sessionId, id), eq(liveParticipants.userId, input.userId!));
        const [participant] = await tx.select().from(liveParticipants).where(condition).limit(1);
        if (!participant) throw liveUnavailable();
        if (participant.removedAt) return;
        if (input.action === 'remove_viewer') {
          await tx.update(liveParticipants).set({ removedAt: now, leaseExpiresAt: null, providerRevokedAt: null }).where(condition);
          await tx.delete(liveViewerConnections).where(and(
            eq(liveViewerConnections.sessionId, id), eq(liveViewerConnections.userId, input.userId!),
          ));
        } else {
          if (participant.restrictedAt) return;
          await tx.update(liveParticipants).set({ restrictedAt: now }).where(condition);
        }
        break;
      }
    }
    await tx.insert(liveModerationEvents).values({
      sessionId: id, actorKind: 'mobile', actorUserId: actorId, action: input.action,
      commentId: input.commentId, targetUserId: input.userId,
    });
  });
  if (input.action === 'remove_viewer') await revokeLiveViewer(id, input.userId!);
}
