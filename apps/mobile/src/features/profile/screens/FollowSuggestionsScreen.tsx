import { FlatList } from '@/shared/components/ScrollToTop';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useRef, useState } from 'react';
import { ActivityIndicator, Alert, Share, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { followSuggestionKey } from '@/shared/api/followSuggestionCache';
import { useFollowSuggestionActions, useFollowSuggestions, useFollowSuggestionViewer } from '@/shared/api/followSuggestions';
import { Button } from '@/shared/components/Button';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { useFollowRequestAction, usePagedFollowRequests, type IncomingFollowRequest, type ProfileRef } from '@/shared/api/profileFollows';
import { useTheme } from '@/shared/hooks/useTheme';
import type { RootStackParamList } from '@/shared/navigation/types';
import { FollowSuggestionCard, FollowSuggestionFeedback, followSuggestionsTitle, openSuggestionProfile } from '../components/FollowSuggestionsSection';

type Props = NativeStackScreenProps<RootStackParamList, 'FollowSuggestions'>;

function DiscoveryAction({ icon, title, subtitle, label, onPress }: {
  icon: IconName;
  title: string;
  subtitle: string;
  label: string;
  onPress: () => void;
}) {
  const { colors, typography } = useTheme();
  return (
    <View style={styles.actionRow}>
      <View style={[styles.actionIcon, { backgroundColor: colors.surfaceMuted }]}>
        <AppIcon name={icon} size={23} color={colors.primary} />
      </View>
      <View style={styles.actionText}>
        <Text style={[typography.bodyBold, { color: colors.textPrimary }]}>{title}</Text>
        <Text style={[typography.bodySmall, { color: colors.textSecondary }]}>{subtitle}</Text>
      </View>
      <Button title={label} style={styles.compactButton} onPress={onPress} />
    </View>
  );
}

function DiscoveryRequest({ request, viewer, navigation }: {
  request: IncomingFollowRequest;
  viewer: ProfileRef;
  navigation: Props['navigation'];
}) {
  const { colors, typography } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const mutation = useFollowRequestAction(viewer);
  const busy = useRef(false);
  const { follower } = request;
  const wrap = fontScale > 1.3 || width < 360;
  const update = async (action: 'accept' | 'reject') => {
    if (busy.current) return;
    busy.current = true;
    try {
      await mutation.mutateAsync({ action, follower: { id: follower.id, type: follower.type }, requestId: request.id });
    } catch {
      Alert.alert('Couldn’t update follow request', 'Please try again.');
    } finally {
      busy.current = false;
    }
  };
  return (
    <View style={[styles.actionRow, wrap && styles.requestWrap]}>
      <PressableScale style={[styles.requestIdentity, wrap && styles.requestIdentityWide]} accessibilityLabel={`Open ${follower.displayName} profile`} onPress={() => openSuggestionProfile(navigation, follower)}>
        <ProfileAvatar plain circular size={54} name={follower.displayName} uri={follower.avatarUrl} />
        <View style={styles.actionText}>
          <Text numberOfLines={2} style={[typography.bodyBold, { color: colors.textPrimary }]}>{follower.displayName}</Text>
          {follower.handle ? <Text numberOfLines={1} style={[typography.bodySmall, { color: colors.textSecondary }]}>@{follower.handle}</Text> : null}
        </View>
      </PressableScale>
      <View style={styles.requestActions}>
        <Button title="Confirm" style={styles.compactButton} disabled={mutation.isPending} onPress={() => void update('accept')} />
        <Button title="Delete" style={styles.compactButton} variant="secondary" disabled={mutation.isPending} onPress={() => void update('reject')} />
      </View>
    </View>
  );
}

export function FollowSuggestionsScreen({ navigation, route }: Props) {
  const theme = useTheme();
  const { bottom } = useSafeAreaInsets();
  const { surface, anchor } = route.params;
  const viewer = useFollowSuggestionViewer();
  const discover = surface !== 'similar';
  const requests = usePagedFollowRequests(discover ? viewer : null);
  const requestPreview = requests.data?.pages[0]?.items.slice(0, 3) ?? [];
  const hasRequestPreview = Boolean(discover && viewer && requestPreview.length > 0);
  const [showAllSuggestions, setShowAllSuggestions] = useState(false);
  const list = useFollowSuggestions(viewer, surface, 24, anchor);
  const actions = useFollowSuggestionActions(viewer);
  const items = actions.visibleItems(list.data?.pages);
  const canLoad = list.hasNextPage && !list.isFetching;
  const showPreview = hasRequestPreview && !showAllSuggestions;
  const showMore = showPreview && (items.length > 5 || list.hasNextPage);
  const inviteFriends = () => {
    void Share.share({ message: 'Join me on Knock. https://anticlock.online/#download' }).catch(() => {
      Alert.alert('Couldn’t open sharing', 'Please try again.');
    });
  };

  return (
    <View style={[styles.screen, { backgroundColor: theme.colors.background }]}>
      <FollowSuggestionFeedback actions={actions} horizontalInset={16} />
      <FlatList
        data={showPreview ? items.slice(0, 5) : items}
        keyExtractor={({ profile }) => followSuggestionKey(profile)}
        renderItem={({ item }) => <FollowSuggestionCard row item={item} actions={actions} onOpen={() => openSuggestionProfile(navigation, item.profile)} />}
        contentContainerStyle={[styles.content, { paddingBottom: bottom + 16 }]}
        onRefresh={() => {
          void list.refetch();
          if (discover && viewer) void requests.refetch();
        }}
        refreshing={(list.isRefetching && !list.isFetchingNextPage) || (discover && requests.isRefetching)}
        ListHeaderComponent={!discover ? null : (
          <View style={styles.header}>
            <DiscoveryAction icon="search" title="Find people" subtitle="Search Knock profiles" label="Search" onPress={() => navigation.navigate('FlashProfileSearch')} />
            <DiscoveryAction icon="user-plus" title="Invite friends" subtitle="Share Knock with your contacts" label="Invite" onPress={inviteFriends} />
            <Text accessibilityRole="header" style={[theme.typography.section, styles.heading, { color: theme.colors.textPrimary }]}>
              {followSuggestionsTitle(surface)}
            </Text>
          </View>
        )}
        onEndReachedThreshold={0.35}
        onEndReached={() => {
          if (!showPreview && canLoad && !list.isFetchNextPageError) void list.fetchNextPage();
        }}
        ListEmptyComponent={list.isLoading ? (
          <ActivityIndicator accessibilityLabel="Loading suggestions" color={theme.colors.primary} />
        ) : list.isError ? (
          <View style={styles.status}>
            <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>Couldn’t load suggestions.</Text>
            <Button title="Retry" variant="secondary" onPress={() => void list.refetch()} />
          </View>
        ) : !list.hasNextPage ? (
          <View style={styles.status}>
            <Text style={[theme.typography.body, { color: theme.colors.textSecondary }]}>No suggestions right now.</Text>
          </View>
        ) : null}
        ListFooterComponent={<>
          {hasRequestPreview && viewer ? (
            <View style={[styles.requests, { borderTopColor: theme.colors.border }]}>
              <View style={styles.requestHeading}>
                <Text accessibilityRole="header" style={[theme.typography.section, styles.actionText, { color: theme.colors.textPrimary }]}>Follow requests</Text>
                <Button title="See all" style={styles.compactButton} variant="ghost" onPress={() => navigation.navigate('ProfileConnections', { profileId: viewer.id, profileType: viewer.type, direction: 'followers' })} />
              </View>
              {requestPreview.map(request => <DiscoveryRequest key={`${viewer.type}:${viewer.id}:${request.id}`} request={request} viewer={viewer} navigation={navigation} />)}
            </View>
          ) : null}
          {showMore ? <Button title="More suggestions" variant="ghost" onPress={() => setShowAllSuggestions(true)} /> : null}
          {!showPreview && (list.isFetchingNextPage ? (
          <ActivityIndicator accessibilityLabel="Loading more suggestions" color={theme.colors.primary} />
        ) : list.hasNextPage ? (
          <Button title={list.isFetchNextPageError ? 'Retry loading more' : 'Load more'} variant="ghost" disabled={!canLoad} onPress={() => void list.fetchNextPage()} />
        ) : null)}
        </>}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: 16, paddingTop: 12, gap: 8 },
  header: { gap: 8 },
  heading: { marginTop: 16, marginBottom: 6 },
  actionRow: { minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: 10 },
  actionIcon: { width: 54, height: 54, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  actionText: { flex: 1, minWidth: 0 },
  requests: { marginTop: 16, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, gap: 6 },
  requestHeading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  requestIdentity: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
  requestIdentityWide: { flexBasis: '100%' },
  requestWrap: { flexWrap: 'wrap', justifyContent: 'flex-end' },
  requestActions: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  compactButton: { minHeight: 44, paddingHorizontal: 12 },
  status: { alignItems: 'center', paddingVertical: 20, gap: 12 },
});
