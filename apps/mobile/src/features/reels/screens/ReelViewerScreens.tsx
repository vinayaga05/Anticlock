import React, { useCallback, useMemo } from 'react';
import { useRoute, type RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '@/shared/navigation/types';
import { ReelFeedScreen, ReelViewerBackHeader } from './ReelFeedScreen';
import { captureFlashVideoFrame } from '@/features/flash/flashVideoFrame';
import { useFlashVideoHandoff } from '@/features/flash/flashVideoHandoff';
import { useVideoViewerNavigation } from '@/shared/navigation/useVideoViewerNavigation';
import { useDiscoveryPosts } from '@/features/flash/useDiscoverySearch';
import { GroupButton, GroupPage, GroupStatus } from '@/features/messages/components/GroupChatUI';
import { mapApiProfileClipToItem } from '@/shared/api/hooks';
import { mergeLoadedReelPages } from './clipFeedLoop';

export function SearchVideosScreen() {
  const { params } = useRoute<RouteProp<RootStackParamList, 'SearchVideos'>>();
  const { goBack, backLabel } = useVideoViewerNavigation('PlayFeed');
  const results = useDiscoveryPosts(params.format, params.term, params.viewer, true);
  const { data, fetchNextPage, hasNextPage, isFetching, refetch } = results;
  const reels = useMemo(() => {
    const excluded = new Set(params.excludedPostIds);
    return mergeLoadedReelPages((data?.pages ?? []).map(page => page.items.flatMap(post => {
      if (excluded.has(post.id)) return [];
      const reel = mapApiProfileClipToItem(post);
      return reel ? [reel] : [];
    })));
  }, [data, params.excludedPostIds]);
  const initialIndex = reels.findIndex(reel => reel.id === params.postId);
  const loadNext = useCallback(() => {
    if (hasNextPage && !isFetching) {
      void fetchNextPage({ cancelRefetch: false }).catch(() => undefined);
    }
  }, [fetchNextPage, hasNextPage, isFetching]);

  if (initialIndex < 0) {
    return (
      <GroupPage title="Video" onBack={goBack}>
        <GroupStatus
          loading={isFetching}
          message={isFetching ? 'Opening video…' : 'This video is unavailable.'}
          action={results.isError ? <GroupButton title="Try again" onPress={() => void refetch()} /> : undefined}
        />
      </GroupPage>
    );
  }

  return (
    <ReelFeedScreen
      header={<ReelViewerBackHeader accessibilityLabel={backLabel} onPress={goBack} />}
      searchPlayback={{ reels, initialIndex, loadNext, refetch }}
    />
  );
}

export function ClipsTabScreen() {
  return <ReelFeedScreen showCreateAction reserveTabBarSpace />;
}

export function FlashVideosScreen() {
  const { params } = useRoute<RouteProp<RootStackParamList, 'FlashVideos'>>();
  const { goBack, backLabel } = useVideoViewerNavigation('Flash', () => {
    const transfer = useFlashVideoHandoff.getState().transfer;
    if (!params.handoffId || transfer?.id !== params.handoffId ||
        !transfer.fullscreen?.controlsEnabled) return;
    return captureFlashVideoFrame().then(frame => {
      if (frame) useFlashVideoHandoff.getState().updateFrame(params.handoffId!, frame);
    });
  });
  return <ReelFeedScreen header={<ReelViewerBackHeader accessibilityLabel={backLabel} onPress={goBack} />} />;
}

export function ProfileClipsScreen() {
  const { goBack, backLabel } = useVideoViewerNavigation('PlayFeed');
  return <ReelFeedScreen header={<ReelViewerBackHeader accessibilityLabel={backLabel} onPress={goBack} />} />;
}

export function ProviderVideosScreen() {
  const { goBack, backLabel } = useVideoViewerNavigation('PlayFeed');
  return <ReelFeedScreen header={<ReelViewerBackHeader accessibilityLabel={backLabel} onPress={goBack} />} />;
}

export function ProviderClipsScreen() {
  const { goBack, backLabel } = useVideoViewerNavigation('PlayFeed');
  const { params } = useRoute<RouteProp<RootStackParamList, 'ProviderClips'>>();
  return (
    <ReelFeedScreen header={
      <ReelViewerBackHeader title={params.providerName ?? 'Provider Clips'} accessibilityLabel={backLabel} onPress={goBack} />
    } />
  );
}
