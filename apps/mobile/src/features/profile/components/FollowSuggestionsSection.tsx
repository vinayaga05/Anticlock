import type { FollowSuggestionsSurface } from '@anticlock/contracts';
import { useNavigation, type NavigationProp } from '@react-navigation/native';
import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import type { FollowSuggestionItem } from '@/shared/api/followSuggestionCache';
import {
  useFollowSuggestionActions,
  useFollowSuggestions,
  useFollowSuggestionViewer,
} from '@/shared/api/followSuggestions';
import type { ProfileRef } from '@/shared/api/profileFollows';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { GlassActionDialog } from '@/shared/components/GlassActionDialog';
import { useTheme } from '@/shared/hooks/useTheme';
import { profileDestination } from '@/shared/navigation/businessNavigation';
import { MainTabHorizontalScrollView } from '@/shared/navigation/MainTabGestures';
import type { RootStackParamList } from '@/shared/navigation/types';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { palette } from '@/shared/theme/colors';

export const followSuggestionsTitle = (surface: FollowSuggestionsSurface) =>
  surface === 'similar' ? 'Similar accounts' : 'Suggested for you';

export const followSuggestionsScreenTitle = (surface: FollowSuggestionsSurface) =>
  surface === 'similar' ? followSuggestionsTitle(surface) : 'Discover people';

export function openSuggestionProfile(navigation: Pick<NavigationProp<RootStackParamList>, 'navigate'>, profile: ProfileRef) {
  const target = profileDestination(profile);
  if (target.screen === 'BusinessProfile') navigation.navigate(target.screen, target.params);
  else navigation.navigate(target.screen, target.params);
}

type SectionProps = {
  surface: FollowSuggestionsSurface;
  anchor?: ProfileRef;
  enabled?: boolean;
  horizontalInset?: number;
  onOpenProfile?: () => void;
  onHideSection?: () => void;
};

export function FollowSuggestionsSection({
  surface, anchor, enabled = true, horizontalInset = 0, onOpenProfile, onHideSection,
}: SectionProps) {
  const theme = useTheme();
  const actionColor = theme.mode === 'dark' ? theme.colors.textPrimary : theme.colors.primary;
  const navigation = useNavigation<NavigationProp<RootStackParamList>>();
  const viewer = useFollowSuggestionViewer();
  const list = useFollowSuggestions(viewer, surface, surface === 'similar' ? 4 : 8, anchor, enabled);
  const actions = useFollowSuggestionActions(viewer);
  const [optionsOpen, setOptionsOpen] = React.useState(false);
  const items = actions.visibleItems(list.data?.pages);
  if (!enabled || (surface !== 'search' && (!viewer || (items.length === 0 && !actions.notice)))) return null;

  return (
    <View style={styles.section}>
      <View style={[styles.sectionHeader, { paddingHorizontal: horizontalInset }]}>
        <Text accessibilityRole="header" style={[theme.typography.section, styles.title, { color: theme.colors.textPrimary }]}>
          {followSuggestionsTitle(surface)}
        </Text>
        {items.length > 0 ? (
          <PressableScale accessibilityLabel="See more suggested profiles" style={styles.actionTouch} onPress={() => {
            onOpenProfile?.();
            navigation.navigate('FollowSuggestions', { surface, anchor });
          }}>
            <Text style={[theme.typography.bodySmall, styles.actionText, { color: actionColor }]}>See More</Text>
          </PressableScale>
        ) : null}
        {onHideSection ? (
          <PressableScale accessibilityLabel="Suggestion options" style={styles.optionsTouch} onPress={() => setOptionsOpen(true)}>
            <AppIcon name="more" size={20} color={theme.colors.textPrimary} />
          </PressableScale>
        ) : null}
      </View>
      <FollowSuggestionFeedback actions={actions} horizontalInset={horizontalInset} />
      {surface === 'search' && items.length === 0 && !actions.notice ? (
        <View style={{ paddingHorizontal: horizontalInset }}>
          {list.isLoading ? (
            <ActivityIndicator accessibilityLabel="Loading suggestions" color={theme.colors.primary} />
          ) : list.isError ? (
            <PressableScale accessibilityRole="button" onPress={() => void list.refetch()} style={styles.actionTouch}>
              <Text style={{ color: actionColor }}>Couldn’t load suggestions. Retry</Text>
            </PressableScale>
          ) : (
            <Text style={{ color: theme.colors.textSecondary }}>No suggestions right now.</Text>
          )}
        </View>
      ) : null}
      {optionsOpen && onHideSection ? (
        <GlassActionDialog content={{ title: 'Suggested for you', buttons: [
          { text: 'Hide suggestions in feed', onPress: onHideSection },
          { text: 'Cancel', style: 'cancel' },
        ] }} onClose={() => setOptionsOpen(false)} />
      ) : null}
      {items.length > 0 ? (
        <MainTabHorizontalScrollView nestedScrollEnabled showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.carousel, { paddingHorizontal: horizontalInset }]}
        >
          {items.map(item => (
            <FollowSuggestionCard key={`${item.profile.type}:${item.profile.id}`} item={item} actions={actions} onOpen={() => {
              onOpenProfile?.();
              openSuggestionProfile(navigation, item.profile);
            }} />
          ))}
        </MainTabHorizontalScrollView>
      ) : null}
    </View>
  );
}

type Actions = ReturnType<typeof useFollowSuggestionActions>;

export function FollowSuggestionFeedback({ actions, horizontalInset = 0 }: { actions: Actions; horizontalInset?: number }) {
  const theme = useTheme();
  const actionColor = theme.mode === 'dark' ? theme.colors.textPrimary : theme.colors.primary;
  const { notice } = actions;
  if (!notice) return null;
  const label = notice.kind === 'hide-failed' ? 'Couldn’t hide suggestion. Try again.'
    : notice.kind === 'undo-failed' ? 'Couldn’t restore suggestion. Try again.' : 'Suggestion hidden';
  return (
    <View style={[styles.feedback, { marginHorizontal: horizontalInset, backgroundColor: theme.colors.surfaceSecondary }]}>
      <Text accessibilityLiveRegion="polite" style={[theme.typography.caption, styles.title, { color: theme.colors.textPrimary }]}>{label}</Text>
      {notice.kind !== 'hide-failed' ? (
        <PressableScale accessibilityLabel="Undo" style={styles.actionTouch} onPress={() => void actions.undo(notice.target)}>
          <Text style={[theme.typography.body, styles.actionText, { color: actionColor }]}>Undo</Text>
        </PressableScale>
      ) : null}
    </View>
  );
}

export function FollowSuggestionCard({
  item, actions, onOpen, row = false,
}: {
  item: FollowSuggestionItem;
  actions: Actions;
  onOpen: () => void;
  row?: boolean;
}) {
  const theme = useTheme();
  const { fontScale, width } = useWindowDimensions();
  const { profile, reason, followStatus } = item;
  const handle = profile.handle ? `@${profile.handle.replace(/^@+/, '')}` : null;
  const confirmed = followStatus === 'following' || followStatus === 'requested';
  const pending = actions.isPending(profile);
  const restoring = actions.isUndoing(profile);
  const disabled = pending || restoring || confirmed;
  const followLabel = followStatus === 'following' ? 'Following' : followStatus === 'requested' ? 'Requested' : 'Follow';
  const failed = actions.didFollowFail(profile);
  const compact = !row;
  const actionBelow = row && (fontScale > 1.35 || width < 350);
  const cardWidth = Math.min(width * 0.74, 224 + Math.max(0, fontScale - 1) * 32);
  const avatarSize = row ? 56 : Math.min(146, Math.max(64, cardWidth - 62));

  const follow = (
    <View style={[styles.followArea, row && (actionBelow ? styles.followBelow : styles.followBeside)]}>
      <PressableScale
        accessibilityLabel={`${followLabel} ${profile.displayName}`}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={() => void actions.follow(profile)}
        style={[styles.follow, !row && styles.carouselFollow, { backgroundColor: confirmed ? theme.colors.primarySoft : theme.colors.primary }]}
      >
        {pending ? (
          <ActivityIndicator accessibilityLabel="Updating follow" color={palette.white} />
        ) : (
          <Text style={[theme.typography.bodySmall, styles.followText, { color: confirmed ? theme.colors.textPrimary : palette.white }]}>
            {followLabel}
          </Text>
        )}
      </PressableScale>
      {failed && !confirmed ? (
        <Text accessibilityLiveRegion="polite" style={[theme.typography.caption, { color: theme.colors.error }]}>Couldn’t follow. Try again.</Text>
      ) : null}
    </View>
  );

  return (
    <View style={[
      styles.card,
      row ? styles.row : [styles.carouselCard, { width: cardWidth, borderColor: theme.colors.border, backgroundColor: theme.colors.surface }],
    ]}>
      <View style={[styles.cardMain, row && styles.rowMain]}>
        <PressableScale
          accessibilityLabel={[`Open ${profile.displayName} profile`, handle, reason].filter(Boolean).join(', ')}
          onPress={onOpen}
          style={[styles.identity, row ? styles.rowIdentity : styles.carouselIdentity]}
        >
          <ProfileAvatar plain circular name={profile.displayName} uri={profile.avatarUrl} size={avatarSize} />
          <View style={[styles.labels, row ? styles.rowLabels : styles.carouselLabels]}>
            <Text numberOfLines={fontScale <= 1.35 ? 1 : 2} style={[theme.typography.body, styles.name, compact && styles.centered, { color: theme.colors.textPrimary }]}>{profile.displayName}</Text>
            {reason || handle ? <Text numberOfLines={compact ? 2 : undefined} style={[theme.typography.caption, compact && styles.centered, { color: theme.colors.textSecondary }]}>{reason || handle}</Text> : null}
          </View>
        </PressableScale>
        {row && !actionBelow ? follow : null}
        <PressableScale
          accessibilityLabel={`Hide suggestion for ${profile.displayName}`}
          accessibilityState={{ disabled: pending || restoring }}
          disabled={pending || restoring}
          onPress={() => void actions.dismiss(profile)}
          style={compact ? [styles.hide, styles.carouselHide] : styles.hide}
        >
          <AppIcon name="close" size={17} color={theme.colors.textPrimary} />
        </PressableScale>
      </View>
      {compact || actionBelow ? follow : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 6 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, minWidth: 0 },
  actionTouch: { minHeight: 48, minWidth: 48, paddingHorizontal: 4, justifyContent: 'center', alignItems: 'center' },
  optionsTouch: { minHeight: 48, width: 38, justifyContent: 'center', alignItems: 'center' },
  actionText: { fontWeight: '600', textAlign: 'center' },
  carousel: { gap: 12, alignItems: 'stretch' },
  card: { gap: 8 },
  carouselCard: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, padding: 12 },
  row: { minHeight: 72 },
  cardMain: { flexGrow: 1, justifyContent: 'flex-start' },
  rowMain: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  identity: { flexGrow: 1, minHeight: 48, minWidth: 0, alignItems: 'center', gap: 8 },
  carouselIdentity: { justifyContent: 'flex-start', paddingBottom: 4, alignSelf: 'stretch', gap: 12 },
  rowIdentity: { flexDirection: 'row', flex: 1 },
  labels: { minWidth: 0, gap: 3 },
  rowLabels: { flex: 1 },
  carouselLabels: { alignSelf: 'stretch' },
  name: { fontWeight: '700' },
  centered: { textAlign: 'center' },
  followArea: { gap: 4 },
  followBeside: { minWidth: 88, maxWidth: '34%' },
  followBelow: { alignSelf: 'flex-end', minWidth: 76 },
  follow: { minHeight: 44, minWidth: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 9, paddingHorizontal: 8, paddingVertical: 6 },
  carouselFollow: { borderRadius: 12 },
  followText: { fontWeight: '600', textAlign: 'center' },
  hide: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center' },
  carouselHide: { position: 'absolute', right: -4, top: -6 },
  feedback: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 12, paddingHorizontal: 12 },
});
