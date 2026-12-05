import React, { useCallback, useEffect, useRef } from 'react';
import {
  NativeScrollEvent,
  NativeSyntheticEvent,
  StyleSheet,
  View,
} from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useTheme } from '@/shared/hooks/useTheme';
import { MainTabHorizontalScrollView } from '@/shared/navigation/MainTabGestures';
import { StoryRing } from '@/features/flash/components/StoryRing';
import { useStoryStore } from '@/shared/data/flash/storyStore';
import type {
  RootStackParamList,
  StoryTrayAnchor,
} from '@/shared/navigation/types';
import { useStoriesQuery } from '@/shared/api/storyHooks';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { LiveAvatar } from '@/features/live/LiveChrome';
import { useLiveDiscovery } from '@/features/live/liveApi';
import { isApiEnabled } from '@/shared/api/config';

const LOAD_THRESHOLD = 56;

export function StoryTray() {
  const theme = useTheme();
  const navigation =
    useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const {
    getTrayEntries,
    loadMoreTrayStories,
    hasMoreTrayStories,
    setApiStories,
    setViewerProfile,
  } = useStoryStore();
  const loadingMoreRef = useRef(false);
  const { active: activeViewerProfile } = useActiveProfile();
  const activeAvatar =
    activeViewerProfile?.publisher?.avatarUrl?.trim() ||
    activeViewerProfile?.avatarUrl?.trim() ||
    null;
  const viewerProfile = activeViewerProfile
    ? {
        id: activeViewerProfile.id,
        type: identityProfileType(activeViewerProfile),
      }
    : null;
  const liveHosts = useLiveDiscovery(viewerProfile);
  const { data: apiStories, refetch } = useStoriesQuery(viewerProfile);

  useEffect(() => {
    setViewerProfile(
      activeViewerProfile
        ? {
            id: activeViewerProfile.id,
            type: identityProfileType(activeViewerProfile),
            name: activeViewerProfile.name,
            avatarUrl: activeAvatar,
          }
        : null,
    );
  }, [activeViewerProfile, activeAvatar, setViewerProfile]);

  useEffect(() => {
    if (isApiEnabled && apiStories) {
      setApiStories(apiStories);
    }
  }, [apiStories, setApiStories]);

  // New stories from other profiles appear when the Flash tab regains focus.
  useFocusEffect(
    useCallback(() => {
      if (isApiEnabled) refetch();
    }, [refetch]),
  );

  useEffect(() => {
    const timer = setInterval(
      () => useStoryStore.getState().pruneExpired(),
      30_000,
    );
    return () => clearInterval(timer);
  }, []);

  const entries = getTrayEntries();

  const openCreator = () => navigation.navigate('StoryCreator');

  const onPressEntry = (
    authorId: string,
    isOwn: boolean,
    hasActive: boolean,
    trayAnchor?: StoryTrayAnchor,
  ) => {
    if (isOwn && !hasActive) {
      openCreator();
      return;
    }
    navigation.navigate('StoryViewer', { authorId, trayAnchor });
  };

  const maybeLoadMore = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (!hasMoreTrayStories() || loadingMoreRef.current) return;
      const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
      const nearEnd =
        contentOffset.x + layoutMeasurement.width >=
        contentSize.width - LOAD_THRESHOLD;
      if (!nearEnd) return;
      loadingMoreRef.current = true;
      loadMoreTrayStories();
      requestAnimationFrame(() => {
        loadingMoreRef.current = false;
      });
    },
    [hasMoreTrayStories, loadMoreTrayStories],
  );

  return (
    <View style={{ backgroundColor: theme.colors.surface }}>
      <MainTabHorizontalScrollView
        showsHorizontalScrollIndicator={false}
        scrollEventThrottle={16}
        onScroll={maybeLoadMore}
        contentContainerStyle={styles.row}
      >
        {liveHosts.map(session => <LiveAvatar key={session.id} session={session} viewer={viewerProfile} />)}
        {entries.map(entry => (
          <StoryRing
            key={`${entry.author.profileType ?? 'personal'}:${entry.authorId}`}
            entry={
              entry.isOwn && activeViewerProfile
                ? {
                    ...entry,
                    author: {
                      ...entry.author,
                      name: activeViewerProfile.name,
                      avatarUrl: activeAvatar ?? '',
                    },
                  }
                : entry
            }
            onPress={anchor =>
              onPressEntry(
                entry.authorId,
                entry.isOwn,
                entry.hasActiveStory,
                anchor,
              )
            }
            onAddPress={entry.isOwn ? openCreator : undefined}
          />
        ))}
      </MainTabHorizontalScrollView>
      <View
        style={[styles.divider, { backgroundColor: theme.colors.borderStrong }]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    paddingHorizontal: 12,
    paddingTop: 4,
    paddingBottom: 14,
    gap: 8,
    alignItems: 'flex-start',
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    marginHorizontal: 10,
  },
});
