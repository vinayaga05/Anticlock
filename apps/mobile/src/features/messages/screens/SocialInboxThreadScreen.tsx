import React, { useEffect, useRef, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { SocialInboxComment } from '@anticlock/contracts/social-inbox';
import { Button } from '@/shared/components/Button';
import { EmptyState } from '@/shared/components/EmptyState';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { useAuth } from '@/shared/context/AuthProvider';
import { useTheme } from '@/shared/hooks/useTheme';
import type { RootStackParamList } from '@/shared/navigation/types';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import {
  loadSocialThread,
  markSocialThreadRead,
  socialInboxKeys,
  socialInboxLostAccess,
  socialInboxRetry,
  socialPlatformName,
  useSocialInboxScreenRefresh,
  useSocialInboxSummary,
} from '../socialInbox';
import {
  SocialInboxLoading,
  SocialPlatform,
  socialInboxDate,
} from './SocialInboxScreen';
import { SocialInboxReplySheet } from './SocialInboxReplySheet';
import { SocialPostLink, SocialPostMedia } from './SocialInboxMedia';

type Props = NativeStackScreenProps<RootStackParamList, 'SocialInboxThread'>;
type Comment = Pick<
  SocialInboxComment,
  'authorName' | 'text' | 'createdAt' | 'updatedAt'
>;

function CommentCard({
  item,
  parentName,
  replyPlatform,
  reply,
}: {
  item: Comment;
  parentName?: string | null;
  replyPlatform?: string;
  reply?: () => void;
}) {
  const theme = useTheme();
  const edited = Date.parse(item.updatedAt) > Date.parse(item.createdAt);
  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: theme.colors.surface,
          borderColor: theme.colors.border,
        },
      ]}
    >
      <View style={styles.commentTop}>
        <Text style={[theme.typography.bodyBold, { color: theme.colors.textPrimary }]}>
          {item.authorName || 'Social platform user'}
        </Text>
        <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
          {socialInboxDate(item.createdAt)}
          {edited ? ' · Edited' : ''}
        </Text>
      </View>
      {parentName ? (
        <Text
          style={[
            theme.typography.bodySmall,
            { color: theme.colors.textSecondary },
          ]}
        >
          Reply to {parentName}
        </Text>
      ) : null}
      <Text
        selectable
        style={[theme.typography.body, { color: theme.colors.textPrimary }]}
      >
        {item.text || 'Comment unavailable'}
      </Text>
      {reply ? (
        <Button
          title={replyPlatform ? 'Reply on ' + replyPlatform : 'Reply'}
          icon="messages"
          variant="ghost"
          accessibilityLabel={'Reply to ' + (item.authorName || 'comment') + (replyPlatform ? ' on ' + replyPlatform : '')}
          onPress={reply}
          style={styles.replyButton}
        />
      ) : null}
    </View>
  );
}

export function SocialInboxThreadScreen({ route }: Props) {
  const { businessId, threadId } = route.params;
  const { user } = useAuth();
  const theme = useTheme();
  const summary = useSocialInboxSummary();
  const profile = useActiveProfile();
  const business = summary.data?.businesses.find(item => item.id === businessId);
  const target = business && profile.identities.find(identity =>
    identity.id === business.id && identityProfileType(identity) === 'business',
  );
  const usingBusiness = Boolean(target && target.id === profile.active?.id &&
    identityProfileType(profile.active) === 'business');
  const queryClient = useQueryClient();
  const active = useSocialInboxScreenRefresh();
  const attempted = useRef<string | null>(null);
  const [readFailure, setReadFailure] = useState(false);
  const [replyingTo, setReplyingTo] = useState<string>();
  const key = socialInboxKeys.thread(user?.id, businessId, threadId);
  const query = useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam, signal }) =>
      loadSocialThread(businessId, threadId, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: page => page.repliesNext,
    enabled: Boolean(usingBusiness && user?.id && user.id !== 'temporary-guest'),
    retry: socialInboxRetry,
    refetchInterval: active ? 30_000 : false,
    refetchOnMount: 'always',
  });

  const { mutate: acknowledge } = useMutation({
    mutationFn: ({ cursor }: { cursor: string }) =>
      markSocialThreadRead(businessId, threadId, cursor),
    onSuccess: () => {
      setReadFailure(false);
      void queryClient.invalidateQueries({
        queryKey: socialInboxKeys.summary(user?.id),
      });
      void queryClient.invalidateQueries({
        queryKey: socialInboxKeys.threads(user?.id, businessId),
      });
      queryClient.invalidateQueries({
        queryKey: socialInboxKeys.posts(user?.id, businessId),
      });
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
    },
    onError: error => {
      if (socialInboxLostAccess(error))
        void queryClient.invalidateQueries({ queryKey: key });
      else setReadFailure(true);
    },
  });
  const blocked = socialInboxLostAccess(query.error) || socialInboxLostAccess(summary.error);
  const item =
    usingBusiness && query.isFetchedAfterMount && !blocked ? query.data?.pages[0] : undefined;
  const cursor = item?.readCursor;
  const unread = item?.unread;

  useEffect(() => {
    if (!active || !cursor || !unread || query.isError) return;
    const request = [user?.id, businessId, threadId, cursor].join('/');
    if (attempted.current === request) return;
    attempted.current = request;
    acknowledge({ cursor });
  }, [
    acknowledge,
    active,
    businessId,
    cursor,
    query.isError,
    threadId,
    unread,
    user?.id,
  ]);

  if (!usingBusiness) {
    return (
      <ScreenContainer tabAware={false} edges={['left', 'right', 'bottom']}>
        {summary.isPending || profile.isLoading ? (
          <SocialInboxLoading label="Loading Social Inbox…" />
        ) : target ? (
          <EmptyState
            icon="messages"
            title={target.name + ' Social Inbox'}
            actionLabel={'Switch to ' + target.name}
            onAction={() => profile.setActive(target)}
          />
        ) : (
          <EmptyState
            icon="messages"
            title="Thread unavailable"
            description="Check your business access and try again."
            actionLabel={summary.isError ? 'Retry' : undefined}
            onAction={() => summary.refetch()}
          />
        )}
      </ScreenContainer>
    );
  }

  if (!item) {
    return (
      <ScreenContainer tabAware={false} edges={['left', 'right', 'bottom']}>
        {query.isError ? (
          <EmptyState
            icon="messages"
            title={blocked ? 'Thread unavailable' : 'Could not load the thread'}
            description={
              blocked
                ? 'This comment may have been removed or your business access changed.'
                : undefined
            }
            actionLabel={blocked ? undefined : 'Retry'}
            onAction={() => void query.refetch()}
          />
        ) : (
          <SocialInboxLoading label="Loading thread…" />
        )}
      </ScreenContainer>
    );
  }

  const replies = new Map<string, SocialInboxComment>();
  for (const page of query.data?.pages ?? []) {
    for (const comment of page.replies)
      if (!replies.has(comment.id)) replies.set(comment.id, comment);
  }
  const source = socialPlatformName[item.provider];
  const canReply = item.canReply !== false;

  return (
    <ScreenContainer
      tabAware={false}
      edges={['left', 'right', 'bottom']}
      padded={false}
      contentStyle={styles.fill}
    >
      <FlatList
        data={[...replies.values()]}
        keyExtractor={reply => reply.id}
        contentContainerStyle={styles.list}
        refreshing={query.isRefetching}
        onRefresh={() => {
          if (readFailure && cursor) acknowledge({ cursor });
          void query.refetch();
        }}
        ListHeaderComponent={
          <View style={styles.header}>
            <View style={[styles.source, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}>
              <SocialPostMedia media={item.media} platform={item.provider} postUrl={item.postUrl} active={active} />
              <View style={styles.sourceDetails}>
                <Text
                  accessibilityRole="header"
                  numberOfLines={2}
                  style={[theme.typography.section, { color: theme.colors.textPrimary }]}
                >
                  {item.postTitle || 'Published post'}
                </Text>
                <View style={styles.commentTop}>
                  <SocialPlatform provider={item.provider} comment={false} />
                  <Text numberOfLines={1} style={[theme.typography.bodySmall, styles.account, { color: theme.colors.textSecondary }]}>
                    {item.accountName}
                  </Text>
                </View>
                <SocialPostLink provider={item.provider} url={item.postUrl} />
              </View>
            </View>
            <Text accessibilityRole="header" style={[theme.typography.bodyBold, { color: theme.colors.textPrimary }]}>
              {source} comment
            </Text>
            <CommentCard
              item={{ ...item, updatedAt: item.createdAt }}
              replyPlatform={source}
              reply={
                canReply && item.rootCommentId
                  ? () => setReplyingTo(item.rootCommentId)
                  : undefined
              }
            />
            <Text
              accessibilityRole="header"
              style={[
                theme.typography.section,
                { color: theme.colors.textPrimary },
              ]}
            >
              Replies
            </Text>
            {readFailure && cursor ? (
              <Button
                title="Retry marking as read"
                variant="ghost"
                onPress={() => acknowledge({ cursor })}
              />
            ) : null}
          </View>
        }
        ListEmptyComponent={
          <Text
            style={[
              theme.typography.bodySmall,
              { color: theme.colors.textSecondary },
            ]}
          >
            No replies yet
          </Text>
        }
        renderItem={({ item: reply }) => (
          <CommentCard
            item={reply}
            replyPlatform={source}
            parentName={
              reply.parentId ? replies.get(reply.parentId)?.authorName : null
            }
            reply={canReply ? () => setReplyingTo(reply.id) : undefined}
          />
        )}
        ListFooterComponent={
          <>
            {query.isError ? (
              <Text
                accessibilityLiveRegion="polite"
                style={[
                  theme.typography.bodySmall,
                  { color: theme.colors.textSecondary },
                ]}
              >
                Could not refresh. Pull down to try again.
              </Text>
            ) : null}
            {query.hasNextPage ? (
              <Button
                title="Load earlier replies"
                variant="ghost"
                loading={query.isFetchingNextPage}
                onPress={() => void query.fetchNextPage()}
              />
            ) : null}
          </>
        }
      />
      {replyingTo && canReply ? (
        <SocialInboxReplySheet
          key={replyingTo}
          businessId={businessId}
          threadId={threadId}
          commentId={replyingTo}
          provider={item.provider}
          active={active}
          close={() => setReplyingTo(undefined)}
          onChange={() => void query.refetch()}
        />
      ) : null}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, paddingBottom: 0 },
  list: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 24, gap: 10 },
  header: { gap: 12 },
  source: { borderRadius: 16, borderWidth: 1, overflow: 'hidden' },
  sourceDetails: { padding: 12, gap: 6 },
  commentTop: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  account: { flexShrink: 1 },
  card: { borderWidth: 1, borderRadius: 14, padding: 12, gap: 4 },
  replyButton: { alignSelf: 'flex-start', paddingHorizontal: 8, minHeight: 44 },
});
