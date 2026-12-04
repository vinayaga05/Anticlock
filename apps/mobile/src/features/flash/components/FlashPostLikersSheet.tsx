import React, { useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useInfiniteQuery } from '@tanstack/react-query';
import { fetchContentPostLikers, type ContentViewerProfile } from '@/shared/api/contentEngagement';
import { Button } from '@/shared/components/Button';
import { IconButton } from '@/shared/components/IconButton';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { GlassBackdrop } from '@/shared/components/GlassSurface';
import { useGlassAccessibility } from '@/shared/theme/GlassAccessibility';
import { glassTokens } from '@/shared/theme/glassTokens';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { contentLikeTarget } from '@/shared/services/contentLikeCoordinator';

type Props = {
  postId: string;
  viewer?: ContentViewerProfile;
  onClose: () => void;
  onProfile: (id: string) => void;
};

export function FlashPostLikersSheet({ postId, viewer, onClose, onProfile }: Props) {
  const theme = useTheme();
  const { reduceMotion } = useGlassAccessibility();
  const insets = useSafeAreaInsets();
  const [visible, setVisible] = useState(true);
  const closing = useRef(false);
  const destination = useRef<string | undefined>(undefined);
  const scope = contentLikeTarget(postId, viewer);
  const query = useInfiniteQuery({
    queryKey: ['flash-post-likers', scope.key, viewer?.type, viewer?.id],
    queryFn: ({ pageParam, signal }) => fetchContentPostLikers(postId, viewer, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: page => page.nextCursor ?? undefined,
    refetchOnMount: 'always',
    gcTime: 0,
    retry: false,
  });

  const rows = [...new Map(query.data?.pages.flatMap(page => page.items.map(item => [item.id, item] as const))).values()];
  const finishClose = () => {
    const profileId = destination.current;
    destination.current = undefined;
    onClose();
    if (profileId) onProfile(profileId);
  };
  const close = (profileId?: string) => {
    if (closing.current) return;
    closing.current = true;
    destination.current = profileId;
    if (Platform.OS === 'ios') setVisible(false);
    else finishClose();
  };

  return (
    <Modal transparent visible={visible} animationType={reduceMotion ? 'fade' : 'slide'} onRequestClose={() => close()} onDismiss={finishClose}>
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => close()} accessible={false} />
        <View accessibilityViewIsModal style={[styles.sheet, {
          paddingBottom: Math.max(12, insets.bottom),
        }]}>
          <GlassBackdrop variant="sheet" squareBottom />
          <View style={styles.header}>
            <Text accessibilityRole="header" style={[theme.typography.section, { color: theme.colors.textPrimary }]}>
              Liked by
            </Text>
            <IconButton name="x" variant="plain" accessibilityLabel="Close Liked by" onPress={() => close()} />
          </View>
          <FlatList
            data={rows}
            keyExtractor={item => item.id}
            onEndReached={() => {
              if (query.hasNextPage && !query.isFetching && !query.isFetchNextPageError) {
                query.fetchNextPage({ cancelRefetch: false });
              }
            }}
            onEndReachedThreshold={0.4}
            renderItem={({ item }) => (
              <PressableScale onPress={() => close(item.id)} style={styles.row} accessibilityLabel={`Open ${item.displayName} profile`}>
                <ProfileAvatar name={item.displayName} uri={item.avatarUrl} size={44} plain />
                <View style={styles.name}>
                  <Text numberOfLines={1} style={[theme.typography.body, { color: theme.colors.textPrimary }]}>{item.displayName}</Text>
                  {item.handle ? <Text numberOfLines={1} style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>@{item.handle}</Text> : null}
                </View>
              </PressableScale>
            )}
            ListEmptyComponent={
              query.isFetching ? <ActivityIndicator style={styles.message} color={theme.colors.primary} /> :
              query.isError ? <Button title="Retry loading likes" variant="ghost" onPress={() => { query.refetch(); }} /> :
              <Text style={[styles.message, theme.typography.body, { color: theme.colors.textSecondary }]}>No likes yet</Text>
            }
            ListFooterComponent={
              query.isFetchingNextPage ? <ActivityIndicator style={styles.message} color={theme.colors.primary} /> :
              query.isFetchNextPageError ? <Button title="Retry loading more" variant="ghost" onPress={() => { query.fetchNextPage(); }} /> : null
            }
          />
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: glassTokens.scrim },
  sheet: { height: '65%', borderTopLeftRadius: glassTokens.radius.sheet, borderTopRightRadius: glassTokens.radius.sheet, overflow: 'hidden' },
  header: { minHeight: 56, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 20 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 10, gap: 12 },
  name: { flex: 1, gap: 2 },
  message: { padding: 24, textAlign: 'center' },
});
