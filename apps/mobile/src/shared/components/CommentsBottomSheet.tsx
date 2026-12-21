import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Keyboard,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  FlatList,
  Gesture,
  GestureDetector,
} from 'react-native-gesture-handler';
import Animated, {
  ReduceMotion,
  runOnJS,
  useAnimatedKeyboard,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/shared/hooks/useTheme';
import { track } from '@/shared/analytics';
import { AppIcon } from '@/shared/components/AppIcon';
import { palette } from '@/shared/theme/colors';
import { PressableScale } from '@/shared/components/PressableScale';
import { glassTokens } from '@/shared/theme/glassTokens';
import { FlashComment } from '@/shared/data/flash/types';
import { useEngagementStore } from '@/shared/services/engagementRepository';
import type { ContentViewerProfile } from '@/shared/api/contentEngagement';
import {
  COMMENTS_SHEET_TOP_GAP,
  getClipDetailsSheetTop,
  getSheetBottomInset,
  type CommentAnalytics,
  type CommentsPostDetails,
  type CommentsSourceType,
} from '@/shared/store/commentsSheetStore';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';

const DEFAULT_VISIBLE = 0.72;
const QUICK_REACTIONS = ['❤️', '🙌', '🔥', '👏', '😢', '😍', '😮', '😂'];

const SPRING = { ...glassTokens.motion.sheetSpring, reduceMotion: ReduceMotion.System };
const DISMISS = { duration: glassTokens.motion.sheetExitMs, reduceMotion: ReduceMotion.System };

function formatCount(n: number) {
  return n.toLocaleString();
}

function relativeTime(iso: string) {
  const mins = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 60) return `${mins}m`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

type Snap = 'default' | 'expanded';

export type CommentsBottomSheetProps = {
  sourceType: CommentsSourceType;
  analytics?: CommentAnalytics;
  contentId: string;
  commentCount: number;
  visible: boolean;
  closing?: boolean;
  commentsEnabled?: boolean;
  serverBacked?: boolean;
  viewerProfile?: ContentViewerProfile;
  postDetails?: CommentsPostDetails;
  clipPreviewProgress?: SharedValue<number>;
  onCloseComplete: () => void;
  onPlaybackActiveChange?: (shouldPlay: boolean) => void;
};

/**
 * Comments and optional post details shared by Clips and Flash.
 * The owning screen supplies the stacking context above feed content.
 */
export function CommentsBottomSheet({
  sourceType: _sourceType,
  analytics,
  contentId,
  commentCount,
  visible,
  closing = false,
  commentsEnabled = true,
  serverBacked,
  viewerProfile,
  postDetails,
  clipPreviewProgress,
  onCloseComplete,
  onPlaybackActiveChange,
}: CommentsBottomSheetProps) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { height: screenHeight } = useWindowDimensions();
  const keyboard = useAnimatedKeyboard();
  const bottomInset = getSheetBottomInset(insets.bottom);

  const comments = useEngagementStore(s => s.comments);
  const createComment = useEngagementStore(s => s.createComment);
  const createReply = useEngagementStore(s => s.createReply);
  const toggleCommentLike = useEngagementStore(s => s.toggleCommentLike);
  const { active, identities } = useActiveProfile();
  const activePublisher = useMemo(() => {
    const identity = viewerProfile
      ? identities.find(item => item.id === viewerProfile.id && identityProfileType(item) === viewerProfile.type)
      : active;
    if (identity) {
      return {
        id: identity.id,
        type: identityProfileType(identity),
        name: identity.name,
        avatarUrl: identity.avatarUrl,
      };
    }
    return viewerProfile ? { ...viewerProfile, name: 'You', avatarUrl: null } : undefined;
  }, [active, identities, viewerProfile]);

  const hasClipPreview = Boolean(clipPreviewProgress);
  const expandedY = insets.top + COMMENTS_SHEET_TOP_GAP;
  const closedY = screenHeight;
  const defaultY = hasClipPreview
    ? getClipDetailsSheetTop(screenHeight, insets.top, Boolean(postDetails))
    : expandedY + (1 - DEFAULT_VISIBLE) * (closedY - expandedY);
  const defaultScrim = hasClipPreview ? 0 : 0.45;
  const expandedScrim = hasClipPreview ? 0 : 0.55;

  const translateY = useSharedValue(closedY);
  const backdrop = useSharedValue(0);
  const scrollOffset = useSharedValue(0);
  const dragStartY = useSharedValue(defaultY);
  const snapAtDragStart = useSharedValue(0);
  const lastTranslationY = useSharedValue(0);
  useAnimatedReaction(
    () => Math.max(0, Math.min(1, (closedY - translateY.value) / Math.max(1, closedY - defaultY))),
    progress => {
      if (clipPreviewProgress) clipPreviewProgress.value = progress;
    },
    [closedY, defaultY, clipPreviewProgress],
  );
  useEffect(() => () => {
    if (clipPreviewProgress) clipPreviewProgress.value = 0;
  }, [clipPreviewProgress]);

  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<FlashComment | null>(null);
  const [expandedReplies, setExpandedReplies] = useState<Record<string, boolean>>({});
  const [sheetMounted, setSheetMounted] = useState(false);
  const [snap, setSnap] = useState<Snap>('default');
  const dismissing = useRef(false);
  const commentInput = useRef<TextInput>(null);

  const nativeGesture = useMemo(() => Gesture.Native(), []);

  const displayComments = useMemo(() => comments.map(comment => {
    const identity = identities.find(profile => profile.id === comment.author.id &&
      identityProfileType(profile) === (comment.author.profileType ?? (comment.author.isProvider ? 'business' : 'personal')));
    return identity ? { ...comment, author: { ...comment.author, name: identity.name, avatarUrl: identity.avatarUrl ?? '' } } : comment;
  }), [comments, identities]);

  const roots = useMemo(
    () =>
      displayComments
        .filter(c => c.postId === contentId && !c.parentId)
        .sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
        ),
    [displayComments, contentId],
  );

  const repliesFor = (parentId: string) =>
    displayComments.filter(c => c.parentId === parentId);

  const liveCount = Math.max(
    commentCount,
    comments.filter(c => c.postId === contentId).length,
  );

  const notifyPlayback = useCallback(
    (play: boolean) => {
      onPlaybackActiveChange?.(play);
    },
    [onPlaybackActiveChange],
  );

  const finishClose = useCallback(() => {
    if (clipPreviewProgress) clipPreviewProgress.value = 0;
    setSheetMounted(false);
    setSnap('default');
    setText('');
    setReplyTo(null);
    notifyPlayback(true);
    onCloseComplete();
  }, [clipPreviewProgress, notifyPlayback, onCloseComplete]);

  const snapToDefault = useCallback(() => {
    setSnap('default');
    notifyPlayback(true);
    translateY.value = withSpring(defaultY, SPRING);
    backdrop.value = withSpring(defaultScrim, SPRING);
  }, [backdrop, defaultScrim, defaultY, notifyPlayback, translateY]);

  const snapToExpanded = useCallback(() => {
    setSnap('expanded');
    notifyPlayback(false);
    translateY.value = withSpring(expandedY, SPRING);
    backdrop.value = withSpring(expandedScrim, SPRING);
  }, [backdrop, expandedScrim, expandedY, notifyPlayback, translateY]);

  const dismissSheet = useCallback(() => {
    if (dismissing.current) return;
    dismissing.current = true;
    Keyboard.dismiss();
    translateY.value = withTiming(closedY, DISMISS, finished => {
      if (finished) {
        runOnJS(finishClose)();
      }
    });
    backdrop.value = withTiming(0, DISMISS);
  }, [backdrop, closedY, finishClose, translateY]);

  const settleAfterDrag = useCallback(
    (y: number, dy: number, velocityY: number, fromExpanded: boolean) => {
      const visibleAtStart = closedY - (fromExpanded ? expandedY : defaultY);
      const dismissDistance = visibleAtStart * 0.28;

      if (velocityY < -700) {
        snapToExpanded();
        return;
      }

      if (velocityY > 1200) {
        if (fromExpanded) snapToDefault();
        else dismissSheet();
        return;
      }

      if (!fromExpanded && dy > dismissDistance) {
        dismissSheet();
        return;
      }

      if (fromExpanded && dy > (defaultY - expandedY) * 0.35) {
        if (dy > (defaultY - expandedY) + dismissDistance * 0.5) {
          dismissSheet();
        } else {
          snapToDefault();
        }
        return;
      }

      const mid = (expandedY + defaultY) / 2;
      const dismissGate = defaultY + (closedY - defaultY) * 0.25;
      if (y >= dismissGate) dismissSheet();
      else if (y < mid) snapToExpanded();
      else snapToDefault();
    },
    [closedY, defaultY, dismissSheet, expandedY, snapToDefault, snapToExpanded],
  );

  useEffect(() => {
    if (visible && !closing) {
      dismissing.current = false;
      setSheetMounted(true);
      setSnap('default');
      translateY.value = closedY;
      backdrop.value = 0;
      const id = requestAnimationFrame(() => {
        translateY.value = withSpring(defaultY, SPRING);
        backdrop.value = withSpring(defaultScrim, SPRING);
        notifyPlayback(true);
      });
      return () => cancelAnimationFrame(id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, contentId, closing, defaultY]);

  useEffect(() => {
    if (closing) dismissSheet();
  }, [closing, dismissSheet]);

  useEffect(() => {
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvt, () => {
      notifyPlayback(false);
      if (translateY.value > expandedY + 40) {
        translateY.value = withSpring(expandedY, SPRING);
        backdrop.value = withSpring(expandedScrim, SPRING);
        setSnap('expanded');
      }
    });
    const hide = Keyboard.addListener(hideEvt, () => {
      if (snap === 'default') notifyPlayback(true);
    });
    return () => {
      show.remove();
      hide.remove();
    };
  }, [backdrop, expandedScrim, expandedY, notifyPlayback, snap, translateY]);

  const dismissKeyboard = () => {
    Keyboard.dismiss();
  };

  const endDrag = (y: number, dy: number, velocityY: number, fromExpanded: boolean) => {
    settleAfterDrag(y, dy, velocityY, fromExpanded);
  };

  const listPan = Gesture.Pan()
    .onBegin(() => {
      dragStartY.value = translateY.value;
      snapAtDragStart.value = translateY.value < (expandedY + defaultY) / 2 ? 1 : 0;
      lastTranslationY.value = 0;
      runOnJS(dismissKeyboard)();
    })
    .onUpdate(e => {
      const changeY = e.translationY - lastTranslationY.value;
      lastTranslationY.value = e.translationY;
      const scrollingList = scrollOffset.value > 1;
      const pullingDown = changeY > 0;
      const pullingUp = changeY < 0;

      if (scrollingList && pullingDown) {
        dragStartY.value = translateY.value - e.translationY;
        return;
      }

      if (pullingUp && translateY.value <= expandedY + 0.5) {
        dragStartY.value = translateY.value - e.translationY;
        return;
      }

      const next = Math.min(closedY, Math.max(expandedY, dragStartY.value + e.translationY));
      translateY.value = next;
      const progress = 1 - (next - expandedY) / (closedY - expandedY);
      backdrop.value = Math.max(0, Math.min(expandedScrim, progress * expandedScrim));
    })
    .onEnd(e => {
      runOnJS(endDrag)(
        translateY.value,
        translateY.value - dragStartY.value,
        e.velocityY,
        snapAtDragStart.value === 1,
      );
    })
    .simultaneousWithExternalGesture(nativeGesture);

  const headerPan = Gesture.Pan()
    .onBegin(() => {
      dragStartY.value = translateY.value;
      snapAtDragStart.value = translateY.value < (expandedY + defaultY) / 2 ? 1 : 0;
      runOnJS(dismissKeyboard)();
    })
    .onUpdate(e => {
      const next = Math.min(closedY, Math.max(expandedY, dragStartY.value + e.translationY));
      translateY.value = next;
      const progress = 1 - (next - expandedY) / (closedY - expandedY);
      backdrop.value = Math.max(0, Math.min(expandedScrim, progress * expandedScrim));
    })
    .onEnd(e => {
      runOnJS(endDrag)(
        translateY.value,
        translateY.value - dragStartY.value,
        e.velocityY,
        snapAtDragStart.value === 1,
      );
    });

  // The old translated full-height sheet left its composer below the visible
  // viewport at the default snap. Keep the bottom edge fixed to the screen by
  // resizing from the animated top edge instead, so the list flexes above the
  // composer and the input remains reachable at every snap point.
  const sheetStyle = useAnimatedStyle(() => ({
    height: Math.max(0, closedY - translateY.value),
    top: translateY.value,
  }));

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: backdrop.value,
  }));

  const keyboardPadStyle = useAnimatedStyle(() => ({
    paddingBottom: keyboard.height.value > 0 ? keyboard.height.value + 6 : bottomInset,
  }));

  const submit = async () => {
    if (!commentsEnabled) return;
    const trimmed = text.trim();
    if (!trimmed) return;
    if (replyTo) {
      createReply(contentId, replyTo.id, trimmed, activePublisher);
      setExpandedReplies(prev => ({ ...prev, [replyTo.id]: true }));
      setReplyTo(null);
      setText('');
    } else {
      setText('');
      const saved = await createComment(
        contentId,
        trimmed,
        activePublisher,
        serverBacked ?? (_sourceType === 'clip'),
      );
      if (!saved) {
        Alert.alert(
          'Comment not posted',
          'Check your connection and try again.',
        );
      } else if (analytics) {
        track('content_engagement', { ...analytics, action: 'comment' });
      }
    }
  };

  if (!sheetMounted) return null;

  return (
    <View style={styles.root} pointerEvents="box-none">
      <GestureDetector
        gesture={Gesture.Tap().onEnd(() => {
          runOnJS(dismissSheet)();
        })}>
        <View style={styles.backdrop} collapsable={false}>
          <Animated.View style={[styles.scrim, backdropStyle]} pointerEvents="none" />
        </View>
      </GestureDetector>

      <Animated.View style={[styles.sheet, { backgroundColor: theme.mode === 'dark' ? '#121212' : '#FFFFFF' }, sheetStyle]}>
        <GestureDetector gesture={headerPan}>
          <View>
            <View style={styles.handleWrap}>
              <View style={[styles.handle, { backgroundColor: theme.colors.border }]} />
            </View>
            <View style={styles.header}>
              <View style={{ flex: 1 }}>
                <Text accessibilityRole="header" style={[theme.typography.title, { color: theme.colors.textPrimary }]}>
                  {postDetails ? 'Post details' : 'Comments'}
                </Text>
                {!postDetails ? (
                  <Text
                    style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                    {formatCount(liveCount)} comments
                  </Text>
                ) : null}
              </View>
              <PressableScale onPress={dismissSheet} accessibilityLabel="Close">
                <View
                  style={[
                    styles.closeBtn,
                    {
                      backgroundColor: theme.colors.surfaceMuted,
                      borderRadius: theme.radius.pill,
                    },
                  ]}>
                  <AppIcon name="close" size={18} color={theme.colors.textPrimary} />
                </View>
              </PressableScale>
            </View>
            <View style={[styles.divider, { backgroundColor: theme.colors.borderSoft }]} />
          </View>
        </GestureDetector>

        {!commentsEnabled && !postDetails ? (
          <View style={styles.disabledWrap}>
            <Text
              style={[
                theme.typography.body,
                { color: theme.colors.textSecondary, textAlign: 'center' },
              ]}>
              Comments are turned off for this post.
            </Text>
          </View>
        ) : (
          <GestureDetector gesture={listPan}>
            <Animated.View style={styles.listWrap}>
              <GestureDetector gesture={nativeGesture}>
                <FlatList
                  data={commentsEnabled ? roots : []}
                  keyExtractor={item => item.id}
                  style={styles.list}
                  contentContainerStyle={[
                    styles.listContent,
                    !commentsEnabled && { paddingBottom: bottomInset },
                  ]}
                  keyboardShouldPersistTaps="handled"
                  keyboardDismissMode="on-drag"
                  onScroll={e => {
                    scrollOffset.value = e.nativeEvent.contentOffset.y;
                  }}
                  scrollEventThrottle={16}
                  bounces
                  ListHeaderComponent={postDetails ? (
                    <PostDetailsHeader
                      details={postDetails}
                      commentCount={commentsEnabled ? liveCount : undefined}
                    />
                  ) : undefined}
                  ListEmptyComponent={
                    <Text
                      style={[
                        theme.typography.bodySmall,
                        {
                          color: theme.colors.textTertiary,
                          textAlign: 'center',
                          paddingVertical: 28,
                        },
                      ]}>
                      {commentsEnabled
                        ? 'No comments yet. Start the conversation.'
                        : 'Comments are turned off for this post.'}
                    </Text>
                  }
                  renderItem={({ item }) => {
                    const replies = repliesFor(item.id);
                    const open = !!expandedReplies[item.id];
                    return (
                      <View style={styles.thread}>
                        <CommentRow
                          comment={item}
                          onReply={() => setReplyTo(item)}
                          onLike={() => toggleCommentLike(item.id, activePublisher)}
                        />
                        {replies.length > 0 && !open ? (
                          <PressableScale
                            onPress={() =>
                              setExpandedReplies(prev => ({ ...prev, [item.id]: true }))
                            }
                            style={styles.viewReplies}>
                            <Text
                              style={[
                                theme.typography.caption,
                                {
                                  color: theme.colors.textSecondary,
                                  fontWeight: '600',
                                },
                              ]}>
                              View {replies.length}{' '}
                              {replies.length === 1 ? 'reply' : 'replies'}
                            </Text>
                          </PressableScale>
                        ) : null}
                        {open
                          ? replies.map(r => (
                              <View key={r.id} style={styles.replyIndent}>
                                <CommentRow
                                  comment={r}
                                  onReply={() => setReplyTo(item)}
                                  onLike={() => toggleCommentLike(r.id, activePublisher)}
                                />
                              </View>
                            ))
                          : null}
                      </View>
                    );
                  }}
                />
              </GestureDetector>
            </Animated.View>
          </GestureDetector>
        )}

        {commentsEnabled ? (
          <Animated.View
            style={[
              styles.composer,
              { borderTopColor: theme.colors.borderSoft },
              keyboardPadStyle,
            ]}>
            <View style={styles.quickReactions}>
              {QUICK_REACTIONS.map(emoji => (
                <PressableScale key={emoji} accessibilityLabel={`Add ${emoji} to comment`} style={styles.quickReaction}
                  onPress={() => { setText(value => value + emoji); commentInput.current?.focus(); }}>
                  <Text style={styles.quickReactionText}>{emoji}</Text>
                </PressableScale>
              ))}
            </View>
            {replyTo ? (
              <View style={styles.replyBanner}>
                <Text
                  style={[
                    theme.typography.caption,
                    { color: theme.colors.textSecondary, flex: 1 },
                  ]}
                  numberOfLines={1}>
                  Replying to @{replyTo.author.name}
                </Text>
                <PressableScale onPress={() => setReplyTo(null)}>
                  <Text style={[theme.typography.caption, { color: theme.colors.primary }]}>
                    Cancel
                  </Text>
                </PressableScale>
              </View>
            ) : null}
            <View style={styles.composerRow}>
              <ProfileAvatar
                testID="comment-composer-avatar"
                name={activePublisher?.name ?? 'You'}
                uri={activePublisher?.avatarUrl}
                business={activePublisher?.type === 'business'}
                circular
                plain
                size={44}
              />
              <View style={[styles.inputBox, { borderColor: theme.colors.border }]}>
                <TextInput
                  ref={commentInput}
                  value={text}
                  onChangeText={setText}
                  placeholder="Add a comment…"
                  placeholderTextColor={theme.colors.textTertiary}
                  style={[
                    styles.input,
                    {
                      color: theme.colors.textPrimary,
                    },
                  ]}
                  accessibilityLabel="Add a comment"
                  multiline
                  textAlignVertical="center"
                  scrollEnabled
                />
                {text.trim() ? <PressableScale onPress={submit} accessibilityLabel="Send comment" style={styles.sendButton}>
                  <AppIcon name="arrow-up" size={19} strokeWidth={2.5} color="#FFFFFF" />
                </PressableScale> : null}
              </View>
            </View>
          </Animated.View>
        ) : null}
      </Animated.View>
    </View>
  );
}

function PostDetailsHeader({
  details,
  commentCount,
}: {
  details: CommentsPostDetails;
  commentCount?: number;
}) {
  const theme = useTheme();
  const captionTags = new Set(
    details.caption.toLowerCase().match(/#[\p{L}\p{N}_]+/gu) ?? [],
  );
  const extraTags = [
    ...new Set(
      details.hashtags?.map(tag => tag.trim().replace(/^#+/, '')).filter(Boolean) ?? [],
    ),
  ].map(tag => `#${tag}`).filter(tag => !captionTags.has(tag.toLowerCase()));
  const meta = [details.locationName, details.timeLabel].filter(Boolean).join(' · ');

  return (
    <View style={styles.details}>
      <View style={styles.detailsAuthor}>
        <ProfileAvatar
          name={details.authorName}
          uri={details.authorAvatarUrl}
          size={40}
          plain
        />
        <View style={styles.detailsIdentity}>
          <Text style={[theme.typography.body, styles.detailsName, { color: theme.colors.textPrimary }]}>
            {details.authorName}
          </Text>
          {meta ? (
            <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
              {meta}
            </Text>
          ) : null}
        </View>
      </View>
      {details.caption ? (
        <Text style={[theme.typography.body, { color: theme.colors.textPrimary }]} selectable>
          {details.caption}
        </Text>
      ) : null}
      {extraTags.length > 0 ? (
        <Text style={[theme.typography.bodySmall, { color: theme.colors.primary }]}>
          {extraTags.join(' ')}
        </Text>
      ) : null}
      {commentCount === undefined ? null : (
        <View style={[styles.detailsComments, { borderTopColor: theme.colors.borderSoft }]}>
          <Text accessibilityRole="header" style={[theme.typography.body, styles.detailsName, { color: theme.colors.textPrimary }]}>
            Comments
          </Text>
          <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            {formatCount(commentCount)}
          </Text>
        </View>
      )}
    </View>
  );
}

function CommentRow({
  comment,
  onReply,
  onLike,
}: {
  comment: FlashComment;
  onReply: () => void;
  onLike: () => void;
}) {
  const theme = useTheme();
  return (
    <View style={styles.commentRow}>
      <ProfileAvatar name={comment.author.name} uri={comment.author.avatarUrl} size={32} plain circular />
      <View style={{ flex: 1, gap: 4 }}>
        <Text
          style={[
            theme.typography.caption,
            { color: theme.colors.textPrimary, fontWeight: '700' },
          ]}>
          {comment.author.name}
        </Text>
        <Text style={[theme.typography.bodySmall, { color: theme.colors.textPrimary }]}>
          {comment.text}
        </Text>
        <View style={styles.metaRow}>
          <Text style={[theme.typography.caption, { color: theme.colors.textTertiary }]}>
            {relativeTime(comment.createdAt)}
          </Text>
          <PressableScale onPress={onReply}>
            <Text
              style={[
                theme.typography.caption,
                { color: theme.colors.textSecondary, fontWeight: '600' },
              ]}>
              Reply
            </Text>
          </PressableScale>
          {comment.likeCount > 0 ? (
            <Text style={[theme.typography.caption, { color: theme.colors.textTertiary }]}>
              {comment.likeCount} {comment.likeCount === 1 ? 'like' : 'likes'}
            </Text>
          ) : null}
          <PressableScale
            onPress={onLike}
            hitSlop={8}
            accessibilityLabel={comment.liked ? 'Unlike comment' : 'Like comment'}
            accessibilityState={{ selected: comment.liked }}
            style={styles.heartHit}>
            <AppIcon
              name="heart"
              size={16}
              color={comment.liked ? palette.error : theme.colors.textTertiary}
              fill={comment.liked ? palette.error : 'none'}
              strokeWidth={comment.liked ? 2.2 : 1.7}
            />
          </PressableScale>
        </View>
        {comment.likeFailed ? (
          <Text accessibilityLiveRegion="polite" style={[theme.typography.caption, { color: palette.error }]}>
            Couldn’t update like. Tap the heart to retry.
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    ...StyleSheet.absoluteFill,
    zIndex: 50,
  },
  backdrop: {
    ...StyleSheet.absoluteFill,
    zIndex: 40,
  },
  scrim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: '#000',
  },
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    borderTopLeftRadius: glassTokens.radius.sheet,
    borderTopRightRadius: glassTokens.radius.sheet,
    overflow: 'hidden',
    zIndex: 50,
    elevation: 50,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.28,
    shadowRadius: 16,
  },
  handleWrap: {
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 6,
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 10,
    gap: 12,
  },
  closeBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  divider: {
    height: StyleSheet.hairlineWidth,
  },
  listWrap: {
    flex: 1,
  },
  list: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 16,
  },
  details: {
    gap: 12,
  },
  detailsAuthor: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  detailsIdentity: {
    flex: 1,
    gap: 2,
  },
  detailsName: {
    fontWeight: '700',
  },
  detailsComments: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  disabledWrap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  thread: {
    gap: 8,
  },
  commentRow: {
    flexDirection: 'row',
    gap: 10,
  },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 12,
    marginTop: 2,
  },
  heartHit: {
    marginLeft: 'auto',
    width: 36,
    minHeight: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewReplies: {
    marginLeft: 46,
    paddingVertical: 2,
  },
  replyIndent: {
    marginLeft: 36,
  },
  composer: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingHorizontal: 16,
    paddingTop: 0,
    gap: 6,
  },
  replyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 4,
  },
  quickReactions: { flexDirection: 'row', justifyContent: 'space-between', height: 44 },
  quickReaction: { flex: 1, alignItems: 'center', justifyContent: 'center', minHeight: 44 },
  quickReactionText: { fontSize: 24 },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  inputBox: {
    flex: 1,
    minHeight: 46,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 24,
    flexDirection: 'row',
    alignItems: 'center',
    paddingRight: 6,
  },
  sendButton: {
    width: 50,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#4A5DF9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  input: {
    flex: 1,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 12,
    maxHeight: 120,
    fontSize: 15,
    lineHeight: 20,
  },
});
