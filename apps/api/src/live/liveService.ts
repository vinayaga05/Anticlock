import { and, count, desc, eq, gt, inArray, isNotNull, isNull, lte, or, sql } from 'drizzle-orm';
import { db } from '../db/client.js';
import { liveGuestSeats } from '../db/liveProgrammingSchema.js';
import {
  liveComments, liveHostEligibility, liveModerationEvents, liveParticipants, liveSessionModerators,
  liveSessions, liveSettings, liveViewerConnections, liveWebhookEvents,
  type LiveAudience, type LiveProfile, type LiveSessionRow, type LiveStatus,
} from '../db/liveSchema.js';
import { mobileUserBlocks, mobileUsers, providerMemberships } from '../db/schema.js';
import { ApiError } from '../lib/httpError.js';
import { listOwnedPublishers, loadPublisher, loadPublishers, PUBLISHING_ROLES, publisherKey, resolveOwnedPublisher } from '../publishing/publisher.js';
import { publishLiveRoomChange } from '../realtime/contentEvents.js';
import { getProfilePrivacy, hasAcceptedFollow, profilesAreBlocked } from '../social/ProfileFollowService.js';
import { liveProvider } from './liveProvider.js';

export type LiveTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type LiveReader = Pick<typeof db, 'select'>;
type SessionActor = { kind: 'mobile' | 'admin' | 'system'; userId?: string };
type CreateLiveInput = { title: string; hostProfile: LiveProfile; audience: LiveAudience; practice: boolean; clientRequestId: string };
type LiveVideo = Awaited<ReturnType<typeof liveProvider.authorizeMember>>;

export const ACTIVE_LIVE_STATUSES: LiveStatus[] = ['backstage', 'starting', 'live', 'ending'];
const VIEWER_LEASE_MS = 45_000;
const HOST_RECONNECTING_MS = 30_000;
const DEFAULT_LIVE_SETTINGS = { enabled: false, viewerCapacity: null, reconnectGraceSeconds: 90 };
export const liveUnavailable = () => new ApiError(404, 'live_unavailable', 'This Live session is unavailable.');
const liveClosed = () => new ApiError(410, 'live_closed', 'This Live session has ended.');
const hostRef = (session: LiveSessionRow): LiveProfile => ({ type: session.hostProfileType, id: session.hostProfileId });
const isActive = (session: LiveSessionRow) => ACTIVE_LIVE_STATUSES.includes(session.status);

export async function readLiveSettings(executor: LiveReader = db) {
  const [settings] = await executor.select().from(liveSettings).where(eq(liveSettings.id, 'global')).limit(1);
  return settings ?? { ...DEFAULT_LIVE_SETTINGS, id: 'global', updatedAt: new Date(0) };
}

export async function resolveLiveViewer(userId: string, ref?: LiveProfile): Promise<LiveProfile> {
  if (ref?.type === 'business') {
    await resolveOwnedPublisher(userId, { id: userId, type: 'personal' });
  }
  return (await resolveOwnedPublisher(userId, ref ?? { id: userId, type: 'personal' })).ref;
}

async function eligibleHost(profile: LiveProfile, executor: LiveReader = db) {
  const [row] = await executor.select({ approved: liveHostEligibility.approved }).from(liveHostEligibility)
    .where(and(eq(liveHostEligibility.profileId, profile.id), eq(liveHostEligibility.profileType, profile.type))).limit(1);
  return row?.approved === true;
}

async function assertEligibleHost(userId: string, ref: LiveProfile) {
  await resolveLiveViewer(userId, ref);
  if (!await eligibleHost(ref)) {
    throw new ApiError(403, 'live_host_not_approved', 'This profile is awaiting Live approval.');
  }
}

export function liveTestAccounts() {
  const host = process.env.KNOCK_LIVE_TEST_HOST_ID?.trim().toLowerCase();
  const viewer = process.env.KNOCK_LIVE_TEST_VIEWER_ID?.trim().toLowerCase();
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
  return host && viewer && host !== viewer && uuid.test(host) && uuid.test(viewer) ? { host, viewer } : null;
}

function isEnabledTestSession(session: LiveSessionRow) {
  const test = liveTestAccounts();
  return Boolean(test && session.hostUserId === test.host && session.testViewerUserId === test.viewer);
}

export function isLiveSessionEnabled(session: LiveSessionRow, settings: Awaited<ReturnType<typeof readLiveSettings>>) {
  return session.testViewerUserId ? isEnabledTestSession(session) : settings.enabled;
}

async function requireEnabled(session: LiveSessionRow, executor: LiveReader = db) {
  const settings = await readLiveSettings(executor);
  const viewerCapacity = session.testViewerUserId ? 1 : settings.viewerCapacity;
  if (!isLiveSessionEnabled(session, settings) || viewerCapacity === null || !liveProvider.isConfigured()) throw liveUnavailable();
  return { ...settings, viewerCapacity };
}

function targetBlock(ref: LiveProfile) {
  return ref.type === 'personal' ? eq(mobileUserBlocks.blockedMobileUserId, ref.id) : eq(mobileUserBlocks.blockedProviderId, ref.id);
}

export async function canViewLive(session: LiveSessionRow, userId: string, viewer: LiveProfile, executor: LiveReader = db) {
  if (session.testViewerUserId && (!isEnabledTestSession(session)
    || (userId !== session.hostUserId && (userId !== session.testViewerUserId
      || viewer.type !== 'personal' || viewer.id !== userId)))) return false;
  if (session.hostUserId === userId) return true;
  if (session.practice || session.startedAt === null) return false;
  const host = hostRef(session);
  const privacy = await getProfilePrivacy(host, executor).catch(error => {
    if ((error as { code?: string }).code !== 'not_found') throw error;
    return null;
  });
  if (!privacy) return false;
  const hostOwner = { id: privacy.ownerUserId, type: 'personal' } as const;
  const hostAccounts = [...new Set([privacy.ownerUserId, session.hostUserId])];
  const [removed, legacyBlock, profileBlock, ownerProfileBlock, hostAvailable] = await Promise.all([
    executor.select({ userId: liveParticipants.userId }).from(liveParticipants)
      .where(and(eq(liveParticipants.sessionId, session.id), eq(liveParticipants.userId, userId), isNotNull(liveParticipants.removedAt))).limit(1),
    executor.select({ id: mobileUserBlocks.id }).from(mobileUserBlocks)
      .where(or(
        and(eq(mobileUserBlocks.blockerMobileUserId, userId), or(targetBlock(host), inArray(mobileUserBlocks.blockedMobileUserId, hostAccounts))),
        and(inArray(mobileUserBlocks.blockerMobileUserId, hostAccounts), or(targetBlock(viewer), eq(mobileUserBlocks.blockedMobileUserId, userId))),
      )).limit(1),
    profilesAreBlocked(viewer, host, executor),
    host.type === 'business' ? profilesAreBlocked(viewer, hostOwner, executor) : false,
    isActive(session) ? liveHostStillAvailable(session, executor) : true,
  ]);
  return hostAvailable && !removed.length && !legacyBlock.length && !profileBlock && !ownerProfileBlock
    && ((!privacy.isPrivate && session.audience === 'public') || await hasAcceptedFollow(viewer, host, executor));
}

async function liveHostStillAvailable(session: LiveSessionRow, executor: LiveReader) {
  const hostCondition = and(eq(mobileUsers.id, session.hostUserId), eq(mobileUsers.isActive, true));
  const hostQuery = executor.select({ id: mobileUsers.id }).from(mobileUsers);
  const [records, approved] = await Promise.all([
    session.hostProfileType === 'business'
      ? hostQuery.innerJoin(providerMemberships, and(
        eq(providerMemberships.mobileUserId, mobileUsers.id),
        eq(providerMemberships.providerId, session.hostProfileId),
        inArray(providerMemberships.role, [...PUBLISHING_ROLES]),
      )).where(hostCondition).limit(1)
      : hostQuery.where(hostCondition).limit(1),
    eligibleHost(hostRef(session), executor),
  ]);
  return Boolean(records.length && approved);
}

export async function liveRow(id: string, tx?: LiveTransaction): Promise<LiveSessionRow> {
  const query = (tx ?? db).select().from(liveSessions).where(eq(liveSessions.id, id)).limit(1);
  const [session] = await (tx ? query.for('update') : query);
  if (!session) throw liveUnavailable();
  return session;
}

function connectedViewers(id: string, now = new Date()) {
  return and(eq(liveParticipants.sessionId, id), isNotNull(liveParticipants.firstJoinedAt),
    gt(liveParticipants.leaseExpiresAt, now), isNull(liveParticipants.removedAt));
}

export async function canModerateLive(session: LiveSessionRow, userId: string, executor: LiveReader = db) {
  if (session.hostUserId === userId) return true;
  const [moderator] = await executor.select({ userId: liveSessionModerators.userId }).from(liveSessionModerators)
    .where(and(eq(liveSessionModerators.sessionId, session.id), eq(liveSessionModerators.userId, userId))).limit(1);
  return Boolean(moderator);
}

async function toLiveSession(session: LiveSessionRow, userId: string, hostProfile?: NonNullable<Awaited<ReturnType<typeof loadPublisher>>>) {
  const [publisher, [viewers], canModerate, [unique]] = await Promise.all([
    hostProfile ?? loadPublisher(hostRef(session)),
    session.status === 'live'
      ? db.select({ value: count() }).from(liveParticipants).where(connectedViewers(session.id))
      : [{ value: 0 }],
    canModerateLive(session, userId),
    session.endedAt
      ? db.select({ value: count() }).from(liveParticipants)
        .where(and(eq(liveParticipants.sessionId, session.id), isNotNull(liveParticipants.firstJoinedAt)))
      : [{ value: 0 }],
  ]);
  return {
    id: session.id,
    title: session.title,
    // Publishing as a business never exposes the host's personal account to viewers.
    hostUserId: session.hostProfileType === 'personal' || session.hostUserId === userId ? session.hostUserId : null,
    isHost: session.hostUserId === userId,
    hostProfile: {
      ...hostRef(session),
      displayName: publisher?.displayName ?? 'Live host',
      avatarUrl: publisher?.avatarUrl ?? null,
      handle: publisher?.handle ?? null,
    },
    audience: session.audience,
    practice: session.practice,
    status: session.status,
    commentsEnabled: session.commentsEnabled,
    viewerCount: viewers?.value ?? 0,
    reactionCount: session.reactionCount,
    startedAt: session.startedAt?.toISOString() ?? null,
    endedAt: session.endedAt?.toISOString() ?? null,
    reconnecting: session.status === 'live' && Date.now() - session.hostHeartbeatAt.getTime() >= HOST_RECONNECTING_MS,
    canModerate,
    summary: session.endedAt ? {
      durationSeconds: session.startedAt ? Math.max(0, Math.floor((session.endedAt.getTime() - session.startedAt.getTime()) / 1000)) : 0,
      uniqueViewers: unique?.value ?? 0,
      peakConcurrentViewers: session.peakViewerCount,
      comments: session.commentCount,
      reactions: session.reactionCount,
    } : null,
  };
}

export async function readLiveConfig(userId: string) {
  const [settings, owned, [session]] = await Promise.all([
    readLiveSettings(),
    listOwnedPublishers(userId),
    db.select().from(liveSessions)
      .where(and(eq(liveSessions.hostUserId, userId), inArray(liveSessions.status, ACTIVE_LIVE_STATUSES))).limit(1),
  ]);
  const test = liveTestAccounts();
  const publiclyEnabled = settings.enabled && settings.viewerCapacity !== null;
  const enabled = (publiclyEnabled || userId === test?.host || userId === test?.viewer) && liveProvider.isConfigured();
  const hostProfiles = publiclyEnabled ? owned : owned.filter(({ ref }) => userId === test?.host && ref.type === 'personal');
  const approvedProfiles = enabled
    ? (await Promise.all(hostProfiles.map(async ({ ref }) => await eligibleHost(ref) ? ref : null))).filter(profile => profile !== null)
    : [];
  return {
    enabled,
    approvedProfiles,
    activeSession: session && (!session.testViewerUserId || isEnabledTestSession(session)) ? await toLiveSession(session, userId) : null,
  };
}

export async function discoverLive(userId: string, ref?: LiveProfile, host?: LiveProfile) {
  const viewer = await resolveLiveViewer(userId, ref);
  const settings = await readLiveSettings();
  const test = liveTestAccounts();
  const canDiscoverTest = userId === test?.host || userId === test?.viewer;
  if ((!settings.enabled && !canDiscoverTest) || !liveProvider.isConfigured()) return [];
  const rows = await db.select().from(liveSessions).where(and(
    eq(liveSessions.status, 'live'), eq(liveSessions.practice, false),
    settings.enabled ? undefined : and(eq(liveSessions.hostUserId, test!.host), eq(liveSessions.testViewerUserId, test!.viewer)),
    host ? eq(liveSessions.hostProfileId, host.id) : undefined,
    host ? eq(liveSessions.hostProfileType, host.type) : undefined,
    gt(liveSessions.hostHeartbeatAt, new Date(Date.now() - settings.reconnectGraceSeconds * 1000)),
  )).orderBy(desc(liveSessions.startedAt), liveSessions.id).limit(80);
  const profiles = await loadPublishers(rows.map(hostRef));
  const visible = [];
  const seenHosts = new Set<string>();
  // Check a bounded set against the profile graph without flooding the query pool.
  for (const session of rows) {
    const profileKey = publisherKey(hostRef(session));
    const publisher = profiles.get(profileKey);
    if (seenHosts.has(profileKey)) continue;
    if (!publisher || !await canViewLive(session, userId, viewer)) continue;
    visible.push(await toLiveSession(session, userId, publisher));
    seenHosts.add(profileKey);
    if (visible.length === (host ? 1 : 30)) break;
  }
  return visible;
}

export async function readLive(userId: string, id: string, ref?: LiveProfile) {
  const [viewer, session, settings] = await Promise.all([resolveLiveViewer(userId, ref), liveRow(id), readLiveSettings()]);
  if ((!isLiveSessionEnabled(session, settings) && isActive(session) && session.hostUserId !== userId) || !await canViewLive(session, userId, viewer)) {
    throw liveUnavailable();
  }
  if (session.status === 'live' && Date.now() - session.hostHeartbeatAt.getTime() >= settings.reconnectGraceSeconds * 1000) {
    return toLiveSession({ ...session, status: 'ending' }, userId);
  }
  return toLiveSession(session, userId);
}

/** The sharing path already established ownership of the sender's profile. */
export async function requireShareableLive(id: string, userId: string, profile: LiveProfile, executor: LiveReader) {
  const [session] = await executor.select().from(liveSessions).where(eq(liveSessions.id, id)).limit(1);
  if (!session || session.testViewerUserId) throw liveUnavailable();
  const settings = await requireEnabled(session, executor);
  if (session.practice || session.status !== 'live'
    || Date.now() - session.hostHeartbeatAt.getTime() >= settings.reconnectGraceSeconds * 1000
    || !await canViewLive(session, userId, profile, executor)
    || (session.hostUserId === userId && !await liveHostStillAvailable(session, executor))) throw liveUnavailable();
}

async function assertFreshHost(session: LiveSessionRow, executor: LiveReader = db) {
  const { reconnectGraceSeconds } = await requireEnabled(session, executor);
  if (Date.now() - session.hostHeartbeatAt.getTime() >= reconnectGraceSeconds * 1000) throw liveClosed();
}

async function authorizeHost(session: LiveSessionRow) {
  return db.transaction(async tx => {
    const current = await liveRow(session.id, tx);
    if (!isActive(current) || current.status === 'ending') return { current, video: null };
    await assertFreshHost(current, tx);
    if (!await eligibleHost(hostRef(current), tx)) throw liveUnavailable();
    await liveProvider.ensureSession({ sessionId: current.id, hostUserId: current.hostUserId });
    const video = await liveProvider.authorizeMember({ sessionId: current.id, userId: current.hostUserId, role: 'host' });
    return { current, video };
  });
}

export async function createLive(userId: string, input: CreateLiveInput): Promise<{
  session: Awaited<ReturnType<typeof toLiveSession>>;
  video: LiveVideo | null;
}> {
  const settings = await readLiveSettings();
  const test = liveTestAccounts();
  const testViewerUserId = !settings.enabled && userId === test?.host && input.hostProfile.type === 'personal'
    ? test.viewer : null;
  if ((!testViewerUserId && (!settings.enabled || settings.viewerCapacity === null)) || !liveProvider.isConfigured()) {
    throw liveUnavailable();
  }
  await assertEligibleHost(userId, input.hostProfile);
  await liveProvider.assertCallTypePolicy();
  const [created] = await db.insert(liveSessions).values({
    clientRequestId: input.clientRequestId, title: input.title, hostUserId: userId,
    hostProfileId: input.hostProfile.id, hostProfileType: input.hostProfile.type,
    audience: input.audience, practice: input.practice, testViewerUserId,
  }).onConflictDoNothing().returning();
  const [existing] = created ? [] : await db.select().from(liveSessions)
    .where(and(eq(liveSessions.hostUserId, userId), eq(liveSessions.clientRequestId, input.clientRequestId))).limit(1);
  const session = created ?? existing;
  if (!session) throw new ApiError(409, 'live_already_active', 'Resume or end your other Live session first.');
  if (session.testViewerUserId !== testViewerUserId || session.title !== input.title || session.audience !== input.audience || session.practice !== input.practice
    || session.hostProfileType !== input.hostProfile.type || session.hostProfileId !== input.hostProfile.id) {
    throw new ApiError(409, 'live_request_conflict', 'This request ID already belongs to a different Live session.');
  }
  const { current, video } = await authorizeHost(session);
  return { session: await toLiveSession(current, userId), video };
}

async function markProviderState(tx: LiveTransaction, session: LiveSessionRow, state: Awaited<ReturnType<typeof liveProvider.getState>>) {
  const now = new Date();
  if (session.status === 'starting' && !session.practice && state === 'live') {
    const [next] = await tx.update(liveSessions)
      .set({ status: 'live', startedAt: now, updatedAt: now }).where(eq(liveSessions.id, session.id)).returning();
    return next!;
  }
  if (isActive(session) && (state === 'ended' || (state === 'missing' && session.startedAt))) {
    return finishLive(tx, session, state === 'missing' ? 'failed' : undefined);
  }
  return session;
}

export async function startLive(userId: string, id: string) {
  const initial = await liveRow(id);
  if (initial.hostUserId !== userId) throw liveUnavailable();
  if (initial.practice) throw new ApiError(409, 'live_practice', 'Practice sessions are private.');
  if (!isActive(initial) || initial.status === 'ending') return toLiveSession(initial, userId);
  await assertEligibleHost(userId, hostRef(initial));
  const armed = await db.transaction(async tx => {
    const locked = await liveRow(id, tx);
    if (locked.status !== 'backstage') return locked;
    await assertFreshHost(locked, tx);
    if (!await eligibleHost(hostRef(locked), tx)) throw liveUnavailable();
    const [starting] = await tx.update(liveSessions)
      .set({ status: 'starting', updatedAt: new Date() }).where(eq(liveSessions.id, id)).returning();
    return starting!;
  });
  const session = armed.status === 'starting' ? await refreshActiveProvider(id) : armed;
  return toLiveSession(session, userId);
}

function participantKey(id: string, userId: string) {
  return and(eq(liveParticipants.sessionId, id), eq(liveParticipants.userId, userId));
}

function connectionKey(id: string, userId: string, connectionId?: string) {
  return and(eq(liveViewerConnections.sessionId, id), eq(liveViewerConnections.userId, userId),
    connectionId === undefined ? undefined : eq(liveViewerConnections.connectionId, connectionId));
}

async function reserveJoin(tx: LiveTransaction, id: string, userId: string, viewer: LiveProfile, connectionId: string) {
  const session = await liveRow(id, tx);
  const { viewerCapacity } = await requireEnabled(session, tx);
  if (session.status !== 'live' || !await canViewLive(session, userId, viewer, tx)) throw liveUnavailable();
  await assertFreshHost(session, tx);
  const now = new Date();
  const [existing] = await tx.select().from(liveParticipants).where(participantKey(id, userId)).limit(1);
  if (existing?.leaseExpiresAt && existing.leaseExpiresAt > now
    && (existing.profileId !== viewer.id || existing.profileType !== viewer.type)) {
    throw new ApiError(409, 'live_profile_in_use', 'Leave Live from your other profile before switching.');
  }
  if (existing && (!existing.leaseExpiresAt || existing.leaseExpiresAt <= now)) {
    await releaseGuestSeat(tx, id, userId);
  }
  const [connection] = await tx.select().from(liveViewerConnections).where(connectionKey(id, userId, connectionId)).limit(1);
  if (!connection || connection.expiresAt <= now) {
    const [active] = await tx.select({ value: count() }).from(liveViewerConnections).where(and(
      eq(liveViewerConnections.sessionId, id), gt(liveViewerConnections.expiresAt, now),
    ));
    if ((active?.value ?? 0) >= viewerCapacity) {
      throw new ApiError(409, 'live_capacity', 'This Live session is full.');
    }
  }
  const expiresAt = new Date(now.getTime() + VIEWER_LEASE_MS);
  await tx.insert(liveParticipants).values({
    sessionId: id, userId, profileId: viewer.id, profileType: viewer.type, leaseExpiresAt: expiresAt,
  }).onConflictDoUpdate({
    target: [liveParticipants.sessionId, liveParticipants.userId],
    set: { profileId: viewer.id, profileType: viewer.type, leaseExpiresAt: expiresAt, providerRevokedAt: null },
  });
  await tx.insert(liveViewerConnections).values({ sessionId: id, userId, connectionId, expiresAt })
    .onConflictDoUpdate({
      target: [liveViewerConnections.sessionId, liveViewerConnections.userId, liveViewerConnections.connectionId],
      set: { expiresAt },
    });
}

export async function joinLive(userId: string, id: string, ref: LiveProfile | undefined, connectionId: string) {
  const initial = await liveRow(id);
  if (initial.hostUserId === userId) {
    if (!isActive(initial) || initial.status === 'ending') throw liveClosed();
    await assertEligibleHost(userId, hostRef(initial));
    const { current, video } = await authorizeHost(initial);
    if (!video) throw liveClosed();
    return { session: await toLiveSession(current, userId), video };
  }
  const viewer = await resolveLiveViewer(userId, ref);
  await db.transaction(tx => reserveJoin(tx, id, userId, viewer, connectionId));
  const result = await db.transaction(async tx => {
    const session = await liveRow(id, tx);
    await requireEnabled(session, tx);
    if (session.status !== 'live' || !await canViewLive(session, userId, viewer, tx)) throw liveUnavailable();
    const [connection] = await tx.select().from(liveViewerConnections).where(connectionKey(id, userId, connectionId)).limit(1);
    if (!connection || connection.expiresAt <= new Date()) throw liveUnavailable();
    const [seat] = await tx.select({ userId: liveGuestSeats.userId }).from(liveGuestSeats).where(and(
      eq(liveGuestSeats.sessionId, id), eq(liveGuestSeats.userId, userId), eq(liveGuestSeats.status, 'active'),
    )).limit(1);
    const video = await liveProvider.authorizeMember({ sessionId: id, userId, role: seat ? 'guest' : 'viewer' });
    return { session, video };
  });
  return { session: await toLiveSession(result.session, userId), video: result.video };
}

export async function heartbeatLive(userId: string, id: string, ref: LiveProfile | undefined, connectionId: string) {
  const initial = await liveRow(id);
  const isHost = initial.hostUserId === userId;
  const viewer = isHost ? await resolveLiveViewer(userId, hostRef(initial)) : await resolveLiveViewer(userId, ref);
  const current = await db.transaction(async tx => {
    const session = await liveRow(id, tx);
    if (!await canViewLive(session, userId, viewer, tx)) throw liveUnavailable();
    if (!isActive(session) || session.status === 'ending') return session;
    await assertFreshHost(session, tx);
    const now = new Date();
    if (isHost) {
      if (!await eligibleHost(hostRef(session), tx)) throw liveUnavailable();
      const [updated] = await tx.update(liveSessions).set({ hostHeartbeatAt: now, updatedAt: now })
        .where(eq(liveSessions.id, id)).returning();
      return updated!;
    }
    if (session.status !== 'live') throw liveUnavailable();
    const expiresAt = new Date(now.getTime() + VIEWER_LEASE_MS);
    const [updated] = await tx.update(liveViewerConnections).set({ expiresAt }).where(and(
      connectionKey(id, userId, connectionId), gt(liveViewerConnections.expiresAt, now),
    )).returning({ userId: liveViewerConnections.userId });
    if (!updated) throw new ApiError(409, 'live_rejoin', 'Reconnect to resume watching.');
    const [participant] = await tx.update(liveParticipants).set({
      firstJoinedAt: sql`coalesce(${liveParticipants.firstJoinedAt}, ${now.toISOString()}::timestamptz)`,
      leaseExpiresAt: expiresAt,
    }).where(and(participantKey(id, userId), eq(liveParticipants.profileType, viewer.type),
      eq(liveParticipants.profileId, viewer.id), isNull(liveParticipants.removedAt)))
      .returning({ userId: liveParticipants.userId });
    if (!participant) throw liveUnavailable();
    const [viewers] = await tx.select({ value: count() }).from(liveParticipants).where(connectedViewers(id, now));
    const peakViewerCount = viewers?.value ?? 0;
    if (peakViewerCount <= session.peakViewerCount) return session;
    const [withPeak] = await tx.update(liveSessions).set({ peakViewerCount }).where(eq(liveSessions.id, id)).returning();
    return withPeak!;
  });
  return toLiveSession(current, userId);
}

async function revokeViewer(tx: LiveTransaction, id: string, userId: string, block: boolean) {
  await liveProvider.removeMember({ sessionId: id, userId, block });
  await releaseGuestSeat(tx, id, userId);
  await tx.update(liveParticipants).set({ providerRevokedAt: new Date() }).where(participantKey(id, userId));
}

async function releaseGuestSeat(tx: LiveTransaction, id: string, userId: string) {
  await tx.update(liveGuestSeats).set({ status: 'removed', updatedAt: new Date() }).where(and(
    eq(liveGuestSeats.sessionId, id), eq(liveGuestSeats.userId, userId), eq(liveGuestSeats.status, 'active'),
  ));
}

export async function leaveLive(userId: string, id: string, ref: LiveProfile | undefined, connectionId: string) {
  const viewer = await resolveLiveViewer(userId, ref);
  const revoke = await db.transaction(async tx => {
    const session = await liveRow(id, tx);
    if (session.hostUserId === userId) return false;
    const [participant] = await tx.select().from(liveParticipants).where(participantKey(id, userId)).limit(1);
    if (!participant || participant.profileId !== viewer.id || participant.profileType !== viewer.type) return false;
    await tx.delete(liveViewerConnections).where(connectionKey(id, userId, connectionId));
    const [remaining] = await tx.select({ expiresAt: liveViewerConnections.expiresAt })
      .from(liveViewerConnections).where(and(connectionKey(id, userId), gt(liveViewerConnections.expiresAt, new Date())))
      .orderBy(desc(liveViewerConnections.expiresAt)).limit(1);
    await tx.update(liveParticipants).set({ leaseExpiresAt: remaining?.expiresAt ?? null }).where(participantKey(id, userId));
    return !remaining;
  });
  if (revoke) await revokeLiveViewer(id, userId).catch(() => undefined);
}

async function finishLive(tx: LiveTransaction, session: LiveSessionRow, failure?: 'failed') {
  const now = new Date();
  const [ended] = await tx.update(liveSessions).set({
    status: failure ?? (session.startedAt ? 'ended' : 'canceled'),
    endedAt: now,
    updatedAt: now,
  }).where(eq(liveSessions.id, session.id)).returning();
  await tx.delete(liveViewerConnections).where(eq(liveViewerConnections.sessionId, session.id));
  return ended!;
}

export async function endLive(id: string, actor: SessionActor) {
  const closing = await db.transaction(async tx => {
    const session = await liveRow(id, tx);
    if (actor.kind === 'mobile' && session.hostUserId !== actor.userId) throw liveUnavailable();
    if (!isActive(session) || session.status === 'ending') return session;
    const [updated] = await tx.update(liveSessions).set({ status: 'ending', updatedAt: new Date() })
      .where(eq(liveSessions.id, id)).returning();
    if (actor.kind !== 'mobile') {
      await tx.insert(liveModerationEvents).values({
        sessionId: id, actorKind: actor.kind, actorUserId: actor.userId,
        action: actor.kind === 'admin' ? 'emergency_stop' : 'auto_stop',
      });
    }
    return updated!;
  });
  const session = closing.status === 'ending' ? await db.transaction(async tx => {
    const current = await liveRow(id, tx);
    if (current.status !== 'ending') return current;
    await liveProvider.end(id);
    return finishLive(tx, current);
  }) : closing;
  if (closing.status === 'ending') publishLiveRoomChange(id);
  return toLiveSession(session, actor.userId ?? session.hostUserId);
}

export async function recordLiveWebhook(eventId: string, id: string) {
  const changed = await db.transaction(async tx => {
    const row = await tx.select().from(liveSessions).where(eq(liveSessions.id, id)).limit(1).for('update');
    const session = row[0];
    if (!session || !isActive(session)) return false;
    const [delivery] = await tx.insert(liveWebhookEvents).values({ eventId, sessionId: id })
      .onConflictDoNothing().returning({ eventId: liveWebhookEvents.eventId });
    if (!delivery) return false;
    // Re-read the provider's current state rather than applying a delayed event.
    const current = await markProviderState(tx, session, await liveProvider.getState(id));
    return current.status !== session.status;
  });
  if (changed) publishLiveRoomChange(id);
}

export async function recordLiveRecordingWebhook(eventId: string, id: string, processRecord: (tx: LiveTransaction) => Promise<void>) {
  await db.transaction(async tx => {
    const [session] = await tx.select({ id: liveSessions.id }).from(liveSessions).where(eq(liveSessions.id, id)).for('update');
    if (!session) return;
    const [delivery] = await tx.insert(liveWebhookEvents).values({ eventId, sessionId: id })
      .onConflictDoNothing().returning({ eventId: liveWebhookEvents.eventId });
    if (delivery) await processRecord(tx);
  });
}

export async function requireLiveInteraction(
  session: LiveSessionRow, userId: string, viewer: LiveProfile, executor: LiveReader = db,
) {
  await requireEnabled(session, executor);
  if (!await canViewLive(session, userId, viewer, executor)) throw liveUnavailable();
  if (session.hostUserId === userId) {
    if (session.status === 'live' || (session.practice && session.status === 'backstage')) return null;
    throw liveClosed();
  }
  if (session.status !== 'live') throw liveClosed();
  const [participant] = await executor.select().from(liveParticipants).where(and(
    participantKey(session.id, userId), eq(liveParticipants.profileId, viewer.id),
    eq(liveParticipants.profileType, viewer.type), isNotNull(liveParticipants.firstJoinedAt),
    gt(liveParticipants.leaseExpiresAt, new Date()), isNull(liveParticipants.removedAt),
  )).limit(1);
  if (!participant) throw new ApiError(409, 'live_rejoin', 'Reconnect to interact with Live.');
  return participant;
}

export async function revokeLiveViewer(id: string, userId: string) {
  await db.transaction(async tx => {
    const session = await liveRow(id, tx);
    if (session.status !== 'live') return;
    const [participant] = await tx.select().from(liveParticipants).where(participantKey(id, userId)).limit(1);
    if (!participant || participant.providerRevokedAt) return;
    if (!participant.removedAt && participant.leaseExpiresAt && participant.leaseExpiresAt > new Date()) return;
    await revokeViewer(tx, id, userId, Boolean(participant.removedAt));
  });
}

async function refreshActiveProvider(id: string) {
  return db.transaction(async tx => {
    const session = await liveRow(id, tx);
    if (session.status !== 'starting' && session.status !== 'live') return session;
    if (session.status === 'starting') {
      await assertFreshHost(session, tx);
      if (!await eligibleHost(hostRef(session), tx)) throw liveUnavailable();
      try {
        await liveProvider.publish(id);
      } catch (error) {
        if (!['live_connecting', 'live_closed'].includes((error as { code?: string }).code ?? '')) throw error;
      }
    }
    return markProviderState(tx, session, await liveProvider.getState(id));
  });
}

export async function runLiveMaintenance() {
  const settings = await readLiveSettings();
  const rows = await db.select().from(liveSessions).where(inArray(liveSessions.status, ACTIVE_LIVE_STATUSES))
    .orderBy(liveSessions.hostHeartbeatAt).limit(200);
  for (const session of rows) {
    try {
      const stale = Date.now() - session.hostHeartbeatAt.getTime() >= settings.reconnectGraceSeconds * 1000;
      let allowed = false;
      if (isLiveSessionEnabled(session, settings) && !stale && session.status !== 'ending') {
        try {
          await assertEligibleHost(session.hostUserId, hostRef(session));
          allowed = true;
        } catch (error) {
          if ((error as { status?: number }).status !== 403) throw error;
        }
      }
      if (!allowed) {
        await endAbandonedLive(session, settings.reconnectGraceSeconds);
      } else if (session.status === 'starting' || session.status === 'live') {
        await refreshActiveProvider(session.id);
      }
    } catch (error) {
      console.error('[live reconciliation] session', session.id, error);
    }
  }
  const now = new Date();
  const dangling = await db.select({ sessionId: liveParticipants.sessionId, userId: liveParticipants.userId })
    .from(liveParticipants)
    .innerJoin(liveSessions, and(eq(liveSessions.id, liveParticipants.sessionId), eq(liveSessions.status, 'live')))
    .where(and(isNull(liveParticipants.providerRevokedAt),
      or(isNotNull(liveParticipants.removedAt), isNull(liveParticipants.leaseExpiresAt), lte(liveParticipants.leaseExpiresAt, now))))
    .limit(150);
  for (const { sessionId, userId } of dangling) {
    try {
      await revokeLiveViewer(sessionId, userId);
    } catch (error) {
      console.error('[live reconciliation] participant', sessionId, error);
    }
  }
  await db.delete(liveViewerConnections).where(lte(liveViewerConnections.expiresAt, now));
}

async function endAbandonedLive(initial: LiveSessionRow, graceSeconds: number) {
  await db.transaction(async tx => {
    const current = await liveRow(initial.id, tx);
    if (!isActive(current) || current.status === 'ending') return;
    const stale = Date.now() - current.hostHeartbeatAt.getTime() >= graceSeconds * 1000;
    const settings = await readLiveSettings(tx);
    if (!stale && isLiveSessionEnabled(current, settings) && await eligibleHost(hostRef(current), tx)
      && current.hostHeartbeatAt > initial.hostHeartbeatAt) return;
    await tx.update(liveSessions).set({ status: 'ending', updatedAt: new Date() }).where(eq(liveSessions.id, current.id));
    await tx.insert(liveModerationEvents).values({ sessionId: current.id, actorKind: 'system', action: 'auto_stop' });
  });
  const status = await liveRow(initial.id);
  if (status.status === 'ending') await endLive(status.id, { kind: 'system' });
}

export function startLiveMaintenanceJob() {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await runLiveMaintenance();
    } catch (error) {
      console.error('[live reconciliation]', error);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), 15_000);
  timer.unref();
  void tick();
  return () => clearInterval(timer);
}
