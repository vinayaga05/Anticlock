import { ScrollView } from '@/shared/components/ScrollToTop';
import React, { useMemo } from 'react';
import { useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { groupProfileRefSchema, type GroupProfileRef } from '@anticlock/contracts';
import { FlashPostCard } from '@/features/flash/components/FlashPostCard';
import {
  GroupButton,
  GroupPage,
  GroupStatus,
} from '@/features/messages/components/GroupChatUI';
import {
  isSharedPostUnavailable,
  useSharedKnockPost,
} from '@/features/messages/useSharedKnockPost';
import type { RootStackParamList } from '@/shared/navigation/types';
import { mapApiFlashPost } from '@/shared/publishing/contentPostMappers';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';

type Props = NativeStackScreenProps<RootStackParamList, 'SharedFlashPost'>;

export function SharedFlashPostScreen({ navigation, route }: Props) {
  const { postId } = route.params;
  const profile = useActiveProfile();
  const providedViewer = groupProfileRefSchema.safeParse(route.params.viewer);
  const viewer = providedViewer.data ?? (profile.active
    ? { id: profile.active.id, type: identityProfileType(profile.active) }
    : undefined);
  return (
    <GroupPage title="Flash post" onBack={() => {
      if (navigation.canGoBack()) navigation.goBack();
      else navigation.navigate('Main', { screen: 'Flash' });
    }}>
      {viewer ? (
        <SharedFlashPostContent postId={postId} viewer={viewer} />
      ) : (
        <GroupStatus
          loading={profile.isLoading}
          message={profile.isLoading ? 'Opening post…' : 'Choose a Knock profile to open this post.'}
          action={profile.isError ? <GroupButton title="Try again" onPress={() => profile.refetch()} /> : undefined}
        />
      )}
    </GroupPage>
  );
}

function SharedFlashPostContent({ postId, viewer }: { postId: string; viewer: GroupProfileRef }) {
  const focused = useIsFocused();
  const post = useSharedKnockPost('flash', postId, viewer, 'playback');
  const flashPost = useMemo(
    () => (post.data ? mapApiFlashPost(post.data) : null),
    [post.data],
  );
  const canRetry = post.isError && !isSharedPostUnavailable(post.error);
  return (
    <>
      {flashPost && !post.isError ? (
        <ScrollView>
          <FlashPostCard
            post={flashPost}
            playbackActive={focused}
            viewerProfile={viewer}
          />
        </ScrollView>
      ) : (
        <GroupStatus
          loading={post.isFetching}
          message={
            post.isFetching
              ? 'Opening post…'
              : canRetry
              ? 'Could not open post'
              : 'Content unavailable'
          }
          action={
            canRetry ? (
              <GroupButton title="Try again" onPress={() => post.refetch()} />
            ) : undefined
          }
        />
      )}
    </>
  );
}
