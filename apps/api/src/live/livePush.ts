import { and, asc, eq, gt, gte, inArray, isNull, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';
import { liveSchedules, liveFollowerFanout, liveScheduleReminders } from '../db/liveProgrammingSchema.js';
import { liveSessions, type LiveProfile } from '../db/liveSchema.js';
import { notifications, profileFollows } from '../db/schema.js';
import { notificationIdForEvent, notificationService } from '../notifications/NotificationService.js';
import { getProfilePrivacy, hasAcceptedFollow } from '../social/ProfileFollowService.js';
import { findSchedule, maySeeLiveSchedule, scheduleProfileSchema } from './liveSchedules.js';
import { liveTestAccounts, readLive, readLiveSettings } from './liveService.js';

const payloadSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('live'), sessionId: z.string().uuid(), viewerProfile: scheduleProfileSchema }),
  z.object({ kind: z.literal('live_scheduled'), scheduleId: z.string().uuid(), startsAt: z.string(), viewerProfile: scheduleProfileSchema }),
]);
type LivePush = z.infer<typeof payloadSchema>;
const livePushKind = sql`${notifications.data}->>'kind' IN ('live', 'live_scheduled')`;
const reminderLeadMs = 5 * 60_000;
const followerFreshMs = 10 * 60_000;

function notificationRow(userId: string, event: string, data: LivePush) {
  return {
    id: notificationIdForEvent(userId, event), mobileUserId: userId, type: 'status_update',
    title: data.kind === 'live' ? 'Knock Live' : 'Upcoming Knock Live',
    body: data.kind === 'live' ? 'A profile you follow is live.' : 'A Live you asked about starts soon.',
    data, pushDelivery: { status: 'queued' },
  };
}

async function mayDeliver(userId: string, data: LivePush) {
  try {
    if (data.kind === 'live') {
      const session = await readLive(userId, data.sessionId, data.viewerProfile);
      return session.status === 'live' && !session.practice
        && await hasAcceptedFollow(data.viewerProfile, session.hostProfile);
    }
    if (!(await readLiveSettings()).enabled) return false;
    const schedule = await findSchedule(data.scheduleId);
    const [reminder] = await db.select().from(liveScheduleReminders).where(and(
      eq(liveScheduleReminders.scheduleId, schedule.id), eq(liveScheduleReminders.userId, userId),
    ));
    return Boolean(reminder && reminder.profileId === data.viewerProfile.id && reminder.profileType === data.viewerProfile.type
      && !schedule.canceledAt && !schedule.sessionId && schedule.startsAt.toISOString() === data.startsAt
      && schedule.startsAt.getTime() >= Date.now() && await maySeeLiveSchedule(schedule, userId, data.viewerProfile));
  } catch (error) {
    if ([403, 404, 410].includes(Number((error as { status?: number })?.status))) return false;
    throw error;
  }
}

async function fanoutFollowers(publiclyEnabled: boolean) {
  const test = liveTestAccounts();
  if (!publiclyEnabled && !test) return;
  const sessions = await db.select({ live: liveSessions, fanout: liveFollowerFanout })
    .from(liveSessions).leftJoin(liveFollowerFanout, eq(liveFollowerFanout.sessionId, liveSessions.id))
    .where(and(
      eq(liveSessions.status, 'live'), eq(liveSessions.practice, false),
      publiclyEnabled ? undefined : and(eq(liveSessions.hostUserId, test!.host), eq(liveSessions.testViewerUserId, test!.viewer)),
      gte(liveSessions.startedAt, new Date(Date.now() - followerFreshMs)),
      sql`${liveFollowerFanout.complete} IS DISTINCT FROM true`,
    )).orderBy(asc(liveSessions.startedAt)).limit(5);

  for (const { live, fanout } of sessions) {
    const page = await db.select().from(profileFollows).where(and(
      eq(profileFollows.followedProfileId, live.hostProfileId), eq(profileFollows.followedProfileType, live.hostProfileType),
      eq(profileFollows.status, 'accepted'), lte(profileFollows.acceptedAt, live.startedAt!),
      live.testViewerUserId
        ? and(eq(profileFollows.followerProfileType, 'personal'), eq(profileFollows.followerProfileId, live.testViewerUserId))
        : inArray(profileFollows.followerProfileType, ['personal', 'business']),
      fanout?.afterFollowId ? gt(profileFollows.id, fanout.afterFollowId) : undefined,
    )).orderBy(asc(profileFollows.id)).limit(40);
    const pending: Array<ReturnType<typeof notificationRow>> = [];
    for (const follow of page) {
      const viewerProfile = scheduleProfileSchema.parse({ id: follow.followerProfileId, type: follow.followerProfileType });
      let ownerUserId: string;
      try {
        ({ ownerUserId } = await getProfilePrivacy(viewerProfile));
      } catch (error) {
        if ((error as { status?: number })?.status === 404) continue;
        throw error;
      }
      const data = { kind: 'live', sessionId: live.id, viewerProfile } as const;
      if (ownerUserId !== live.hostUserId && await mayDeliver(ownerUserId, data)) {
        pending.push(notificationRow(ownerUserId, `live-start:${live.id}`, data));
      }
    }
    await db.transaction(async tx => {
      if (pending.length) await tx.insert(notifications).values(pending).onConflictDoNothing({ target: notifications.id });
      await tx.insert(liveFollowerFanout).values({
        sessionId: live.id, afterFollowId: page.at(-1)?.id ?? fanout?.afterFollowId ?? null, complete: page.length < 40,
      }).onConflictDoUpdate({
        target: liveFollowerFanout.sessionId,
        set: { afterFollowId: page.at(-1)?.id ?? fanout?.afterFollowId ?? null, complete: page.length < 40 },
        setWhere: sql`${liveFollowerFanout.afterFollowId} IS NOT DISTINCT FROM ${fanout?.afterFollowId ?? null}::uuid`,
      });
    });
  }
}

async function enqueueReminders() {
  const now = new Date();
  const rows = await db.select({ record: liveSchedules, reminder: liveScheduleReminders }).from(liveScheduleReminders)
    .innerJoin(liveSchedules, eq(liveSchedules.id, liveScheduleReminders.scheduleId)).where(and(
      isNull(liveScheduleReminders.notifiedAt), isNull(liveSchedules.canceledAt), isNull(liveSchedules.sessionId),
      gte(liveSchedules.startsAt, now), lte(liveSchedules.startsAt, new Date(now.getTime() + reminderLeadMs)),
    )).orderBy(asc(liveSchedules.startsAt)).limit(40);
  for (const { record, reminder } of rows) {
    const viewerProfile: LiveProfile = { type: reminder.profileType, id: reminder.profileId };
    const eligible = await maySeeLiveSchedule(record, reminder.userId, viewerProfile);
    await db.transaction(async tx => {
      const [current] = await tx.select().from(liveSchedules).where(eq(liveSchedules.id, record.id)).for('update');
      if (!current || current.canceledAt || current.sessionId || current.startsAt.getTime() !== record.startsAt.getTime()) return;
      const [claimed] = await tx.update(liveScheduleReminders).set({ notifiedAt: now }).where(and(
        eq(liveScheduleReminders.scheduleId, record.id), eq(liveScheduleReminders.userId, reminder.userId),
        eq(liveScheduleReminders.profileType, reminder.profileType), eq(liveScheduleReminders.profileId, reminder.profileId),
        isNull(liveScheduleReminders.notifiedAt),
      )).returning({ userId: liveScheduleReminders.userId });
      if (!eligible || !claimed) return;
      const startsAt = record.startsAt.toISOString();
      await tx.insert(notifications).values(notificationRow(reminder.userId, `live-reminder:${record.id}:${startsAt}`, {
        kind: 'live_scheduled', scheduleId: record.id, startsAt, viewerProfile,
      })).onConflictDoNothing({ target: notifications.id });
    });
  }
}

async function deliverQueued() {
  const batch = await db.transaction(async tx => {
    const selected = await tx.select().from(notifications).where(and(livePushKind,
      sql`(${notifications.pushDelivery}->>'status' = 'queued' OR
        (${notifications.pushDelivery}->>'status' = 'sending' AND
        (${notifications.pushDelivery}->>'attemptedAt')::timestamptz < now() - interval '2 minutes'))`,
    )).limit(18).orderBy(asc(notifications.createdAt)).for('update', { skipLocked: true });
    if (selected.length) await tx.update(notifications).set({
      pushDelivery: { status: 'sending', attemptedAt: new Date().toISOString() },
    }).where(inArray(notifications.id, selected.map(record => record.id)));
    return selected;
  });
  const results = await Promise.allSettled(batch.map(async record => {
    const data = payloadSchema.safeParse(record.data);
    if (!data.success || !await mayDeliver(record.mobileUserId, data.data)) {
      await db.delete(notifications).where(eq(notifications.id, record.id));
      return;
    }
    await notificationService.deliverLivePush(record.id, record.mobileUserId, data.data.kind,
      () => mayDeliver(record.mobileUserId, data.data));
  }));
  if (results.some(item => item.status === 'rejected')) console.warn('[Knock Live] Some queued pushes need another attempt');
}

export async function runLivePushQueue() {
  const { enabled } = await readLiveSettings();
  await fanoutFollowers(enabled);
  if (enabled) await enqueueReminders();
  await deliverQueued();
}

export function startLivePushJob() {
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    void runLivePushQueue().catch(() => console.error('[Knock Live] Push worker could not process the queue'))
      .finally(() => { running = false; });
  };
  const timer = setInterval(tick, 3_000);
  timer.unref();
  tick();
  return () => clearInterval(timer);
}
