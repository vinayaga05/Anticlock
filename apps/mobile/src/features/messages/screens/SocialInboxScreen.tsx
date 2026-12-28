import React, { useCallback, useState } from 'react';
import { ActivityIndicator, BackHandler, FlatList, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type {
  SocialInboxAccount,
  SocialInboxBusiness,
  SocialInboxPost,
  SocialInboxProvider,
  SocialInboxThread,
} from '@anticlock/contracts/social-inbox';
import { AppIcon } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { EmptyState } from '@/shared/components/EmptyState';
import { PressableScale } from '@/shared/components/PressableScale';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { useAuth } from '@/shared/context/AuthProvider';
import { useTheme } from '@/shared/hooks/useTheme';
import type { RootStackParamList } from '@/shared/navigation/types';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import {
  loadSocialPosts,
  loadSocialThreads,
  socialInboxKeys,
  socialInboxLostAccess,
  socialInboxRetry,
  socialPlatformName,
  useSocialInboxScreenRefresh,
  useSocialInboxSummary,
} from '../socialInbox';
import { SocialPostLink, SocialPostMedia } from './SocialInboxMedia';

type Props = NativeStackScreenProps<RootStackParamList, 'SocialInbox'>;

const platforms = ['facebook', 'instagram', 'youtube'] as const;
const platformIcons = { facebook: 'messages', instagram: 'camera', youtube: 'play' } as const;

export function SocialPlatform({ provider, comment = true }: {
  provider: SocialInboxProvider;
  comment?: boolean;
}) {
  const theme = useTheme();
  return (
    <View style={[styles.platform, { backgroundColor: theme.colors.surfaceSecondary }]}>
      <AppIcon name={platformIcons[provider]} size={16} color={theme.colors.primary} />
      <Text style={[theme.typography.bodySmall, { color: theme.colors.textPrimary }]}>
        {socialPlatformName[provider]}{comment ? ' comment' : ''}
      </Text>
    </View>
  );
}

export function socialInboxDate(value: string | null) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? date.toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
    : '';
}

function InboxFilter({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[
        styles.chip,
        {
          borderColor: selected ? theme.colors.primary : theme.colors.border,
          backgroundColor: selected ? theme.colors.surfaceSecondary : theme.colors.surface,
        },
      ]}
    >
      <Text style={[theme.typography.bodySmall, { color: theme.colors.textPrimary }]}>{label}</Text>
    </PressableScale>
  );
}

export function SocialInboxLoading({ label }: { label: string }) {
  const theme = useTheme();
  return (
    <View style={styles.loading}>
      <ActivityIndicator color={theme.colors.primary} />
      <Text
        style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}
        accessibilityLiveRegion="polite"
      >
        {label}
      </Text>
    </View>
  );
}

function syncHealth(account: SocialInboxAccount) {
  const status = {
    pending: 'Waiting for first sync',
    ready: 'Sync active',
    delayed: 'Sync delayed',
    needs_reconnect: 'Reconnect in Social Studio',
    disabled: 'Sync paused',
  }[account.syncStatus];
  const time = socialInboxDate(account.lastSyncedAt);
  return time ? `${status} · Last synced ${time}` : status;
}

function ThreadRow({ item, onPress }: { item: SocialInboxThread; onPress: () => void }) {
  const theme = useTheme();
  const author = item.authorName || 'Social platform user';
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[
        item.unread ? 'Unread' : null,
        socialPlatformName[item.provider] + ' comment',
        author,
        item.text,
        socialInboxDate(item.updatedAt),
      ]
        .filter(Boolean)
        .join('. ')}
      style={[
        styles.thread,
        {
          borderColor: item.unread ? theme.colors.primary : theme.colors.border,
          backgroundColor: theme.colors.surface,
        },
      ]}
    >
      <View style={styles.threadHeading}>
        <Text style={[styles.grow, theme.typography.bodyBold, { color: theme.colors.textPrimary }]}>{author}</Text>
        {item.unread ? <View style={[styles.dot, { backgroundColor: theme.colors.primary }]} /> : null}
        <AppIcon name="chevron-right" size={16} color={theme.colors.textSecondary} />
      </View>
      <Text numberOfLines={2} style={[theme.typography.body, { color: theme.colors.textPrimary }]}>
        {item.text || 'Comment unavailable'}
      </Text>
      <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
        {socialInboxDate(item.updatedAt)} · {item.replyCount} {item.replyCount === 1 ? 'reply' : 'replies'}
      </Text>
    </PressableScale>
  );
}

type PostGroup = { id: string; posts: SocialInboxPost[] };

function postTitle(post: SocialInboxPost) {
  return post.postTitle || post.postPreview || 'Published post';
}

function groupPosts(posts: Iterable<SocialInboxPost>) {
  const groups = new Map<string, PostGroup>();
  for (const post of posts) {
    const id = post.contentId ? 'content:' + post.contentId : 'post:' + post.id;
    const group = groups.get(id);
    if (group) group.posts.push(post);
    else groups.set(id, { id, posts: [post] });
  }
  return groups;
}

function PlatformActivity({ post, selected, onPress }: {
  post: SocialInboxPost;
  selected?: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  const platform = socialPlatformName[post.provider];
  const count = post.threadCount + (post.threadCount === 1 ? ' comment' : ' comments');
  const unread = post.unreadCount ? post.unreadCount + ' unread' : null;
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityState={selected === undefined ? undefined : { selected }}
      accessibilityLabel={[platform, postTitle(post), post.accountName, count, unread].filter(Boolean).join('. ')}
      style={[styles.activity, {
        backgroundColor: selected ? theme.colors.surfaceSecondary : theme.colors.surface,
        borderColor: theme.colors.border,
      }]}
    >
      <View style={[styles.platformIcon, { backgroundColor: theme.colors.surfaceSecondary }]}>
        <AppIcon name={platformIcons[post.provider]} color={theme.colors.primary} size={17} />
      </View>
      <View style={styles.grow}>
        <Text style={[theme.typography.bodyBold, { color: theme.colors.textPrimary }]}>{platform}</Text>
        <Text numberOfLines={1} style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
          {post.accountName}
        </Text>
      </View>
      <View style={styles.activityCount}>
        <Text style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}>{count}</Text>
        {unread ? (
          <Text style={[styles.unread, theme.typography.caption, {
            color: theme.colors.primary,
            backgroundColor: theme.colors.surfaceSecondary,
          }]}>{unread}</Text>
        ) : null}
      </View>
      <AppIcon name={selected ? 'chevron-down' : 'chevron-right'} color={theme.colors.textSecondary} size={16} />
    </PressableScale>
  );
}

function visualPost(posts: SocialInboxPost[]) {
  return posts.find(post => post.media?.kind === 'video')
    ?? posts.find(post => post.media)
    ?? posts.find(post => post.provider === 'youtube')
    ?? posts[0]!;
}

function PostCard({ group, onSelect }: { group: PostGroup; onSelect: (post: SocialInboxPost) => void }) {
  const theme = useTheme();
  const first = group.posts[0]!;
  const visual = visualPost(group.posts);
  return (
    <View style={[styles.postCard, { borderColor: theme.colors.border, backgroundColor: theme.colors.surface }]}>
      <SocialPostMedia media={visual.media} platform={visual.provider} postUrl={visual.postUrl} onOpen={() => onSelect(visual)} />
      <View style={styles.postHeading}>
        <Text accessibilityRole="header" numberOfLines={2} style={[theme.typography.bodyBold, { color: theme.colors.textPrimary }]}>
          {postTitle(first)}
        </Text>
        {first.assignedBusinessName ? (
          <Text numberOfLines={1} style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            {first.assignedBusinessName}
          </Text>
        ) : null}
      </View>
      {group.posts.map(post => <PlatformActivity key={post.id} post={post} onPress={() => onSelect(post)} />)}
    </View>
  );
}

export function SocialInboxScreen({ navigation, route }: Props) {
  const summary = useSocialInboxSummary();
  const profile = useActiveProfile();
  const activeBusinessId = profile.active && identityProfileType(profile.active) === 'business'
    ? profile.active.id
    : undefined;
  const businessId = route.params?.businessId ?? activeBusinessId;
  const business = summary.data?.businesses.find(item => item.id === businessId);

  if (business && activeBusinessId === business.id) {
    return <BusinessSocialInbox key={business.id} business={business} navigation={navigation} summary={summary} />;
  }

  const target = business && profile.identities.find(item =>
    identityProfileType(item) === 'business' && item.id === business.id,
  );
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
          title="Social Inbox unavailable"
          description={businessId ? 'Check your business access and try again.' : 'Switch to a business profile to view its Social Inbox.'}
          actionLabel={summary.isError ? 'Retry' : undefined}
          onAction={() => summary.refetch()}
        />
      )}
    </ScreenContainer>
  );
}

function BusinessSocialInbox({ business, navigation, summary }: {
  business: SocialInboxBusiness;
  navigation: Props['navigation'];
  summary: ReturnType<typeof useSocialInboxSummary>;
}) {
  const theme = useTheme();
  const { user } = useAuth();
  const active = useSocialInboxScreenRefresh();
  const id = business.id;
  const [provider, setProvider] = useState<SocialInboxProvider>();
  const [accountId, setAccountId] = useState<string>();
  const [postId, setPostId] = useState<string>();
  const [unread, setUnread] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const shownAccounts = business.accounts.filter(item => !provider || provider === item.provider);
  const account = shownAccounts.find(item => item.id === accountId);
  const selectedAccounts = account ? [account] : shownAccounts;
  const flaggedAccounts = selectedAccounts.filter(item => item.syncStatus !== 'ready');
  const postFilters = { provider, accountId: account?.id };
  const threadFilters = { postId, unread };
  const posts = useInfiniteQuery({
    queryKey: [...socialInboxKeys.posts(user?.id, id), postFilters],
    queryFn: ({ pageParam, signal }) => loadSocialPosts(id, postFilters, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: page => page.next,
    enabled: Boolean(user?.id),
    retry: socialInboxRetry,
    refetchInterval: active ? 30_000 : false,
    refetchOnMount: 'always',
  });
  const postRows = new Map<string, SocialInboxPost>();
  if (posts.isFetchedAfterMount && !socialInboxLostAccess(posts.error)) {
    for (const page of posts.data?.pages ?? []) {
      for (const item of page.items) if (!postRows.has(item.id)) postRows.set(item.id, item);
    }
  }
  const selectedPost = postId ? postRows.get(postId) : undefined;
  const threads = useInfiniteQuery({
    queryKey: [...socialInboxKeys.threads(user?.id, id), threadFilters],
    queryFn: ({ pageParam, signal }) => loadSocialThreads(id, threadFilters, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: page => page.next,
    enabled: Boolean(selectedPost && user?.id),
    retry: socialInboxRetry,
    refetchInterval: active ? 30_000 : false,
    refetchOnMount: 'always',
  });
  const query = postId ? threads : posts;
  const blocked = socialInboxLostAccess(query.error) || socialInboxLostAccess(posts.error);
  const threadRows = new Map<string, SocialInboxThread>();
  if (selectedPost && threads.isFetchedAfterMount && !blocked) {
    for (const page of threads.data?.pages ?? []) {
      for (const item of page.items) if (!threadRows.has(item.id)) threadRows.set(item.id, item);
    }
  }
  const groups = groupPosts(postRows.values());
  const selectedGroup = selectedPost && groups.get(
    selectedPost.contentId ? 'content:' + selectedPost.contentId : 'post:' + selectedPost.id,
  );
  const selectedVisual = selectedGroup ? visualPost(selectedGroup.posts) : selectedPost;
  const rows = blocked ? [] : postId ? [...threadRows.values()] : [...groups.values()];
  const closePost = useCallback(() => {
    setPostId(undefined);
    setUnread(false);
  }, []);
  useFocusEffect(useCallback(() => {
    if (!postId) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      closePost();
      return true;
    });
    return () => subscription.remove();
  }, [postId, closePost]));

  function refresh() {
    summary.refetch();
    posts.refetch();
    if (selectedPost) threads.refetch();
  }

  function selectPost(post: SocialInboxPost) {
    setPostId(post.id);
    setUnread(false);
  }
  return (
    <ScreenContainer tabAware={false} edges={['left', 'right', 'bottom']} padded={false} contentStyle={styles.fill}>
      <FlatList<PostGroup | SocialInboxThread>
        data={rows}
        keyExtractor={item => item.id}
        contentContainerStyle={styles.list}
        refreshing={summary.isRefetching || query.isRefetching}
        onRefresh={refresh}
        ListHeaderComponent={
          <View style={styles.controls}>
            {postId ? (
              <>
                <Button title="All posts" icon="chevron-left" variant="ghost" style={styles.back} onPress={closePost} />
                {selectedPost && selectedVisual && !blocked ? (
                  <>
                    <View style={[styles.postCard, { borderColor: theme.colors.border, backgroundColor: theme.colors.surface }]}>
                      <SocialPostMedia
                        key={selectedPost.contentId ?? selectedPost.id}
                        media={selectedVisual.media}
                        platform={selectedVisual.provider}
                        postUrl={selectedVisual.postUrl}
                        active={active}
                      />
                      <View style={styles.postHeading}>
                        <Text accessibilityRole="header" style={[theme.typography.section, { color: theme.colors.textPrimary }]}>
                          {postTitle(selectedPost)}
                        </Text>
                        <SocialPostLink provider={selectedPost.provider} url={selectedPost.postUrl} />
                      </View>
                      {(selectedGroup?.posts ?? [selectedPost]).map(post => (
                        <PlatformActivity key={post.id} post={post} selected={post.id === selectedPost.id} onPress={() => selectPost(post)} />
                      ))}
                    </View>
                    <View style={styles.chips}>
                      <Text accessibilityRole="header" style={[theme.typography.bodyBold, styles.grow, { color: theme.colors.textPrimary }]}>
                        {socialPlatformName[selectedPost.provider] + ' comments'}
                      </Text>
                      <InboxFilter label="Unread only" selected={unread} onPress={() => setUnread(value => !value)} />
                    </View>
                  </>
                ) : null}
              </>
            ) : (
              <>
                <Text accessibilityRole="header" style={[theme.typography.section, { color: theme.colors.textPrimary }]}>
                  {business.name}
                </Text>
                <View style={styles.chips}>
                  <InboxFilter label="All platforms" selected={!provider} onPress={() => {
                    setProvider(undefined);
                    setAccountId(undefined);
                  }} />
                  {platforms.map(platform => (
                    <InboxFilter
                      key={platform}
                      label={socialPlatformName[platform]}
                      selected={provider === platform}
                      onPress={() => {
                        setProvider(platform);
                        setAccountId(undefined);
                      }}
                    />
                  ))}
                  {shownAccounts.length > 1 ? (
                    <InboxFilter label="Accounts" selected={filtersOpen || Boolean(account)} onPress={() => setFiltersOpen(open => !open)} />
                  ) : null}
                </View>
                {filtersOpen && shownAccounts.length > 1 ? (
                  <View style={styles.chips}>
                    <InboxFilter label="All accounts" selected={!account} onPress={() => setAccountId(undefined)} />
                    {shownAccounts.map(item => (
                      <InboxFilter
                        key={item.id}
                        label={item.name}
                        selected={item.id === account?.id}
                        onPress={() => setAccountId(item.id)}
                      />
                    ))}
                  </View>
                ) : null}
                {flaggedAccounts.length ? (
                  <View style={[styles.health, { backgroundColor: theme.colors.surfaceSecondary }]}>
                    {flaggedAccounts.map(item => (
                      <Text key={item.id} style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}>
                        {item.name} · {syncHealth(item)}
                      </Text>
                    ))}
                  </View>
                ) : null}
              </>
            )}
          </View>
        }
        ListEmptyComponent={
          blocked ? (
            <EmptyState icon="messages" title="Social Inbox unavailable" description="Check your business access and try again." actionLabel="Refresh" onAction={refresh} />
          ) : postId && !selectedPost ? (
            posts.isFetching ? <SocialInboxLoading label="Loading post…" /> : (
              <EmptyState icon="messages" title="Post unavailable" actionLabel="All posts" onAction={closePost} />
            )
          ) : query.isPending || (!query.isFetchedAfterMount && query.isFetching) ? (
            <SocialInboxLoading label={postId ? 'Loading comments…' : 'Loading posts…'} />
          ) : query.isError ? (
            <EmptyState icon="messages" title={postId ? 'Could not load comments' : 'Could not load posts'} actionLabel="Retry" onAction={refresh} />
          ) : (
            <EmptyState icon="messages" title={postId ? unread ? 'No unread comments' : 'No comments yet' : 'No published posts'} />
          )
        }
        ListFooterComponent={
          rows.length ? (
            <>
              {query.isError ? (
                <Text accessibilityLiveRegion="polite" style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}>
                  Could not refresh. Pull down to try again.
                </Text>
              ) : null}
              {query.hasNextPage ? (
                <Button
                  title={postId ? 'Load more comments' : 'Load more posts'}
                  variant="ghost"
                  loading={query.isFetchingNextPage}
                  onPress={() => query.fetchNextPage()}
                />
              ) : null}
            </>
          ) : null
        }
        renderItem={({ item }) => 'posts' in item ? (
          <PostCard group={item} onSelect={selectPost} />
        ) : (
          <ThreadRow item={item} onPress={() => navigation.navigate('SocialInboxThread', { businessId: id, threadId: item.id })} />
        )}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, paddingBottom: 0 },
  list: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 24, gap: 12 },
  controls: { gap: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  chip: {
    minHeight: 44,
    maxWidth: '100%',
    borderRadius: 16,
    borderWidth: 1,
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  platform: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    gap: 6,
    borderRadius: 10,
    paddingVertical: 4,
    paddingHorizontal: 8,
  },
  back: { alignSelf: 'flex-start', paddingHorizontal: 8, minHeight: 44 },
  postCard: { borderWidth: 1, borderRadius: 16, overflow: 'hidden' },
  postHeading: { paddingHorizontal: 14, paddingVertical: 12, gap: 4 },
  activity: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10, gap: 10, borderTopWidth: StyleSheet.hairlineWidth, minHeight: 54 },
  platformIcon: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  activityCount: { alignItems: 'flex-end', gap: 1 },
  unread: { borderRadius: 10, paddingVertical: 2, paddingHorizontal: 6, overflow: 'hidden' },
  grow: { flex: 1, minWidth: 0 },
  thread: { borderWidth: 1, borderRadius: 16, padding: 12, gap: 5 },
  threadHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  health: { borderRadius: 12, padding: 12, gap: 4 },
  loading: { paddingVertical: 40, alignItems: 'center', gap: 8 },
});
