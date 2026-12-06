import type {
  UserStory,
  StoryItem,
  StoryStyle,
} from '@/shared/data/flash/storyTypes';
import type {
  FlashPost,
  PostAuthor,
  PostMedia,
  PostVisibility,
} from '@/shared/data/flash/types';
import type { ProfileRelationship } from '@/shared/api/profileFollows';
import type { PublisherProfileType } from './publisherSelection';
import type { ClipSettings, ReelCta } from '@anticlock/contracts';
import { flashImageDeliveryUrl } from './flashImageDelivery';

/** `publisher` block returned by every content feed/profile endpoint. */
export type ApiContentPublisher = {
  id: string;
  type: PublisherProfileType;
  displayName: string;
  handle: string | null;
  avatarUrl: string | null;
  verified: boolean;
  businessCategory: string | null;
};

/** Item shape of `GET /v1/content/posts` and profile post lists. */
export type ApiContentPost = {
  id: string;
  format: 'clip' | 'flash' | 'story';
  mediaType: 'text' | 'image' | 'video' | 'hybrid';
  contentStatus?: string;
  caption: string;
  mediaIds: string[];
  duplicateClusterId?: string | null;
  media?: {
    id: string;
    kind: string;
    url: string;
    posterUrl?: string | null;
    playbackExpiresAt?: string | null;
    originalUrl?: string | null;
    compatibleUrl?: string | null;
    durationMs?: number | null;
    width?: number | null;
    height?: number | null;
  }[];
  thumbnailMediaId: string | null;
  posterUrl?: string | null;
  clipSettings?: ClipSettings | null;
  hashtags?: string[];
  taggedUserIds?: string[];
  visibility: string;
  publisherProfileId?: string;
  publisherProfileType?: PublisherProfileType;
  providerId?: string | null;
  businessId?: string | null;
  serviceCategoryId?: string | null;
  /** Server-resolved product or business destination for a video. */
  cta?: ReelCta | null;
  publisher?: ApiContentPublisher;
  relationship?: ProfileRelationship;
  author: {
    type: 'user' | 'provider';
    id: string;
    name: string;
    avatarUrl: string | null;
  };
  viewCount?: number;
  likeCount?: number;
  commentCount?: number;
  shareCount?: number;
  viewerHasLiked?: boolean;
  viewerHasSaved?: boolean;
  viewerCanManage?: boolean;
  createdAt: string;
  publishedAt?: string;
  expiresAt: string | null;
  storyStyle?: StoryStyle | null;
  location?: { name: string; latitude?: number; longitude?: number } | null;
};

export type ApiContentPostsResponse = {
  items?: ApiContentPost[];
  data?: ApiContentPost[];
  nextCursor?: string | null;
};

export function postsOf(response: ApiContentPostsResponse): ApiContentPost[] {
  return response.items ?? response.data ?? [];
}

const STORY_DURATION_MS = 5_000;
const TEXT_STORY_BACKGROUND = '#0F766E';
const VISIBILITIES: PostVisibility[] = [
  'public',
  'followers',
  'friends',
  'community',
  'only_me',
];

function publisherOf(post: ApiContentPost): ApiContentPublisher {
  if (post.publisher) return post.publisher;
  return {
    id: post.author.id,
    type: post.author.type === 'provider' ? 'business' : 'personal',
    displayName: post.author.name,
    handle: null,
    avatarUrl: post.author.avatarUrl,
    verified: false,
    businessCategory: null,
  };
}

/** The shown creator is always the publisher profile, never the owner. */
export function publisherToAuthor(
  publisher: ApiContentPublisher,
  relationship?: ProfileRelationship,
): PostAuthor {
  return {
    id: publisher.id,
    name: publisher.displayName,
    avatarUrl: publisher.avatarUrl ?? '',
    verified: publisher.verified,
    isProvider: publisher.type === 'business',
    profileType: publisher.type,
    handle: publisher.handle,
    businessCategory: publisher.businessCategory,
    followed: relationship?.isFollowing ?? false,
  };
}

export function relativeTimeLabel(iso: string, now = Date.now()): string {
  const seconds = Math.max(
    0,
    Math.round((now - new Date(iso).getTime()) / 1000),
  );
  if (seconds < 60) return 'now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d`;
  return `${Math.floor(days / 7)}w`;
}

function postMedia(post: ApiContentPost): PostMedia[] {
  return (post.media ?? [])
    .filter(item => typeof item.url === 'string' && item.url.length > 0)
    .map((item, index) => ({
      id: item.id,
      type:
        item.kind === 'video'
          ? ('video' as const)
          : item.kind === 'audio'
          ? ('audio' as const)
          : ('image' as const),
      url: post.format === 'flash' && item.kind === 'image' ? flashImageDeliveryUrl(item.url) : item.url,
      aspectRatio:
        item.width && item.width > 0 && item.height && item.height > 0
          ? item.width / item.height
          : undefined,
      posterUrl:
        item.kind === 'video'
          ? item.posterUrl ??
            (index === 0 ? post.posterUrl : undefined) ??
            undefined
          : undefined,
    }));
}

export function mapApiFlashPost(
  post: ApiContentPost,
  now = Date.now(),
): FlashPost {
  const publisher = publisherOf(post);
  const publishedAt = post.publishedAt ?? post.createdAt;
  return {
    id: post.id,
    author: publisherToAuthor(publisher, post.relationship),
    createdAt: publishedAt,
    timeLabel: relativeTimeLabel(publishedAt, now),
    locationName: post.location?.name?.trim() || undefined,
    visibility: VISIBILITIES.includes(post.visibility as PostVisibility)
      ? (post.visibility as PostVisibility)
      : 'public',
    text: post.caption ? post.caption : undefined,
    media: postMedia(post),
    feedTabs:
      post.relationship?.isFollowing || post.viewerCanManage
        ? ['forYou', 'following', 'nearby']
        : ['forYou', 'nearby'],
    reactionCounts: post.likeCount ? { like: post.likeCount } : {},
    commentCount: post.commentCount ?? 0,
    shareCount: post.shareCount ?? 0,
    viewCount: post.viewCount,
    viewerReaction: post.viewerHasLiked ? 'like' : null,
    isOwn: post.viewerCanManage === true,
    commentsEnabled: true,
    source: 'api',
    publisherProfileId: publisher.id,
    publisherProfileType: publisher.type,
  };
}

function storyItem(post: ApiContentPost): StoryItem {
  const first = postMedia(post)[0];
  const type: StoryItem['type'] =
    post.mediaType === 'text'
      ? 'text'
      : first?.type === 'video'
      ? 'video'
      : 'photo';
  return {
    id: post.id,
    type,
    mediaUrl: first?.url,
    posterUrl: post.posterUrl ?? undefined,
    textContent: post.caption || undefined,
    storyStyle: post.storyStyle ?? undefined,
    locationName: post.location?.name,
    viewerCanManage: post.viewerCanManage,
    viewerHasLiked: post.viewerHasLiked,
    backgroundColor:
      post.storyStyle?.backgroundColor ??
      (post.mediaType === 'text' ? TEXT_STORY_BACKGROUND : undefined),
    createdAt: post.publishedAt ?? post.createdAt,
    expiresAt:
      post.expiresAt ??
      new Date(
        Date.parse(post.publishedAt ?? post.createdAt) + 86_400_000,
      ).toISOString(),
    durationMs:
      type === 'video'
        ? Math.max(1_000, post.media?.[0]?.durationMs ?? STORY_DURATION_MS)
        : STORY_DURATION_MS,
  };
}

/**
 * Groups live stories into one tray entry per publisher profile (personal
 * or business), oldest item first like the viewer expects. Expired or
 * media-less stories are dropped.
 */
export function mapApiStoriesToUserStories(
  posts: ApiContentPost[],
  now = Date.now(),
): UserStory[] {
  const groups = new Map<string, UserStory>();
  for (const post of posts) {
    if (post.format !== 'story') continue;
    if (post.contentStatus && post.contentStatus !== 'published') continue;
    const item = storyItem(post);
    if (
      !Number.isFinite(Date.parse(item.expiresAt)) ||
      Date.parse(item.expiresAt) <= now
    )
      continue;
    if (item.type !== 'text' && !item.mediaUrl) continue;
    const publisher = publisherOf(post);
    const key = `${publisher.type}:${publisher.id}`;
    const group = groups.get(key) ?? {
      authorId: publisher.id,
      author: publisherToAuthor(publisher, post.relationship),
      audience:
        post.visibility === 'public'
          ? ('public' as const)
          : post.visibility === 'friends'
          ? ('close_friends' as const)
          : ('followers' as const),
      items: [],
      source: 'api' as const,
    };
    group.items.push(item);
    groups.set(key, group);
  }
  return [...groups.values()].map(group => ({
    ...group,
    items: [...group.items].sort((a, b) =>
      a.createdAt.localeCompare(b.createdAt),
    ),
  }));
}
