import React, { useEffect, useRef, useState } from 'react';
import { AppState, Alert, FlatList, Linking, StyleSheet, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import type { RootStackParamList } from '@/shared/navigation/types';
import { useTheme } from '@/shared/hooks/useTheme';
import { subscribeLiveContent } from '@/shared/realtime/contentStream';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { ApiError } from '@/shared/api/client';
import { ChatAttachmentView, pauseChatPlayback, type ChatAttachmentItem } from '../components/ChatAttachmentView';
import { GroupButton, GroupPage, GroupStatus } from '../components/GroupChatUI';
import { chatSharingClient, directMediaSource, type SharedChatPage } from '../chatSharingClient';
import { groupErrorMessage, groupMediaSource } from '../groupChatClient';
import { saveChatDocument } from '../groupDocuments';

type Props = NativeStackScreenProps<RootStackParamList, 'ChatSharedMedia'>;
type Tab = 'Media' | 'Links' | 'Documents';
type SharedMessage = SharedChatPage['items'][number];
const tabs = ['Media', 'Links', 'Documents'] as const;

function linksIn(text: string) {
  return [...new Set((text.match(/https?:\/\/[^\s<>]+/gi) ?? []).map(url => url.replace(/[),.!?;]+$/, '')))];
}

function unavailable(error: unknown) {
  return error instanceof ApiError && [401, 403, 404, 410].includes(error.status);
}

export function ChatSharedMediaScreen({ navigation, route }: Props) {
  const theme = useTheme();
  const { type, conversationId, viewerProfile } = route.params;
  const { id: profileId, type: profileType } = viewerProfile;
  const focused = useIsFocused();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>('Media');
  const [revoked, setRevoked] = useState(false);
  const [saving, setSaving] = useState<string>();
  const download = useRef<AbortController | null>(null);
  const key = ['chat-shared-media', type, conversationId, profileType, profileId] as const;
  const query = useInfiniteQuery({
    queryKey: key,
    queryFn: ({ pageParam }) => chatSharingClient.sharedItems(type, conversationId, viewerProfile, pageParam),
    getNextPageParam: page => page.nextCursor,
    initialPageParam: null as string | null,
    enabled: focused && !revoked,
    gcTime: 0,
    staleTime: 0,
    retry: (count, error) => !unavailable(error) && count < 1,
  });

  useEffect(() => () => { download.current?.abort(); pauseChatPlayback(); }, []);
  useEffect(() => {
    if (!focused) pauseChatPlayback();
  }, [focused]);
  useEffect(() => {
    const invalidate = () => void queryClient.invalidateQueries({ queryKey: ['chat-shared-media', type, conversationId, profileType, profileId] });
    const app = AppState.addEventListener('change', state => {
      if (state === 'active' && focused) invalidate();
      else if (state !== 'active') pauseChatPlayback();
    });
    const live = subscribeLiveContent(event => {
      if (!focused) return;
      if (event.type === 'resync') { invalidate(); return; }
      if (type !== 'group' || event.type !== 'group.changed') return;
      if (event.groupProfile.id !== profileId || event.groupProfile.type !== profileType) return;
      if (event.revokedGroupId === conversationId) {
        download.current?.abort();
        pauseChatPlayback();
        setRevoked(true);
      } else invalidate();
    });
    return () => { app.remove(); live(); };
  }, [conversationId, focused, profileId, profileType, queryClient, type]);

  const openDocument = (item: ChatAttachmentItem) => {
    if (download.current || !item.source?.uri) return;
    if (!item.source.headers?.Authorization) {
      void Linking.openURL(item.source.uri).catch(() => Alert.alert('Couldn’t open document'));
      return;
    }
    const request = new AbortController();
    download.current = request;
    setSaving(item.id);
    void saveChatDocument(item.source, { name: item.name, size: item.size ?? 0, mimeType: item.mimeType ?? 'application/octet-stream' }, request.signal)
      .catch(error => {
        if (!request.signal.aborted) Alert.alert('Couldn’t save document', groupErrorMessage(error));
      }).finally(() => { download.current = null; setSaving(undefined); });
  };

  const attachmentsFor = (message: SharedMessage) => {
    const sourceFor = (id: string, thumbnail = false) => type === 'group'
      ? groupMediaSource(viewerProfile, conversationId, id, thumbnail)
      : directMediaSource(viewerProfile, conversationId, message.id, id, thumbnail);
    const items: ChatAttachmentItem[] = message.attachments.map(item => ({
      ...item,
      source: sourceFor(item.id),
      thumbnail: item.hasThumbnail ? sourceFor(item.id, true) : undefined,
    }));
    for (const [index, item] of (message.legacyAttachments ?? []).entries()) {
      if (item.kind) items.push({ ...item, kind: item.kind, id: `${message.id}:${index}`, source: { uri: item.url } });
    }
    return items.filter(item => tab === 'Documents' ? item.kind === 'file' : item.kind !== 'file');
  };
  const data = revoked || unavailable(query.error) ? [] : query.data?.pages.flatMap(page => page.items) ?? [];
  const rows = data.map(message => ({ message, links: linksIn(message.text), attachments: attachmentsFor(message) }))
    .filter(row => tab === 'Links' ? row.links.length : row.attachments.length);
  if (revoked || unavailable(query.error)) {
    return <GroupPage title="Media, links and documents" onBack={navigation.goBack}>
      <GroupStatus title={type === 'group' ? 'This group is no longer available' : 'This conversation is no longer available'} />
    </GroupPage>;
  }
  return (
    <GroupPage title="Media, links and documents" onBack={navigation.goBack}>
      <View style={[styles.tabs, { borderBottomColor: theme.colors.borderSoft }]}>
        {tabs.map(label => <PressableScale key={label} accessibilityState={{ selected: tab === label }}
          onPress={() => { if (tab !== label) { pauseChatPlayback(); setTab(label); } }}
          style={[styles.tab, { borderBottomColor: tab === label ? theme.colors.primary : 'transparent' }]}>
          <Text style={[theme.typography.body, { color: tab === label ? theme.colors.primary : theme.colors.textSecondary }]}>{label}</Text>
        </PressableScale>)}
      </View>
      <FlatList
        data={rows}
        keyExtractor={row => row.message.id}
        contentContainerStyle={styles.list}
        refreshing={query.isRefetching}
        onRefresh={() => void query.refetch()}
        ListEmptyComponent={<GroupStatus loading={query.isLoading} title={query.isError ? 'Couldn’t load shared items' : !query.isLoading ? `No ${tab.toLowerCase()} found` : undefined}
          action={query.isError ? <GroupButton title="Try again" onPress={() => void query.refetch()} /> : undefined} />}
        ListFooterComponent={query.hasNextPage ? <GroupButton title="Load older items" busy={query.isFetchingNextPage} onPress={() => void query.fetchNextPage()} /> : null}
        renderItem={({ item }) => <View style={[styles.item, { borderBottomColor: theme.colors.borderSoft }]}>
          {tab === 'Links' ? item.links.map(link => <PressableScale key={link} accessibilityLabel={`Open ${link}`}
            onPress={() => void Linking.openURL(link).catch(() => Alert.alert('Couldn’t open link'))} style={styles.link}>
            <AppIcon name="link" size={18} color={theme.colors.primary} />
            <Text style={[theme.typography.body, styles.linkText, { color: theme.colors.primary }]} numberOfLines={2}>{link}</Text>
          </PressableScale>) : <ChatAttachmentView items={item.attachments} onOpenDocument={openDocument} savingAttachmentId={saving} />}
          {item.message.createdAt ? <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
            {new Date(item.message.createdAt).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}
          </Text> : null}
        </View>}
      />
    </GroupPage>
  );
}

const styles = StyleSheet.create({
  tabs: { flexDirection: 'row', flexWrap: 'wrap', borderBottomWidth: StyleSheet.hairlineWidth },
  tab: { flexGrow: 1, minHeight: 48, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center', borderBottomWidth: 2 },
  list: { padding: 16, gap: 14 },
  item: { gap: 8, paddingBottom: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  link: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8 },
  linkText: { flex: 1 },
});
