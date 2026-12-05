import { and, eq, inArray, or } from 'drizzle-orm';
import { ProfileRefSchema, type Notification, type ProfileRef, type ProviderMembershipRole } from '@anticlock/contracts';
import { db } from '../db/client.js';
import { mobileUsers, profileBlocks, profileFollows, providerMemberships, providers } from '../db/schema.js';
import { isStreamConfigured } from '../lib/stream.js';
import { loadBlockedPublisherKeys, loadPublishers, publisherKey, PUBLISHING_ROLES } from '../publishing/publisher.js';

type FollowNotice = { actor: ProfileRef; recipient: ProfileRef; type: string; id: string };
type PersistedNotice = Pick<Notification, 'id' | 'mobileUserId' | 'createdAt' | 'data' | 'body'> & { type: string };
type Decoration = Pick<Notification, 'actor' | 'followRequest' | 'messagingViewer'>;

const isFollowNotice = (type: string) =>
  type === 'follow_request' || type === 'new_follower' || type === 'follow_accepted';

function followContext(row: PersistedNotice): FollowNotice | null {
  if (!isFollowNotice(row.type)) return null;
  const follower = ProfileRefSchema.safeParse(row.data?.followerProfile);
  const followed = ProfileRefSchema.safeParse(row.data?.followedProfile);
  if (!follower.success || !followed.success) return null;
  const accepted = row.type === 'follow_accepted';
  return {
    actor: accepted ? followed.data : follower.data,
    recipient: accepted ? follower.data : followed.data,
    type: row.type,
    id: row.id,
  };
}

const pairKey = (a: { type: string; id: string }, b: { type: string; id: string }) => `${a.type}:${a.id}/${b.type}:${b.id}`;

export async function presentNotificationInbox<T extends PersistedNotice>(userId: string, rows: T[]): Promise<Array<T & Decoration>> {
  const notices = rows.flatMap(row => {
    const context = row.mobileUserId === userId && followContext(row);
    return context ? [context] : [];
  });
  if (!rows.some(row => isFollowNotice(row.type))) return rows;

  const recipientBusinessIds = [...new Set(notices.filter(notice => notice.recipient.type === 'business').map(notice => notice.recipient.id))];
  const memberships = recipientBusinessIds.length ? await db.select({
    id: providers.id,
    role: providerMemberships.role,
    allowMessages: providers.allowMessages,
  }).from(providers).leftJoin(providerMemberships, and(
    eq(providerMemberships.providerId, providers.id),
    eq(providerMemberships.mobileUserId, userId),
  )).where(and(
    eq(providers.mobileUserId, userId),
    eq(providers.status, 'active'),
    inArray(providers.id, recipientBusinessIds),
  )) : [];

  const ownedBusinesses = new Set(memberships.map(row => row.id));
  const actionableBusinesses = new Set(memberships.flatMap(row => row.role && PUBLISHING_ROLES.has(row.role as ProviderMembershipRole) ? [row.id] : []));
  const authorized = notices.filter(({ recipient }) => recipient.type === 'personal'
    ? recipient.id === userId
    : ownedBusinesses.has(recipient.id));
  const canActAs = (recipient: ProfileRef) => recipient.type === 'personal' || actionableBusinesses.has(recipient.id);
  const byId = new Map(authorized.map(notice => [notice.id, notice]));
  const pairs = [...new Map(authorized.map(notice => [pairKey(notice.actor, notice.recipient), notice])).values()];
  const chatNotices = isStreamConfigured()
    ? authorized.filter(({ type, recipient }) => type !== 'follow_request' && canActAs(recipient))
    : [];
  const followPairs = new Map<string, [ProfileRef, ProfileRef]>();
  for (const { actor, recipient } of authorized.filter(({ type }) => type === 'follow_request')) {
    followPairs.set(pairKey(actor, recipient), [actor, recipient]);
  }
  for (const { actor, recipient } of chatNotices) {
    followPairs.set(pairKey(actor, recipient), [actor, recipient]);
    followPairs.set(pairKey(recipient, actor), [recipient, actor]);
  }
  const chatPersonalIds = [...new Set(chatNotices.flatMap(({ actor, recipient }) => [actor, recipient])
    .filter(ref => ref.type === 'personal').map(ref => ref.id))];
  const chatBusinessIds = [...new Set(chatNotices.filter(({ actor }) => actor.type === 'business').map(({ actor }) => actor.id))];

  function blockedBy(a: ProfileRef, b: ProfileRef) {
    return and(
      eq(profileBlocks.blockerProfileId, a.id), eq(profileBlocks.blockerProfileType, a.type),
      eq(profileBlocks.blockedProfileId, b.id), eq(profileBlocks.blockedProfileType, b.type),
    );
  }

  const [actors, blockedPublishers, profileBlockRows, follows, chatUsers, chatBusinesses] = await Promise.all([
    loadPublishers(authorized.map(notice => notice.actor)),
    pairs.length ? loadBlockedPublisherKeys(userId) : new Set<string>(),
    pairs.length ? db.select().from(profileBlocks).where(or(...pairs.flatMap(({ actor, recipient }) => [
      blockedBy(actor, recipient), blockedBy(recipient, actor),
    ]))) : [],
    followPairs.size ? db.select().from(profileFollows).where(or(...Array.from(followPairs.values(), ([follower, followed]) => and(
      eq(profileFollows.followerProfileId, follower.id), eq(profileFollows.followerProfileType, follower.type),
      eq(profileFollows.followedProfileId, followed.id), eq(profileFollows.followedProfileType, followed.type),
    )))) : [],
    chatPersonalIds.length ? db.select({ id: mobileUsers.id }).from(mobileUsers).where(and(
      inArray(mobileUsers.id, chatPersonalIds), eq(mobileUsers.isActive, true), eq(mobileUsers.allowMessages, true),
    )) : [],
    chatBusinessIds.length ? db.select({ id: providers.id, owner: providers.mobileUserId }).from(providers).where(and(
      inArray(providers.id, chatBusinessIds), eq(providers.status, 'active'), eq(providers.allowMessages, true),
    )) : [],
  ]);
  const chatById = new Set(chatNotices.map(({ id }) => id));
  const chatProfileOwners = new Map([
    ...chatUsers.map(({ id }) => [publisherKey({ id, type: 'personal' }), id] as const),
    ...chatBusinesses.map(({ id, owner }) => [publisherKey({ id, type: 'business' }), owner] as const),
    ...memberships.filter(({ allowMessages }) => allowMessages).map(({ id }) => [publisherKey({ id, type: 'business' }), userId] as const),
  ]);

  const blockedPairs = new Set(profileBlockRows.flatMap(row => {
    const blocker = { id: row.blockerProfileId, type: row.blockerProfileType };
    const blocked = { id: row.blockedProfileId, type: row.blockedProfileType };
    return [pairKey(blocker, blocked), pairKey(blocked, blocker)];
  }));
  const followsByPair = new Map(follows.map(row => [pairKey(
    { id: row.followerProfileId, type: row.followerProfileType },
    { id: row.followedProfileId, type: row.followedProfileType },
  ), row]));

  return rows.map(row => {
    if (!isFollowNotice(row.type)) return row;
    const context = byId.get(row.id);
    const actorKey = context && publisherKey(context.actor);
    const key = context && pairKey(context.actor, context.recipient);
    const actor = actorKey && key && !blockedPublishers.has(actorKey) && !blockedPairs.has(key)
      ? actors.get(actorKey)
      : null;
    if (!actor || !context || !key) {
      return { ...row, actor: null, body: 'This profile is no longer available.' };
    }

    const presentation: Decoration = {
      actor: { ...context.actor, displayName: actor.displayName, avatarUrl: actor.avatarUrl, handle: actor.handle, verified: actor.verified },
    };
    const follow = followsByPair.get(key);
    if (row.type === 'follow_request') {
      const requestId = row.data?.followRequestId;
      const sameRequest = follow && (typeof requestId === 'string'
        ? follow.id === requestId
        : follow.createdAt.getTime() <= new Date(row.createdAt).getTime());
      if (sameRequest && follow.status === 'pending' && canActAs(context.recipient)) {
        presentation.followRequest = { status: 'pending', id: follow.id, target: context.recipient };
      } else {
        presentation.followRequest = { status: sameRequest && follow.status === 'accepted' ? 'accepted' : 'unavailable' };
      }
    }
    // Match the exact-profile policy in canProfilesMessage. Channel creation
    // rechecks the relationship and both profiles' permissions on each tap.
    if (chatById.has(row.id)) {
      const sender = chatProfileOwners.get(publisherKey(context.recipient));
      const peer = chatProfileOwners.get(publisherKey(context.actor));
      const reverse = followsByPair.get(pairKey(context.recipient, context.actor));
      if (sender && peer && sender !== peer && (follow?.status === 'accepted' || reverse?.status === 'accepted')) {
        presentation.messagingViewer = context.recipient;
      }
    }
    return { ...row, ...presentation };
  });
}
