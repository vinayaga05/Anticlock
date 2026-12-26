import { ScrollView, FlatList } from '@/shared/components/ScrollToTop';
import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Keyboard,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { Channel, LocalMessage, MessageResponse } from 'stream-chat';
import { useStreamChat } from '@/shared/providers/StreamChatProvider';
import { useAuth } from '@/shared/context/AuthProvider';
import { useTheme } from '@/shared/hooks/useTheme';
import { EmptyState } from '@/shared/components/EmptyState';
import { GlassBackdrop } from '@/shared/components/GlassSurface';
import { PressableScale } from '@/shared/components/PressableScale';
import { AppIcon } from '@/shared/components/AppIcon';
import { SearchBar } from '@/shared/components/SearchBar';
import { AppHeader } from '@/shared/components/AppHeader';
import { IconButton } from '@/shared/components/IconButton';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { useContentProfileQuery } from '@/shared/api/storyHooks';
import {
  chatSharePreview,
  type GroupProfile,
  type GroupSummary,
} from '@anticlock/contracts';
import type { KnockShareDraft } from '@/shared/navigation/types';
import { palette } from '@/shared/theme/colors';
import { glassTokens } from '@/shared/theme/glassTokens';
import { useGroupInbox, type GroupViewer } from '../groupInbox';
import { groupMediaSource } from '../groupChatClient';
import { GroupAvatar, groupDisplayName } from './GroupChatUI';
import { NewChatSheet } from './NewChatSheet';
import { useConversationPreferences } from '../directConversationPreferences';

type ProfileMember = {
  user_id?: string;
  profile_id?: string;
  profile_type?: 'personal' | 'business';
  name?: string;
  handle?: string | null;
  image?: string | null;
};

const PAGE_SIZE = 30;
const INBOX_FILTER_ROWS = [['All', 'Unread'], ['Groups', 'Favourites']] as const;
const INBOX_FILTERS = INBOX_FILTER_ROWS.flat();
const FILTER_GAP = 12;
const FILTER_HORIZONTAL_PADDING = 16;
const FILTER_LABELS_WIDTH = 190;
type InboxFilter = (typeof INBOX_FILTERS)[number] | `list:${string}`;

type InboxRow =
  | { type: 'direct'; key: string; date: number; channel: Channel }
  | { type: 'group'; key: string; date: number; group: GroupSummary };

function profileMembers(channel: Channel) {
  return ((channel.data as any)?.profile_members ?? []) as ProfileMember[];
}

function lastMessage(channel: Channel) {
  const items = channel.state.messages as Array<LocalMessage | MessageResponse>;
  return items[items.length - 1];
}

function recentPeers(
  channels: Channel[],
  viewer: GroupViewer | null,
  userId?: string,
) {
  const recent = new Map<string, GroupProfile>();
  if (!viewer) return [];
  for (const channel of [...channels].sort(
    (a, b) => channelActivity(b) - channelActivity(a),
  )) {
    const members = profileMembers(channel);
    if (
      !members.some(
        member =>
          member.profile_id === viewer.id &&
          member.profile_type === viewer.type,
      )
    )
      continue;
    const peer = members.find(member => member.user_id !== userId);
    if (!peer?.profile_id || !peer.profile_type || !peer.name) continue;
    const key = `${peer.profile_type}:${peer.profile_id}`;
    if (!recent.has(key))
      recent.set(key, {
        id: peer.profile_id,
        type: peer.profile_type,
        displayName: peer.name,
        handle: peer.handle ?? null,
        avatarUrl: peer.image ?? null,
      });
    if (recent.size >= 10) break;
  }
  return [...recent.values()];
}

function otherGroupMembers(group: GroupSummary, viewer: GroupViewer) {
  const members = group.members.map(member => member.profile);
  const peers = members.filter(
    member => member.id !== viewer.id || member.type !== viewer.type,
  );
  return peers.length ? peers : members;
}

function formatTime(value: string | Date | null | undefined) {
  if (!value) return '';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday';
  const weekAgo = new Date(now);
  weekAgo.setDate(now.getDate() - 7);
  if (date > weekAgo && date < now)
    return date.toLocaleDateString([], { weekday: 'long' });
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function channelActivity(channel: Channel) {
  return (
    new Date(
      lastMessage(channel)?.created_at ??
        channel.data?.last_message_at ??
        channel.data?.created_at ??
        0,
    ).getTime() || 0
  );
}

function deliveryState(
  channel: Channel,
  message: LocalMessage | MessageResponse | undefined,
  peerUserId?: string,
) {
  if (!message || message.user?.id !== channel.getClient().userID) return null;
  if ((message as LocalMessage).status === 'sending') return '◷';
  const lastRead = peerUserId
    ? channel.state.read[peerUserId]?.last_read
    : null;
  const sentAt = message.created_at ? new Date(message.created_at) : null;
  return lastRead && sentAt && new Date(lastRead).getTime() >= sentAt.getTime()
    ? '✓✓'
    : '✓';
}

export function KnockChatList({
  share,
  onShareHandled,
  onBack,
  socialInboxEntry,
}: {
  share?: KnockShareDraft;
  onShareHandled?: () => void;
  onBack?: () => void;
  socialInboxEntry?: React.ReactNode;
}) {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const { client, isReady, isConnecting, error, retry } = useStreamChat();
  const { user } = useAuth();
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const [inboxWidth, setInboxWidth] = useState(0);
  const [search, setSearch] = useState('');
  const [selectedFilter, setFilter] = useState<InboxFilter>('All');
  const preferences = useConversationPreferences(user?.id);
  const customFilters = useMemo(() => {
    const names = new Set(Object.values(preferences).flatMap(item => item.list ? [item.list] : []));
    return [...names].sort().map(name => `list:${name}` as const);
  }, [preferences]);
  const filtersForDisplay: InboxFilter[] = [...INBOX_FILTERS, ...customFilters];
  // Budget for the four default labels, the chip padding, and the gaps.
  const minimumFilterRowWidth = FILTER_LABELS_WIDTH * fontScale +
    2 * FILTER_HORIZONTAL_PADDING * INBOX_FILTERS.length +
    FILTER_GAP * (INBOX_FILTERS.length - 1);
  const wrapFilters = (inboxWidth || windowWidth) < minimumFilterRowWidth;
  const scrollFilters = wrapFilters ? customFilters : filtersForDisplay;
  const filter = filtersForDisplay.includes(selectedFilter) ? selectedFilter : 'All';
  const listFilter = filter.startsWith('list:') ? filter.slice(5) : undefined;
  const directOnly = filter === 'Favourites' || !!listFilter;
  const [chatSheet, setChatSheet] = useState(false);
  const groupInbox = useGroupInbox();
  const groupViewer = groupInbox.viewer;
  const groups = groupInbox.data?.groups;
  const requestCount = groupInbox.data?.requests.length ?? 0;
  const [channels, setChannels] = useState<Channel[]>([]);
  const [channelNames, setChannelNames] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [listError, setListError] = useState<'refresh' | 'page' | null>(null);
  const mounted = useRef(true);
  const generation = useRef(0);
  const requestId = useRef(0);
  const paging = useRef(false);
  const refreshing = useRef(false);
  const channelCount = useRef(0);
  const nextOffset = useRef(0);

  useEffect(() => {
    channelCount.current = channels.length;
  }, [channels.length]);
  const rememberTitle = useCallback((cid: string, title: string) => {
    setChannelNames(current =>
      current[cid] === title ? current : { ...current, [cid]: title },
    );
  }, []);

  const filters = useMemo(
    () => ({
      type: 'messaging',
      members: { $in: [user?.id ?? ''] },
      frozen: false,
    }),
    [user?.id],
  );

  const loadFirstPage = useCallback(
    async (fromPullToRefresh = false) => {
      if (!client || !isReady || !user?.id) return;
      const owner = generation.current;
      const request = ++requestId.current;
      refreshing.current = true;
      if (fromPullToRefresh) setPullRefreshing(true);
      setLoading(true);
      setListError(null);
      try {
        const wanted = Math.max(PAGE_SIZE, channelCount.current);
        let result: Channel[] = [];
        let more = true;
        while (more && result.length < wanted) {
          const page = await client.queryChannels(
            filters,
            [{ last_message_at: -1 }],
            {
              limit: PAGE_SIZE,
              offset: result.length,
              state: true,
              watch: true,
            },
          );
          if (
            !mounted.current ||
            owner !== generation.current ||
            request !== requestId.current
          )
            return;
          result = [...result, ...page];
          more = page.length === PAGE_SIZE;
        }
        nextOffset.current = result.length;
        setChannels(result);
        setHasMore(more);
      } catch {
        if (
          mounted.current &&
          owner === generation.current &&
          request === requestId.current
        )
          setListError('refresh');
      } finally {
        if (
          mounted.current &&
          owner === generation.current &&
          request === requestId.current
        ) {
          refreshing.current = false;
          setLoading(false);
          setPullRefreshing(false);
        }
      }
    },
    [client, isReady, user?.id, filters],
  );

  const loadMore = useCallback(async () => {
    if (
      !client ||
      !isReady ||
      !user?.id ||
      !hasMore ||
      paging.current ||
      refreshing.current
    )
      return;
    const owner = generation.current;
    const request = requestId.current;
    paging.current = true;
    setLoadingMore(true);
    try {
      const result = await client.queryChannels(
        filters,
        [{ last_message_at: -1 }],
        {
          limit: PAGE_SIZE,
          offset: nextOffset.current,
          state: true,
          watch: true,
        },
      );
      if (
        !mounted.current ||
        owner !== generation.current ||
        request !== requestId.current
      )
        return;
      nextOffset.current += result.length;
      setChannels(current => {
        const known = new Set(current.map(item => item.cid));
        return [...current, ...result.filter(item => !known.has(item.cid))];
      });
      setHasMore(result.length === PAGE_SIZE);
      setListError(null);
    } catch {
      if (
        mounted.current &&
        owner === generation.current &&
        request === requestId.current
      )
        setListError('page');
    } finally {
      if (mounted.current && owner === generation.current) {
        paging.current = false;
        setLoadingMore(false);
      }
    }
  }, [client, isReady, user?.id, hasMore, filters]);

  useEffect(() => {
    mounted.current = true;
    generation.current += 1;
    setChannels([]);
    setChannelNames({});
    channelCount.current = 0;
    nextOffset.current = 0;
    paging.current = false;
    setLoadingMore(false);
    setHasMore(true);
    refreshing.current = false;
    setPullRefreshing(false);
    void loadFirstPage();
    if (!client || !isReady)
      return () => {
        mounted.current = false;
      };
    const refresh = () => {
      void loadFirstPage();
    };
    const listeners = [
      client.on('user.updated', refresh),
      client.on('message.new', refresh),
      client.on('notification.message_new', refresh),
      client.on('message.read', refresh),
      client.on('channel.updated', refresh),
      client.on('channel.hidden', refresh),
      client.on('notification.added_to_channel', refresh),
      client.on('notification.removed_from_channel', refresh),
      client.on('connection.recovered', refresh),
    ];
    return () => {
      mounted.current = false;
      generation.current += 1;
      listeners.forEach(listener => listener.unsubscribe());
    };
  }, [client, isReady, loadFirstPage]);

  const query = search.trim().replace(/^@/, '').toLocaleLowerCase();
  const filtered = useMemo(
    () =>
      channels.filter(channel => {
        if (
          filter === 'Groups' ||
          (filter === 'Favourites' && !preferences[channel.id ?? '']?.favorite) ||
          (listFilter && preferences[channel.id ?? '']?.list !== listFilter) ||
          (filter === 'Unread' && !channel.countUnread())
        )
          return false;
        if (!query) return true;
        const peer = profileMembers(channel).find(
          member => member.user_id !== client?.userID,
        );
        const peerUser = peer?.user_id
          ? channel.state.members[peer.user_id]?.user
          : undefined;
        return [
          preferences[channel.id ?? '']?.alias,
          channelNames[channel.cid],
          peer?.name,
          peer?.handle,
          peer?.profile_type === 'personal' ? peerUser?.name : undefined,
          peer?.profile_type === 'personal'
            ? (peerUser as any)?.username
            : undefined,
        ].some(
          value =>
            typeof value === 'string' &&
            value.toLocaleLowerCase().includes(query),
        );
      }),
    [channels, channelNames, filter, listFilter, preferences, query, client?.userID],
  );

  // Search older pages, even when the first page has no matching rows.
  useEffect(() => {
    if (
      filter !== 'Groups' &&
      (query || filter === 'Unread' || directOnly) &&
      isReady &&
      hasMore &&
      !loading &&
      !loadingMore &&
      !listError
    )
      void loadMore();
  }, [
    filter,
    directOnly,
    query,
    isReady,
    hasMore,
    loading,
    loadingMore,
    listError,
    loadMore,
  ]);

  const rows = useMemo(() => {
    const combined: InboxRow[] = filtered.map(channel => ({
      type: 'direct',
      key: channel.cid,
      date: channelActivity(channel),
      channel,
    }));
    if (groupViewer && !directOnly) {
      for (const group of groups ?? []) {
        if (filter === 'Unread' && !group.unreadCount) continue;
        const title = groupDisplayName(
          group.name,
          otherGroupMembers(group, groupViewer),
        );
        if (query && !title.toLocaleLowerCase().includes(query)) continue;
        combined.push({
          type: 'group',
          key: `group:${group.id}`,
          date: Date.parse(group.latestMessage?.createdAt ?? group.updatedAt),
          group,
        });
      }
    }
    return combined.sort(
      (first, second) => (second.date || 0) - (first.date || 0),
    );
  }, [filtered, filter, directOnly, groups, groupViewer, query]);

  const recents = useMemo(
    () => recentPeers(channels, groupViewer, user?.id),
    [channels, groupViewer, user?.id],
  );
  const compose = () => {
    Keyboard.dismiss();
    setChatSheet(true);
  };
  const closeChatSheet = () => {
    Keyboard.dismiss();
    setChatSheet(false);
  };
  const directAvailable = Boolean(client && isReady);
  const connection =
    filter !== 'Groups' &&
    !directAvailable &&
    (isConnecting ? (
      <View style={styles.centerContainer}>
        <ActivityIndicator color={theme.colors.primary} />
        <Text
          style={[styles.statusText, { color: theme.colors.textSecondary }]}
        >
          Connecting to direct messages…
        </Text>
      </View>
    ) : (
      <EmptyState
        icon="messages"
        title={
          groupInbox.data ? 'Direct messages unavailable' : 'Chat unavailable'
        }
        description={
          error
            ? 'We could not connect to direct messages. Please try again.'
            : 'Connect to load direct messages.'
        }
        actionLabel={error ? 'Retry' : undefined}
        onAction={error ? retry : undefined}
      />
    ));

  const renderFilter = (value: InboxFilter) => {
    const isCustom = value.startsWith('list:');
    const label = isCustom ? value.slice(5) : value;
    const selected = value === filter;
    return (
      <PressableScale
        key={value}
        accessibilityLabel={label}
        accessibilityState={{ selected }}
        onPress={() => {
          Keyboard.dismiss();
          setFilter(value);
        }}
        style={[styles.filter, wrapFilters && !isCustom && styles.filterCell]}
      >
        <GlassBackdrop
          variant={selected ? 'selected' : 'floating'}
          radius={glassTokens.radius.pill}
        />
        <Text
          style={[
            theme.typography.bodyBold,
            styles.filterLabel,
            { color: selected ? glassTokens.ink.selected : theme.colors.textPrimary },
          ]}
        >
          {label}
        </Text>
      </PressableScale>
    );
  };

  return (
    <View
      style={styles.container}
      onLayout={event => setInboxWidth(event.nativeEvent.layout.width)}
    >
      <AppHeader
        title="Knock"
        onBack={onBack}
        trailingAction={
          <IconButton
            name="plus"
            size={26}
            accessibilityLabel="New chat"
            onPress={compose}
            color={palette.white}
            style={{ backgroundColor: theme.colors.primary }}
          />
        }
      />
      {socialInboxEntry}
      {share?.sharePayload ? (
        <View
          style={[
            styles.shareHint,
            {
              backgroundColor: theme.colors.primarySoft,
              borderRadius: theme.radius.md,
            },
          ]}
        >
          <Text
            accessibilityLiveRegion="polite"
            style={[
              theme.typography.body,
              styles.body,
              { color: theme.colors.textPrimary },
            ]}
          >
            Choose a chat to share in Knock
          </Text>
          <PressableScale
            accessibilityLabel="Cancel sharing"
            onPress={onShareHandled}
            style={styles.action}
          >
            <AppIcon name="close" size={20} color={theme.colors.textPrimary} />
          </PressableScale>
        </View>
      ) : null}
      <SearchBar
        value={search}
        onChangeText={setSearch}
        placeholder="Search conversations"
        emphasized={false}
        showVoiceControls={false}
      />
      {wrapFilters ? (
        <View style={styles.filterGrid}>
          {INBOX_FILTER_ROWS.map(row => (
            <View key={row[0]} style={styles.actionFilters}>
              {row.map(renderFilter)}
            </View>
          ))}
        </View>
      ) : null}
      {scrollFilters.length ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          style={styles.filterScroll}
          contentContainerStyle={styles.actionFilters}
        >
          {scrollFilters.map(renderFilter)}
        </ScrollView>
      ) : null}
      {groupInbox.data && (requestCount > 0 || filter === 'Groups') ? (
        <PressableScale
          accessibilityLabel={
            requestCount ? `Requests, ${requestCount} pending` : 'Requests'
          }
          style={styles.action}
          onPress={() => navigation.navigate('GroupRequests')}
        >
          <AppIcon name="users" size={19} color={theme.colors.primary} />
          <Text style={[styles.actionText, { color: theme.colors.primary }]}>
            Requests{requestCount > 0 ? ` (${requestCount})` : ''}
          </Text>
        </PressableScale>
      ) : null}
      <FlatList
        mainTabPagingEnabled
        data={rows}
        keyExtractor={item => item.key}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        refreshing={pullRefreshing}
        onRefresh={() => {
          if (directAvailable && filter !== 'Groups') void loadFirstPage(true);
          if (groupViewer) {
            const refreshGroupOnly = !directAvailable || filter === 'Groups';
            if (refreshGroupOnly) setPullRefreshing(true);
            void groupInbox.refetch().finally(() => {
              if (refreshGroupOnly && mounted.current) setPullRefreshing(false);
            });
          }
        }}
        onEndReached={() => {
          if (filter !== 'Groups' && !listError) void loadMore();
        }}
        onEndReachedThreshold={0.3}
        ListEmptyComponent={
          groupInbox.isLoading ||
          (filter !== 'Groups' && (loading || loadingMore)) ? (
            <ActivityIndicator color={theme.colors.primary} />
          ) : (
            connection ||
            (groupInbox.isError || (filter !== 'Groups' && listError) ? null : (
              <EmptyState
                icon={filter === 'Groups' ? 'users' : 'messages'}
                title={
                  query
                    ? 'No matching conversations'
                    : filter === 'Groups'
                    ? 'No groups yet'
                    : filter === 'Unread'
                    ? 'No unread chats'
                    : directOnly
                    ? 'No conversations in this list'
                    : 'No messages yet'
                }
                description={
                  query
                    ? 'Try a different name.'
                    : filter === 'Unread' || directOnly
                    ? undefined
                    : filter === 'Groups'
                    ? 'Start a group or check your group requests.'
                    : 'Start a conversation from New chat.'
                }
                actionLabel={
                  !query && filter !== 'Unread' && !directOnly ? 'New chat' : undefined
                }
                onAction={!query && filter !== 'Unread' && !directOnly ? compose : undefined}
              />
            ))
          )
        }
        ListFooterComponent={
          <View>
            {rows.length > 0 && connection ? (
              <Text
                style={[
                  styles.statusText,
                  { color: theme.colors.textSecondary },
                ]}
              >
                {isConnecting
                  ? 'Connecting to direct messages…'
                  : 'Direct messages unavailable'}
              </Text>
            ) : null}
            {groupInbox.isError ? (
              <PressableScale
                accessibilityLabel="Retry group conversations"
                style={styles.action}
                onPress={() => void groupInbox.refetch()}
              >
                <Text
                  style={[styles.statusText, { color: theme.colors.primary }]}
                >
                  Could not load group conversations. Retry
                </Text>
              </PressableScale>
            ) : null}
            {filter !== 'Groups' && loadingMore && rows.length > 0 ? (
              <ActivityIndicator color={theme.colors.primary} />
            ) : null}
            {filter !== 'Groups' && listError ? (
              <PressableScale
                accessibilityLabel="Retry conversations"
                style={styles.action}
                onPress={() =>
                  void (listError === 'page' ? loadMore() : loadFirstPage())
                }
              >
                <Text
                  style={[styles.statusText, { color: theme.colors.primary }]}
                >
                  {listError === 'page'
                    ? 'Could not load more conversations. Retry'
                    : 'Could not load conversations. Retry'}
                </Text>
              </PressableScale>
            ) : null}
          </View>
        }
        renderItem={({ item }) =>
          item.type === 'direct' ? (
            <ConversationRow
              channel={item.channel}
              share={share}
              onShareHandled={onShareHandled}
              onTitle={rememberTitle}
            />
          ) : groupViewer ? (
            <GroupConversationRow
              group={item.group}
              viewer={groupViewer}
              share={share}
              onShareHandled={onShareHandled}
            />
          ) : null
        }
      />
      {chatSheet ? (
        <NewChatSheet
          key={`${groupViewer?.type}:${groupViewer?.id}`}
          viewer={groupViewer}
          recent={recents}
          canCreateGroup={groupInbox.data?.canCreate}
          directAvailable={directAvailable}
          onClose={closeChatSheet}
          referralUserId={user?.id}
          onInviteFriends={() => {
            closeChatSheet();
            navigation.navigate('Main', { screen: 'Settings', params: { screen: 'ReferEarn', initial: false, params: { openInvite: true } } });
          }}
          onNewGroup={() => {
            closeChatSheet();
            navigation.navigate('NewGroup', {
              recentProfiles: recents,
              ...share,
            });
            if (share) onShareHandled?.();
          }}
          onOpenDirect={result => {
            closeChatSheet();
            navigation.navigate('Thread', {
              conversationId: result.channelId,
              channelId: result.channelId,
              profile: result.profile,
              ...share,
            });
            if (share) onShareHandled?.();
            void loadFirstPage();
          }}
        />
      ) : null}
    </View>
  );
}

function GroupConversationRow({
  group,
  viewer,
  share,
  onShareHandled,
}: {
  group: GroupSummary;
  viewer: GroupViewer;
  share?: KnockShareDraft;
  onShareHandled?: () => void;
}) {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const members = otherGroupMembers(group, viewer);
  const title = groupDisplayName(group.name, members);
  const message = group.latestMessage;
  const preview = message
    ? message.kind === 'system'
      ? message.text
      : [
          message.sender?.displayName,
          message.text ||
            chatSharePreview(message.payload, message.attachments),
        ]
          .filter(Boolean)
          .join(': ')
    : 'No messages yet';
  const time = formatTime(message?.createdAt ?? group.updatedAt);
  const unread = group.unreadCount;
  return (
    <PressableScale
      accessibilityLabel={[
        `Open group ${title}`,
        unread ? `${unread} unread` : null,
        group.muted ? 'muted' : null,
      ]
        .filter(Boolean)
        .join(', ')}
      onPress={() => {
        navigation.navigate('GroupThread', {
          conversationId: group.id,
          viewerProfile: viewer,
          ...share,
        });
        if (share) onShareHandled?.();
      }}
      style={styles.row}
    >
      <GroupAvatar
        name={title}
        members={members}
        photoSource={
          group.photo
            ? groupMediaSource(viewer, group.id, group.photo.id)
            : undefined
        }
        size={50}
      />
      <View
        style={[
          styles.body,
          styles.rowBody,
          { borderBottomColor: theme.colors.borderSoft },
        ]}
      >
        <View style={styles.top}>
          <Text
            numberOfLines={1}
            style={[styles.name, { color: theme.colors.textPrimary }]}
          >
            {title}
          </Text>
          {group.muted ? (
            <AppIcon name="mute" size={15} color={theme.colors.textTertiary} />
          ) : null}
          <Text
            style={[
              styles.time,
              {
                color:
                  unread > 0 ? theme.colors.primary : theme.colors.textTertiary,
              },
            ]}
          >
            {time}
          </Text>
        </View>
        <View style={styles.previewRow}>
          <Text
            numberOfLines={1}
            style={[
              styles.preview,
              {
                color:
                  unread > 0
                    ? theme.colors.textPrimary
                    : theme.colors.textSecondary,
              },
            ]}
          >
            {preview}
          </Text>
          {unread > 0 ? (
            <View
              style={[styles.badge, { backgroundColor: theme.colors.primary }]}
            >
              <Text style={styles.badgeText}>
                {unread > 99 ? '99+' : unread}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    </PressableScale>
  );
}

function ConversationRow({
  channel,
  share,
  onShareHandled,
  onTitle,
}: {
  channel: Channel;
  share?: KnockShareDraft;
  onShareHandled?: () => void;
  onTitle: (cid: string, title: string) => void;
}) {
  const { client } = useStreamChat();
  const theme = useTheme();
  const navigation = useNavigation<any>();

  const members = profileMembers(channel);
  const peer = members.find(member => member.user_id !== client?.userID);
  const own = members.find(member => member.user_id === client?.userID);
  const message = lastMessage(channel);
  const unread = channel.countUnread();
  const delivered = deliveryState(channel, message, peer?.user_id);
  const peerUser = peer?.user_id
    ? channel.state.members[peer.user_id]?.user
    : undefined;
  const peerRef =
    peer?.profile_id && peer.profile_type
      ? { id: peer.profile_id, type: peer.profile_type }
      : null;
  const ownRef =
    own?.profile_id && own.profile_type
      ? { id: own.profile_id, type: own.profile_type }
      : null;
  const profileQuery = useContentProfileQuery(
    peerRef?.type,
    peerRef?.id,
    ownRef,
    { refetchInterval: false },
  );
  const publisher = profileQuery.data?.publisher;
  const refetchProfile = profileQuery.refetch;
  const preferences = useConversationPreferences(client?.userID);
  const profileName =
    publisher?.displayName ??
    (peer?.profile_type === 'personal' ? peerUser?.name : undefined) ??
    peer?.name ??
    'Conversation';
  const title = preferences[channel.id ?? '']?.alias ?? profileName;
  const avatarUrl = publisher
    ? publisher.avatarUrl
    : peer?.profile_type === 'personal'
    ? peerUser?.image ?? peer?.image
    : peer?.image;
  useEffect(() => {
    const listener = client?.on('user.updated', event => {
      if (event.user?.id === peer?.user_id) void refetchProfile();
    });
    return () => listener?.unsubscribe();
  }, [client, peer?.user_id, refetchProfile]);
  useEffect(() => {
    onTitle(channel.cid, profileName);
  }, [channel.cid, profileName, onTitle]);
  const time = formatTime(
    message?.created_at ??
      channel.data?.last_message_at ??
      channel.data?.created_at,
  );
  const preview = message?.text?.trim() || directMessagePreview(message);
  return (
    <PressableScale
      accessibilityLabel={`Open chat with ${title}${
        unread ? `, ${unread} unread` : ''
      }`}
      style={styles.row}
      onPress={() => {
        navigation.navigate('Thread', {
          conversationId: channel.id,
          channelId: channel.id,
          profile:
            peer?.profile_id && peer.profile_type
              ? {
                  id: peer.profile_id,
                  type: peer.profile_type,
                  displayName: profileName,
                  avatarUrl: avatarUrl ?? null,
                  verified: false,
                }
              : undefined,
          ...share,
        });
        if (share) onShareHandled?.();
      }}
    >
      <ProfileAvatar
        plain
        name={title}
        uri={avatarUrl}
        onImageError={() => void profileQuery.refetch()}
        size={50}
        business={peer?.profile_type === 'business'}
      />
      <View
        style={[
          styles.body,
          styles.rowBody,
          { borderBottomColor: theme.colors.borderSoft },
        ]}
      >
        <View style={styles.top}>
          <Text
            numberOfLines={1}
            style={[styles.name, { color: theme.colors.textPrimary }]}
          >
            {title}
          </Text>
          <Text
            style={[
              styles.time,
              {
                color:
                  unread > 0 ? theme.colors.primary : theme.colors.textTertiary,
              },
            ]}
          >
            {time}
          </Text>
        </View>
        <View style={styles.previewRow}>
          {delivered ? (
            <Text
              style={[
                styles.delivery,
                {
                  color:
                    delivered === '✓✓'
                      ? theme.colors.primary
                      : theme.colors.textTertiary,
                },
              ]}
            >
              {delivered}
            </Text>
          ) : null}
          <Text
            numberOfLines={1}
            style={[
              styles.preview,
              {
                color:
                  unread > 0
                    ? theme.colors.textPrimary
                    : theme.colors.textSecondary,
              },
            ]}
          >
            {preview}
          </Text>
          {own?.name && own.profile_type === 'business' ? (
            <Text
              style={[styles.asLabel, { color: theme.colors.textTertiary }]}
            >
              as {own.name}
            </Text>
          ) : null}
          {unread > 0 ? (
            <View
              style={[styles.badge, { backgroundColor: theme.colors.primary }]}
            >
              <Text style={styles.badgeText}>
                {unread > 99 ? '99+' : unread}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    </PressableScale>
  );
}

function directMessagePreview(
  message: LocalMessage | MessageResponse | undefined,
) {
  if (!message) return 'No messages yet';
  if (message.type === 'system') return 'You are now connected';
  switch (message.attachments?.[0]?.type) {
    case 'image':
      return 'Photo';
    case 'video':
      return 'Video';
    case 'audio':
    case 'voiceRecording':
      return 'Voice message';
    case 'file':
      return 'Attachment';
    default:
      return 'New message';
  }
}

const styles = StyleSheet.create({
  actionFilters: { flexDirection: 'row', gap: FILTER_GAP },
  filterGrid: { gap: 8 },
  filterScroll: { flexGrow: 0 },
  container: { flex: 1, gap: 12 },
  shareHint: { flexDirection: 'row', alignItems: 'center', paddingLeft: 12 },
  filter: {
    minHeight: 48,
    minWidth: 56,
    paddingHorizontal: FILTER_HORIZONTAL_PADDING,
    paddingVertical: 8,
    justifyContent: 'center',
    alignItems: 'center',
  },
  filterCell: { flex: 1, minWidth: 48, paddingHorizontal: 8 },
  filterLabel: { textAlign: 'center' },
  action: {
    minHeight: 48,
    paddingHorizontal: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  actionText: { fontSize: 14, fontWeight: '700' },
  list: { paddingBottom: 24 },
  centerContainer: {
    minHeight: 220,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  statusText: { fontSize: 14, textAlign: 'center' },
  row: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 12 },
  body: { flex: 1, gap: 4 },
  rowBody: {
    minWidth: 0,
    minHeight: 72,
    alignSelf: 'stretch',
    justifyContent: 'center',
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { fontSize: 16, fontWeight: '700', flex: 1 },
  time: { fontSize: 12, fontWeight: '600' },
  previewRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  preview: { fontSize: 14, flex: 1 },
  delivery: { fontSize: 13, fontWeight: '800' },
  asLabel: { fontSize: 10, maxWidth: 70 },
  badge: {
    minWidth: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 6,
  },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '800' },
});
