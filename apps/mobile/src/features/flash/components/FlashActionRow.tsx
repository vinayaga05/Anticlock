import React from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '@/shared/hooks/useTheme';
import { IconButton } from '@/shared/components/IconButton';
import { ActionFeedback } from '@/shared/components/ActionFeedback';
import { PressableScale } from '@/shared/components/PressableScale';
import type { ReactionType } from '@/shared/data/flash/types';
import { REACTION_META } from '@/features/flash/components/ReactionPicker';
import { formatEngagementCount } from '@/shared/utils/formatEngagementCount';

const CONTENT_PAD = 12;
const ICON_SIZE = 24;
const MAX_COUNT_FONT_SCALE = 2;
const TOUCH_SIZE = Platform.OS === 'android' ? 48 : 44;

type Props = {
  presentation?: 'feed' | 'detail';
  viewerReaction?: ReactionType | null;
  saved?: boolean;
  likeCount: number;
  likeFailed?: boolean;
  likePending?: boolean;
  commentCount: number;
  shareCount: number;
  onLikePress?: () => void;
  onLikesPress?: () => void;
  onLikeLongPress?: () => void;
  onComment?: () => void;
  onShare: () => void;
  onSave?: () => void;
  savePending?: boolean;
  saveLabel?: string;
};

export function FlashActionRow({
  presentation = 'detail',
  viewerReaction,
  saved,
  likeCount,
  likeFailed,
  likePending,
  commentCount,
  shareCount,
  onLikePress,
  onLikesPress,
  onLikeLongPress,
  onComment,
  onShare,
  onSave,
  savePending,
  saveLabel,
}: Props) {
  const theme = useTheme();
  const liked = Boolean(viewerReaction);
  const inFeed = presentation === 'feed';
  const iconColor = inFeed
    ? theme.colors.textPrimary
    : theme.colors.textSecondary;
  const likesLabel = `View likes and views, ${likeCount} ${
    likeCount === 1 ? 'like' : 'likes'
  }`;
  const likesCopy =
    viewerReaction === 'like'
      ? likeCount === 1
        ? 'Liked by you'
        : `Liked by you and ${(likeCount - 1).toLocaleString()} ${
            likeCount === 2 ? 'other' : 'others'
          }`
      : `${likeCount.toLocaleString()} ${likeCount === 1 ? 'like' : 'likes'}`;
  const likesTextStyle = [
    theme.typography.bodySmall,
    { color: theme.colors.textPrimary, fontWeight: '600' as const },
  ];
  const reaction = REACTION_META.find(item => item.id === viewerReaction);
  const reactionLabel =
    reaction && viewerReaction !== 'like'
      ? `Remove ${reaction.label} reaction`
      : liked
      ? 'Unlike'
      : 'Like';

  return (
    <View style={[styles.wrap, inFeed && styles.feedWrap]}>
      <View style={styles.row}>
        {onLikePress ? <View style={styles.likeGroup}>
          <IconButton
            name={
              viewerReaction && viewerReaction !== 'like'
                ? reaction?.icon ?? 'heart'
                : 'heart'
            }
            variant="plain"
            size={ICON_SIZE}
            active={liked}
            filled={liked}
            busy={likePending}
            animateSelection
            color={liked ? reaction?.color ?? theme.colors.like : iconColor}
            count={
              onLikesPress || inFeed
                ? undefined
                : formatEngagementCount(likeCount)
            }
            countStyle={styles.countLabel}
            countMaxFontSizeMultiplier={MAX_COUNT_FONT_SCALE}
            style={onLikesPress ? styles.likeGlyph : styles.inlineAction}
            onPress={onLikePress}
            onLongPress={onLikeLongPress}
            delayLongPress={280}
            accessibilityLabel={
              onLikesPress
                ? reactionLabel
                : `${reactionLabel}, ${likeCount} ${
                    likeCount === 1 ? 'reaction' : 'reactions'
                  }`
            }
          />
          {onLikesPress ? (
            <PressableScale
              onPress={onLikesPress}
              style={styles.likeCountTarget}
              accessibilityRole="button"
              accessibilityLabel={likesLabel}
            >
              <Text
                numberOfLines={1}
                maxFontSizeMultiplier={MAX_COUNT_FONT_SCALE}
                style={[styles.countLabel, { color: iconColor }]}
              >
                {formatEngagementCount(likeCount)}
              </Text>
            </PressableScale>
          ) : null}
        </View> : null}
        {onComment ? <IconButton
          name="comment"
          variant="plain"
          size={ICON_SIZE}
          color={iconColor}
          count={formatEngagementCount(commentCount)}
          countStyle={styles.countLabel}
          countMaxFontSizeMultiplier={MAX_COUNT_FONT_SCALE}
          style={styles.inlineAction}
          onPress={onComment}
          accessibilityLabel={`Comment, ${commentCount} ${
            commentCount === 1 ? 'comment' : 'comments'
          }`}
        /> : null}
        <IconButton
          name={inFeed ? 'send' : 'share'}
          glass={!inFeed}
          variant="plain"
          size={ICON_SIZE}
          color={iconColor}
          count={inFeed ? undefined : formatEngagementCount(shareCount)}
          countStyle={styles.countLabel}
          countMaxFontSizeMultiplier={MAX_COUNT_FONT_SCALE}
          style={styles.inlineAction}
          onPress={onShare}
          accessibilityLabel={`Share, ${shareCount} ${
            shareCount === 1 ? 'share' : 'shares'
          }`}
        />
        {onSave ? <View style={styles.saveAction}>
          <IconButton
            name="bookmark"
            variant="plain"
            size={ICON_SIZE}
            color={saved ? theme.colors.primary : iconColor}
            active={Boolean(saved)}
            filled={saved}
            animateSelection
            loading={savePending}
            onPress={onSave}
            accessibilityLabel={saveLabel ?? (saved ? 'Remove from saved posts' : 'Save post')}
          />
        </View> : null}
      </View>
      {inFeed && onLikePress && !onLikesPress && likeCount > 0 ? (
        <Text style={[likesTextStyle, styles.feedLikesCopy]}>{likesCopy}</Text>
      ) : null}
      <ActionFeedback
        message={likeFailed ? 'Couldn’t update Like. Try again.' : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: CONTENT_PAD, paddingVertical: 4 },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 4,
  },
  likeGroup: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  likeGlyph: { justifyContent: 'flex-end', paddingEnd: 3 },
  inlineAction: { gap: 6, paddingHorizontal: 4 },
  saveAction: { marginStart: 'auto' },
  feedWrap: { paddingVertical: 0 },
  feedLikesCopy: { paddingBottom: 6 },
  likeCountTarget: {
    minHeight: TOUCH_SIZE,
    minWidth: TOUCH_SIZE,
    alignItems: 'flex-start',
    justifyContent: 'center',
    paddingStart: 2,
    paddingEnd: 4,
  },
  countLabel: {
    minWidth: 0,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    includeFontPadding: false,
  },
});
