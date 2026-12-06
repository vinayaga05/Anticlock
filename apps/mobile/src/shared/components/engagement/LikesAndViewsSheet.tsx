import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  GestureDetector,
  GestureHandlerRootView,
} from 'react-native-gesture-handler';
import Animated from 'react-native-reanimated';
import { skipToken, useInfiniteQuery } from '@tanstack/react-query';
import {
  fetchContentPostLikers,
  type ContentViewerProfile,
} from '@/shared/api/contentEngagement';
import { AppIcon } from '@/shared/components/AppIcon';
import { useContentProfileQuery } from '@/shared/api/storyHooks';
import { useProfileFollowMutation } from '@/shared/api/profileFollows';
import { IconButton } from '@/shared/components/IconButton';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { useTheme } from '@/shared/hooks/useTheme';
import { getSheetBottomInset } from '@/shared/store/commentsSheetStore';
import { glassTokens } from '@/shared/theme/glassTokens';
import { formatEngagementCount } from '@/shared/utils/formatEngagementCount';
import { useLikesSheetMotion } from './useLikesSheetMotion';

type Props = {
  postId?: string;
  viewer?: ContentViewerProfile;
  surface?: 'flash' | 'clip';
  likeCount?: number;
  viewCount?: number;
  onClose: () => void;
  onProfile?: (id: string) => void;
};

function EngagementTotal({ label, icon, value }: {
  label: string;
  icon: 'heart' | 'eye';
  value: number | undefined;
}) {
  const theme = useTheme();
  const spokenLabel = value === 1 ? label.slice(0, -1) : label;
  return (
    <View accessible
      accessibilityLabel={value === undefined ? `${label} unavailable` : `${value.toLocaleString()} ${spokenLabel}`}
      style={styles.inlineTotal}>
      <AppIcon name={icon} color={theme.colors.textPrimary} size={16} />
      <Text style={[styles.inlineCount, { color: theme.colors.textPrimary }]}>
        {value === undefined ? '—' : formatEngagementCount(value)}
      </Text>
    </View>
  );
}

function LikerFollowAction({ id, name, viewer }: { id: string; name: string; viewer: ContentViewerProfile }) {
  const theme = useTheme();
  const profile = useContentProfileQuery('personal', id, viewer, { refetchInterval: false });
  const follow = useProfileFollowMutation(viewer, { type: 'personal', id });
  const relationship = profile.data?.relationship;
  if (!relationship?.canFollow) return null;

  const status = relationship.followStatus;
  const selected = status === 'following' || status === 'requested';
  const label = status === 'following' ? 'Following' : status === 'requested' ? 'Requested' : 'Follow';
  const update = (action: 'follow' | 'unfollow') => follow.mutate(action, {
    onError: () => Alert.alert('Couldn’t update follow', 'Please try again.'),
  });
  const onPress = () => {
    if (!selected) {
      update('follow');
      return;
    }
    Alert.alert(label, name, [
      { text: 'Cancel', style: 'cancel' },
      { text: status === 'requested' ? 'Cancel request' : 'Unfollow', style: 'destructive', onPress: () => update('unfollow') },
    ]);
  };
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label} ${name}`}
      accessibilityState={{ selected, busy: follow.isPending, disabled: follow.isPending }}
      disabled={follow.isPending}
      onPress={onPress}
      style={[styles.followButton, { backgroundColor: selected ? theme.colors.surfaceMuted : theme.colors.primarySoft }]}
    >
      <Text style={[styles.followLabel, { color: selected ? theme.colors.textPrimary : theme.colors.primary }]}>{label}</Text>
    </Pressable>
  );
}

export function LikesAndViewsSheet({
  postId,
  viewer,
  surface = 'flash',
  likeCount,
  viewCount,
  onClose,
  onProfile,
}: Props) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [search, setSearch] = useState('');
  const searchTerm = search.trim().replace(/^@/, '').toLocaleLowerCase();
  const query = useInfiniteQuery({
    queryKey: ['post-likers', postId, viewer?.id, viewer?.type, surface],
    queryFn: postId
      ? ({ signal, pageParam }) =>
          fetchContentPostLikers(postId, viewer, surface, pageParam, signal)
      : skipToken,
    initialPageParam: undefined as string | undefined,
    getNextPageParam: page => page.nextCursor ?? undefined,
    refetchOnMount: 'always',
    gcTime: 0,
    retry: false,
  });
  const pages = query.isRefetchError ? undefined : query.data?.pages;
  const totals = pages?.[0];
  const rows = Array.from(
    new Map(
      pages?.flatMap(page => page.items.map(item => [item.id, item] as const)),
    ).values(),
  );
  const [visible, setVisible] = useState(true);
  const visibleRows = searchTerm ? rows.filter(item =>
    item.displayName.toLocaleLowerCase().includes(searchTerm) ||
    item.handle?.toLocaleLowerCase().includes(searchTerm),
  ) : rows;
  const finished = useRef(false);
  const destination = useRef<string | undefined>(undefined);
  const finishClose = () => {
    if (finished.current) return;
    finished.current = true;
    onClose();
    if (destination.current) onProfile?.(destination.current);
  };
  const motion = useLikesSheetMotion(insets.top, () => {
    if (Platform.OS === 'ios') setVisible(false);
    else finishClose();
  });
  const expanded = motion.snap === 'expanded';
  const close = (id?: string) =>
    motion.dismiss(() => {
      destination.current = id;
    });

  return (
    <Modal
      transparent
      visible={visible}
      statusBarTranslucent
      navigationBarTranslucent
      animationType="none"
      onShow={() => motion.snapTo('default')}
      onRequestClose={() => close()}
      onDismiss={finishClose}
    >
      <GestureHandlerRootView style={styles.fill}>
        <Animated.View
          pointerEvents="none"
          style={[styles.scrim, motion.backdropStyle]}
        />
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.fill}
        >
          <View
            style={styles.fill}
            onLayout={event =>
              motion.setViewportHeight(event.nativeEvent.layout.height)
            }
          >
            <Pressable
              style={StyleSheet.absoluteFill}
              onPress={() => close()}
              accessible={false}
            />
            <Animated.View
              accessibilityViewIsModal
              onAccessibilityEscape={() => close()}
              style={[
                styles.sheet,
                motion.sheetStyle,
                { backgroundColor: theme.colors.surface },
                {
                  paddingBottom: getSheetBottomInset(insets.bottom),
                  paddingLeft: insets.left,
                  paddingRight: insets.right,
                },
              ]}
            >
              <GestureDetector gesture={motion.pan}>
                <View style={styles.header} collapsable={false}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      expanded
                        ? 'Collapse likes and views'
                        : 'Expand likes and views'
                    }
                    style={styles.grabberTarget}
                    onPress={() => {
                      if (expanded) Keyboard.dismiss();
                      motion.snapTo(expanded ? 'default' : 'expanded');
                    }}
                  >
                    <View
                      style={[
                        styles.grabber,
                        { backgroundColor: theme.colors.borderStrong },
                      ]}
                    />
                  </Pressable>
                  <Text
                    accessibilityRole="header"
                    style={[
                      theme.typography.section,
                      { color: theme.colors.textPrimary },
                    ]}
                  >
                    Likes and views
                  </Text>
                  <View style={styles.closeButton}>
                    <IconButton
                      name="x"
                      variant="plain"
                      accessibilityLabel="Close likes and views"
                      onPress={() => close()}
                    />
                  </View>
                </View>
              </GestureDetector>
              <View style={[styles.inlineOverview, { borderBottomColor: theme.colors.border }]}>
                <EngagementTotal
                  label="Likes"
                  icon="heart"
                  value={totals?.likeCount ?? likeCount}
                />
                <EngagementTotal
                  label="Views"
                  icon="eye"
                  value={totals?.viewCount ?? viewCount}
                />
              </View>
              {postId ? (
                <>
                  <Text
                    accessibilityRole="header"
                    style={[
                      styles.listHeading,
                      { color: theme.colors.textPrimary },
                    ]}
                  >
                    Liked by
                  </Text>
                  {(
                    <View style={[styles.searchField, { backgroundColor: theme.colors.surfaceMuted }]}>
                      <AppIcon name="search" size={17} color={theme.colors.textSecondary} />
                      <TextInput
                        accessibilityLabel="Search people who liked this post"
                        placeholder="Search likes"
                        placeholderTextColor={theme.colors.textSecondary}
                        value={search}
                        onChangeText={setSearch}
                        autoCapitalize="none"
                        autoCorrect={false}
                        returnKeyType="search"
                        style={[styles.searchInput, { color: theme.colors.textPrimary }]}
                      />
                    </View>
                  )}
                  <GestureDetector gesture={motion.listPan}>
                    <View collapsable={false} style={styles.fill}>
                    <GestureDetector gesture={motion.listScroll}>
                  <FlatList
                    data={visibleRows}
                    keyboardShouldPersistTaps="handled"
                    keyExtractor={item => item.id}
                    bounces={false}
                    onScroll={event => { motion.scrollOffset.value = Math.max(0, event.nativeEvent.contentOffset.y); }}
                    scrollEventThrottle={16}
                    onEndReached={() => {
                      if (
                        !searchTerm && query.hasNextPage &&
                        !query.isFetching &&
                        !query.isError
                      ) {
                        void query.fetchNextPage({ cancelRefetch: false });
                      }
                    }}
                    renderItem={({ item }) => (
                      <View style={styles.likerRow}>
                        <Pressable
                          onPress={() => close(item.id)}
                          accessibilityRole="button"
                          accessibilityLabel={`Open ${item.displayName} profile`}
                          style={styles.profileTarget}
                        >
                          <ProfileAvatar
                            plain
                            size={48}
                            name={item.displayName}
                            uri={item.avatarUrl}
                          />
                          <View style={styles.likerName}>
                            <Text numberOfLines={1}
                              style={[theme.typography.label, { color: theme.colors.textPrimary }]}
                            >
                              {item.handle ? item.handle.replace(/^@/, '') : item.displayName}
                            </Text>
                            {item.handle ? (
                              <Text numberOfLines={1} style={{ color: theme.colors.textSecondary }}>
                                {item.displayName}
                              </Text>
                            ) : null}
                          </View>
                        </Pressable>
                        {viewer && (viewer.type !== 'personal' || viewer.id !== item.id) ? (
                          <LikerFollowAction id={item.id} name={item.displayName} viewer={viewer} />
                        ) : null}
                      </View>
                    )}
                    ListEmptyComponent={
                      query.isPending ? (
                        <ActivityIndicator
                          accessibilityLabel="Loading likes"
                          color={theme.colors.primary}
                        />
                      ) : query.isError ? (
                        <Pressable
                          style={styles.message}
                          onPress={() => void query.refetch()}
                          accessibilityRole="button"
                        >
                          <Text style={{ color: theme.colors.primary }}>
                            Retry loading likes
                          </Text>
                        </Pressable>
                      ) : (
                        <Text
                          style={[
                            styles.message,
                            { color: theme.colors.textSecondary },
                          ]}
                        >
                          {searchTerm ? (query.hasNextPage ? 'No matches in loaded likes' : 'No matching likes') : totals?.likeCount
                            ? 'No visible likers'
                            : 'No likes yet'}
                        </Text>
                      )
                    }
                    ListFooterComponent={
                      query.isFetchNextPageError ? (
                        <Pressable
                          style={styles.message}
                          onPress={() => void query.fetchNextPage()}
                          accessibilityRole="button"
                        >
                          <Text style={{ color: theme.colors.primary }}>
                            Retry loading more
                          </Text>
                        </Pressable>
                      ) : query.isFetchingNextPage ? (
                        <ActivityIndicator color={theme.colors.primary} />
                      ) : searchTerm && query.hasNextPage ? (
                        <Pressable style={styles.message} accessibilityRole="button" onPress={() => void query.fetchNextPage()}>
                          <Text style={{ color: theme.colors.primary }}>Load more likes</Text>
                        </Pressable>
                      ) : null
                    }
                  />
                    </GestureDetector>
                    </View>
                  </GestureDetector>
                </>
              ) : null}
            </Animated.View>
          </View>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  scrim: { ...StyleSheet.absoluteFill, backgroundColor: '#000' },
  sheet: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    borderTopLeftRadius: glassTokens.radius.sheet,
    borderTopRightRadius: glassTokens.radius.sheet,
    overflow: 'hidden',
  },
  header: {
    minHeight: 66,
    alignItems: 'center',
    paddingBottom: 10,
    paddingHorizontal: 58,
  },
  grabberTarget: {
    minHeight: 48,
    width: 120,
    alignItems: 'center',
    justifyContent: 'center',
  },
  grabber: { width: 36, height: 4, borderRadius: 2 },
  closeButton: { position: 'absolute', end: 12, bottom: 4 },
  inlineOverview: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    columnGap: 28,
    rowGap: 8,
    paddingHorizontal: 16,
    paddingTop: 3,
    paddingBottom: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  inlineTotal: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  inlineCount: { fontSize: 16, fontWeight: '700' },
  listHeading: {
    marginHorizontal: 16,
    marginTop: 16,
    marginBottom: 4,
    fontWeight: '600',
  },
  searchField: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 16,
    marginVertical: 8,
    paddingHorizontal: 14,
    gap: 8,
    minHeight: 44,
    borderRadius: 14,
  },
  searchInput: { flex: 1, fontSize: 15, paddingVertical: 8 },
  likerRow: {
    minHeight: 68,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  likerName: { flex: 1, gap: 2 },
  profileTarget: { flex: 1, minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 10 },
  followButton: { minHeight: 44, minWidth: 84, borderRadius: 12, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 },
  followLabel: { fontSize: 13, fontWeight: '600', textAlign: 'center' },
  message: { padding: 16 },
});
