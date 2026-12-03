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
import { ReelFeedScreen } from './ReelFeedScreen';

type Props = NativeStackScreenProps<RootStackParamList, 'SharedClip'>;

export function SharedClipScreen({ navigation, route }: Props) {
  const { clipId, viewer } = route.params;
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
        <ReelFeedScreen />
      </SharedClipPlaybackContext.Provider>
    );
  }
  const canRetry = post.isError && !isSharedPostUnavailable(post.error);
  return (
    <GroupPage title="Clip" onBack={navigation.goBack}>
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
