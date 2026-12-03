import { FlatList } from '@/shared/components/ScrollToTop';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { followSuggestionKey } from '@/shared/api/followSuggestionCache';
import { useFollowSuggestionActions, useFollowSuggestions, useFollowSuggestionViewer } from '@/shared/api/followSuggestions';
import { Button } from '@/shared/components/Button';
import { useTheme } from '@/shared/hooks/useTheme';
import type { RootStackParamList } from '@/shared/navigation/types';
import { FollowSuggestionCard, FollowSuggestionFeedback, openSuggestionProfile } from '../components/FollowSuggestionsSection';

type Props = NativeStackScreenProps<RootStackParamList, 'FollowSuggestions'>;

export function FollowSuggestionsScreen({ navigation, route }: Props) {
  const theme = useTheme();
  const { bottom } = useSafeAreaInsets();
  const { surface, anchor } = route.params;
  const viewer = useFollowSuggestionViewer();
  const list = useFollowSuggestions(viewer, surface, 24, anchor);
  const actions = useFollowSuggestionActions(viewer);
  const items = actions.visibleItems(list.data?.pages);
  const canLoad = list.hasNextPage && !list.isFetching;

  return (
    <View style={[styles.screen, { backgroundColor: theme.colors.background }]}>
      <FollowSuggestionFeedback actions={actions} horizontalInset={16} />
      <FlatList
        data={items}
        keyExtractor={({ profile }) => followSuggestionKey(profile)}
        renderItem={({ item }) => <FollowSuggestionCard row item={item} actions={actions} onOpen={() => openSuggestionProfile(navigation, item.profile)} />}
        contentContainerStyle={[styles.content, { paddingBottom: bottom + 16 }]}
        onRefresh={() => void list.refetch()}
        refreshing={list.isRefetching && !list.isFetchingNextPage}
        onEndReachedThreshold={0.35}
        onEndReached={() => {
          if (canLoad && !list.isFetchNextPageError) void list.fetchNextPage();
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
        ListFooterComponent={list.isFetchingNextPage ? (
          <ActivityIndicator accessibilityLabel="Loading more suggestions" color={theme.colors.primary} />
        ) : list.hasNextPage ? (
          <Button title={list.isFetchNextPageError ? 'Retry loading more' : 'Load more'} variant="ghost" disabled={!canLoad} onPress={() => void list.fetchNextPage()} />
        ) : null}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: 16, paddingTop: 12, gap: 8 },
  status: { alignItems: 'center', paddingVertical: 20, gap: 12 },
});
