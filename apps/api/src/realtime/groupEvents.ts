import { publishContentEvent, type GroupEventTarget, type GroupRevocation } from './contentEvents.js';
import { and, eq, isNull } from 'drizzle-orm';
import { db } from '../db/client.js';
import { groupMemberships } from '../db/schema.js';
import { resolveOwnedPublisher, type PublisherRef } from '../publishing/publisher.js';

export function publishGroupChange(change: { accounts: GroupEventTarget[]; revoked?: GroupRevocation[] }) {
  return publishContentEvent({ type: 'group.changed', ...change });
}

export async function groupEventForViewer(userId: string, profile: PublisherRef | undefined, change: {
  accounts: GroupEventTarget[]; revoked?: GroupRevocation[];
}) {
  if (profile?.type !== 'personal' && profile?.type !== 'business') return null;
  const matches = (target: GroupEventTarget) => target.profileType === profile.type && target.profileId === profile.id &&
    (target.userId === userId || profile.type === 'business');
  const revoked = change.revoked?.find(matches);
  if (!revoked && !change.accounts.some(matches)) return null;
  // Business team accounts share the represented profile. Recheck the role
  // rather than trusting the role saved when an older stream opened.
  if (profile.type === 'business') {
    if (!await resolveOwnedPublisher(userId, profile).catch(() => null)) return null;
  }
  if (revoked) {
    // A delayed event must not close a newly accepted membership interval.
    const [active] = await db.select({ id: groupMemberships.id }).from(groupMemberships).where(and(
      eq(groupMemberships.groupId, revoked.groupId), eq(groupMemberships.profileId, profile.id),
      eq(groupMemberships.profileType, profile.type), isNull(groupMemberships.leftAt),
    ));
    if (!active) return { type: 'group.changed' as const, groupProfile: profile, revokedGroupId: revoked.groupId };
  }
  return { type: 'group.changed' as const, groupProfile: profile };
}
