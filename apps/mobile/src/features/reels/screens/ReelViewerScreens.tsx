import React from 'react';
import { useRoute, type RouteProp } from '@react-navigation/native';
import type { RootStackParamList } from '@/shared/navigation/types';
import { ReelFeedScreen, ReelViewerBackHeader } from './ReelFeedScreen';
import { captureFlashVideoFrame } from '@/features/flash/flashVideoFrame';
import { useFlashVideoHandoff } from '@/features/flash/flashVideoHandoff';
import { useVideoViewerNavigation } from '@/shared/navigation/useVideoViewerNavigation';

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
