import { and, asc, eq, gte, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';
import { liveHostEligibility, liveSessions, type LiveProfile } from '../db/liveSchema.js';
import { liveSchedules, liveScheduleReminders, type LiveSchedule } from '../db/liveProgrammingSchema.js';
import { ApiError } from '../lib/httpError.js';
import { participantsAreBlocked } from '../messages/chatContentShareAccess.js';
import { loadPublisher, resolveOwnedPublisher } from '../publishing/publisher.js';
import { getProfilePrivacy, hasAcceptedFollow } from '../social/ProfileFollowService.js';
import { createLive, readLiveSettings, resolveLiveViewer } from './liveService.js';

export const scheduleProfileSchema = z.object({ id: z.string().uuid(), type: z.enum(['personal', 'business']) });
export const scheduleDetailsSchema = z.object({
  title: z.string().trim().min(1).max(120),
  audience: z.enum(['public', 'followers']),
  startsAt: z.string().datetime({ offset: true }).transform(value => new Date(value)),
  timezone: z.string().min(1).max(80).refine(value => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, 'Use a valid time zone.'),
});

type ScheduleDetails = z.infer<typeof scheduleDetailsSchema>;
const unavailable = () => new ApiError(404, 'live_schedule_unavailable', 'This upcoming Live is unavailable.');
const immutable = () => new ApiError(409, 'live_schedule_locked', 'This schedule can no longer be changed.');
const matchesHost = (record: LiveSchedule, userId: string) => record.hostUserId === userId;
const profileOf = (record: LiveSchedule) => ({ type: record.hostProfileType, id: record.hostProfileId });

export async function assertLiveScheduleEnabled() {
  if (!(await readLiveSettings()).enabled) throw unavailable();
}

async function hostApproved(profile: LiveProfile) {
  const [approval] = await db.select({ approved: liveHostEligibility.approved }).from(liveHostEligibility).where(and(
    eq(liveHostEligibility.profileType, profile.type), eq(liveHostEligibility.profileId, profile.id),
  ));
  return Boolean(approval?.approved);
}

export async function maySeeLiveSchedule(record: LiveSchedule, userId: string, profile: LiveProfile) {
  try {
    await resolveLiveViewer(userId, profile);
    if (matchesHost(record, userId)) return true;
    if (record.canceledAt) return false;
    const host = profileOf(record);
    await resolveLiveViewer(record.hostUserId, host);
    const privacy = await getProfilePrivacy(host);
    if (!await hostApproved(host)
      || await participantsAreBlocked(db, { userId, profile }, { userId: record.hostUserId, profile: host })
      || (privacy.ownerUserId !== record.hostUserId
        && await participantsAreBlocked(db, { userId, profile }, { userId: privacy.ownerUserId, profile: host }))) return false;
    return record.audience === 'public' && !privacy.isPrivate || await hasAcceptedFollow(profile, host);
  } catch (error) {
    if ([403, 404].includes(Number((error as { status?: number })?.status))) return false;
    throw error;
  }
}

async function scheduleView(record: LiveSchedule, userId: string) {
  const [reminder] = await db.select({ userId: liveScheduleReminders.userId }).from(liveScheduleReminders)
    .where(and(eq(liveScheduleReminders.scheduleId, record.id), eq(liveScheduleReminders.userId, userId)));
  const [linked] = record.sessionId ? await db.select({
    status: liveSessions.status, startedAt: liveSessions.startedAt,
  }).from(liveSessions).where(eq(liveSessions.id, record.sessionId)) : [];
  const status = record.canceledAt ? 'canceled' : linked?.startedAt ? 'started' : 'scheduled';
  return {
    id: record.id, title: record.title, audience: record.audience, startsAt: record.startsAt.toISOString(),
    timezone: record.timezone, hostProfile: profileOf(record), host: await loadPublisher(profileOf(record)),
    isHost: matchesHost(record, userId), reminded: Boolean(reminder), status,
    sessionId: linked?.startedAt ? record.sessionId : null,
  };
}

export async function findSchedule(id: string) {
  const [record] = await db.select().from(liveSchedules).where(eq(liveSchedules.id, id));
  if (!record) throw unavailable();
  return record;
}

export async function viewLiveSchedule(id: string, userId: string, viewer: LiveProfile) {
  await assertLiveScheduleEnabled();
  const record = await findSchedule(id);
  if (!await maySeeLiveSchedule(record, userId, viewer)) throw unavailable();
  return scheduleView(record, userId);
}

export async function listLiveSchedules(userId: string, viewer: LiveProfile) {
  if (!(await readLiveSettings()).enabled) return [];
  await resolveLiveViewer(userId, viewer);
  // Include schedules for an hour after their advertised time while hosts can still start.
  const cutoff = new Date(Date.now() - 60 * 60 * 1_000);
  const candidates = await db.select().from(liveSchedules).where(and(
    isNull(liveSchedules.canceledAt), gte(liveSchedules.startsAt, cutoff),
    sql`NOT EXISTS (SELECT 1 FROM ${liveSessions} WHERE ${liveSessions.id} = ${liveSchedules.sessionId} AND ${liveSessions.startedAt} IS NOT NULL)`,
  )).orderBy(asc(liveSchedules.startsAt), asc(liveSchedules.id)).limit(100);
  const found = [];
  for (const record of candidates) {
    if (await maySeeLiveSchedule(record, userId, viewer)) {
      const view = await scheduleView(record, userId);
      if (view.status === 'scheduled') found.push(view);
    }
    if (found.length === 20) break;
  }
  return found;
}

function assertFuture(startsAt: Date) {
  if (startsAt.getTime() <= Date.now()) throw new ApiError(400, 'live_schedule_time', 'Choose a time in the future.');
}

export async function createLiveSchedule(userId: string, input: ScheduleDetails & { id: string; hostProfile: LiveProfile }) {
  await assertLiveScheduleEnabled();
  await resolveOwnedPublisher(userId, input.hostProfile);
  if (!await hostApproved(input.hostProfile)) throw new ApiError(403, 'live_host_not_approved', 'This profile is not approved to host Live.');
  const { id, hostProfile, ...details } = input;
  const existing = await db.select().from(liveSchedules).where(eq(liveSchedules.id, id));
  if (!existing.length) {
    assertFuture(details.startsAt);
    await db.insert(liveSchedules).values({
      id, hostUserId: userId, hostProfileType: hostProfile.type, hostProfileId: hostProfile.id, ...details,
    }).onConflictDoNothing();
  }
  const record = await findSchedule(id);
  if (!matchesHost(record, userId) || record.hostProfileType !== hostProfile.type || record.hostProfileId !== hostProfile.id) throw unavailable();
  return scheduleView(record, userId);
}

async function requireScheduleHost(id: string, userId: string) {
  await assertLiveScheduleEnabled();
  const record = await findSchedule(id);
  if (!matchesHost(record, userId)) throw unavailable();
  await resolveOwnedPublisher(userId, profileOf(record));
  return record;
}

export async function changeLiveSchedule(id: string, userId: string, details?: ScheduleDetails) {
  const record = await requireScheduleHost(id, userId);
  if (!details && record.canceledAt) return scheduleView(record, userId);
  if (details) assertFuture(details.startsAt);
  const changed = await db.transaction(async tx => {
    const [updated] = await tx.update(liveSchedules).set({
      ...(details ?? { canceledAt: new Date() }), updatedAt: new Date(),
    }).where(and(eq(liveSchedules.id, id), isNull(liveSchedules.preparingAt), isNull(liveSchedules.canceledAt))).returning();
    if (!updated) throw immutable();
    if (details && record.startsAt.getTime() !== details.startsAt.getTime()) {
      await tx.update(liveScheduleReminders).set({ notifiedAt: null }).where(eq(liveScheduleReminders.scheduleId, id));
    }
    return updated;
  });
  return scheduleView(changed, userId);
}

export async function prepareLiveSchedule(id: string, userId: string) {
  const record = await requireScheduleHost(id, userId);
  if (record.canceledAt) throw unavailable();
  if (record.startsAt.getTime() > Date.now()) {
    throw new ApiError(409, 'live_schedule_early', 'You can go live at your scheduled time.');
  }
  const [claimed] = await db.update(liveSchedules).set({ preparingAt: sql`COALESCE(${liveSchedules.preparingAt}, now())` }).where(and(
    eq(liveSchedules.id, id), isNull(liveSchedules.canceledAt), eq(liveSchedules.startsAt, record.startsAt),
  )).returning();
  if (!claimed) throw immutable();
  const result = await createLive(userId, {
    title: claimed.title, hostProfile: profileOf(claimed), audience: claimed.audience, practice: false, clientRequestId: id,
  });
  await db.update(liveSchedules).set({ sessionId: result.session.id }).where(eq(liveSchedules.id, id));
  return result;
}

export async function setLiveScheduleReminder(id: string, userId: string, profile: LiveProfile, enabled: boolean) {
  await assertLiveScheduleEnabled();
  const record = await findSchedule(id);
  if (!await maySeeLiveSchedule(record, userId, profile)) throw unavailable();
  if (enabled) {
    if (record.startsAt.getTime() <= Date.now() || record.canceledAt) throw unavailable();
    await db.insert(liveScheduleReminders).values({ scheduleId: id, userId, profileType: profile.type, profileId: profile.id })
      .onConflictDoUpdate({ target: [liveScheduleReminders.scheduleId, liveScheduleReminders.userId],
        set: { profileType: profile.type, profileId: profile.id } });
  } else {
    await db.delete(liveScheduleReminders).where(and(eq(liveScheduleReminders.scheduleId, id), eq(liveScheduleReminders.userId, userId)));
  }
  return scheduleView(record, userId);
}
