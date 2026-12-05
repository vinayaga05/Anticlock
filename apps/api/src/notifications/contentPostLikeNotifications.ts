import { and, eq, inArray } from 'drizzle-orm';
import type { ContentPostLikeNotificationData, ProfileRef } from '@anticlock/contracts';
import type { db } from '../db/client.js';
import { contentPosts, notifications, providerMemberships } from '../db/schema.js';
import { publisherRefFromAuthor, PUBLISHING_ROLES } from '../publishing/publisher.js';
import { getProfilePrivacy, profilesAreBlocked } from '../social/ProfileFollowService.js';
import { notificationIdForEvent } from './NotificationService.js';

type LikeNotificationPost = Pick<typeof contentPosts.$inferSelect,
  'id' | 'format' | 'authorMobileUserId' | 'authorProviderId' | 'authorInfluencerProfileId'>;

/** Apply only after an actual like-state change, in the same transaction. */
export async function updateContentPostLikeNotification(
  tx: Pick<typeof db, 'select' | 'insert' | 'delete'>,
  post: LikeNotificationPost,
  actorUserId: string,
  liked: boolean,
) {
  if (post.format !== 'flash' && post.format !== 'clip') return;

  // The reacting account owns one like per post even when it switches profiles.
  // This ID also lets an unlike remove the original row after an ownership change.
  const type = 'content_post_like' as const;
  const id = notificationIdForEvent(actorUserId, `${type}:${post.id}`);
  if (!liked) {
    await tx.delete(notifications).where(and(eq(notifications.id, id), eq(notifications.type, type)));
    return;
  }

  const recipientProfile = publisherRefFromAuthor(post);
  if (!recipientProfile) return;

  const recipient = await getProfilePrivacy(recipientProfile, tx).catch(error => {
    if ((error as { code?: string })?.code === 'not_found') return null;
    throw error;
  });
  if (!recipient || recipient.ownerUserId === actorUserId) return;
  const actorProfile: ProfileRef = { id: actorUserId, type: 'personal' };
  const recipientPersonal: ProfileRef = { id: recipient.ownerUserId, type: 'personal' };
  const recipientForBlock = recipientProfile.type === 'influencer' ? recipientPersonal : recipientProfile;
  if (await profilesAreBlocked(actorProfile, recipientForBlock, tx)) return;

  // Some imported businesses have an account owner without a publishing
  // membership. Use the owner's personal viewer for those profiles.
  let viewerProfile = recipientPersonal;
  if (recipientProfile.type === 'business') {
    const [membership] = await tx.select({ role: providerMemberships.role }).from(providerMemberships)
      .where(and(
        eq(providerMemberships.providerId, recipientProfile.id),
        eq(providerMemberships.mobileUserId, recipient.ownerUserId),
        inArray(providerMemberships.role, [...PUBLISHING_ROLES]),
      )).limit(1);
    if (membership) viewerProfile = { id: recipientProfile.id, type: 'business' };
  }

  const data: ContentPostLikeNotificationData = {
    kind: type,
    postId: post.id,
    format: post.format,
    actorProfile,
    recipientProfile,
    viewerProfile,
  };
  await tx.insert(notifications).values({
    id,
    mobileUserId: recipient.ownerUserId,
    type,
    title: post.format === 'clip' ? 'Clip like' : 'Flash post like',
    body: post.format === 'clip' ? 'Someone liked your Clip.' : 'Someone liked your Flash post.',
    data,
  }).onConflictDoNothing({ target: notifications.id });
}
