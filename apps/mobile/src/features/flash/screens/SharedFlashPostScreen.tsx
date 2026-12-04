import { ScrollView } from '@/shared/components/ScrollToTop';
import React, { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { StyleSheet, View } from 'react-native';
import {
  groupProfileRefSchema,
  type GroupProfileRef,
} from '@anticlock/contracts';
import { FlashPostCard } from '@/features/flash/components/FlashPostCard';
import { useFlashPostViews } from '@/features/flash/hooks/useFlashPostViews';
import { useAssistantStore } from '@/features/assistant/store/assistantStore';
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
import { CommentsBottomSheetHost } from '@/shared/navigation/CommentsBottomSheetHost';
import { mapApiFlashPost } from '@/shared/publishing/contentPostMappers';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { useCommentsSheetStore } from '@/shared/store/commentsSheetStore';

type Props = NativeStackScreenProps<RootStackParamList, 'SharedFlashPost'>;

export function SharedFlashPostScreen({ navigation, route }: Props) {
  const { postId } = route.params;
  const profile = useActiveProfile();
  const providedViewer = groupProfileRefSchema.safeParse(route.params.viewer);
  const viewer =
    providedViewer.data ??
    (profile.active
      ? { id: profile.active.id, type: identityProfileType(profile.active) }
      : undefined);
  const hostKey = route.key;
  const focused = useIsFocused();
  useFocusEffect(
    useCallback(
      () => () => {
        const sheet = useCommentsSheetStore.getState();
        if (sheet.hostKey === hostKey) sheet.completeClose();
      },
      [hostKey],
    ),
  );
  return (
    <View style={styles.screen}>
      <GroupPage
        title="Flash post"
        onBack={() => {
          const sheet = useCommentsSheetStore.getState();
          if (sheet.hostKey === hostKey && (sheet.open || sheet.closing)) {
            sheet.requestClose();
          } else if (navigation.canGoBack()) {
            navigation.goBack();
          } else {
            navigation.navigate('Main', { screen: 'Flash' });
          }
        }}
      >
        {viewer ? (
          <SharedFlashPostContent
            key={postId}
            postId={postId}
            viewer={viewer}
            focused={focused}
            commentsHostKey={hostKey}
          />
        ) : (
          <GroupStatus
            loading={profile.isLoading}
            message={
              profile.isLoading
                ? 'Opening post…'
                : 'Choose a Knock profile to open this post.'
            }
            action={
              profile.isError ? (
                <GroupButton
                  title="Try again"
                  onPress={() => profile.refetch()}
                />
              ) : undefined
            }
          />
        )}
      </GroupPage>
      {focused ? (
        <CommentsBottomSheetHost hostKey={hostKey} viewerProfile={viewer} />
      ) : null}
    </View>
  );
}

function SharedFlashPostContent({
  postId,
  viewer,
  focused,
  commentsHostKey,
}: {
  postId: string;
  viewer: GroupProfileRef;
  focused: boolean;
  commentsHostKey: string;
}) {
  const post = useSharedKnockPost('flash', postId, viewer, 'playback');
  const trackVisiblePosts = useFlashPostViews(viewer);
  const [hasLayout, setHasLayout] = useState(false);
  const [overlayOpen, setOverlayOpen] = useState(false);
  const commentsOpen = useCommentsSheetStore(
    state => state.open || state.closing,
  );
  const assistantOpen = useAssistantStore(
    state => state.open || state.speaking,
  );
  const onOverlayChange = useCallback(
    (_: string, open: boolean) => setOverlayOpen(open),
    [],
  );
  const flashPost = useMemo(
    () => (post.data ? mapApiFlashPost(post.data) : null),
    [post.data],
  );
  const canRetry = post.isError && !isSharedPostUnavailable(post.error);
  const visible = Boolean(
    hasLayout &&
      focused &&
      flashPost?.source === 'api' &&
      !flashPost.isOwn &&
      !post.isError &&
      !overlayOpen &&
      !commentsOpen &&
      !assistantOpen,
  );
  useLayoutEffect(() => {
    trackVisiblePosts(visible ? [postId] : []);
  }, [postId, trackVisiblePosts, visible]);

  return (
    <>
      {flashPost && !post.isError ? (
        <ScrollView
          onLayout={event => setHasLayout(event.nativeEvent.layout.height > 0)}
        >
          <FlashPostCard
            post={flashPost}
            playbackActive={focused && !commentsOpen}
            viewerProfile={viewer}
            commentsHostKey={commentsHostKey}
            onOverlayChange={onOverlayChange}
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

const styles = StyleSheet.create({ screen: { flex: 1 } });
