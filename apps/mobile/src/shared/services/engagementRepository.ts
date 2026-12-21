import { getApiToken } from '@/shared/api/client';
import { Image } from 'react-native';
import { create } from 'zustand';
import {
  CURRENT_USER,
  seedClipComments,
  seedFlashComments,
  seedFlashPosts,
} from '@/shared/data/flash/posts';
import {
  FeedTab,
  FlashComment,
  FlashPost,
  PostAttachment,
  PostMedia,
  PostVisibility,
  ReactionType,
  SavedContent,
  SavedContentKind,
} from '@/shared/data/flash/types';
import {
  createContentComment,
  fetchContentComments,
  type ApiContentComment,
  type ContentViewerProfile,
} from '@/shared/api/contentEngagement';
import { commentLikes, commentLikeTarget } from './commentLikeCoordinator';
import { contentLikeTarget, currentContentReaction, requestContentReaction } from './contentLikeCoordinator';

export type ActiveCommentPublisher = ContentViewerProfile & {
  name: string;
  avatarUrl: string | null;
};

function apiCommentToFlash(
  comment: ApiContentComment,
  ownIds: Set<string>,
  viewer?: ContentViewerProfile,
): FlashComment {
  return {
    id: comment.id,
    postId: comment.postId,
    author: {
      id: comment.publisher.id,
      name: comment.publisher.displayName,
      avatarUrl: comment.publisher.avatarUrl ?? '',
      verified: comment.publisher.verified,
      isProvider: comment.publisher.type === 'business',
      profileType: comment.publisher.type,
      handle: comment.publisher.handle,
    },
    text: comment.body,
    createdAt: comment.createdAt,
    likeCount: comment.likeCount ?? 0,
    liked: comment.viewerHasLiked ?? false,
    isOwn:
      ownIds.has(comment.id) ||
      Boolean(
        viewer &&
          comment.publisher.id === viewer.id &&
          comment.publisher.type === viewer.type,
      ),
  };
}

type EngagementState = {
  posts: FlashPost[];
  comments: FlashComment[];
  commentCounts: Record<string, number>;
  saved: SavedContent[];
  hiddenIds: string[];

  getFeed: (tab: FeedTab) => FlashPost[];
  getPost: (postId: string) => FlashPost | undefined;
  getPostsByAuthor: (authorId: string) => FlashPost[];
  getComments: (postId: string) => FlashComment[];
  setKnownCommentCount: (postId: string, count: number) => void;

  setReaction: (
    postId: string,
    reaction: ReactionType | null,
    viewer?: ContentViewerProfile,
  ) => void;
  toggleLike: (postId: string, viewer?: ContentViewerProfile) => void;

  createComment: (
    postId: string,
    text: string,
    publisher?: ActiveCommentPublisher,
    forceApi?: boolean,
  ) => Promise<boolean>;
  createReply: (postId: string, parentId: string, text: string, publisher?: ActiveCommentPublisher) => void;
  deleteComment: (commentId: string) => void;
  toggleCommentLike: (commentId: string, viewer?: ContentViewerProfile) => void;

  saveContent: (item: Omit<SavedContent, 'savedAt'>) => void;
  unsaveContent: (id: string) => void;
  toggleSavePost: (postId: string, fallbackPost?: FlashPost) => boolean;
  isSaved: (id: string) => boolean;

  shareContent: (postId: string, opts?: { quote?: string; toFlash?: boolean }) => void;

  hidePost: (postId: string) => void;
  deletePost: (postId: string) => void;
  setPostVisibility: (postId: string, visibility: PostVisibility) => void;
  toggleComments: (postId: string) => void;
  pinPost: (postId: string) => void;
  followAuthor: (authorId: string, follow: boolean) => void;

  /**
   * Replace the server-published Flash posts with a fresh feed snapshot.
   * Local (mock/offline) posts are kept after them.
   */
  upsertApiPosts: (posts: FlashPost[]) => void;
  /** Load server comments for an API post into the shared comments sheet. */
  syncApiComments: (
    postId: string,
    viewer?: ContentViewerProfile,
    forceApi?: boolean,
  ) => Promise<void>;

  publishPost: (input: {
    text: string;
    visibility: PostVisibility;
    media?: PostMedia[];
    attachment?: PostAttachment;
  }) => string;
};

function totalReactions(counts: FlashPost['reactionCounts']) {
  return Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
}

function attachmentToSaved(post: FlashPost): SavedContent | null {
  if (!post.attachment) return null;
  const kindMap: Record<string, SavedContentKind> = {
    service: 'service',
    home_service: 'service',
    product: 'product',
    course: 'course',
    event: 'event',
  };
  return {
    id: `saved-att-${post.id}`,
    kind: kindMap[post.attachment.type] ?? 'service',
    title: post.attachment.title,
    subtitle: post.attachment.subtitle,
    imageUrl: post.attachment.imageUrl,
    refId: post.attachment.entityId,
    savedAt: new Date().toISOString(),
  };
}

export const useEngagementStore = create<EngagementState>((set, get) => ({
  posts: seedFlashPosts,
  comments: [...seedFlashComments, ...seedClipComments],
  commentCounts: {},
  saved: [],
  hiddenIds: [],

  getFeed: tab => {
    const { posts, hiddenIds } = get();
    return posts.filter(
      p => !p.hidden && !hiddenIds.includes(p.id) && p.feedTabs.includes(tab),
    );
  },

  getPost: postId => get().posts.find(p => p.id === postId),

  getPostsByAuthor: authorId =>
    get().posts.filter(p => p.author.id === authorId && !p.hidden),

  getComments: postId => get().comments.filter(c => c.postId === postId),

  setKnownCommentCount: (postId, count) =>
    set(state => ({
      commentCounts: {
        ...state.commentCounts,
        [postId]: Math.max(state.commentCounts[postId] ?? 0, count),
      },
    })),

  upsertApiPosts: apiPosts => {
    set(state => {
      const previous = new Map(
        state.posts.filter(p => p.source === 'api').map(p => [p.id, p]),
      );
      const savedPostIds = new Set(state.saved.filter(item => item.kind === 'flash').map(item => item.refId));
      const fresh = apiPosts.map(post => {
        const prev = previous.get(post.id);
        if (!prev) return { ...post, saved: savedPostIds.has(post.id) };
        return {
          ...post,
          // Keep a richer local reaction type while the server says liked.
          viewerReaction: post.viewerReaction
            ? prev.viewerReaction ?? post.viewerReaction
            : null,
          saved: savedPostIds.has(post.id),
          hidden: prev.hidden,
          pinned: prev.pinned,
        };
      });
      const apiIds = new Set(fresh.map(p => p.id));
      return {
        posts: [
          ...fresh,
          ...state.posts.filter(p => p.source !== 'api' && !apiIds.has(p.id)),
        ],
      };
    });
  },

  syncApiComments: async (postId, viewer, forceApi = false) => {
    const post = get().getPost(postId);
    if (!forceApi && post?.source !== 'api') return;
    try {
      const token = getApiToken();
      const receiveLikes = commentLikes.beginRead();
      const comments = await fetchContentComments(postId, viewer);
      if (token !== getApiToken()) return;
      for (const comment of comments) {
        receiveLikes(commentLikeTarget(postId, comment.id, viewer), {
          liked: comment.viewerHasLiked ?? false,
          likeCount: comment.likeCount ?? 0,
        });
      }
      const ownIds = new Set(
        get()
          .comments.filter(c => c.postId === postId && c.isOwn)
          .map(c => c.id),
      );
      const serverIds = new Set(comments.map(c => c.id));
      set(state => ({
        comments: [
          ...state.comments.filter(
            c => c.postId !== postId || (c.isOwn && !serverIds.has(c.id) && c.id.startsWith('c-')),
          ),
          ...comments.map(c => {
            const mapped = apiCommentToFlash(c, ownIds, viewer);
            const like = commentLikes.store.getState()[commentLikeTarget(postId, c.id, viewer).key];
            return like ? { ...mapped, liked: like.liked, likeCount: like.count, likeFailed: like.failed } : mapped;
          }),
        ],
        posts: state.posts.map(p =>
          p.id === postId
            ? { ...p, commentCount: Math.max(p.commentCount, comments.length) }
            : p,
        ),
        commentCounts: {
          ...state.commentCounts,
          [postId]: Math.max(
            state.commentCounts[postId] ?? 0,
            comments.length,
          ),
        },
      }));
    } catch {
      // Comments stay as they were; the sheet keeps working offline.
    }
  },

  setReaction: (postId, reaction, viewer) => {
    const before = get().getPost(postId);
    if (before?.source === 'api') {
      requestContentReaction(
        contentLikeTarget(postId, viewer),
        { reaction: before.viewerReaction ?? null, count: totalReactions(before.reactionCounts) },
        reaction,
      );
      return;
    }
    set(state => ({
      posts: state.posts.map(p => {
        if (p.id !== postId) return p;
        const counts = { ...p.reactionCounts };
        const prev = p.viewerReaction;
        if (prev) {
          counts[prev] = Math.max(0, (counts[prev] ?? 0) - 1);
        }
        if (reaction) {
          counts[reaction] = (counts[reaction] ?? 0) + 1;
        }
        return { ...p, viewerReaction: reaction, reactionCounts: counts };
      }),
    }));
  },

  toggleLike: (postId, viewer) => {
    const post = get().getPost(postId);
    if (!post) return;
    const override = post.source === 'api' ? currentContentReaction(contentLikeTarget(postId, viewer)) : undefined;
    get().setReaction(postId, (override ? override.reaction : post.viewerReaction) ? null : 'like', viewer);
  },

  createComment: async (postId, text, publisher, forceApi = false) => {
    const trimmed = text.trim();
    if (!trimmed) return false;
    const comment: FlashComment = {
      id: `c-${Date.now()}`,
      postId,
      author: publisher
        ? {
            id: publisher.id,
            name: publisher.name,
            avatarUrl: publisher.avatarUrl ?? '',
            isProvider: publisher.type === 'business',
            profileType: publisher.type,
          }
        : CURRENT_USER,
      text: trimmed,
      createdAt: new Date().toISOString(),
      likeCount: 0,
      isOwn: true,
    };
    set(state => ({
      comments: [...state.comments, comment],
      commentCounts: {
        ...state.commentCounts,
        [postId]: (state.commentCounts[postId] ?? 0) + 1,
      },
      posts: state.posts.map(p =>
        p.id === postId ? { ...p, commentCount: p.commentCount + 1 } : p,
      ),
    }));
    if (forceApi || get().getPost(postId)?.source === 'api') {
      try {
        const created = await createContentComment(postId, trimmed, publisher);
        if (!created) throw new Error('Comment was not saved');
        set(state => ({
          comments: state.comments.map(c =>
            c.id === comment.id
              ? {
                  ...apiCommentToFlash(
                    created,
                    new Set([created.id]),
                    publisher,
                  ),
                }
              : c,
          ),
        }));
      } catch {
        set(state => ({
          comments: state.comments.filter(c => c.id !== comment.id),
          commentCounts: {
            ...state.commentCounts,
            [postId]: Math.max(
              0,
              (state.commentCounts[postId] ?? 1) - 1,
            ),
          },
          posts: state.posts.map(p =>
            p.id === postId
              ? { ...p, commentCount: Math.max(0, p.commentCount - 1) }
              : p,
          ),
        }));
        return false;
      }
    }
    return true;
  },

  createReply: (postId, parentId, text, publisher) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    const comment: FlashComment = {
      id: `c-${Date.now()}`,
      postId,
      parentId,
      author: publisher ? { id: publisher.id, name: publisher.name, avatarUrl: publisher.avatarUrl ?? '', isProvider: publisher.type === 'business', profileType: publisher.type } : CURRENT_USER,
      text: trimmed,
      createdAt: new Date().toISOString(),
      likeCount: 0,
      isOwn: true,
    };
    set(state => ({
      comments: [...state.comments, comment],
      posts: state.posts.map(p =>
        p.id === postId ? { ...p, commentCount: p.commentCount + 1 } : p,
      ),
    }));
  },

  deleteComment: commentId => {
    const target = get().comments.find(c => c.id === commentId);
    if (!target?.isOwn) return;
    const toRemove = new Set(
      get()
        .comments.filter(c => c.id === commentId || c.parentId === commentId)
        .map(c => c.id),
    );
    set(state => ({
      comments: state.comments.filter(c => !toRemove.has(c.id)),
      posts: state.posts.map(p =>
        p.id === target.postId
          ? { ...p, commentCount: Math.max(0, p.commentCount - toRemove.size) }
          : p,
      ),
    }));
  },

  toggleCommentLike: (commentId, viewer) => {
    const comment = get().comments.find(c => c.id === commentId);
    if (!comment) return;
    // Local demo comments and optimistic comments have non-server IDs.
    if (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(comment.id)) {
      const target = commentLikeTarget(comment.postId, comment.id, viewer);
      const current = commentLikes.store.getState()[target.key];
      commentLikes.request(target, {
        reaction: comment.liked ? 'like' : null,
        count: comment.likeCount,
      }, (current?.liked ?? comment.liked) ? null : 'like');
      return;
    }
    set(state => ({
      comments: state.comments.map(c => {
        if (c.id !== commentId) return c;
        const liked = !c.liked;
        return {
          ...c,
          liked,
          likeCount: Math.max(0, c.likeCount + (liked ? 1 : -1)),
        };
      }),
    }));
  },

  saveContent: item => {
    set(state => {
      if (state.saved.some(s => s.id === item.id)) return state;
      return {
        saved: [
          ...state.saved,
          { ...item, savedAt: new Date().toISOString() },
        ],
      };
    });
  },

  unsaveContent: id => {
    set(state => {
      const removed = state.saved.find(item => item.id === id);
      if (!removed) return state;
      const saved = state.saved.filter(item => item.id !== id);
      if (removed.kind !== 'flash' || saved.some(item => item.kind === 'flash' && item.refId === removed.refId)) return { saved };
      return { saved, posts: state.posts.map(post => post.id === removed.refId ? { ...post, saved: false } : post) };
    });
  },

  isSaved: id => get().saved.some(s => s.id === id),

  toggleSavePost: (postId, fallbackPost) => {
    const saved = get().saved.find(item => item.kind === 'flash' && item.refId === postId);
    if (saved) {
      get().unsaveContent(saved.id);
      return false;
    }
    const post = get().getPost(postId) ?? fallbackPost;
    if (!post) return false;
    const mediaUrl = post.media[0]?.url;
    const imageUrl = typeof mediaUrl === 'number' ? Image.resolveAssetSource(mediaUrl)?.uri : mediaUrl;
    get().saveContent({
      id: `saved-flash-${postId}`,
      kind: 'flash',
      title: post.text?.slice(0, 80) || post.attachment?.title || 'Flash post',
      subtitle: post.author.name,
      imageUrl: imageUrl ?? post.attachment?.imageUrl,
      refId: postId,
    });
    const att = attachmentToSaved(post);
    if (att && !get().saved.some(s => s.id === att.id)) {
      get().saveContent(att);
    }
    set(state => ({
      posts: state.posts.map(p =>
        p.id === postId ? { ...p, saved: true } : p,
      ),
    }));
    return true;
  },

  shareContent: (postId, opts) => {
    const post = get().getPost(postId);
    if (!post) return;
    set(state => ({
      posts: state.posts.map(p =>
        p.id === postId ? { ...p, shareCount: p.shareCount + 1 } : p,
      ),
    }));
    if (opts?.toFlash) {
      get().publishPost({
        text: opts.quote?.trim()
          ? `${opts.quote.trim()}\n\nShared from ${post.author.name}`
          : `Shared a post from ${post.author.name}`,
        visibility: 'public',
        media: post.media.slice(0, 1),
        attachment: post.attachment,
      });
    }
  },

  hidePost: postId => {
    set(state => ({
      hiddenIds: [...state.hiddenIds, postId],
      posts: state.posts.map(p =>
        p.id === postId ? { ...p, hidden: true } : p,
      ),
    }));
  },

  deletePost: postId => {
    const post = get().getPost(postId);
    if (!post?.isOwn) return;
    set(state => ({
      posts: state.posts.filter(p => p.id !== postId),
      comments: state.comments.filter(c => c.postId !== postId),
    }));
  },

  setPostVisibility: (postId, visibility) => {
    set(state => ({
      posts: state.posts.map(p =>
        p.id === postId && p.isOwn ? { ...p, visibility } : p,
      ),
    }));
  },

  toggleComments: postId => {
    set(state => ({
      posts: state.posts.map(p =>
        p.id === postId && p.isOwn
          ? { ...p, commentsEnabled: p.commentsEnabled === false }
          : p,
      ),
    }));
  },

  pinPost: postId => {
    set(state => ({
      posts: state.posts.map(p =>
        p.id === postId && p.isOwn ? { ...p, pinned: !p.pinned } : p,
      ),
    }));
  },

  followAuthor: (authorId, follow) => {
    set(state => ({
      posts: state.posts.map(p =>
        p.author.id === authorId
          ? { ...p, author: { ...p.author, followed: follow } }
          : p,
      ),
    }));
  },

  publishPost: input => {
    const id = `post-${Date.now()}`;
    const post: FlashPost = {
      id,
      author: CURRENT_USER,
      createdAt: new Date().toISOString(),
      timeLabel: 'Just now',
      visibility: input.visibility,
      text: input.text,
      media: input.media ?? [],
      attachment: input.attachment,
      feedTabs: ['forYou', 'following'],
      reactionCounts: {},
      commentCount: 0,
      shareCount: 0,
      isOwn: true,
      commentsEnabled: true,
    };
    set(state => ({ posts: [post, ...state.posts] }));
    return id;
  },
}));

commentLikes.store.subscribe(likes => {
  useEngagementStore.setState(state => ({
    comments: state.comments.map(comment => {
      const like = likes[commentLikeTarget(comment.postId, comment.id).key];
      if (!like || (comment.liked === like.liked && comment.likeCount === like.count &&
        Boolean(comment.likeFailed) === like.failed)) return comment;
      return { ...comment, liked: like.liked, likeCount: like.count, likeFailed: like.failed };
    }),
  }));
});

/** Convenience helpers mirroring EngagementRepository API from the plan. */
export const EngagementRepository = {
  addReaction: (postId: string, reaction: ReactionType) =>
    useEngagementStore.getState().setReaction(postId, reaction),
  removeReaction: (postId: string) =>
    useEngagementStore.getState().setReaction(postId, null),
  createComment: (postId: string, text: string) =>
    useEngagementStore.getState().createComment(postId, text),
  createReply: (postId: string, parentId: string, text: string) =>
    useEngagementStore.getState().createReply(postId, parentId, text),
  deleteComment: (commentId: string) =>
    useEngagementStore.getState().deleteComment(commentId),
  saveContent: (item: Omit<SavedContent, 'savedAt'>) =>
    useEngagementStore.getState().saveContent(item),
  unsaveContent: (id: string) =>
    useEngagementStore.getState().unsaveContent(id),
  shareContent: (postId: string, opts?: { quote?: string; toFlash?: boolean }) =>
    useEngagementStore.getState().shareContent(postId, opts),
  totalReactions,
};
