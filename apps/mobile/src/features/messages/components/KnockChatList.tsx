import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, StyleSheet, Text, type TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { Channel, LocalMessage, MessageResponse } from 'stream-chat';
import { useStreamChat } from '@/shared/providers/StreamChatProvider';
import { useAuth } from '@/shared/context/AuthProvider';
import { useTheme } from '@/shared/hooks/useTheme';
import { EmptyState } from '@/shared/components/EmptyState';
import { PressableScale } from '@/shared/components/PressableScale';
import { AppIcon } from '@/shared/components/AppIcon';
import { SearchBar } from '@/shared/components/SearchBar';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { useProfileSearch, type ProfileSearchItem } from '@/shared/api/profileSearch';
import { createOrGetChannel } from '@/shared/api/messagesClient';
import { ApiError } from '@/shared/api/client';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { useContentProfileQuery } from '@/shared/api/storyHooks';
import { chatSharePreview, type GroupProfile, type GroupSummary } from '@anticlock/contracts';
import type { KnockShareDraft } from '@/shared/navigation/types';
import { useGroupInbox, type GroupViewer } from '../groupInbox';
import { groupMediaSource } from '../groupChatClient';
import { GroupAvatar, groupDisplayName } from './GroupChatUI';

type ProfileMember = {
  user_id?: string;
  profile_id?: string;
  profile_type?: 'personal' | 'business';
  name?: string;
  handle?: string | null;
  image?: string | null;
};

const PAGE_SIZE = 30;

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

function recentPeers(channels: Channel[], viewer: GroupViewer | null, userId?: string) {
  const recent = new Map<string, GroupProfile>();
  if (!viewer) return [];
  for (const channel of channels) {
    const members = profileMembers(channel);
    if (!members.some(member => member.profile_id === viewer.id && member.profile_type === viewer.type)) continue;
    const peer = members.find(member => member.user_id !== userId);
    if (!peer?.profile_id || !peer.profile_type || !peer.name) continue;
    const key = `${peer.profile_type}:${peer.profile_id}`;
    if (!recent.has(key)) recent.set(key, {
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
  const peers = members.filter(member => member.id !== viewer.id || member.type !== viewer.type);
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
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function deliveryState(channel: Channel, message: LocalMessage | MessageResponse | undefined, peerUserId?: string) {
  if (!message || message.user?.id !== channel.getClient().userID) return null;
  if ((message as LocalMessage).status === 'sending') return '◷';
  const lastRead = peerUserId ? channel.state.read[peerUserId]?.last_read : null;
  const sentAt = message.created_at ? new Date(message.created_at) : null;
  return lastRead && sentAt && new Date(lastRead).getTime() >= sentAt.getTime() ? '✓✓' : '✓';
}

export function KnockChatList({ share, onShareHandled }: { share?: KnockShareDraft; onShareHandled?: () => void }) {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const { client, isReady, isConnecting, error, retry } = useStreamChat();
  const { user } = useAuth();
  const { active, identities } = useActiveProfile();
  const viewer = useMemo(() => active ? { id: active.id, type: identityProfileType(active) } : null, [active]);
  const [search, setSearch] = useState('');
  const searchInput = useRef<TextInput>(null);
  const groupInbox = useGroupInbox();
  const groupViewer = groupInbox.viewer;
  const groups = groupInbox.data?.groups;
  const requestCount = groupInbox.data?.requests.length ?? 0;
  const people = useProfileSearch(search, viewer);
  const ownProfiles = new Set((identities ?? []).map(identity => `${identityProfileType(identity)}:${identity.id}`));
  if (user?.id) ownProfiles.add(`personal:${user.id}`);
  const discoverablePeople = people.data?.items.filter(person => !ownProfiles.has(`${person.type}:${person.id}`));
  const [opening, setOpening] = useState<string | null>(null);
  const openingRef = useRef(false);
  const [channels, setChannels] = useState<Channel[]>([]);
  const [loading, setLoading] = useState(false);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const mounted = useRef(true);
  const generation = useRef(0);
  const requestId = useRef(0);
  const paging = useRef(false);
  const refreshing = useRef(false);
  const channelCount = useRef(0);

  useEffect(() => { channelCount.current = channels.length; }, [channels.length]);

  const filters = useMemo(() => ({
    type: 'messaging',
    members: { $in: [user?.id ?? ''] },
    frozen: false,
  }), [user?.id]);

  const loadFirstPage = useCallback(async (fromPullToRefresh = false) => {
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
        const page = await client.queryChannels(filters, [{ last_message_at: -1 }], { limit: PAGE_SIZE, offset: result.length, state: true, watch: true });
        if (!mounted.current || owner !== generation.current || request !== requestId.current) return;
        result = [...result, ...page];
        more = page.length === PAGE_SIZE;
      }
      setChannels(result);
      setHasMore(more);
    } catch {
      if (mounted.current && owner === generation.current && request === requestId.current) setListError('Could not load conversations. Please try again.');
    } finally {
      if (mounted.current && owner === generation.current && request === requestId.current) {
        refreshing.current = false;
        setLoading(false);
        setPullRefreshing(false);
      }
    }
  }, [client, isReady, user?.id, filters]);

  const loadMore = useCallback(async () => {
    if (!client || !isReady || !user?.id || !hasMore || paging.current || refreshing.current) return;
    const owner = generation.current;
    const request = requestId.current;
    paging.current = true;
    setLoadingMore(true);
    try {
      const result = await client.queryChannels(
        filters,
        [{ last_message_at: -1 }],
        { limit: PAGE_SIZE, offset: channels.length, state: true, watch: true },
      );
      if (!mounted.current || owner !== generation.current || request !== requestId.current) return;
      setChannels(current => {
        const known = new Set(current.map(item => item.cid));
        return [...current, ...result.filter(item => !known.has(item.cid))];
      });
      setHasMore(result.length === PAGE_SIZE);
      setListError(null);
    } catch {
      if (mounted.current && owner === generation.current) setListError('Could not load more conversations. Tap Retry.');
    } finally {
      if (mounted.current && owner === generation.current) { paging.current = false; setLoadingMore(false); }
    }
  }, [client, isReady, user?.id, hasMore, filters, channels.length]);

  useEffect(() => {
    mounted.current = true;
    generation.current += 1;
    setChannels([]);
    channelCount.current = 0;
    paging.current = false;
    refreshing.current = false;
    setPullRefreshing(false);
    void loadFirstPage();
    if (!client || !isReady) return () => { mounted.current = false; };
    const refresh = () => { void loadFirstPage(); };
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
  const filtered = useMemo(() => channels.filter(channel => {
    if (!query) return true;
    const peer = profileMembers(channel).find(member => member.user_id !== client?.userID);
    const peerUser = peer?.user_id ? channel.state.members[peer.user_id]?.user : undefined;
    return [peer?.name, peer?.handle, peer?.profile_type === 'personal' ? peerUser?.name : undefined,
      peer?.profile_type === 'personal' ? (peerUser as any)?.username : undefined]
      .some(value => typeof value === 'string' && value.toLocaleLowerCase().includes(query));
  }), [channels, query, client?.userID]);

  // Search continues through existing conversation pages rather than stopping
  // at the first page. Never retry failed pages in an automatic loop.
  useEffect(() => {
    if (query && isReady && hasMore && !loading && !loadingMore && !listError) void loadMore();
  }, [query, isReady, hasMore, loading, loadingMore, listError, loadMore]);

  const rows = useMemo(() => {
    const combined: InboxRow[] = filtered.map(channel => ({
      type: 'direct',
      key: channel.cid,
      date: new Date(lastMessage(channel)?.created_at ?? channel.data?.last_message_at ?? 0).getTime(),
      channel,
    }));
    if (groupViewer) {
      for (const group of groups ?? []) {
        const title = groupDisplayName(group.name, otherGroupMembers(group, groupViewer));
        if (query && !title.toLocaleLowerCase().includes(query)) continue;
        combined.push({ type: 'group', key: `group:${group.id}`, date: Date.parse(group.updatedAt), group });
      }
    }
    return combined.sort((first, second) => (second.date || 0) - (first.date || 0));
  }, [filtered, groups, groupViewer, query]);

  const startConversation = async (person: ProfileSearchItem) => {
    if (!viewer || openingRef.current) return;
    openingRef.current = true;
    setOpening(person.id);
    try {
      const result = await createOrGetChannel({ id: person.id, type: person.type }, viewer);
      if (mounted.current) {
        navigation.navigate('Thread', { conversationId: result.channelId, channelId: result.channelId, profile: result.profile, ...share });
        if (share) onShareHandled?.();
      }
    } catch (cause) {
      Alert.alert('Cannot message this profile', cause instanceof ApiError ? cause.message : 'Could not open this conversation. Please try again.');
    } finally {
      openingRef.current = false;
      if (mounted.current) setOpening(null);
    }
  };

  const compose = () => Alert.alert('Compose', undefined, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Direct message', onPress: () => searchInput.current?.focus() },
    { text: 'New group', onPress: () => {
      navigation.navigate('NewGroup', { recentProfiles: recentPeers(channels, groupViewer, user?.id), ...share });
      if (share) onShareHandled?.();
    } },
  ]);
  const directAvailable = Boolean(client && isReady);
  const connection = !directAvailable && (isConnecting ? (
    <View style={styles.centerContainer}>
      <ActivityIndicator color={theme.colors.primary} />
      <Text style={[styles.statusText, { color: theme.colors.textSecondary }]}>Connecting to direct messages…</Text>
    </View>
  ) : (
    <EmptyState
      icon="messages"
      title={groupInbox.data ? 'Direct messages unavailable' : 'Chat unavailable'}
      description={error ? 'We could not connect to direct messages. Please try again.' : 'Connect to load direct messages.'}
      actionLabel={error ? 'Retry' : undefined}
      onAction={error ? retry : undefined}
    />
  ));

  return (
    <View style={styles.container}>
    {share?.sharePayload ? (
      <View style={[styles.shareHint, { backgroundColor: theme.colors.primarySoft, borderRadius: theme.radius.md }]}>
        <Text accessibilityLiveRegion="polite" style={[theme.typography.body, styles.body, { color: theme.colors.textPrimary }]}>Choose a chat to share in Knock</Text>
        <PressableScale accessibilityLabel="Cancel sharing" onPress={onShareHandled} style={styles.action}>
          <AppIcon name="close" size={20} color={theme.colors.textPrimary} />
        </PressableScale>
      </View>
    ) : null}
    <SearchBar inputRef={searchInput} value={search} onChangeText={setSearch} placeholder="Search conversations and people" showVoiceControls={false} />
    {groupInbox.data && (groupInbox.data.canCreate || requestCount > 0 || groups?.length) ? (
      <View style={styles.actions}>
        {groupInbox.data.canCreate ? (
          <PressableScale accessibilityLabel="Compose" style={styles.action} onPress={compose}>
            <AppIcon name="edit" size={19} color={theme.colors.primary} />
            <Text style={[styles.actionText, { color: theme.colors.primary }]}>Compose</Text>
          </PressableScale>
        ) : null}
        <PressableScale
          accessibilityLabel={requestCount ? `Requests, ${requestCount} pending` : 'Requests'}
          style={styles.action}
          onPress={() => navigation.navigate('GroupRequests')}>
          <AppIcon name="users" size={19} color={theme.colors.primary} />
          <Text style={[styles.actionText, { color: theme.colors.primary }]}>Requests{requestCount > 0 ? ` (${requestCount})` : ''}</Text>
        </PressableScale>
      </View>
    ) : null}
    <FlatList
      data={rows}
      keyExtractor={item => item.key}
      contentContainerStyle={styles.list}
      keyboardShouldPersistTaps="handled"
      refreshing={pullRefreshing}
      onRefresh={() => {
        if (directAvailable) void loadFirstPage(true);
        if (groupViewer) {
          if (!directAvailable) setPullRefreshing(true);
          void groupInbox.refetch().finally(() => { if (!directAvailable && mounted.current) setPullRefreshing(false); });
        }
        if (query) void people.refetch();
      }}
      onEndReached={() => void loadMore()}
      onEndReachedThreshold={0.3}
      ListHeaderComponent={query ? <Text style={[styles.section, { color: theme.colors.textPrimary }]}>Conversations</Text> : null}
      ListEmptyComponent={loading || groupInbox.isLoading ? <ActivityIndicator color={theme.colors.primary} /> : connection || <EmptyState icon="messages" title={query ? 'No matching conversations' : 'No messages'} description={query ? 'Find someone in People below.' : 'Search for someone to start a conversation.'} />}
      ListFooterComponent={<View>
        {rows.length > 0 ? connection : null}
        {groupInbox.isError && !(groupInbox.error instanceof ApiError && groupInbox.error.status === 404) ? (
          <PressableScale onPress={() => void groupInbox.refetch()}>
            <Text style={[styles.statusText, { color: theme.colors.primary }]}>Could not load group conversations. Retry</Text>
          </PressableScale>
        ) : null}
        {loadingMore ? <ActivityIndicator color={theme.colors.primary} /> : null}
        {listError ? <PressableScale accessibilityLabel="Retry conversations" onPress={() => void loadFirstPage()}><Text style={[styles.statusText, { color: theme.colors.primary }]}>{listError} Retry</Text></PressableScale> : null}
        {query ? <>
          <Text style={[styles.section, { color: theme.colors.textPrimary }]}>People</Text>
          <Text style={[styles.statusText, { color: theme.colors.textSecondary }]}>You can message after either profile accepts a follow.</Text>
          {people.isLoading || people.isFetching ? <ActivityIndicator color={theme.colors.primary} /> : null}
          {people.isError ? <PressableScale accessibilityLabel="Retry people search" onPress={() => void people.refetch()}><Text style={[styles.statusText, { color: theme.colors.primary }]}>Could not search people. Retry</Text></PressableScale> : null}
          {!people.isLoading && !people.isFetching && !people.isError && !discoverablePeople?.length ? <Text style={[styles.statusText, { color: theme.colors.textSecondary }]}>No people found.</Text> : null}
          {discoverablePeople?.map(person => <PressableScale key={`${person.type}:${person.id}`} accessibilityLabel={`Message ${person.displayName}`} disabled={opening !== null || !viewer || !directAvailable} onPress={() => void startConversation(person)} style={[styles.row, { borderBottomColor: theme.colors.borderSoft }]}>
            <ProfileAvatar plain name={person.displayName} uri={person.avatarUrl} size={50} business={person.type === 'business'} />
            <View style={styles.body}><Text numberOfLines={1} style={[styles.name, { color: theme.colors.textPrimary }]}>{person.displayName}</Text><Text numberOfLines={1} style={{ color: theme.colors.textSecondary }}>{person.handle ? `@${person.handle}` : person.type === 'business' ? 'Business profile' : 'Personal profile'}</Text></View>
            {opening === person.id ? <ActivityIndicator color={theme.colors.primary} /> : <AppIcon name="messages" size={21} color={theme.colors.primary} />}
          </PressableScale>)}
        </> : null}
      </View>}
      renderItem={({ item }) => item.type === 'direct'
        ? <ConversationRow channel={item.channel} share={share} onShareHandled={onShareHandled} />
        : groupViewer ? <GroupConversationRow group={item.group} viewer={groupViewer} share={share} onShareHandled={onShareHandled} /> : null}
    />
    </View>
  );
}

function GroupConversationRow({ group, viewer, share, onShareHandled }: { group: GroupSummary; viewer: GroupViewer; share?: KnockShareDraft; onShareHandled?: () => void }) {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const members = otherGroupMembers(group, viewer);
  const title = groupDisplayName(group.name, members);
  const message = group.latestMessage;
  const preview = message
    ? message.kind === 'system' ? message.text
      : `${message.sender.displayName}: ${message.text || chatSharePreview(message.payload, message.attachments)}`
    : 'No messages yet';
  const time = formatTime(message?.createdAt ?? group.updatedAt);
  const unread = group.unreadCount;
  return (
    <PressableScale
      accessibilityLabel={[`Open group ${title}`, unread ? `${unread} unread` : null, group.muted ? 'muted' : null].filter(Boolean).join(', ')}
      onPress={() => {
        navigation.navigate('GroupThread', { conversationId: group.id, viewerProfile: viewer, ...share });
        if (share) onShareHandled?.();
      }}
      style={[styles.row, { borderBottomColor: theme.colors.borderSoft }]}>
      <GroupAvatar
        name={title}
        members={members}
        photoSource={group.photo ? groupMediaSource(viewer, group.id, group.photo.id) : undefined}
        size={50}
      />
      <View style={styles.body}>
        <View style={styles.top}>
          <Text numberOfLines={1} style={[styles.name, { color: theme.colors.textPrimary }]}>{title}</Text>
          {group.muted ? <AppIcon name="mute" size={15} color={theme.colors.textTertiary} /> : null}
          <Text style={[styles.time, { color: unread > 0 ? theme.colors.primary : theme.colors.textTertiary }]}>{time}</Text>
        </View>
        <View style={styles.previewRow}>
          <Text numberOfLines={1} style={[styles.preview, { color: unread > 0 ? theme.colors.textPrimary : theme.colors.textSecondary }]}>{preview}</Text>
          {unread > 0 ? (
            <View style={[styles.badge, { backgroundColor: theme.colors.primary }]}>
              <Text style={styles.badgeText}>{unread > 99 ? '99+' : unread}</Text>
            </View>
          ) : null}
        </View>
      </View>
    </PressableScale>
  );
}


function ConversationRow({ channel, share, onShareHandled }: { channel: Channel; share?: KnockShareDraft; onShareHandled?: () => void }) {
  const { client } = useStreamChat();
  const theme = useTheme();
  const navigation = useNavigation<any>();

        const members = profileMembers(channel);
        const peer = members.find(member => member.user_id !== client?.userID);
        const own = members.find(member => member.user_id === client?.userID);
        const message = lastMessage(channel);
        const unread = channel.countUnread();
        const delivered = deliveryState(channel, message, peer?.user_id);
        const peerUser = peer?.user_id ? channel.state.members[peer.user_id]?.user : undefined;
        const peerRef = peer?.profile_id && peer.profile_type ? { id: peer.profile_id, type: peer.profile_type } : null;
        const ownRef = own?.profile_id && own.profile_type ? { id: own.profile_id, type: own.profile_type } : null;
        const profileQuery = useContentProfileQuery(peerRef?.type, peerRef?.id, ownRef, { refetchInterval: false });
        const publisher = profileQuery.data?.publisher;
        const refetchProfile = profileQuery.refetch;
        const title = publisher?.displayName ?? (peer?.profile_type === 'personal' ? peerUser?.name : undefined) ?? peer?.name ?? 'Conversation';
        const avatarUrl = publisher ? publisher.avatarUrl : peer?.profile_type === 'personal' ? peerUser?.image ?? peer?.image : peer?.image;
        useEffect(() => {
          const listener = client?.on('user.updated', event => { if (event.user?.id === peer?.user_id) void refetchProfile(); });
          return () => listener?.unsubscribe();
        }, [client, peer?.user_id, refetchProfile]);
        const handle = publisher?.handle ?? (peer?.profile_type === 'personal' ? (peerUser as any)?.username ?? peer?.handle : peer?.handle);
        const time = formatTime(message?.created_at ?? (channel.data as any)?.last_message_at);
        const preview = message?.text?.trim() || (message?.type === 'system' ? 'You are now connected' : 'New message');
        return (
          <PressableScale
            accessibilityLabel={`Open chat with ${title}`}
            style={[styles.row, { borderBottomColor: theme.colors.borderSoft }]}
            onPress={() => {
              navigation.navigate('Thread', {
                conversationId: channel.id,
                channelId: channel.id,
                profile: peer?.profile_id && peer.profile_type ? {
                  id: peer.profile_id,
                  type: peer.profile_type,
                  displayName: title,
                  avatarUrl: avatarUrl ?? null,
                  verified: false,
                } : undefined,
                ...share,
              });
              if (share) onShareHandled?.();
            }}>
            <ProfileAvatar plain name={title} uri={avatarUrl} onImageError={() => void profileQuery.refetch()} size={50} business={peer?.profile_type === 'business'} />
            <View style={styles.body}>
              <View style={styles.top}>
                <Text numberOfLines={1} style={[styles.name, { color: theme.colors.textPrimary }]}>{title}</Text>
                <Text style={[styles.time, { color: unread > 0 ? theme.colors.primary : theme.colors.textTertiary }]}>{time}</Text>
              </View>
              {handle ? <Text numberOfLines={1} style={{ color: theme.colors.textSecondary, fontSize: 12 }}>@{handle}</Text> : null}
              <View style={styles.previewRow}>
                {delivered ? <Text style={[styles.delivery, { color: delivered === '✓✓' ? theme.colors.primary : theme.colors.textTertiary }]}>{delivered}</Text> : null}
                <Text numberOfLines={1} style={[styles.preview, { color: unread > 0 ? theme.colors.textPrimary : theme.colors.textSecondary }]}>{preview}</Text>
                {own?.name && own.profile_type === 'business' ? <Text style={[styles.asLabel, { color: theme.colors.textTertiary }]}>as {own.name}</Text> : null}
                {unread > 0 ? (
                  <View style={[styles.badge, { backgroundColor: theme.colors.primary }]}>
                    <Text style={styles.badgeText}>{unread > 99 ? '99+' : unread}</Text>
                  </View>
                ) : null}
              </View>
            </View>
          </PressableScale>
        );
}

const styles = StyleSheet.create({
  container: { flex: 1, gap: 12 },
  shareHint: { flexDirection: 'row', alignItems: 'center', paddingLeft: 12 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  action: { minHeight: 48, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 8 },
  actionText: { fontSize: 14, fontWeight: '700' },
  section: { fontSize: 18, fontWeight: '800', marginTop: 14, marginBottom: 8 },
  list: { paddingBottom: 24 },
  emptyList: { flexGrow: 1, justifyContent: 'center' },
  centerContainer: { minHeight: 220, alignItems: 'center', justifyContent: 'center', gap: 10 },
  statusText: { fontSize: 14, textAlign: 'center' },
  row: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  avatar: { width: 50, height: 50, borderRadius: 25 },
  avatarFallback: { alignItems: 'center', justifyContent: 'center' },
  body: { flex: 1, gap: 4 },
  top: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { fontSize: 16, fontWeight: '700', flex: 1 },
  time: { fontSize: 12, fontWeight: '600' },
  previewRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  preview: { fontSize: 14, flex: 1 },
  delivery: { fontSize: 13, fontWeight: '800' },
  asLabel: { fontSize: 10, maxWidth: 70 },
  badge: { minWidth: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6 },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '800' },
});
