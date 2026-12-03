import { ApiError } from '@/shared/api/client';
import { fetchContentComments, setContentCommentLike, type ContentViewerProfile } from '@/shared/api/contentEngagement';
import { contentLikeTarget, createContentLikeCoordinator } from './contentLikeCoordinator';

// Reuse the post-like queue: rapid taps serialize, failed writes roll back,
// and a stale comments fetch cannot replace a newer confirmed like.
export const commentLikes = createContentLikeCoordinator({
  write: (target, liked) => {
    const [postId, commentId] = target.id.split('/');
    return setContentCommentLike(postId!, commentId!, liked, target.viewer);
  },
  read: async target => {
    const [postId, commentId] = target.id.split('/');
    const comments = await fetchContentComments(postId!, target.viewer);
    const comment = comments.find(item => item.id === commentId);
    return comment ? { liked: comment.viewerHasLiked, likeCount: comment.likeCount } : null;
  },
  uncertain: error => error instanceof ApiError && (error.status === 0 || error.status >= 500),
});

export const commentLikeTarget = (postId: string, commentId: string, viewer?: ContentViewerProfile) =>
  contentLikeTarget(`${postId}/${commentId}`, viewer);
