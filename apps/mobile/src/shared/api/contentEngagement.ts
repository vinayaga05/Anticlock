import type { ContentPostLikersPage } from '@anticlock/contracts';
import { apiRequest, getApiToken } from './client';
import { isApiEnabled } from './config';

export type ContentViewerProfile = {
  id: string;
  type: 'personal' | 'business';
};

function withViewerProfile(path: string, viewer?: ContentViewerProfile) {
  if (!viewer) return path;
  return `${path}?viewerProfileId=${encodeURIComponent(
    viewer.id,
  )}&viewerProfileType=${encodeURIComponent(viewer.type)}`;
}

type ContentPostViewResult = {
  data: {
    recorded: boolean;
    viewCount?: number;
  };
};

type ContentClipLikeResult = {
  data: {
    liked: boolean;
    changed: boolean;
    likeCount?: number;
  };
};

/**
 * Records a single meaningful playback for a published content Clip. The
 * caller owns the event id so a retry can be deduplicated by the API.
 */
export async function recordContentClipView(
  postId: string,
  event: { eventId: string; watchedMs: number },
) {
  return recordContentPostView(postId, event);
}

export function recordContentFlashView(
  postId: string,
  event: { eventId: string; watchedMs: number },
  viewer: ContentViewerProfile,
  surface: 'flash' | 'story' = 'flash',
) {
  return recordContentPostView(postId, { ...event, surface }, viewer);
}

async function recordContentPostView(
  postId: string,
  event: { eventId: string; watchedMs: number; surface?: 'flash' | 'story' },
  viewer?: ContentViewerProfile,
): Promise<ContentPostViewResult['data'] | null> {
  if (!isApiEnabled || !getApiToken()) return null;

  try {
    const response = await apiRequest<ContentPostViewResult>(
      withViewerProfile(`/v1/content/posts/${encodeURIComponent(postId)}/view-events`, viewer),
      {
        method: 'POST',
        body: JSON.stringify({
          ...event,
          watchedMs: Math.max(1_000, Math.round(event.watchedMs)),
        }),
      },
    );
    return response.data;
  } catch {
    // Engagement must never interrupt video playback or a user interaction.
    return null;
  }
}

/** Sets the viewer's like state. The API owns the aggregate counter. */
export async function setContentClipLike(
  postId: string,
  liked: boolean,
  viewer?: ContentViewerProfile,
): Promise<ContentClipLikeResult['data'] | null> {
  if (!isApiEnabled || !getApiToken()) return null;
  const response = await apiRequest<ContentClipLikeResult>(
    withViewerProfile(
      `/v1/content/posts/${encodeURIComponent(postId)}/like`,
      viewer,
    ),
    {
      method: 'PUT',
      body: JSON.stringify({ liked }),
    },
  );
  return response.data;
}

/** Likes on any visible published post (Clip, Flash or Story). */
export const setContentPostLike = setContentClipLike;

export function fetchContentPostLikers(
  postId: string,
  viewer: ContentViewerProfile | undefined,
  surface: 'flash' | 'clip',
  cursor: string | undefined,
  signal: AbortSignal,
) {
  const path = withViewerProfile(`/v1/content/posts/${encodeURIComponent(postId)}/likes`, viewer);
  const params = new URLSearchParams({ surface });
  if (cursor) params.set('cursor', cursor);
  return apiRequest<ContentPostLikersPage>(`${path}${viewer ? '&' : '?'}${params}`, { signal });
}

/** Read the viewer's confirmed reaction after a write with an uncertain outcome. */
export async function fetchContentPostLike(postId: string, viewer?: ContentViewerProfile) {
  if (!isApiEnabled || !getApiToken()) return null;
  const { post } = await apiRequest<{ post: { viewerHasLiked: boolean; likeCount: number } }>(
    withViewerProfile(`/v1/content/posts/${encodeURIComponent(postId)}`, viewer),
  );
  return { liked: post.viewerHasLiked, likeCount: post.likeCount };
}

export async function setContentCommentLike(
  postId: string,
  commentId: string,
  liked: boolean,
  viewer?: ContentViewerProfile,
): Promise<{ liked: boolean; likeCount: number } | null> {
  if (!isApiEnabled || !getApiToken()) return null;
  const response = await apiRequest<{ data: { liked: boolean; likeCount: number } }>(
    withViewerProfile(`/v1/content/posts/${encodeURIComponent(postId)}/comments/${encodeURIComponent(commentId)}/like`, viewer),
    { method: 'PUT', body: JSON.stringify({ liked }) },
  );
  return response.data;
}

export type ApiContentComment = {
  id: string;
  postId: string;
  body: string;
  likeCount: number;
  viewerHasLiked: boolean;
  publisherProfileId: string;
  publisherProfileType: 'personal' | 'business';
  publisher: {
    id: string;
    type: 'personal' | 'business';
    displayName: string;
    handle: string | null;
    avatarUrl: string | null;
    verified: boolean;
  };
  createdAt: string;
};

/** Published comments for a visible post, oldest first. */
export async function fetchContentComments(
  postId: string,
  viewer?: ContentViewerProfile,
): Promise<ApiContentComment[]> {
  if (!isApiEnabled || !getApiToken()) return [];
  const response = await apiRequest<{ items: ApiContentComment[] }>(
    withViewerProfile(
      `/v1/content/posts/${encodeURIComponent(postId)}/comments`,
      viewer,
    ),
  );
  return response.items;
}

/**
 * Comments as the personal profile unless a business profile the viewer
 * manages is given (the API validates ownership).
 */
export async function createContentComment(
  postId: string,
  body: string,
  publisher?: ContentViewerProfile,
): Promise<ApiContentComment | null> {
  if (!isApiEnabled || !getApiToken()) return null;
  const response = await apiRequest<{ comment: ApiContentComment }>(
    `/v1/content/posts/${encodeURIComponent(postId)}/comments`,
    {
      method: 'POST',
      body: JSON.stringify({
        body,
        ...(publisher
          ? {
              publisherProfileId: publisher.id,
              publisherProfileType: publisher.type,
            }
          : {}),
      }),
    },
  );
  return response.comment;
}
