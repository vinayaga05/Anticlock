import React from 'react';
import {
  BackHandler,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import type { ContentViewerProfile } from '@/shared/api/contentEngagement';
import { CommentsBottomSheet } from '@/shared/components/CommentsBottomSheet';
import { useCommentsSheetStore } from '@/shared/store/commentsSheetStore';
import { useEngagementStore } from '@/shared/services/engagementRepository';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { PortalHost } from 'react-native-teleport';

/** Mounts the comments sheet over the owning tab or standalone screen. */
export function CommentsBottomSheetHost({
  hostKey,
  viewerProfile,
}: {
  hostKey?: string;
  viewerProfile?: ContentViewerProfile;
} = {}) {
  const { height } = useWindowDimensions();
  const open = useCommentsSheetStore(s => s.open);
  const closing = useCommentsSheetStore(s => s.closing);
  const sourceType = useCommentsSheetStore(s => s.sourceType);
  const analytics = useCommentsSheetStore(s => s.analytics);
  const contentId = useCommentsSheetStore(s => s.contentId);
  const commentCount = useCommentsSheetStore(s => s.commentCount);
  const commentsEnabled = useCommentsSheetStore(s => s.commentsEnabled);
  const serverBacked = useCommentsSheetStore(s => s.serverBacked);
  const ownerKey = useCommentsSheetStore(s => s.hostKey);
  const postDetails = useCommentsSheetStore(s => s.postDetails);
  const clipPreviewProgress = useCommentsSheetStore(s => s.clipPreviewProgress);
  const previewHostName = useCommentsSheetStore(s => s.previewHostName);
  const canvasStyle = useAnimatedStyle(() => ({ opacity: clipPreviewProgress?.value ?? 0 }));
  const requestClose = useCommentsSheetStore(s => s.requestClose);
  const completeClose = useCommentsSheetStore(s => s.completeClose);
  const setPlaybackActive = useCommentsSheetStore(s => s.setPlaybackActive);
  const syncApiComments = useEngagementStore(s => s.syncApiComments);
  const setKnownCommentCount = useEngagementStore(s => s.setKnownCommentCount);
  const { active } = useActiveProfile();
  const viewerId = viewerProfile?.id ?? active?.id;
  const viewerType =
    viewerProfile?.type ?? (active ? identityProfileType(active) : undefined);
  const viewer = React.useMemo(
    () =>
      viewerId && viewerType ? { id: viewerId, type: viewerType } : undefined,
    [viewerId, viewerType],
  );
  const ownsSheet = ownerKey === hostKey && (open || closing);

  // A shared Flash detail can be API-backed without a cached feed row.
  React.useEffect(() => {
    if (ownsSheet && open && contentId && commentsEnabled) {
      setKnownCommentCount(contentId, commentCount);
      void syncApiComments(
        contentId,
        viewer,
        serverBacked ?? sourceType === 'clip',
      );
    }
  }, [
    open,
    ownsSheet,
    sourceType,
    contentId,
    commentCount,
    commentsEnabled,
    serverBacked,
    setKnownCommentCount,
    syncApiComments,
    viewer,
  ]);
  React.useEffect(() => {
    if (!ownsSheet) return;
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        if (!closing) requestClose();
        return true;
      },
    );
    return () => subscription.remove();
  }, [closing, ownsSheet, requestClose]);

  if (!ownsSheet || !sourceType || !contentId) {
    return null;
  }

  return (
    <View pointerEvents="box-none" style={[styles.host, { height }]}>
      {previewHostName ? (
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: '#000' }, canvasStyle]} />
          <PortalHost name={previewHostName} style={StyleSheet.absoluteFill} />
        </View>
      ) : null}
      <CommentsBottomSheet
        key={`${sourceType}:${contentId}`}
        sourceType={sourceType}
        analytics={analytics}
        contentId={contentId}
        commentCount={commentCount}
        visible={open}
        closing={closing}
        commentsEnabled={commentsEnabled}
        serverBacked={serverBacked}
        viewerProfile={viewerProfile ? viewer : undefined}
        postDetails={postDetails}
        clipPreviewProgress={clipPreviewProgress}
        onCloseComplete={completeClose}
        onPlaybackActiveChange={setPlaybackActive}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 50,
    elevation: 50,
  },
});
