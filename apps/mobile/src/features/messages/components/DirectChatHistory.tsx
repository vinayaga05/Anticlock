import React, { useState } from 'react';
import { FlatList, StyleSheet, Text, TextInput } from 'react-native';
import { useInfiniteQuery } from '@tanstack/react-query';
import type { Channel, MessageResponse } from 'stream-chat';
import type { GroupProfileRef } from '@anticlock/contracts';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import {
  directMessageText,
  loadDirectHistoryPage,
  readStarredMessageIds,
} from '../directChatHistory';
import { GroupButton, GroupPage, GroupStatus } from './GroupChatUI';

type Props = {
  channel: Channel;
  viewer: GroupProfileRef;
  mode: 'search' | 'starred';
  onClose: () => void;
  onOpenMessage?: (id: string) => void;
};

export function DirectChatHistory({
  channel,
  viewer,
  mode,
  onClose,
  onOpenMessage,
}: Props) {
  const theme = useTheme();
  const [draft, setDraft] = useState('');
  const [term, setTerm] = useState('');
  const starred = mode === 'starred';
  const [starredIds] = useState(() =>
    starred ? readStarredMessageIds(viewer, channel.cid) : [],
  );
  const active = starred ? starredIds.length > 0 : Boolean(term);
  const result = useInfiniteQuery({
    queryKey: [
      'direct-chat-history',
      channel.cid,
      viewer.type,
      viewer.id,
      mode,
      term,
      starredIds,
    ],
    enabled: active,
    gcTime: 0,
    retry: false,
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam, signal }) => {
      let before = pageParam;
      const matches: MessageResponse[] = [];
      // Match over recently visible history first. Leave older pages available
      // without issuing an unbounded run of requests for a rare search term.
      for (let count = 0; count < 4 && !signal.aborted; count += 1) {
        const page = await loadDirectHistoryPage(channel, viewer, before);
        before = page.before;
        matches.push(
          ...page.messages.filter(message =>
            starred
              ? starredIds.includes(message.id)
              : message.text?.toLocaleLowerCase().includes(term),
          ),
        );
        if (matches.length || !before) break;
      }
      return { messages: matches, before };
    },
    getNextPageParam: (page, pages) => {
      if (
        starred &&
        new Set(pages.flatMap(item => item.messages.map(message => message.id)))
          .size >= starredIds.length
      )
        return undefined;
      return page.before;
    },
  });

  const messages = [
    ...new Map(
      result.data?.pages
        .flatMap(page => page.messages)
        .map(message => [message.id, message] as const),
    ).values(),
  ];
  const emptyTitle = !active
    ? starred
      ? 'No starred messages'
      : 'Search this conversation'
    : result.isError
    ? 'Couldn’t load messages'
    : result.hasNextPage
    ? 'No matches in these messages'
    : 'No matching messages';
  const emptyDescription = !active
    ? starred
      ? 'Press and hold a message to star it on this device.'
      : 'Search for words in messages you can view.'
    : undefined;

  return (
    <GroupPage
      title={starred ? 'Starred messages' : 'Search chat'}
      onBack={onClose}
    >
      {!starred ? (
        <TextInput
          accessibilityLabel="Search chat messages"
          placeholder="Search messages"
          placeholderTextColor={theme.colors.textTertiary}
          style={[
            styles.search,
            {
              backgroundColor: theme.colors.surface,
              color: theme.colors.textPrimary,
              borderColor: theme.colors.border,
            },
          ]}
          value={draft}
          onChangeText={value => {
            setDraft(value);
            if (!value.trim()) setTerm('');
          }}
          onSubmitEditing={() => setTerm(draft.trim().toLocaleLowerCase())}
          returnKeyType="search"
          maxLength={200}
        />
      ) : null}
      <FlatList
        data={messages}
        keyboardShouldPersistTaps="handled"
        keyExtractor={item => item.id}
        contentContainerStyle={styles.list}
        ListEmptyComponent={
          <GroupStatus
            loading={result.isLoading}
            title={result.isLoading ? undefined : emptyTitle}
            message={emptyDescription}
            action={
              result.isError ? (
                <GroupButton
                  title="Try again"
                  onPress={() => void result.refetch()}
                />
              ) : undefined
            }
          />
        }
        ListFooterComponent={
          result.hasNextPage ? (
            <GroupButton
              title={
                result.isFetchNextPageError
                  ? 'Retry older messages'
                  : 'Search older messages'
              }
              busy={result.isFetchingNextPage}
              onPress={() => void result.fetchNextPage()}
            />
          ) : null
        }
        renderItem={({ item }) => (
          <PressableScale
            accessibilityLabel={`${
              item.user?.name ?? 'Member'
            }, ${directMessageText(item)}`}
            disabled={!onOpenMessage}
            onPress={() => onOpenMessage?.(item.id)}
            style={[
              styles.message,
              {
                backgroundColor: theme.colors.surface,
                borderColor: theme.colors.borderSoft,
              },
            ]}
          >
            <Text
              style={[theme.typography.label, { color: theme.colors.primary }]}
            >
              {item.user?.name ?? 'Member'}
            </Text>
            <Text
              style={[
                theme.typography.body,
                { color: theme.colors.textPrimary },
              ]}
            >
              {directMessageText(item)}
            </Text>
            <Text
              style={[
                theme.typography.caption,
                { color: theme.colors.textSecondary },
              ]}
            >
              {new Date(item.created_at ?? '').toLocaleString()}
            </Text>
          </PressableScale>
        )}
      />
    </GroupPage>
  );
}

const styles = StyleSheet.create({
  search: {
    margin: 16,
    borderRadius: 12,
    paddingHorizontal: 14,
    minHeight: 48,
    borderWidth: StyleSheet.hairlineWidth,
    fontSize: 16,
  },
  list: { padding: 16, gap: 10 },
  message: {
    padding: 14,
    gap: 5,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
