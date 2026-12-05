import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { db } from '../db/client.js';
import {
  liveComments,
  liveHostEligibility,
  liveModerationEvents,
  liveParticipants,
  liveReports,
  liveSessionModerators,
  liveSessions,
  liveSettings,
} from '../db/liveSchema.js';
import { auditLogs, mobileUsers, providers, users } from '../db/schema.js';
import type { AuthClaims } from '../lib/auth.js';
import { ApiError, httpError } from '../lib/httpError.js';
import { liveProvider } from '../live/liveProvider.js';
import { endLive, readLiveSettings } from '../live/liveService.js';
import { requireAdminSession, requireAuth, requirePermission, type AppEnv } from '../middleware/auth.js';
import { loadPublisher, loadPublishers, publisherKey } from '../publishing/publisher.js';

const uuid = z.string().uuid();
const profileType = z.enum(['personal', 'business']);
const reportStatus = z.enum(['open', 'resolved', 'dismissed']);
const activeStatuses = ['backstage', 'starting', 'live', 'ending'] as const;
const pageQuery = z.object({ page: z.coerce.number().int().min(1).max(10000).default(1) });
const pageSize = 25;
const smallBody = bodyLimit({ maxSize: 2048 });
const settingsPermission = requirePermission('settings.write');

function pageResult<T>(rows: T[], page: number) {
  return { data: rows.slice(0, pageSize), meta: { page, hasMore: rows.length > pageSize } };
}

function auditRecord(auth: AuthClaims, action: string, entityType: string, entityId: string, metadata?: Record<string, unknown>) {
  return { actorId: auth.sub, actorEmail: auth.email, action, entityType, entityId, metadata };
}

function profileOf(row: { hostProfileType: 'personal' | 'business'; hostProfileId: string }) {
  return { type: row.hostProfileType, id: row.hostProfileId };
}

export const liveAdminRoutes = new Hono<AppEnv>();

liveAdminRoutes.onError((error, c) => {
  const { status, body } = httpError(error, 'admin-live');
  return c.json(body, status);
});
liveAdminRoutes.use('*', requireAuth, requireAdminSession, requirePermission('moderation.act'));
liveAdminRoutes.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  await next();
});

liveAdminRoutes.get('/settings', async c => c.json({ data: await readLiveSettings() }));

const settingsPatch = z.object({
  enabled: z.boolean().optional(),
  reconnectGraceSeconds: z.number().int().min(30).max(300).optional(),
  viewerCapacity: z.number().int().min(1).max(10000).nullable().optional(),
}).strict().refine(patch => Object.keys(patch).length > 0, 'Provide a setting to update');

liveAdminRoutes.patch('/settings', settingsPermission, smallBody, async c => {
  const patch = settingsPatch.parse(await c.req.json().catch(() => null));
  const auth = c.get('auth');
  const defaults = await readLiveSettings();
  if (patch.enabled === true) {
    const capacity = patch.viewerCapacity === undefined ? defaults.viewerCapacity : patch.viewerCapacity;
    if (capacity === null) throw new ApiError(409, 'capacity_required', 'Set a tested viewer limit before enabling Knock Live.');
    await liveProvider.assertCallTypePolicy();
  }
  const data = await db.transaction(async tx => {
    await tx.insert(liveSettings).values({
      id: 'global',
      enabled: defaults.enabled,
      reconnectGraceSeconds: defaults.reconnectGraceSeconds,
      viewerCapacity: defaults.viewerCapacity,
    }).onConflictDoNothing();
    const [current] = await tx.select().from(liveSettings).where(eq(liveSettings.id, 'global')).for('update');
    const next = { ...current, ...patch };
    if (next.enabled && next.viewerCapacity === null) {
      throw new ApiError(409, 'capacity_required', 'Set a tested viewer limit before enabling Knock Live.');
    }
    if (current.enabled === next.enabled && current.reconnectGraceSeconds === next.reconnectGraceSeconds &&
      current.viewerCapacity === next.viewerCapacity) return current;
    const [saved] = await tx.update(liveSettings).set({ ...patch, updatedAt: new Date() })
      .where(eq(liveSettings.id, 'global')).returning();
    await tx.insert(auditLogs).values(auditRecord(auth, 'live.settings.update', 'live_settings', 'global', patch));
    return saved;
  });
  return c.json({ data });
});

liveAdminRoutes.get('/sessions', async c => {
  const { page } = pageQuery.parse(c.req.query());
  const rows = await db.select({
    id: liveSessions.id,
    title: liveSessions.title,
    hostProfileId: liveSessions.hostProfileId,
    hostProfileType: liveSessions.hostProfileType,
    audience: liveSessions.audience,
    practice: liveSessions.practice,
    status: liveSessions.status,
    viewerCount: sql<number>`CASE WHEN ${liveSessions.status} = 'live' THEN (
      SELECT count(*)::int FROM ${liveParticipants}
      WHERE ${liveParticipants.sessionId} = ${liveSessions.id}
        AND ${liveParticipants.firstJoinedAt} IS NOT NULL
        AND ${liveParticipants.leaseExpiresAt} > now()
        AND ${liveParticipants.removedAt} IS NULL
    ) ELSE 0 END`,
    peakViewerCount: liveSessions.peakViewerCount,
    startedAt: liveSessions.startedAt,
    hostHeartbeatAt: liveSessions.hostHeartbeatAt,
    createdAt: liveSessions.createdAt,
  }).from(liveSessions)
    .where(inArray(liveSessions.status, [...activeStatuses]))
    .orderBy(desc(liveSessions.createdAt), desc(liveSessions.id))
    .limit(pageSize + 1).offset((page - 1) * pageSize);
  const publishers = await loadPublishers(rows.map(profileOf));
  return c.json(pageResult(rows.map(row => ({
    ...row,
    hostName: publishers.get(publisherKey(profileOf(row)))?.displayName ?? null,
  })), page));
});

liveAdminRoutes.post('/sessions/:id/stop', async c => {
  await endLive(uuid.parse(c.req.param('id')), { kind: 'admin', userId: c.get('auth').sub });
  return c.body(null, 204);
});

const eligibilityQuery = pageQuery.extend({
  profileType,
  status: z.enum(['approved', 'all']).default('approved'),
  q: z.string().trim().max(100).default(''),
});

liveAdminRoutes.get('/eligibility', settingsPermission, async c => {
  const query = eligibilityQuery.parse(c.req.query());
  const approvedOnly = query.status === 'approved' ? eq(liveHostEligibility.approved, true) : undefined;
  const pattern = `%${query.q.replace(/^@/, '').replace(/[\\%_]/g, '\\$&')}%`;
  const eligibility = {
    approved: liveHostEligibility.approved,
    updatedAt: liveHostEligibility.updatedAt,
  };
  const take = pageSize + 1;
  const skip = (query.page - 1) * pageSize;
  const rows = query.profileType === 'personal'
    ? await db.select({ ...eligibility, id: mobileUsers.id, name: mobileUsers.displayName, handle: mobileUsers.handle, available: mobileUsers.isActive })
      .from(mobileUsers)
      .leftJoin(liveHostEligibility, and(eq(liveHostEligibility.profileType, 'personal'), eq(liveHostEligibility.profileId, mobileUsers.id)))
      .where(and(approvedOnly, query.q ? or(ilike(mobileUsers.displayName, pattern), ilike(mobileUsers.handle, pattern), ilike(sql`${mobileUsers.id}::text`, pattern)) : undefined))
      .orderBy(mobileUsers.displayName, mobileUsers.id).limit(take).offset(skip)
    : await db.select({
      ...eligibility, id: providers.id, name: providers.name,
      handle: sql<string | null>`coalesce(${providers.publicProfile} #>> '{common,basic,handle}', ${providers.publicProfile} ->> 'handle')`,
      available: sql<boolean>`(${providers.status} = 'active' AND ${mobileUsers.isActive})`,
    }).from(providers)
      .innerJoin(mobileUsers, eq(mobileUsers.id, providers.mobileUserId))
      .leftJoin(liveHostEligibility, and(eq(liveHostEligibility.profileType, 'business'), eq(liveHostEligibility.profileId, providers.id)))
      .where(and(approvedOnly, query.q ? or(ilike(providers.name, pattern), ilike(sql`${providers.id}::text`, pattern), ilike(sql`coalesce(${providers.publicProfile} #>> '{common,basic,handle}', ${providers.publicProfile} ->> 'handle')`, pattern)) : undefined))
      .orderBy(providers.name, providers.id).limit(take).offset(skip);
  return c.json(pageResult(rows.map(row => ({ ...row, approved: row.approved ?? false })), query.page));
});

liveAdminRoutes.put('/eligibility/:profileType/:id', settingsPermission, smallBody, async c => {
  const ref = { type: profileType.parse(c.req.param('profileType')), id: uuid.parse(c.req.param('id')) };
  const { approved } = z.object({ approved: z.boolean() }).strict().parse(await c.req.json().catch(() => null));
  if (approved && !await loadPublisher(ref)) {
    throw new ApiError(404, 'profile_unavailable', 'Choose an active personal or business profile.');
  }
  const auth = c.get('auth');
  await db.transaction(async tx => {
    const condition = and(eq(liveHostEligibility.profileType, ref.type), eq(liveHostEligibility.profileId, ref.id));
    const values = { approved, updatedBy: auth.sub, updatedAt: new Date() };
    const changed = approved
      ? await tx.insert(liveHostEligibility).values({ profileType: ref.type, profileId: ref.id, ...values })
        .onConflictDoUpdate({
          target: [liveHostEligibility.profileType, liveHostEligibility.profileId],
          set: values,
          setWhere: eq(liveHostEligibility.approved, false),
        }).returning({ id: liveHostEligibility.profileId })
      : await tx.update(liveHostEligibility).set(values)
        .where(and(condition, eq(liveHostEligibility.approved, true))).returning({ id: liveHostEligibility.profileId });
    if (changed.length) {
      await tx.insert(auditLogs).values(auditRecord(auth, approved ? 'live.host.approve' : 'live.host.revoke', 'live_host_profile', ref.id, { profileType: ref.type }));
    }
  });
  return c.json({ data: { approved } });
});

liveAdminRoutes.get('/reports', async c => {
  const { page, status } = pageQuery.extend({ status: reportStatus.default('open') }).parse(c.req.query());
  const rows = await db.select({
    id: liveReports.id,
    sessionId: liveReports.sessionId,
    title: liveSessions.title,
    commentId: liveReports.commentId,
    commentBody: liveComments.body,
    reporterName: mobileUsers.displayName,
    reason: liveReports.reason,
    status: liveReports.status,
    resolutionNote: liveReports.resolutionNote,
    createdAt: liveReports.createdAt,
    updatedAt: liveReports.updatedAt,
  }).from(liveReports)
    .innerJoin(liveSessions, eq(liveReports.sessionId, liveSessions.id))
    .leftJoin(liveComments, and(eq(liveReports.commentId, liveComments.id), eq(liveReports.sessionId, liveComments.sessionId)))
    .leftJoin(mobileUsers, eq(liveReports.reporterUserId, mobileUsers.id))
    .where(eq(liveReports.status, status)).orderBy(desc(liveReports.createdAt), desc(liveReports.id))
    .limit(pageSize + 1).offset((page - 1) * pageSize);
  return c.json(pageResult(rows, page));
});

liveAdminRoutes.patch('/reports/:id', smallBody, async c => {
  const id = uuid.parse(c.req.param('id'));
  const { status, note } = z.object({
    status: z.enum(['resolved', 'dismissed']),
    note: z.string().trim().max(500).optional(),
  }).strict().parse(await c.req.json().catch(() => null));
  const auth = c.get('auth');
  const data = await db.transaction(async tx => {
    const [report] = await tx.select().from(liveReports).where(eq(liveReports.id, id)).for('update');
    if (!report) throw new ApiError(404, 'report_not_found', 'Report not found.');
    if (report.status === status) return report;
    if (report.status !== 'open') throw new ApiError(409, 'report_already_reviewed', 'This report has already been reviewed.');
    const [saved] = await tx.update(liveReports).set({
      status, resolutionNote: note || null, resolvedBy: auth.sub, updatedAt: new Date(),
    }).where(eq(liveReports.id, id)).returning();
    await tx.insert(liveModerationEvents).values({
      sessionId: report.sessionId, actorUserId: auth.sub, actorKind: 'admin',
      action: status === 'resolved' ? 'report_resolved' : 'report_dismissed', commentId: report.commentId,
    });
    await tx.insert(auditLogs).values(auditRecord(auth, `live.report.${status}`, 'live_report', id, { sessionId: report.sessionId, note: note || null }));
    return saved;
  });
  return c.json({ data });
});

liveAdminRoutes.get('/history', async c => {
  const { page, sessionId } = pageQuery.extend({ sessionId: uuid.optional() }).parse(c.req.query());
  const rows = await db.select({
    id: liveModerationEvents.id,
    sessionId: liveModerationEvents.sessionId,
    title: liveSessions.title,
    actorKind: liveModerationEvents.actorKind,
    actorName: sql<string | null>`coalesce(${users.name}, ${mobileUsers.displayName})`,
    action: liveModerationEvents.action,
    targetUserId: liveModerationEvents.targetUserId,
    commentId: liveModerationEvents.commentId,
    createdAt: liveModerationEvents.createdAt,
  }).from(liveModerationEvents)
    .innerJoin(liveSessions, eq(liveModerationEvents.sessionId, liveSessions.id))
    .leftJoin(users, and(eq(liveModerationEvents.actorKind, 'admin'), eq(liveModerationEvents.actorUserId, users.id)))
    .leftJoin(mobileUsers, and(eq(liveModerationEvents.actorKind, 'mobile'), eq(liveModerationEvents.actorUserId, mobileUsers.id)))
    .where(sessionId ? eq(liveModerationEvents.sessionId, sessionId) : undefined)
    .orderBy(desc(liveModerationEvents.createdAt), desc(liveModerationEvents.id))
    .limit(pageSize + 1).offset((page - 1) * pageSize);
  return c.json(pageResult(rows, page));
});

liveAdminRoutes.get('/sessions/:id/moderators', async c => {
  const id = uuid.parse(c.req.param('id'));
  const rows = await db.select({ userId: mobileUsers.id, name: mobileUsers.displayName, handle: mobileUsers.handle })
    .from(liveSessionModerators).innerJoin(mobileUsers, eq(liveSessionModerators.userId, mobileUsers.id))
    .where(eq(liveSessionModerators.sessionId, id)).orderBy(mobileUsers.displayName, mobileUsers.id);
  return c.json({ data: rows });
});

async function updateModerator(sessionId: string, userId: string, auth: AuthClaims, assign: boolean) {
  await db.transaction(async tx => {
    const [session] = await tx.select({ hostUserId: liveSessions.hostUserId, status: liveSessions.status })
      .from(liveSessions).where(eq(liveSessions.id, sessionId)).for('update');
    if (!session) throw new ApiError(404, 'session_not_found', 'Broadcast not found.');
    if (!['backstage', 'starting', 'live'].includes(session.status)) {
      throw new ApiError(409, 'session_not_active', 'This broadcast is closing or has ended.');
    }
    if (assign && userId === session.hostUserId) {
      throw new ApiError(409, 'already_host', 'The host already has moderation access.');
    }
    if (assign) {
      const [user] = await tx.select({ id: mobileUsers.id }).from(mobileUsers)
        .where(and(eq(mobileUsers.id, userId), eq(mobileUsers.isActive, true))).limit(1);
      if (!user) throw new ApiError(404, 'user_unavailable', 'Choose an active Knock app user.');
    }
    const changed = assign
      ? await tx.insert(liveSessionModerators).values({ sessionId, userId, createdBy: auth.sub })
        .onConflictDoNothing().returning({ userId: liveSessionModerators.userId })
      : await tx.delete(liveSessionModerators).where(and(eq(liveSessionModerators.sessionId, sessionId), eq(liveSessionModerators.userId, userId)))
        .returning({ userId: liveSessionModerators.userId });
    if (changed.length) {
      await tx.insert(liveModerationEvents).values({
        sessionId, actorKind: 'admin', actorUserId: auth.sub, targetUserId: userId,
        action: assign ? 'moderator_assigned' : 'moderator_revoked',
      });
    }
  });
}

liveAdminRoutes.put('/sessions/:id/moderators/:userId', async c => {
  await updateModerator(uuid.parse(c.req.param('id')), uuid.parse(c.req.param('userId')), c.get('auth'), true);
  return c.body(null, 204);
});

liveAdminRoutes.delete('/sessions/:id/moderators/:userId', async c => {
  await updateModerator(uuid.parse(c.req.param('id')), uuid.parse(c.req.param('userId')), c.get('auth'), false);
  return c.body(null, 204);
});
