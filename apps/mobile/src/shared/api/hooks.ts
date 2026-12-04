import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { apiRequest, ApiError } from './client';
import { isApiEnabled } from './config';
import { readStoredSession } from '@/shared/services/auth/authService';
import { beginContentLikeRead } from '@/shared/services/contentLikeCoordinator';
import type { ApiContentPost, ApiContentPostsResponse } from '@/shared/publishing/contentPostMappers';
import type { PublisherProfileType } from '@/shared/publishing/publisherSelection';
import type { ReelItem } from '@/shared/types';
import type { ReelCta } from '@anticlock/contracts';

export type ApiServiceTree = {
  id: string;
  slug: string;
  name: string;
  description?: string;
  icon?: string;
  accentColor?: string;
  sortOrder: number;
  status: string;
};

export type ApiServiceCategory = {
  id: string;
  treeId: string;
  parentId?: string;
  name: string;
  description?: string;
  icon?: string;
  actionType?: string;
  sortOrder: number;
  status: string;
};

export type ApiReelFeedItem = {
  id: string;
  /** The API emits this only after the server-side publication gate passes. */
  /** The authenticated feed contains only published posts; optional for compatibility. */
  status?: 'published';
  title: string;
  caption: string | null;
  creatorName: string;
  category: string | null;
  playbackUrl: string;
  posterUrl: string | null;
  playback?: {
    originalUrl?: string | null;
    compatibleUrl?: string | null;
    type: 'hls' | 'mp4';
    hlsUrl: string | null;
    fallbackMp4Url: string | null;
    expiresAt: string | null;
  };
  durationMs?: number | null;
  width?: number | null;
  height?: number | null;
  aspectRatio?: number | null;
  likeCount: number;
  commentCount: number;
  saveCount: number;
  cta: {
    entityType:
      | 'provider'
      | 'event'
      | 'course'
      | 'product'
      | 'service_category';
    entityId: string;
    ctaLabel?: string;
  } | null;
  /** Optional while the editorial Reel feed migrates to profile-backed clips. */
  author?: {
    type: 'user' | 'business';
    id: string;
    name: string;
    avatarUrl?: string | null;
  } | null;
};

/** Current shape of an item returned by GET /v1/content/feeds/clip. */
export type ApiContentClipFeedItem = {
  id: string;
  format: 'clip';
  sourceFormat?: 'clip' | 'flash';
  clipSettings?: ReelItem['clipSettings'];
  media?: ApiContentPost['media'];
  mediaType: 'video';
  status: 'published';
  visibility: string;
  caption: string | null;
  hashtags: string[];
  taggedUserIds: string[];
  location: {
    name: string;
    latitude?: number;
    longitude?: number;
  } | null;
  duplicateClusterId: string;
  playbackUrl: string;
  posterUrl: string | null;
  playback?: {
    originalUrl?: string | null;
    compatibleUrl?: string | null;
    type: 'hls' | 'mp4';
    hlsUrl: string | null;
    fallbackMp4Url: string | null;
    expiresAt: string | null;
  };
  durationMs?: number | null;
  width?: number | null;
  height?: number | null;
  aspectRatio?: number | null;
  likeCount: number;
  commentCount: number;
  viewCount: number;
  /** The authenticated viewer's durable like state for this content Clip. */
  viewerHasLiked: boolean;
  /** True when the viewer owns (or manages the business that owns) it. */
  viewerCanManage?: boolean;
  shareCount: number;
  createdAt: string;
  publishedAt: string;
  publisherProfileId: string;
  publisherProfileType: PublisherProfileType | 'influencer';
  providerId?: string | null;
  businessId?: string | null;
  serviceCategoryId?: string | null;
  cta?: ReelCta | null;
  promotion?: ReelItem['promotion'] | null;
  publisher: {
    id: string;
    type: PublisherProfileType | 'influencer';
    displayName: string;
    handle: string | null;
    avatarUrl: string | null;
    verified: boolean;
    businessCategory: string | null;
  };
  viewerHasSaved?: boolean;
  relationship?: {
    followStatus: 'not_following' | 'requested' | 'following' | 'blocked';
    isFollowing: boolean;
    isRequested: boolean;
    isBlocked: boolean;
    canViewContent: boolean;
    canMessage: boolean;
  };
  /** Music the creator mixed in on-device (display/attribution only). */
  music?: {
    trackId: string;
    source: 'bundled' | 'remote';
    title: string;
    artist: string | null;
  } | null;
  author: {
    // The publishing API calls a business identity a provider; mobile calls
    // the same visible profile a business.
    type: 'user' | 'provider' | 'business';
    id: string;
    name: string;
    avatarUrl: string | null;
  };
};

export type ApiContentClipFeedResponse = {
  items: ApiContentClipFeedItem[];
  nextCursor: string | null;
};

export type ApiCmsBanner = {
  id: string;
  title: string;
  imageUrl: string | null;
};

function ensureAuthToken() {
  const session = readStoredSession();
  if (!session?.token) {
    throw new ApiError(401, 'unauthorized', 'Not authenticated');
  }
}

function mapClipCtaToBookTarget(cta: ReelCta | null | undefined): ReelItem['bookTarget'] {
  return cta
    ? {
        entityType:
          cta.entityType === 'service_category'
            ? undefined
            : (cta.entityType as 'provider' | 'event' | 'course' | 'product'),
        entityId: cta.entityId,
        serviceCategoryId:
          cta.entityType === 'service_category' ? cta.entityId : undefined,
        cta:
          cta.entityType === 'product'
            ? ('cart' as const)
            : cta.entityType === 'event'
            ? ('trip' as const)
            : ('book' as const),
      }
    : undefined;
}

export function mapApiReelToItem(r: ApiReelFeedItem): ReelItem {
  const bookTarget = mapClipCtaToBookTarget(r.cta);

  return {
    id: r.id,
    title: r.title,
    author: r.author?.name ?? r.creatorName,
    authorAvatarUrl: r.author?.avatarUrl ?? undefined,
    authorProfile: r.author
      ? { type: r.author.type, id: r.author.id }
      : undefined,
    reportTarget: { kind: 'legacy_reel', id: r.id },
    feedSource: 'legacy_reel',
    caption: r.caption ?? '',
    videoUrl: r.playback?.originalUrl ?? r.playbackUrl,
    playback: r.playback,
    posterUrl: r.posterUrl ?? '',
    likeCount: r.likeCount,
    commentCount: r.commentCount,
    bookTarget,
  };
}

function isRemoteMediaUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim()) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:';
  } catch {
    return false;
  }
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function nonNegativeNumber(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : 0;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter(isNonEmptyString) : [];
}

function contentLocation(
  value: unknown,
): NonNullable<ReelItem['contentMetadata']>['location'] {
  if (!value || typeof value !== 'object') return null;
  const location = value as {
    name?: unknown;
    latitude?: unknown;
    longitude?: unknown;
  };
  if (!isNonEmptyString(location.name)) return null;
  const latitude =
    typeof location.latitude === 'number' && Number.isFinite(location.latitude)
      ? location.latitude
      : undefined;
  const longitude =
    typeof location.longitude === 'number' &&
    Number.isFinite(location.longitude)
      ? location.longitude
      : undefined;
  return { name: location.name, latitude, longitude };
}

export function isPublishedContentClipFeedItem(
  value: unknown,
): value is ApiContentClipFeedItem {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<ApiContentClipFeedItem>;
  const author = item.author;
  const publisher = item.publisher;
  return (
    isNonEmptyString(item.id) &&
    item.format === 'clip' &&
    item.mediaType === 'video' &&
    (item.status === undefined || item.status === 'published') &&
    (item.visibility === 'public' || item.visibility === 'followers') &&
    isRemoteMediaUrl(item.playbackUrl) &&
    isNonEmptyString(item.duplicateClusterId) &&
    Boolean(author) &&
    (author?.type === 'user' ||
      author?.type === 'provider' ||
      author?.type === 'business') &&
    isNonEmptyString(author?.id) &&
    isNonEmptyString(author?.name) &&
    Boolean(publisher) &&
    isNonEmptyString(publisher?.id) &&
    isNonEmptyString(publisher?.displayName) &&
    (publisher?.type === 'personal' || publisher?.type === 'business' ||
      (publisher?.type === 'influencer' && isNonEmptyString(item.promotion?.id) && isNonEmptyString(item.promotion?.username)))
  );
}

function contentMusicLabel(music: ApiContentClipFeedItem['music']): string {
  if (!music || !isNonEmptyString(music.title)) return '';
  const title = music.title.trim();
  return isNonEmptyString(music.artist) ? `${title} · ${music.artist.trim()}` : title;
}

function contentVideoSource(video: NonNullable<ApiContentPost['media']>[number]) {
  const videoUrl = video.originalUrl ?? video.url;
  if (video.kind !== 'video' || !isRemoteMediaUrl(videoUrl)) return null;
  const hls = /\.m3u8(?:\?|$)/i.test(videoUrl);
  return {
    id: video.id,
    videoUrl,
    posterUrl: video.posterUrl ?? '',
    playback: {
      originalUrl: video.originalUrl ?? null,
      compatibleUrl: video.compatibleUrl ?? null,
      type: hls ? 'hls' as const : 'mp4' as const,
      hlsUrl: hls ? videoUrl : null,
      fallbackMp4Url: hls ? null : videoUrl,
      expiresAt: video.playbackExpiresAt ?? null,
      durationMs: video.durationMs ?? null,
      aspectRatio: video.width && video.height ? video.width / video.height : null,
    },
  };
}

function contentVideos(media: ApiContentPost['media']) {
  return (media ?? []).flatMap(asset => contentVideoSource(asset) ?? []);
}

/** Convert a profile-backed content post into the stable visual Clip shape. */
export function mapApiContentClipToItem(
  item: ApiContentClipFeedItem,
): ReelItem {
  const publisher = item.publisher;
  const playbackUrl =
    item.playback?.originalUrl ?? item.playbackUrl;
  return {
    id: item.id,
    // `title` drives the feed's "♪" label. Only Clips with on-device music
    // carry one; everything else keeps the honest "Original audio" fallback.
    title: contentMusicLabel(item.music),
    author: publisher.displayName,
    authorHandle: publisher.handle,
    authorAvatarUrl: isRemoteMediaUrl(publisher.avatarUrl)
      ? publisher.avatarUrl
      : undefined,
    authorProfile: publisher.type === 'influencer' ? undefined : {
      type: publisher.type === 'personal' ? 'user' : 'business',
      id: publisher.id,
    },
    promotion: item.promotion ?? undefined,
    reportTarget: { kind: 'content_post', id: item.id },
    feedSource: 'content_post',
    sourceFormat: item.sourceFormat === 'flash' ? 'flash' : 'clip',
    clipSettings: item.clipSettings,
    flashVideos: item.sourceFormat === 'flash' ? contentVideos(item.media) : undefined,
    contentMetadata: {
      hashtags: stringArray(item.hashtags),
      taggedUserIds: stringArray(item.taggedUserIds),
      location: contentLocation(item.location),
      visibility: item.visibility,
      duplicateClusterId: item.duplicateClusterId,
      publishedAt: isNonEmptyString(item.publishedAt)
        ? item.publishedAt
        : isNonEmptyString(item.createdAt)
        ? item.createdAt
        : null,
      viewCount: nonNegativeNumber(item.viewCount),
      shareCount: nonNegativeNumber(item.shareCount),
      providerId: item.providerId ?? null,
      businessId: item.businessId ?? null,
      serviceCategoryId: item.serviceCategoryId ?? null,
    },
    caption: typeof item.caption === 'string' ? item.caption : '',
    videoUrl: playbackUrl,
    posterUrl: isRemoteMediaUrl(item.posterUrl) ? item.posterUrl : '',
    playback: item.playback
      ? {
          ...item.playback,
          durationMs: item.durationMs ?? null,
          aspectRatio: item.aspectRatio ?? null,
        }
      : undefined,
    likeCount: nonNegativeNumber(item.likeCount),
    commentCount: nonNegativeNumber(item.commentCount),
    liked: item.viewerHasLiked === true,
    saved: item.viewerHasSaved === true,
    viewerCanManage: item.viewerCanManage === true,
    bookTarget: mapClipCtaToBookTarget(item.cta),
  };
}

export function useServiceTreesQuery(fallback: ApiServiceTree[]) {
  return useQuery({
    queryKey: ['catalog', 'trees', isApiEnabled ? 'api' : 'mock'],
    queryFn: async () => {
      if (!isApiEnabled) return fallback;
      await ensureAuthToken();
      const res = await apiRequest<{ data: ApiServiceTree[] }>(
        '/v1/catalog/trees',
      );
      return res.data;
    },
    initialData: isApiEnabled ? undefined : fallback,
    staleTime: 60_000,
  });
}

export function useCmsBannersQuery() {
  return useQuery({
    queryKey: ['cms', 'banners', 'api'],
    queryFn: async () => {
      if (!isApiEnabled) return [];
      const res = await apiRequest<{ data: ApiCmsBanner[] }>(
        '/v1/media/banners',
      );
      return res.data.filter(b => Boolean(b.imageUrl));
    },
    staleTime: 60_000,
  });
}

export function useServiceCategoriesQuery(
  treeId: string | undefined,
  fallback: ApiServiceCategory[],
  providerKind?: 'business' | 'individual',
) {
  return useQuery({
    queryKey: [
      'catalog',
      'categories',
      treeId ?? 'all',
      providerKind ?? 'any',
      isApiEnabled ? 'api' : 'mock',
    ],
    queryFn: async () => {
      if (!isApiEnabled) return fallback;
      await ensureAuthToken();
      const params = new URLSearchParams();
      if (treeId) params.set('treeId', treeId);
      if (providerKind) params.set('providerKind', providerKind);
      const query = params.toString();
      const qs = query ? `?${query}` : '';
      const res = await apiRequest<{ data: ApiServiceCategory[] }>(
        `/v1/catalog/categories${qs}`,
      );
      return res.data;
    },
    initialData: isApiEnabled ? undefined : fallback,
    staleTime: 60_000,
  });
}

/**
 * Converts a profile post into the Clip-player model without depending on the
 * personalized feed. Profile playback must retain the profile's own sequence.
 */
export function mapApiProfileClipToItem(item: ApiContentPost): ReelItem | null {
  const videos = contentVideos(item.media);
  const video = videos[0];
  const isNativeClip = item.format === 'clip' && item.mediaType === 'video';
  const isFlashVideo = item.format === 'flash' &&
    (item.mediaType === 'video' || item.mediaType === 'hybrid');
  if (!video || (!isNativeClip && !isFlashVideo)) {
    return null;
  }
  const publisher = item.publisher;
  const author = publisher
    ? {
        type: publisher.type === 'business' ? ('business' as const) : ('user' as const),
        id: publisher.id,
        name: publisher.displayName,
        avatarUrl: publisher.avatarUrl,
      }
    : item.author;
  return {
    id: item.id,
    title: '',
    author: author.name,
    authorHandle: publisher?.handle,
    authorAvatarUrl: author.avatarUrl ?? undefined,
    authorProfile: { type: author.type === 'provider' ? 'business' : author.type, id: author.id },
    reportTarget: { kind: 'content_post', id: item.id },
    feedSource: 'content_post',
    sourceFormat: isFlashVideo ? 'flash' : 'clip',
    clipSettings: item.clipSettings,
    flashVideos: isFlashVideo ? videos : undefined,
    contentMetadata: {
      hashtags: stringArray(item.hashtags),
      taggedUserIds: stringArray(item.taggedUserIds),
      location: contentLocation(item.location),
      visibility: item.visibility,
      duplicateClusterId: item.id,
      publishedAt: item.publishedAt ?? item.createdAt,
      viewCount: item.viewCount ?? 0,
      shareCount: item.shareCount ?? 0,
      providerId: item.providerId ?? null,
      businessId: item.businessId ?? null,
      serviceCategoryId: item.serviceCategoryId ?? null,
    },
    caption: item.caption,
    videoUrl: video.videoUrl,
    posterUrl: item.posterUrl ?? video.posterUrl,
    playback: video.playback,
    likeCount: item.likeCount ?? 0,
    commentCount: item.commentCount ?? 0,
    liked: item.viewerHasLiked === true,
    saved: item.viewerHasSaved === true,
    viewerCanManage: item.viewerCanManage === true,
    bookTarget: mapClipCtaToBookTarget(item.cta),
  };
}

/** Removes the viewer's own Clip everywhere (server sets it to removed). */
export async function deleteContentClip(id: string): Promise<void> {
  await ensureAuthToken();
  await apiRequest(`/v1/content/posts/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
}

/** Clips published by one profile, in the profile's chronological order. */
export function useProfileClipReelsQuery(
  profileType: PublisherProfileType | undefined,
  profileId: string | undefined,
  viewerProfile?: { id: string; type: PublisherProfileType } | null,
) {
  const viewerSuffix = viewerProfile
    ? `&viewerProfileType=${encodeURIComponent(viewerProfile.type)}&viewerProfileId=${encodeURIComponent(viewerProfile.id)}`
    : '';
  return useQuery({
    queryKey: [
      'reels',
      'profile',
      profileType ?? '',
      profileId ?? '',
      viewerProfile?.type ?? 'personal',
      viewerProfile?.id ?? '',
    ],
    queryFn: async (): Promise<ReelItem[]> => {
      const receiveLikes = beginContentLikeRead();
      const response = await apiRequest<ApiContentPostsResponse>(
        `/v1/content/profiles/${profileType}/${profileId}/posts?format=clip&limit=30${viewerSuffix}`,
      );
      const posts = response.items ?? response.data ?? [];
      receiveLikes(posts);
      return posts
        .map(mapApiProfileClipToItem)
        .filter((item): item is ReelItem => item !== null);
    },
    enabled: isApiEnabled && Boolean(profileType && profileId),
    staleTime: 15_000,
  });
}

/** Each intro is published against its original media ID. R2 signs each read separately. */
export function findProviderIntroPost(items: ApiContentPost[], videoUrl: string) {
  const assetPath = videoUrl.split(/[?#]/, 1)[0];
  return items.find(post => post.media?.some(media =>
    media.kind === 'video' && media.id === post.duplicateClusterId &&
    media.url.split(/[?#]/, 1)[0] === assetPath,
  ));
}

export function useProviderIntroReelQuery(
  providerId: string | undefined,
  videoUrl: string | number | undefined,
  viewer?: { id: string; type: PublisherProfileType },
) {
  return useQuery({
    queryKey: ['reels', 'provider-intro', providerId, videoUrl, viewer?.type, viewer?.id],
    enabled: isApiEnabled && Boolean(providerId && typeof videoUrl === 'string'),
    staleTime: 15_000,
    queryFn: async ({ signal }): Promise<ReelItem | null> => {
      if (!providerId || typeof videoUrl !== 'string') return null;
      const params = new URLSearchParams({ format: 'clip', limit: '30' });
      if (viewer) {
        params.set('viewerProfileId', viewer.id);
        params.set('viewerProfileType', viewer.type);
      }
      const receiveLikes = beginContentLikeRead();
      while (!signal.aborted) {
        const response = await apiRequest<ApiContentPostsResponse>(
          `/v1/content/profiles/business/${encodeURIComponent(providerId)}/posts?${params}`, { signal },
        );
        const items = response.items ?? response.data ?? [];
        const intro = findProviderIntroPost(items, videoUrl);
        if (intro) {
          receiveLikes([intro]);
          return mapApiProfileClipToItem(intro);
        }
        if (!response.nextCursor || response.nextCursor === params.get('cursor')) break;
        params.set('cursor', response.nextCursor);
      }
      return null;
    },
  });
}

/** Selected provider first, then approved peers in exactly one category. */
export function useProviderCategoryClipsQuery(
  providerId: string | undefined,
  serviceCategoryId: string | undefined,
  viewerProfile?: { id: string; type: PublisherProfileType } | null,
) {
  return useInfiniteQuery({
    queryKey: [
      'reels',
      'provider-category',
      providerId ?? '',
      serviceCategoryId ?? '',
      viewerProfile?.type ?? 'personal',
      viewerProfile?.id ?? 'default',
    ],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }): Promise<{
      items: ReelItem[];
      nextCursor: string | null;
    }> => {
      await ensureAuthToken();
      const params = new URLSearchParams({
        providerId: providerId!,
        serviceCategoryId: serviceCategoryId!,
        limit: '20',
      });
      if (typeof pageParam === 'string') params.set('cursor', pageParam);
      if (viewerProfile) {
        params.set('viewerProfileType', viewerProfile.type);
        params.set('viewerProfileId', viewerProfile.id);
      }
      const receiveLikes = beginContentLikeRead();
      const response = await apiRequest<ApiContentClipFeedResponse>(
        `/v1/content/feeds/provider-clips?${params.toString()}`,
      );
      const posts = Array.isArray(response.items) ? response.items.filter(isPublishedContentClipFeedItem) : [];
      receiveLikes(posts);
      return {
        items: posts.map(mapApiContentClipToItem),
        nextCursor: response.nextCursor,
      };
    },
    getNextPageParam: lastPage => lastPage.nextCursor ?? undefined,
    enabled: isApiEnabled && Boolean(providerId && serviceCategoryId),
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnReconnect: true,
  });
}

/** Complete, server-ordered Clip feed with cursor pagination. */
export function useReelsQuery(
  enabled = true,
  viewerProfile?: { id: string; type: PublisherProfileType },
) {
  return useInfiniteQuery({
    queryKey: [
      'reels',
      'feed',
      'content-posts-only',
      viewerProfile?.type ?? 'personal',
      viewerProfile?.id ?? 'default',
      'api',
    ],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }): Promise<{
      items: ReelItem[];
      nextCursor: string | null;
    }> => {
      await ensureAuthToken();
      const cursor = typeof pageParam === 'string' ? pageParam : null;
      const cursorSuffix = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
      const viewerSuffix = viewerProfile
        ? `&viewerProfileType=${encodeURIComponent(viewerProfile.type)}&viewerProfileId=${encodeURIComponent(viewerProfile.id)}`
        : '';
      // Clips are only profile-published content posts. Editorial/CMS reels from
      // GET /v1/reels are not mixed into this consumer feed.
      const receiveLikes = beginContentLikeRead();
      const response = await apiRequest<ApiContentClipFeedResponse>(
        `/v1/content/feeds/clip?limit=20${cursorSuffix}${viewerSuffix}`,
      );
      const posts = Array.isArray(response.items) ? response.items.filter(isPublishedContentClipFeedItem) : [];
      receiveLikes(posts);
      return {
        items: posts.map(mapApiContentClipToItem),
        nextCursor: response.nextCursor,
      };
    },
    getNextPageParam: lastPage => lastPage.nextCursor ?? undefined,
    enabled: enabled && isApiEnabled,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnReconnect: true,
    refetchInterval: false,
  });
}
