import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '@/shared/hooks/useTheme';
import { IconButton } from '@/shared/components/IconButton';
import { ActionFeedback } from '@/shared/components/ActionFeedback';
import { PressableScale } from '@/shared/components/PressableScale';
import type { ReactionType } from '@/shared/data/flash/types';
import { REACTION_META } from '@/features/flash/components/ReactionPicker';

const CONTENT_PAD = 12;

function formatCount(n: number) {
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}K`;
  return String(n);
}

type Props = {
  viewerReaction?: ReactionType | null;
  saved?: boolean;
  likeCount: number;
  likeFailed?: boolean;
  likePending?: boolean;
  commentCount: number;
  shareCount: number;
  onLikePress: () => void;
  onLikesPress?: () => void;
  onLikeLongPress: () => void;
  onComment: () => void;
  onShare: () => void;
  onSave: () => void;
};

export function FlashActionRow({
  viewerReaction, saved, likeCount, likeFailed, likePending, commentCount, shareCount,
  onLikePress, onLikesPress, onLikeLongPress, onComment, onShare, onSave,
}: Props) {
  const theme = useTheme();
  const liked = Boolean(viewerReaction);
  const muted = theme.colors.textSecondary;
  const reaction = REACTION_META.find(item => item.id === viewerReaction);
  const reactionLabel = reaction && viewerReaction !== 'like' ? `Remove ${reaction.label} reaction` : liked ? 'Unlike' : 'Like';

  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        <View style={styles.leftGroup}>
          <IconButton
            name={viewerReaction && viewerReaction !== 'like' ? reaction?.icon ?? 'heart' : 'heart'}
            variant="plain"
            active={liked}
            filled={liked}
            busy={likePending}
            animateSelection
            color={liked ? reaction?.color ?? theme.colors.like : muted}
            count={onLikesPress ? undefined : formatCount(likeCount)}
            onPress={onLikePress}
            onLongPress={onLikeLongPress}
            delayLongPress={280}
            accessibilityLabel={onLikesPress ? reactionLabel : `${reactionLabel}, ${formatCount(likeCount)} ${likeCount === 1 ? 'reaction' : 'reactions'}`}
          />
          {onLikesPress ? (
            <PressableScale onPress={onLikesPress} style={styles.count} hitSlop={4}
              accessibilityLabel={`Liked by, ${likeCount} ${likeCount === 1 ? 'like' : 'likes'}`}>
              <Text style={[theme.typography.caption, { color: muted }]}>{formatCount(likeCount)}</Text>
            </PressableScale>
          ) : null}
          <IconButton name="comment" variant="plain" color={muted} count={formatCount(commentCount)}
            onPress={onComment} accessibilityLabel={`Comment, ${formatCount(commentCount)} ${commentCount === 1 ? 'comment' : 'comments'}`} />
          <IconButton name="share" variant="plain" color={muted} count={formatCount(shareCount)}
            onPress={onShare} accessibilityLabel={`Share, ${formatCount(shareCount)} ${shareCount === 1 ? 'share' : 'shares'}`} />
        </View>
        <IconButton name="bookmark" variant="plain" color={saved ? theme.colors.primary : muted}
          active={Boolean(saved)} filled={saved} animateSelection onPress={onSave}
          accessibilityLabel={saved ? 'Remove from saved posts' : 'Save post'} />
      </View>
      <ActionFeedback message={likeFailed ? 'Couldn’t update Like. Try again.' : undefined} />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { paddingHorizontal: CONTENT_PAD, paddingVertical: 4 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  leftGroup: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 1 },
  count: { minHeight: 44, minWidth: 28, alignItems: 'center', justifyContent: 'center' },
});
