import React, { useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from 'react-native';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type {
  SocialInboxAccount,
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
import {
  loadSocialThreads,
  socialInboxKeys,
  socialInboxLostAccess,
  socialInboxRetry,
  socialPlatformName,
  useSocialInboxScreenRefresh,
  useSocialInboxSummary,
} from '../socialInbox';

type Props = NativeStackScreenProps<RootStackParamList, 'SocialInbox'>;

const platforms = ['facebook', 'instagram', 'youtube'] as const;
const platformIcons = { facebook: 'messages', instagram: 'camera', youtube: 'play' } as const;

export function SocialPlatform({ provider }: { provider: SocialInboxProvider }) {
  const theme = useTheme();
  return (
    <View style={[styles.platform, { backgroundColor: theme.colors.surfaceSecondary }]}>
      <AppIcon name={platformIcons[provider]} size={16} color={theme.colors.primary} />
      <Text style={[theme.typography.bodySmall, { color: theme.colors.textPrimary }]}>
        {socialPlatformName[provider]} comment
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
  const title = item.postTitle || item.postPreview || 'Published post';
  const author = item.authorName || 'Social platform user';
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={[
        item.unread ? 'Unread' : null,
        socialPlatformName[item.provider] + ' comment',
        author,
        item.accountName,
        title,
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
        <SocialPlatform provider={item.provider} />
        {item.unread ? <View style={[styles.dot, { backgroundColor: theme.colors.primary }]} /> : null}
      </View>
      <Text style={[theme.typography.bodyBold, { color: theme.colors.textPrimary }]}>{author}</Text>
      <Text numberOfLines={2} style={[theme.typography.body, { color: theme.colors.textPrimary }]}>
        {item.text || 'Comment unavailable'}
      </Text>
      <Text numberOfLines={2} style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}>
        {item.accountName} · {title}
      </Text>
      <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
        {socialInboxDate(item.updatedAt)} · {item.replyCount} {item.replyCount === 1 ? 'reply' : 'replies'}
      </Text>
    </PressableScale>
  );
}

export function SocialInboxScreen({ navigation, route }: Props) {
  const theme = useTheme();
  const { user } = useAuth();
  const summary = useSocialInboxSummary();
  const active = useSocialInboxScreenRefresh();
  const [businessId, setBusinessId] = useState(route.params?.businessId);
  const [provider, setProvider] = useState<SocialInboxProvider>();
  const [accountId, setAccountId] = useState<string>();
  const [unread, setUnread] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const businesses = summary.data?.businesses ?? [];
  const business = businesses.find(item => item.id === businessId) ?? businesses[0];
  const id = business?.id ?? '';
  const account = business?.accounts.find(
    item => item.id === accountId && (!provider || provider === item.provider),
  );
  const filters = { provider, accountId: account?.id, unread };
  const query = useInfiniteQuery({
    queryKey: [...socialInboxKeys.threads(user?.id, id), filters],
    queryFn: ({ pageParam, signal }) => loadSocialThreads(id, filters, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: page => page.next,
    enabled: Boolean(id && user?.id),
    retry: socialInboxRetry,
    refetchInterval: active ? 30_000 : false,
    refetchOnMount: 'always',
  });
  const blocked = socialInboxLostAccess(query.error) || socialInboxLostAccess(summary.error);
  const unique = new Map<string, SocialInboxThread>();
  if (query.isFetchedAfterMount && !blocked) {
    for (const page of query.data?.pages ?? []) {
      for (const item of page.items) if (!unique.has(item.id)) unique.set(item.id, item);
    }
  }
  const rows = [...unique.values()];
  const shownAccounts = (business?.accounts ?? []).filter(item => !provider || provider === item.provider);
  const selectedAccounts = account ? [account] : shownAccounts;

  function refresh() {
    void summary.refetch();
    if (business) void query.refetch();
  }

  return (
    <ScreenContainer
      tabAware={false}
      edges={['left', 'right', 'bottom']}
      padded={false}
      contentStyle={styles.fill}
    >
      <FlatList
        data={rows}
        keyExtractor={item => item.id}
        contentContainerStyle={styles.list}
        refreshing={summary.isRefetching || query.isRefetching}
        onRefresh={refresh}
        ListHeaderComponent={
          business ? (
            <View style={styles.controls}>
              {businesses.length > 1 ? (
                <View style={styles.controlGroup}>
                  <Text
                    accessibilityRole="header"
                    style={[theme.typography.bodyBold, { color: theme.colors.textPrimary }]}
                  >
                    Business
                  </Text>
                  <View style={styles.chips}>
                    {businesses.map(item => (
                      <InboxFilter
                        key={item.id}
                        label={item.unreadCount ? item.name + ' (' + item.unreadCount + ')' : item.name}
                        selected={id === item.id}
                        onPress={() => {
                          setBusinessId(item.id);
                          setAccountId(undefined);
                          setProvider(undefined);
                        }}
                      />
                    ))}
                  </View>
                </View>
              ) : (
                <Text
                  accessibilityRole="header"
                  style={[theme.typography.section, { color: theme.colors.textPrimary }]}
                >
                  {business.name}
                </Text>
              )}
              <View style={styles.chips}>
                <InboxFilter label="All comments" selected={!unread} onPress={() => setUnread(false)} />
                <InboxFilter label="Unread" selected={unread} onPress={() => setUnread(true)} />
                <InboxFilter
                  label={filtersOpen ? 'Hide filters' : provider || account ? 'Filters active' : 'Filters'}
                  selected={filtersOpen || Boolean(provider || account)}
                  onPress={() => setFiltersOpen(value => !value)}
                />
              </View>
              {filtersOpen ? (
                <View style={styles.controls}>
                  <View style={styles.controlGroup}>
                    <Text
                      accessibilityRole="header"
                      style={[theme.typography.bodyBold, { color: theme.colors.textPrimary }]}
                    >
                      Platform
                    </Text>
                    <View style={styles.chips}>
                      <InboxFilter
                        label="All platforms"
                        selected={!provider}
                        onPress={() => {
                          setProvider(undefined);
                          setAccountId(undefined);
                        }}
                      />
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
                    </View>
                  </View>
                  {shownAccounts.length ? (
                    <View style={styles.controlGroup}>
                      <Text
                        accessibilityRole="header"
                        style={[theme.typography.bodyBold, { color: theme.colors.textPrimary }]}
                      >
                        Account
                      </Text>
                      <View style={styles.chips}>
                        <InboxFilter
                          label="All accounts"
                          selected={!account}
                          onPress={() => setAccountId(undefined)}
                        />
                        {shownAccounts.map(item => (
                          <InboxFilter
                            key={item.id}
                            label={item.name + ' · ' + socialPlatformName[item.provider]}
                            selected={item.id === account?.id}
                            onPress={() => setAccountId(item.id)}
                          />
                        ))}
                      </View>
                    </View>
                  ) : null}
                </View>
              ) : null}
              {selectedAccounts.length ? (
                <View style={[styles.health, { backgroundColor: theme.colors.surfaceSecondary }]}>
                  <Text style={[theme.typography.bodyBold, { color: theme.colors.textPrimary }]}>
                    Sync status
                  </Text>
                  {selectedAccounts.map(item => (
                    <Text
                      key={item.id}
                      style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}
                    >
                      {socialPlatformName[item.provider]} · {item.name} · {syncHealth(item)}
                    </Text>
                  ))}
                </View>
              ) : null}
            </View>
          ) : null
        }
        ListEmptyComponent={
          blocked ? (
            <EmptyState
              icon="messages"
              title="Social Inbox unavailable"
              description="Check your business access and try again."
              actionLabel="Refresh"
              onAction={refresh}
            />
          ) : summary.isPending ||
            (business && (query.isPending || (!query.isFetchedAfterMount && query.isFetching))) ? (
            <SocialInboxLoading label="Loading comments…" />
          ) : summary.isError || query.isError ? (
            <EmptyState
              icon="messages"
              title="Could not load comments"
              actionLabel="Retry"
              onAction={refresh}
            />
          ) : (
            <EmptyState
              icon="messages"
              title={!business ? 'No connected business' : unread ? 'No unread comments' : 'No comments yet'}
              description={
                business && !unread ? 'Comments from tracked posts appear here after sync.' : undefined
              }
            />
          )
        }
        ListFooterComponent={
          rows.length ? (
            <>
              {query.isError ? (
                <Text
                  accessibilityLiveRegion="polite"
                  style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}
                >
                  Could not refresh. Pull down to try again.
                </Text>
              ) : null}
              {query.hasNextPage ? (
                <Button
                  title="Load more comments"
                  variant="ghost"
                  loading={query.isFetchingNextPage}
                  onPress={() => void query.fetchNextPage()}
                />
              ) : null}
            </>
          ) : null
        }
        renderItem={({ item }) => (
          <ThreadRow
            item={item}
            onPress={() => navigation.navigate('SocialInboxThread', { businessId: id, threadId: item.id })}
          />
        )}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1, paddingBottom: 0 },
  list: { paddingHorizontal: 16, paddingTop: 12, paddingBottom: 24, gap: 12 },
  controls: { gap: 12 },
  controlGroup: { gap: 6 },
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
  thread: { borderWidth: 1, borderRadius: 16, padding: 12, gap: 5 },
  threadHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  health: { borderRadius: 12, padding: 12, gap: 4 },
  loading: { paddingVertical: 40, alignItems: 'center', gap: 8 },
});
