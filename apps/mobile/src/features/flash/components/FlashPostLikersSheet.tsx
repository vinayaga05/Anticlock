import React, { useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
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
import { IconButton } from '@/shared/components/IconButton';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { useTheme } from '@/shared/hooks/useTheme';
import { GlassBackdrop } from '@/shared/components/GlassSurface';
import { getSheetBottomInset } from '@/shared/store/commentsSheetStore';
import { glassTokens } from '@/shared/theme/glassTokens';
import { flashFeedAccent } from '../flashFeedColors';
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

function EngagementTotal({
  label,
  icon,
  value,
}: {
  label: string;
  icon: 'heart' | 'eye';
  value: number | undefined;
}) {
  const theme = useTheme();
  const accent = flashFeedAccent(theme.mode);
  const formatted = value?.toLocaleString();
  const spokenLabel = value === 1 ? label.slice(0, -1) : label;

  return (
    <View
      accessible
      accessibilityLabel={
        formatted === undefined
          ? `${label} unavailable`
          : `${formatted} ${spokenLabel}`
      }
      style={[styles.total, { backgroundColor: theme.colors.primarySoft }]}
    >
      <View style={styles.totalIcon}>
        <AppIcon name={icon} color={accent} size={19} />
      </View>
      <View style={styles.totalText}>
        <Text
          style={[
            theme.typography.section,
            { color: theme.colors.textPrimary },
          ]}
        >
          {formatted ?? '—'}
        </Text>
        <Text
          style={[
            theme.typography.caption,
            { color: theme.colors.textSecondary },
          ]}
        >
          {label}
        </Text>
      </View>
    </View>
  );
}

export function FlashPostLikersSheet({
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
                {
                  paddingBottom: getSheetBottomInset(insets.bottom),
                  paddingLeft: insets.left,
                  paddingRight: insets.right,
                },
              ]}
            >
              <GlassBackdrop variant="sheet" squareBottom />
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
              <View style={styles.overview}>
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
                  <FlatList
                    data={rows}
                    keyExtractor={item => item.id}
                    refreshing={query.isRefetching}
                    onRefresh={() =>
                      void query.refetch({ cancelRefetch: false })
                    }
                    onEndReached={() => {
                      if (
                        query.hasNextPage &&
                        !query.isFetching &&
                        !query.isError
                      ) {
                        void query.fetchNextPage({ cancelRefetch: false });
                      }
                    }}
                    renderItem={({ item }) => (
                      <Pressable
                        onPress={() => close(item.id)}
                        accessibilityRole="button"
                        accessibilityLabel={`Open ${item.displayName} profile`}
                        style={styles.likerRow}
                      >
                        <ProfileAvatar
                          plain
                          size={44}
                          name={item.displayName}
                          uri={item.avatarUrl}
                        />
                        <View style={styles.likerName}>
                          <Text
                            style={[
                              theme.typography.label,
                              { color: theme.colors.textPrimary },
                            ]}
                          >
                            {item.displayName}
                          </Text>
                          {item.handle ? (
                            <Text style={{ color: theme.colors.textSecondary }}>
                              @{item.handle.replace(/^@/, '')}
                            </Text>
                          ) : null}
                        </View>
                      </Pressable>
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
                          {totals?.likeCount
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
                      ) : null
                    }
                  />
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
  overview: { flexDirection: 'row', paddingHorizontal: 16, gap: 10 },
  total: {
    flex: 1,
    minHeight: 60,
    alignItems: 'center',
    flexDirection: 'row',
    padding: 10,
    gap: 8,
    borderRadius: 16,
  },
  totalIcon: { flexShrink: 0 },
  totalText: { flex: 1 },
  listHeading: {
    marginHorizontal: 16,
    marginTop: 16,
    marginBottom: 4,
    fontWeight: '600',
  },
  likerRow: {
    minHeight: 60,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  likerName: { flex: 1, gap: 2 },
  message: { padding: 16 },
});
