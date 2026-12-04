import { create } from 'zustand';
import type { SharedValue } from 'react-native-reanimated';

export type CommentsSourceType = 'clip' | 'flashPost';

export type CommentsPostDetails = {
  authorName: string;
  authorAvatarUrl?: string | null;
  caption: string;
  timeLabel?: string;
  hashtags?: readonly string[];
  locationName?: string;
};

type OpenPayload = {
  sourceType: CommentsSourceType;
  contentId: string;
  commentCount: number;
  commentsEnabled?: boolean;
  serverBacked?: boolean;
  hostKey?: string;
  postDetails?: CommentsPostDetails;
  clipPreviewProgress?: SharedValue<number>;
};

type CommentsSheetState = {
  open: boolean;
  closing: boolean;
  sourceType: CommentsSourceType | null;
  contentId: string | null;
  commentCount: number;
  commentsEnabled: boolean;
  serverBacked?: boolean;
  hostKey?: string;
  postDetails?: CommentsPostDetails;
  clipPreviewProgress?: SharedValue<number>;
  /** Clips: whether the reel should keep playing under the sheet. */
  playbackActive: boolean;
  pendingAfterClose: (() => void) | null;

  openComments: (payload: OpenPayload) => void;
  requestClose: (after?: () => void) => void;
  completeClose: () => void;
  setPlaybackActive: (active: boolean) => void;
  setCommentCount: (count: number) => void;
};

export const useCommentsSheetStore = create<CommentsSheetState>((set, get) => ({
  open: false,
  closing: false,
  sourceType: null,
  contentId: null,
  commentCount: 0,
  commentsEnabled: true,
  playbackActive: true,
  pendingAfterClose: null,

  openComments: payload =>
    set({
      open: true,
      closing: false,
      sourceType: payload.sourceType,
      contentId: payload.contentId,
      commentCount: payload.commentCount,
      commentsEnabled: payload.commentsEnabled !== false,
      serverBacked: payload.serverBacked,
      hostKey: payload.hostKey,
      postDetails: payload.postDetails,
      clipPreviewProgress: payload.clipPreviewProgress,
      playbackActive: true,
      pendingAfterClose: null,
    }),

  requestClose: after => {
    const { open, closing } = get();
    if (!open && !closing) {
      after?.();
      return;
    }
    set({
      closing: true,
      pendingAfterClose: after ?? null,
    });
  },

  completeClose: () => {
    const after = get().pendingAfterClose;
    set({
      open: false,
      closing: false,
      sourceType: null,
      contentId: null,
      commentCount: 0,
      commentsEnabled: true,
      serverBacked: undefined,
      hostKey: undefined,
      postDetails: undefined,
      clipPreviewProgress: undefined,
      playbackActive: true,
      pendingAfterClose: null,
    });
    after?.();
  },

  setPlaybackActive: active => set({ playbackActive: active }),
  setCommentCount: count => set({ commentCount: count }),
}));

export const COMMENTS_SHEET_TOP_GAP = 10;

export function getClipDetailsSheetTop(screenHeight: number, topInset: number) {
  const expandedTop = topInset + COMMENTS_SHEET_TOP_GAP;
  return expandedTop + Math.max(0, screenHeight - expandedTop) * 0.42;
}

/** Floating pill bar height (excludes safe-area padding). */
export const TAB_BAR_PILL_HEIGHT = 66;

/** Safe-area padding under the composer when the sheet covers the tab bar. */
export function getSheetBottomInset(bottomInset: number) {
  return Math.max(bottomInset, 12);
}

/** @deprecated Sheet now stacks above the tab bar; use getSheetBottomInset. */
export function getTabBarClearance(bottomInset: number) {
  return getSheetBottomInset(bottomInset);
}
