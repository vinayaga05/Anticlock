import { and, desc, eq, gt, isNull, ne } from 'drizzle-orm';
import { db } from '../db/client.js';
import { liveGuestSeats, type LiveGuestStatus } from '../db/liveProgrammingSchema.js';
import { liveModerationEvents, liveParticipants, liveViewerConnections, type LiveProfile } from '../db/liveSchema.js';
import { ApiError } from '../lib/httpError.js';
import { loadPublisher } from '../publishing/publisher.js';
import { liveProvider } from './liveProvider.js';
import { canViewLive, liveRow, readLive, readLiveSettings, requireLiveInteraction, resolveLiveViewer } from './liveService.js';

type GuestAction = 'request' | 'invite' | 'approve' | 'activate' | 'remove';
const unavailable = () => new ApiError(404, 'live_guest_unavailable', 'Live guests are unavailable.');
const openSeat = () => new ApiError(409, 'live_guest_full', 'This Live already has a guest seat in use.');
const guestEnabled = () => process.env.KNOCK_LIVE_ENABLE_GUESTS === 'true';

export async function listLiveGuests(id: string, userId: string, profile?: LiveProfile) {
  const session = await readLive(userId, id, profile);
  if (!guestEnabled() || session.practice || session.status !== 'live' || !(await readLiveSettings()).enabled
    || !await liveProvider.guestRoleAvailable().catch(() => false)) {
    return { enabled: false, items: [] };
  }
  const isHost = session.hostUserId === userId;
  const rows = await db.select({
    userId: liveGuestSeats.userId, status: liveGuestSeats.status,
    profileId: liveParticipants.profileId, profileType: liveParticipants.profileType,
  }).from(liveGuestSeats).innerJoin(liveParticipants, and(
    eq(liveParticipants.sessionId, liveGuestSeats.sessionId), eq(liveParticipants.userId, liveGuestSeats.userId),
  )).where(and(eq(liveGuestSeats.sessionId, id), ne(liveGuestSeats.status, 'removed'),
    isHost ? undefined : eq(liveGuestSeats.userId, userId),
  )).orderBy(desc(liveGuestSeats.updatedAt)).limit(50);
  const items = await Promise.all(rows.map(async row => ({
    userId: row.userId, status: row.status, isSelf: row.userId === userId,
    displayName: (await loadPublisher({ id: row.profileId, type: row.profileType }))?.displayName ?? 'Live guest',
  })));
  return { enabled: true, items };
}

export async function changeLiveGuest(id: string, userId: string, input: { action: GuestAction; userId?: string; viewerProfile?: LiveProfile }) {
  if (!guestEnabled() || !(await liveProvider.guestRoleAvailable())) throw unavailable();
  const initial = await liveRow(id);
  const isHost = initial.hostUserId === userId;
  const actingProfile = await resolveLiveViewer(userId, isHost ? { id: initial.hostProfileId, type: initial.hostProfileType } : input.viewerProfile);
  const target = isHost ? input.userId : userId;
  if (!target || target === initial.hostUserId
    || (isHost && !['invite', 'approve', 'remove'].includes(input.action))
    || (!isHost && (input.userId && input.userId !== userId || !['activate', 'remove', 'request'].includes(input.action)))) throw unavailable();

  await db.transaction(async tx => {
    const session = await liveRow(id, tx);
    if (session.practice || session.status !== 'live' || !(await readLiveSettings(tx)).enabled) throw unavailable();

    const [current] = await tx.select().from(liveGuestSeats).where(and(
      eq(liveGuestSeats.sessionId, id), eq(liveGuestSeats.userId, target),
    ));
    const [participant] = await tx.select().from(liveParticipants).where(and(
      eq(liveParticipants.sessionId, id), eq(liveParticipants.userId, target),
      isNull(liveParticipants.removedAt), gt(liveParticipants.leaseExpiresAt, new Date()),
    ));
    if (input.action !== 'remove') {
      if (!participant?.firstJoinedAt || !await canViewLive(session, target, {
        id: participant.profileId, type: participant.profileType,
      }, tx)) throw unavailable();
      if (!isHost) await requireLiveInteraction(session, userId, actingProfile, tx);
    }

    let status: LiveGuestStatus;
    if (input.action === 'activate') {
      if (current?.status === 'active') return;
      if (current?.status !== 'approved' && current?.status !== 'invited') throw unavailable();
      await liveProvider.authorizeMember({ sessionId: id, userId: target, role: 'guest' });
      status = 'active';
    } else if (input.action === 'remove') {
      if (!current || current.status === 'removed') return;
      if (current.status === 'active') {
        await liveProvider.removeMember({ sessionId: id, userId: target, block: false });
        await tx.delete(liveViewerConnections).where(and(eq(liveViewerConnections.sessionId, id), eq(liveViewerConnections.userId, target)));
        await tx.update(liveParticipants).set({ leaseExpiresAt: null, providerRevokedAt: new Date() }).where(and(
          eq(liveParticipants.sessionId, id), eq(liveParticipants.userId, target),
        ));
      }
      status = 'removed';
    } else if (input.action === 'request') {
      if (current && current.status !== 'removed') return;
      status = 'requested';
    } else {
      if (current?.status === 'active' || current?.status === 'approved' || current?.status === 'invited') return;
      if (input.action === 'approve' && current?.status !== 'requested') throw unavailable();
      const seats = await tx.select({ userId: liveGuestSeats.userId, status: liveGuestSeats.status, expiresAt: liveParticipants.leaseExpiresAt })
        .from(liveGuestSeats).leftJoin(liveParticipants, and(
          eq(liveParticipants.sessionId, id), eq(liveParticipants.userId, liveGuestSeats.userId),
        )).where(and(eq(liveGuestSeats.sessionId, id), ne(liveGuestSeats.userId, target)));
      for (const seat of seats) {
        if (!['invited', 'approved', 'active'].includes(seat.status)) continue;
        if (seat.expiresAt && seat.expiresAt > new Date()) throw openSeat();
        await liveProvider.removeMember({ sessionId: id, userId: seat.userId, block: false });
        await tx.update(liveGuestSeats).set({ status: 'removed', updatedAt: new Date() }).where(and(
          eq(liveGuestSeats.sessionId, id), eq(liveGuestSeats.userId, seat.userId),
        ));
      }
      status = input.action === 'invite' ? 'invited' : 'approved';
    }

    await tx.insert(liveGuestSeats).values({ sessionId: id, userId: target, status }).onConflictDoUpdate({
      target: [liveGuestSeats.sessionId, liveGuestSeats.userId],
      set: { status, updatedAt: new Date() },
    });
    if (input.action !== 'request') await tx.insert(liveModerationEvents).values({
      sessionId: id, actorKind: 'mobile', actorUserId: userId, targetUserId: target, action: `guest_${input.action}`,
    });
  });
}
