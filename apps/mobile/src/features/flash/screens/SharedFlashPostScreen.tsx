import React from 'react';
import { ScrollView } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { FlashPostCard } from '@/features/flash/components/FlashPostCard';
import {
  GroupButton,
  GroupPage,
  GroupStatus,
} from '@/features/messages/components/GroupChatUI';
import { loadKnockPost } from '@/features/messages/chatRichModel';
import type { RootStackParamList } from '@/shared/navigation/types';
import { mapApiFlashPost } from '@/shared/publishing/contentPostMappers';
import { beginContentLikeRead } from '@/shared/services/contentLikeCoordinator';

type Props = NativeStackScreenProps<RootStackParamList, 'SharedFlashPost'>;

export function SharedFlashPostScreen({ navigation, route }: Props) {
  const { postId, viewer } = route.params;
  const post = useQuery({
    queryKey: ['shared-flash-post', postId, viewer.type, viewer.id],
    queryFn: async ({ signal }) => {
      const receiveLikes = beginContentLikeRead();
      const result = await loadKnockPost(postId, viewer, signal);
      if (!signal.aborted) receiveLikes([result]);
      return result;
    },
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: 'always',
    retry: false,
  });
  const available =
    !post.isError && !post.isFetching && post.data?.format === 'flash';
  return (
    <GroupPage title="Flash post" onBack={navigation.goBack}>
      {available ? (
        <ScrollView>
          <FlashPostCard post={mapApiFlashPost(post.data!)} playbackActive />
        </ScrollView>
      ) : (
        <GroupStatus
          loading={post.isFetching}
          message={
            post.isFetching
              ? 'Opening post…'
              : 'This post is unavailable for this profile.'
          }
          action={
            post.isError ? (
              <GroupButton
                title="Try again"
                onPress={() => void post.refetch()}
              />
            ) : undefined
          }
        />
      )}
    </GroupPage>
  );
}
