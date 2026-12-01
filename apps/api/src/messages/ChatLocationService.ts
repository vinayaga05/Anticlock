import { createHash, randomBytes } from 'node:crypto';
import { and, eq, gt, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import {
  chatLiveLocationSchema, type ChatLiveLocationDuration, type ChatLiveLocationPoint,
  type ChatLiveLocationScope, type ChatLiveLocationState, type GroupProfileRef,
} from '@anticlock/contracts';
import { db } from '../db/client.js';
import { chatLiveLocations } from '../db/chatLocationSchema.js';
import { groupConversations, groupMemberships } from '../db/groupChatSchema.js';
import { ApiError } from '../lib/httpError.js';
import { isMobileSessionActive } from '../lib/mobileSessions.js';
import { resolveOwnedPublisher } from '../publishing/publisher.js';
import { requireDirectChatAccess } from './directChatAccess.js';
import { isPublishedDirectChatShare } from './directChatShares.js';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Session = typeof chatLiveLocations.$inferSelect;

const draftLifetime = 30 * 60 * 1000;
const unavailable = () => new ApiError(404, 'live_location_unavailable', 'This live location is no longer available.');
const ended = () => new ApiError(410, 'live_location_ended', 'Live location ended.');
const wrongDraft = () => new ApiError(409, 'live_location_draft', 'Choose a new live location for this message.');
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const sameProfile = (left: GroupProfileRef, right: GroupProfileRef) => left.type === right.type && left.id === right.id;
const unexpired = (session: Session) => session.expiresAt.getTime() > Date.now() && !session.endedAt;
const cleared = (now: Date) => ({ endedAt: now, point: null, updatedAt: null, writerHash: null, writerSessionId: null });
const accessDenied = (error: unknown) => [401, 403, 404, 410].includes(Number((error as { status?: number })?.status));

async function clearCurrentLocation(session: Session) {
  await db.update(chatLiveLocations).set(cleared(new Date())).where(and(
    eq(chatLiveLocations.id, session.id), isNull(chatLiveLocations.endedAt),
    session.writerSessionId ? eq(chatLiveLocations.writerSessionId, session.writerSessionId) : isNull(chatLiveLocations.writerSessionId),
    session.writerHash ? eq(chatLiveLocations.writerHash, session.writerHash) : isNull(chatLiveLocations.writerHash),
  ));
}

function scopeMatches(before: ChatLiveLocationScope, after: ChatLiveLocationScope) {
  return before.type === 'group-draft'
    ? after.type === 'group-draft' && before.requestId === after.requestId
    : after.type === before.type && before.conversationId === after.conversationId;
}

async function activeMember(tx: Transaction, groupId: string, profile: GroupProfileRef, membershipId?: string) {
  const [member] = await tx.select({ id: groupMemberships.id }).from(groupMemberships).where(and(
    eq(groupMemberships.groupId, groupId), eq(groupMemberships.profileId, profile.id),
    eq(groupMemberships.profileType, profile.type), isNull(groupMemberships.leftAt),
    membershipId ? eq(groupMemberships.id, membershipId) : undefined,
  ));
  if (!member) throw unavailable();
  return member.id;
}

async function lockGroup(tx: Transaction, groupId: string) {
  const [group] = await tx.select({ id: groupConversations.id }).from(groupConversations).where(and(
    eq(groupConversations.id, groupId), eq(groupConversations.status, 'active'),
  )).for('share');
  if (!group) throw unavailable();
}

async function load(id: string) {
  const [session] = await db.select().from(chatLiveLocations).where(eq(chatLiveLocations.id, id));
  if (!session) throw unavailable();
  return session;
}

async function lockSession(tx: Transaction, id: string) {
  const [session] = await tx.select().from(chatLiveLocations).where(eq(chatLiveLocations.id, id)).for('update');
  if (!session) throw unavailable();
  return session;
}

export async function prepareChatLiveLocation(
  userId: string,
  viewerProfile: GroupProfileRef,
  scope: ChatLiveLocationScope,
  durationMinutes: ChatLiveLocationDuration,
) {
  await resolveOwnedPublisher(userId, viewerProfile);
  if (scope.type === 'direct') await requireDirectChatAccess(userId, scope.conversationId, viewerProfile);
  return db.transaction(async tx => {
    if (scope.type === 'group') {
      await lockGroup(tx, scope.conversationId);
      await activeMember(tx, scope.conversationId, viewerProfile);
    }
    const [created] = await tx.insert(chatLiveLocations).values({
      senderUserId: userId, senderProfile: viewerProfile, scope, durationMinutes,
      expiresAt: new Date(Date.now() + draftLifetime),
    }).returning({ sessionId: chatLiveLocations.id });
    return { kind: 'live_location' as const, sessionId: created!.sessionId };
  });
}

type BindInput = {
  userId: string;
  viewerProfile: GroupProfileRef;
  scope: ChatLiveLocationScope;
  conversationId: string;
  messageId: string;
  payload: unknown;
  audience: GroupProfileRef[];
};

/** Bind the session and its audience in the message transaction. */
export async function bindChatLocation(tx: Transaction, input: BindInput) {
  const parsed = chatLiveLocationSchema.safeParse(input.payload);
  if (!parsed.success) return;
  const session = await lockSession(tx, parsed.data.sessionId);
  if (session.senderUserId !== input.userId || !sameProfile(session.senderProfile, input.viewerProfile) ||
      !scopeMatches(session.scope, input.scope)) throw wrongDraft();
  if (session.messageId === input.messageId && session.conversationId === input.conversationId) return;
  if (session.messageId || !unexpired(session)) throw wrongDraft();
  const scopeType = input.scope.type === 'direct' ? 'direct' : 'group';
  if (input.scope.type !== 'group-draft' && input.scope.conversationId !== input.conversationId) throw wrongDraft();
  const groupAudience = scopeType === 'group'
    ? await tx.select({
      id: groupMemberships.profileId, type: groupMemberships.profileType, membershipId: groupMemberships.id,
    }).from(groupMemberships).where(and(eq(groupMemberships.groupId, input.conversationId), isNull(groupMemberships.leftAt)))
    : [];
  const senderMembershipId = groupAudience.find(entry => entry.id === input.viewerProfile.id && entry.type === input.viewerProfile.type)?.membershipId;
  if (scopeType === 'group' && !senderMembershipId) throw unavailable();
  const now = new Date();
  await tx.update(chatLiveLocations).set({
    conversationId: input.conversationId, scopeType, messageId: input.messageId, startedAt: now,
    audience: scopeType === 'group'
      ? groupAudience.filter(entry => input.audience.some(profile => sameProfile(profile, entry)))
      : input.audience.map(({ id, type }) => ({ id, type })),
    senderMembershipId,
    expiresAt: new Date(now.getTime() + session.durationMinutes * 60 * 1000),
  }).where(eq(chatLiveLocations.id, session.id));
}

/** Leaving as the sender clears the point in the same transaction. */
export async function revokeGroupLocationMembership(tx: Transaction, groupId: string, profile: GroupProfileRef) {
  await tx.update(chatLiveLocations).set(cleared(new Date())).where(and(
    eq(chatLiveLocations.scopeType, 'group'), eq(chatLiveLocations.conversationId, groupId),
    sql`${chatLiveLocations.senderProfile}->>'id' = ${profile.id}`,
    sql`${chatLiveLocations.senderProfile}->>'type' = ${profile.type}`,
    isNull(chatLiveLocations.endedAt),
  ));
}

async function authorize(session: Session, userId: string, viewer: GroupProfileRef) {
  if (!session.conversationId || !session.messageId) throw unavailable();
  const own = session.senderUserId === userId && sameProfile(session.senderProfile, viewer);
  const entry = session.audience?.find(profile => sameProfile(profile, viewer));
  if (!own && (!entry || sameProfile(session.senderProfile, viewer))) throw unavailable();
  await resolveOwnedPublisher(userId, viewer);
  if (session.scopeType === 'direct') {
    await requireDirectChatAccess(userId, session.conversationId, viewer);
    if (!await isPublishedDirectChatShare(session.conversationId, session.messageId)) {
      // A bound write may be waiting for Stream on the first send or a retry.
      // A previously activated writer proves the card had already been sent.
      if (session.writerHash) await clearCurrentLocation(session);
      throw unavailable();
    }
  }
  return { own, membershipId: own ? session.senderMembershipId : entry?.membershipId };
}

async function authorizeGroup(
  tx: Transaction, session: Session, viewer: GroupProfileRef, membershipId?: string | null,
) {
  if (session.scopeType !== 'group' || !session.conversationId) return;
  if (!membershipId) throw unavailable();
  await lockGroup(tx, session.conversationId);
  await activeMember(tx, session.conversationId, viewer, membershipId);
}

export async function readChatLiveLocation(id: string, userId: string, viewer: GroupProfileRef): Promise<ChatLiveLocationState> {
  const initial = await load(id);
  const access = await authorize(initial, userId, viewer);
  const senderAuthorized = access.own || Boolean(await resolveOwnedPublisher(initial.senderUserId, initial.senderProfile).catch(error => {
    if (accessDenied(error)) return null;
    throw error;
  }));
  const writerActive = !initial.writerSessionId || await isMobileSessionActive(initial.senderUserId, initial.writerSessionId);
  if (!initial.endedAt && (!unexpired(initial) || !senderAuthorized || !writerActive)) await clearCurrentLocation(initial);
  return db.transaction(async tx => {
    await authorizeGroup(tx, initial, viewer, access.membershipId);
    const [current] = await tx.select().from(chatLiveLocations).where(eq(chatLiveLocations.id, id));
    if (!current) throw unavailable();
    const active = unexpired(current) && senderAuthorized && (current.writerSessionId !== initial.writerSessionId || writerActive);
    return {
      status: active ? 'active' : 'ended', expiresAt: current.expiresAt.toISOString(),
      point: active ? current.point : null, updatedAt: active ? current.updatedAt?.toISOString() ?? null : null,
      canStop: active && access.own,
    };
  });
}

export async function activateChatLiveLocation(id: string, userId: string, viewer: GroupProfileRef, mobileSessionId: string) {
  const original = await load(id);
  const access = await authorize(original, userId, viewer);
  if (!access.own) throw unavailable();
  if (original.writerSessionId && !await isMobileSessionActive(original.senderUserId, original.writerSessionId)) {
    await clearCurrentLocation(original);
    throw ended();
  }
  return db.transaction(async tx => {
    await authorizeGroup(tx, original, viewer, access.membershipId);
    const current = await lockSession(tx, id);
    if (!unexpired(current)) throw ended();
    const token = randomBytes(32).toString('base64url');
    await tx.update(chatLiveLocations).set({ writerHash: hash(token), writerSessionId: mobileSessionId })
      .where(eq(chatLiveLocations.id, id));
    return { token, expiresAt: current.expiresAt.toISOString() };
  });
}

export async function stopChatLiveLocation(id: string, userId: string, viewer: GroupProfileRef) {
  const initial = await load(id);
  if (initial.senderUserId !== userId || !sameProfile(initial.senderProfile, viewer)) throw unavailable();
  const now = new Date();
  await db.update(chatLiveLocations).set(cleared(now)).where(and(
    eq(chatLiveLocations.id, id), isNull(chatLiveLocations.endedAt),
  ));
}

export async function writeChatLiveLocationPoint(id: string, token: string, point: ChatLiveLocationPoint) {
  const initial = await load(id);
  const writerHash = hash(token);
  if (!initial.writerHash || initial.writerHash !== writerHash || !initial.writerSessionId) throw unavailable();
  if (!unexpired(initial) || !await isMobileSessionActive(initial.senderUserId, initial.writerSessionId)) {
    await clearCurrentLocation(initial);
    throw ended();
  }
  const access = await authorize(initial, initial.senderUserId, initial.senderProfile).catch(async error => {
    if (accessDenied(error)) await clearCurrentLocation(initial);
    throw error;
  });
  await db.transaction(async tx => {
    await authorizeGroup(tx, initial, initial.senderProfile, access.membershipId);
    const session = await lockSession(tx, id);
    if (!unexpired(session) || session.writerHash !== writerHash || !session.startedAt) throw ended();
    const timestamp = Date.parse(point.recordedAt);
    const now = new Date();
    if (timestamp < session.startedAt.getTime() || timestamp > now.getTime() + 60_000 ||
        timestamp < now.getTime() - 120_000) return;
    if (session.point && timestamp <= Date.parse(session.point.recordedAt)) return;
    await tx.update(chatLiveLocations).set({ updatedAt: now, point }).where(eq(chatLiveLocations.id, id));
  });
}

export function startChatLocationCleanupJob() {
  const run = async () => {
    const now = new Date();
    await db.delete(chatLiveLocations).where(and(isNull(chatLiveLocations.messageId), lte(chatLiveLocations.expiresAt, now)));
    await db.update(chatLiveLocations).set(cleared(now)).where(and(
      isNotNull(chatLiveLocations.messageId), isNull(chatLiveLocations.endedAt), lte(chatLiveLocations.expiresAt, now),
    ));
  };
  const tick = () => void run().catch(() => console.error('[Live location] Could not remove expired coordinates'));
  tick();
  const timer = setInterval(tick, 30_000);
  timer.unref();
}
