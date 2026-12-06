import React, { useMemo } from 'react';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import {
  GroupButton,
  GroupPage,
  GroupStatus,
} from '@/features/messages/components/GroupChatUI';
import {
  isSharedPostUnavailable,
  useSharedKnockPost,
} from '@/features/messages/useSharedKnockPost';
import { mapApiProfileClipToItem } from '@/shared/api/hooks';
import type { RootStackParamList } from '@/shared/navigation/types';
import { SharedClipPlaybackContext } from '../sharedClipPlayback';
import { ReelFeedScreen, ReelViewerBackHeader } from './ReelFeedScreen';
import { groupProfileRefSchema } from '@anticlock/contracts';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { useVideoViewerNavigation } from '@/shared/navigation/useVideoViewerNavigation';

type Props = NativeStackScreenProps<RootStackParamList, 'SharedClip'>;

export function SharedClipScreen({ route }: Props) {
  const profile = useActiveProfile();
  const providedViewer = groupProfileRefSchema.safeParse(route.params.viewer);
  const viewer = providedViewer.data ?? (profile.active
    ? { id: profile.active.id, type: identityProfileType(profile.active) } : undefined);
  const { goBack, backLabel } = useVideoViewerNavigation('PlayFeed');
  const header = <ReelViewerBackHeader accessibilityLabel={backLabel} onPress={goBack} />;
  return viewer ? (
    <SharedClipContent clipId={route.params.clipId} viewer={viewer} header={header} onBack={goBack} />
  ) : (
    <GroupPage title="Clip" onBack={goBack}>
      <GroupStatus loading={profile.isLoading} message={profile.isLoading ? 'Opening Clip…' : 'Choose a Knock profile to open this Clip.'} />
    </GroupPage>
  );
}

function SharedClipContent({ clipId, viewer, header, onBack }: {
  clipId: string;
  viewer: NonNullable<Props['route']['params']['viewer']>;
  header: React.ReactNode;
  onBack: () => void;
}) {
  const post = useSharedKnockPost('clip', clipId, viewer, 'playback');
  const reel = useMemo(
    () => (post.data ? mapApiProfileClipToItem(post.data) : null),
    [post.data],
  );
  if (reel && !post.isError) {
    return (
      <SharedClipPlaybackContext.Provider
        value={{ reel, refresh: post.refetch }}
      >
        <ReelFeedScreen header={header} />
      </SharedClipPlaybackContext.Provider>
    );
  }
  const canRetry = post.isError && !isSharedPostUnavailable(post.error);
  return (
    <GroupPage title="Clip" onBack={onBack}>
      <GroupStatus
        loading={post.isFetching}
        message={
          post.isFetching
            ? 'Opening Clip…'
            : canRetry
            ? 'Could not open Clip'
            : 'Content unavailable'
        }
        action={
          canRetry ? (
            <GroupButton title="Try again" onPress={() => post.refetch()} />
          ) : undefined
        }
      />
    </GroupPage>
  );
}
