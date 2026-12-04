import type { FlashPost } from '@/shared/data/flash/types';
import type { RootStackParamList } from '@/shared/navigation/types';
import type { ReelItem } from '@/shared/types';

export function flashVideoRouteParams(
  posts: readonly FlashPost[],
  postId: string,
  mediaId: string,
  viewer?: RootStackParamList['FlashVideos']['viewer'],
): RootStackParamList['FlashVideos'] | null {
  const reels = posts.flatMap(post =>
    post.media
      .filter(media => media.type === 'video')
      .map(
        (media): ReelItem => ({
          id: post.id,
          activeFlashVideoId: media.id,
          sourceFormat: 'flash',
          title: '',
          caption: post.text ?? '',
          author: post.author.name,
          authorHandle: post.author.handle,
          authorAvatarUrl: post.author.avatarUrl || undefined,
          authorProfile: {
            id: post.publisherProfileId ?? post.author.id,
            type:
              post.publisherProfileType === 'business' || post.author.isProvider
                ? 'business'
                : 'user',
          },
          reportTarget:
            post.source === 'api'
              ? { kind: 'content_post', id: post.id }
              : undefined,
          feedSource: post.source === 'api' ? 'content_post' : undefined,
          videoUrl: media.url,
          posterUrl: media.posterUrl ?? '',
          viewerCanManage: post.isOwn,
          liked: Boolean(post.viewerReaction),
          saved: post.saved,
          clipSettings: { commentsDisabled: post.commentsEnabled === false },
          likeCount: Object.values(post.reactionCounts).reduce(
            (total, count) => total + (count ?? 0),
            0,
          ),
          commentCount: post.commentCount,
          contentMetadata: {
            hashtags: [],
            taggedUserIds: [],
            location: post.locationName ? { name: post.locationName } : null,
            visibility: post.visibility,
            duplicateClusterId: post.id,
            publishedAt: post.createdAt,
            viewCount: post.viewCount ?? 0,
            shareCount: post.shareCount,
          },
        }),
      ),
  );
  const initialIndex = reels.findIndex(
    reel => reel.id === postId && reel.activeFlashVideoId === mediaId,
  );
  return initialIndex < 0 ? null : { reels, initialIndex, viewer };
}

const units = { m: 'minute', h: 'hour', d: 'day', w: 'week' } as const;
export function flashPostTime(label: string) {
  if (label === 'now') return 'Just now';
  const parts = /^(\d+)([mhdw])$/.exec(label);
  if (!parts) return label;
  const [, count, suffix] = parts;
  const unit = units[suffix as keyof typeof units];
  return `${count} ${unit}${count === '1' ? '' : 's'} ago`;
}
