import { and, eq, gt, inArray, isNull, or } from 'drizzle-orm';
import { ContentPostLikeNotificationDataSchema, type Notification } from '@anticlock/contracts';
import { requireVisiblePostRow } from '../content/ContentPublishingService.js';
import { db } from '../db/client.js';
import { contentPosts, mobileUserBlocks, providerMemberships } from '../db/schema.js';
import { promotionCardsForClips } from '../influencers/InfluencerService.js';
import { mediaService } from '../media/MediaService.js';
import { loadBlockedPublisherKeys, loadPublishers, loadViewerContext, publisherKey, publisherRefFromAuthor, PUBLISHING_ROLES, viewerCanManage } from '../publishing/publisher.js';
import { canProfileViewContent, getProfilePrivacy, profilesAreBlocked } from '../social/ProfileFollowService.js';

type ContentActivityRow = { id: string; type: string; data?: Record<string, unknown> | null };
type ContentActivityPresentation = Pick<Notification, 'actor' | 'contentPreviewUrl'> & {
  body?: string;
  data?: Record<string, unknown> | null;
};

export async function presentContentActivity<T extends ContentActivityRow>(userId: string, rows: T[]): Promise<Array<T & ContentActivityPresentation>> {
  const activityRows = rows.filter(row => row.type === 'content_post_like');
  if (!activityRows.length) return rows;

  const records = new Map(activityRows.flatMap(row => {
    const parsed = ContentPostLikeNotificationDataSchema.safeParse(row.data);
    return parsed.success ? [[row.id, parsed.data] as const] : [];
  }));
  const values = [...records.values()];
  const postIds = [...new Set(values.map(record => record.postId))];
  const publisherRefs = [...new Map(values.map(({ recipientProfile }) => [publisherKey(recipientProfile), recipientProfile])).values()];
  const providerIds = publisherRefs.flatMap(ref => ref.type === 'business' ? [ref.id] : []);

  const [posts, viewer, blocked, actors, owners, reverseProviderBlocks, publishingMemberships] = await Promise.all([
    postIds.length ? db.select().from(contentPosts).where(and(
      inArray(contentPosts.id, postIds), eq(contentPosts.status, 'published'),
      or(isNull(contentPosts.expiresAt), gt(contentPosts.expiresAt, new Date())),
    )) : [],
    loadViewerContext(userId),
    loadBlockedPublisherKeys(userId),
    loadPublishers(values.map(record => record.actorProfile)),
    Promise.all(publisherRefs.map(async ref => {
      const owner = await getProfilePrivacy(ref).then(value => value.ownerUserId, error => {
        if ((error as { code?: string }).code === 'not_found') return null;
        throw error;
      });
      return [publisherKey(ref), owner] as const;
    })),
    providerIds.length ? db.select({ accountId: mobileUserBlocks.blockerMobileUserId, providerId: mobileUserBlocks.blockedProviderId })
      .from(mobileUserBlocks).where(inArray(mobileUserBlocks.blockedProviderId, providerIds)) : [],
    providerIds.length ? db.select({ id: providerMemberships.providerId }).from(providerMemberships).where(and(
      inArray(providerMemberships.providerId, providerIds), eq(providerMemberships.mobileUserId, userId),
      inArray(providerMemberships.role, [...PUBLISHING_ROLES]),
    )) : [],
  ]);

  const postById = new Map(posts.map(post => [post.id, post]));
  const ownerByPublisher = new Map(owners);
  const blockedRecipients = new Set(reverseProviderBlocks.map(({ accountId, providerId }) => `${accountId}/${providerId}`));
  const managedBusinessIds = new Set(publishingMemberships.map(row => row.id));
  const promotions = await promotionCardsForClips(posts.filter(post => post.authorInfluencerProfileId).map(post => post.id));
  const unavailable = { actor: null, data: null, body: 'This activity is no longer available.' } as const;
  const visibilityByActorAndViewer = new Map<string, Promise<{ actorBlocked: boolean; actorVisible: boolean }>>();
  const fallbackVisibilityByPost = new Map<string, Promise<boolean>>();
  const previewsByPost = new Map<string, Promise<string | undefined>>();

  return Promise.all(rows.map(async row => {
    if (row.type !== 'content_post_like') return row;
    const record = records.get(row.id);
    const post = record && postById.get(record.postId);
    const target = post && publisherRefFromAuthor(post);
    if (!record || !post || !target
      || post.format !== record.format
      || publisherKey(target) !== publisherKey(record.recipientProfile)
      || ownerByPublisher.get(publisherKey(target)) !== userId
      || (target.type === 'influencer' && !promotions.has(post.id))) return { ...row, ...unavailable };

    const viewerProfile = target.type === 'business' && managedBusinessIds.has(target.id)
      ? { id: target.id, type: 'business' } as const
      : { id: userId, type: 'personal' } as const;
    const personalViewer = viewerProfile.type === 'personal';
    if (!viewerCanManage(viewer, post)) {
      if (!personalViewer || target.type !== 'business') return { ...row, ...unavailable };
      // Legacy business owners can still open posts their personal profile may see.
      let visible = fallbackVisibilityByPost.get(post.id);
      if (!visible) {
        visible = requireVisiblePostRow(userId, post.id, viewerProfile).then(() => true, error => {
          if ((error as { code?: string }).code === 'not_found') return false;
          throw error;
        });
        fallbackVisibilityByPost.set(post.id, visible);
      }
      if (!(await visible)) return { ...row, ...unavailable };
    }

    const actorKey = publisherKey(record.actorProfile);
    const actor = actors.get(actorKey);
    if (!actor || blocked.has(actorKey) || blockedRecipients.has(`${record.actorProfile.id}/${target.id}`)) return { ...row, ...unavailable };
    const pair = `${publisherKey(target)}/${publisherKey(viewerProfile)}/${actorKey}`;
    let visibility = visibilityByActorAndViewer.get(pair);
    if (!visibility) {
      visibility = (async () => {
        if (target.type === 'business' && personalViewer && await profilesAreBlocked(target, record.actorProfile)) {
          return { actorBlocked: true, actorVisible: false };
        }
        const actorVisible = await canProfileViewContent(viewerProfile, record.actorProfile);
        return { actorVisible, actorBlocked: !actorVisible && await profilesAreBlocked(viewerProfile, record.actorProfile) };
      })();
      visibilityByActorAndViewer.set(pair, visibility);
    }
    const { actorBlocked, actorVisible } = await visibility;
    if (actorBlocked) return { ...row, ...unavailable };

    const data = { kind: record.kind, postId: record.postId, format: record.format, viewerProfile };
    let preview = previewsByPost.get(post.id);
    if (!preview) {
      preview = (async () => {
        const mediaId = post.thumbnailMediaId ?? post.mediaIds[0];
        if (!mediaId || !/^[0-9a-f-]{36}$/i.test(mediaId)) return undefined;
        try {
          // The viewer currently owns the published post. Use the same signed
          // image delivery as the authorized post viewer for private objects.
          const image = await mediaService.getAuthorizedContentDeliveryUrl(mediaId, 'image');
          return image ?? undefined;
        } catch {
          // A failed preview never blocks the activity inbox.
          return undefined;
        }
      })();
      previewsByPost.set(post.id, preview);
    }
    const contentPreviewUrl = await preview;
    return {
      ...row,
      data,
      body: 'Someone liked your post.',
      ...(actorVisible ? {
        actor: { ...record.actorProfile, displayName: actor.displayName, avatarUrl: actor.avatarUrl, handle: actor.handle, verified: actor.verified },
      } : {}),
      ...(contentPreviewUrl ? { contentPreviewUrl } : {}),
    };
  }));
}
