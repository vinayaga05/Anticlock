import React, { useRef, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { useIsFocused, useNavigation } from '@react-navigation/native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type {
  ChatKnockItem,
  ChatPoll,
  ChatPollResults,
  ChatRichPayload,
  GroupProfileRef,
} from '@anticlock/contracts';
import { apiRequest, ApiError } from '@/shared/api/client';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { navigateToProfile } from '@/shared/navigation/businessNavigation';
import {
  chatCatalog,
  inspectKnockItem,
  knockItemLabel,
} from '../chatRichModel';
import { GroupError } from './GroupChatUI';
import { SharedKnockPostCard } from './SharedKnockPostCard';

type Scope = { type: 'direct' | 'group'; conversationId: string };

export function ChatRichCard({
  payload,
  scope,
  viewer,
  messageId,
}: {
  payload: ChatRichPayload;
  scope?: Scope;
  viewer?: GroupProfileRef | null;
  messageId?: string;
}) {
  const theme = useTheme();
  if (payload.kind === 'contact') {
    return (
      <View style={styles.card}>
        <View style={styles.heading}>
          <AppIcon name="profile" size={20} color={theme.colors.primary} />
          <Text
            style={[
              theme.typography.label,
              styles.grow,
              { color: theme.colors.textPrimary },
            ]}
          >
            {payload.displayName}
          </Text>
        </View>
        {payload.phones.map(phone => (
          <Text
            key={phone}
            selectable
            style={[
              theme.typography.body,
              { color: theme.colors.textSecondary },
            ]}
          >
            {phone}
          </Text>
        ))}
        {payload.emails.map(email => (
          <Text
            key={email}
            selectable
            style={[
              theme.typography.body,
              { color: theme.colors.textSecondary },
            ]}
          >
            {email}
          </Text>
        ))}
      </View>
    );
  }
  if (payload.kind === 'poll') {
    return scope && viewer && messageId ? (
      <LivePoll
        key={`${scope.type}:${scope.conversationId}:${messageId}:${viewer.type}:${viewer.id}`}
        poll={payload}
        scope={scope}
        viewer={viewer}
        messageId={messageId}
      />
    ) : (
      <View style={styles.card}>
        <Text
          style={[theme.typography.label, { color: theme.colors.textPrimary }]}
        >
          {payload.question}
        </Text>
        {payload.options.map(option => (
          <Text
            key={option}
            style={[
              theme.typography.caption,
              { color: theme.colors.textSecondary },
            ]}
          >
            {option}
          </Text>
        ))}
      </View>
    );
  }
  if (payload.kind === 'knock') {
    const { item } = payload;
    if (messageId && viewer && (item.kind === 'clip' || item.kind === 'flash')) {
      return <SharedKnockPostCard key={`${item.kind}:${item.id}:${viewer.type}:${viewer.id}`} kind={item.kind} id={item.id} viewer={viewer} />;
    }
    return <KnockCard item={payload.item} viewer={messageId ? viewer : null} />;
  }
  const item = chatCatalog.find(candidate => candidate.id === payload.id);
  if (!item) return null;
  return item.source ? (
    <PlayableGif item={item} />
  ) : (
    <View
      style={[
        styles.sticker,
        { borderRadius: theme.radius.lg, backgroundColor: item.background },
      ]}
    >
      <Text style={[theme.typography.section, { color: item.foreground }]}>
        {item.title}
      </Text>
    </View>
  );
}

function PlayableGif({ item }: { item: (typeof chatCatalog)[number] }) {
  const theme = useTheme();
  const isFocused = useIsFocused();
  const [playing, setPlaying] = useState(false);
  return (
    <PressableScale
      accessibilityLabel={`${playing ? 'Pause' : 'Play'} ${item.title} GIF`}
      onPress={() => setPlaying(value => !value)}
      style={[
        styles.gif,
        { borderRadius: theme.radius.lg, backgroundColor: item.background },
      ]}
    >
      {playing && isFocused ? (
        <Image
          source={item.source}
          style={styles.gifMedia}
          accessibilityIgnoresInvertColors
        />
      ) : (
        <View style={styles.heading}>
          <AppIcon name="play" size={20} color={item.foreground} />
          <Text style={[theme.typography.label, { color: item.foreground }]}>
            {item.title}
          </Text>
        </View>
      )}
    </PressableScale>
  );
}

function KnockCard({
  item,
  viewer,
}: {
  item: ChatKnockItem;
  viewer?: GroupProfileRef | null;
}) {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState('');
  const label = knockItemLabel[item.kind];
  const open = async () => {
    if (!viewer || pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      if (item.kind === 'live') {
        navigation.navigate('LiveRoom', { sessionId: item.id, viewer });
        return;
      }
      await inspectKnockItem(item, viewer);
      if (!navigation.isFocused()) return;
      if (item.kind === 'profile')
        navigateToProfile(navigation, { id: item.id, type: item.profileType });
      else if (item.kind === 'product')
        navigation.navigate('ProductDetail', { productId: item.id });
    } catch {
      setError('This item is unavailable for this profile.');
    } finally {
      setBusy(false);
      pending.current = false;
    }
  };
  const inner = (
    <>
      <AppIcon name="share" size={19} color={theme.colors.primary} />
      <View style={styles.grow}>
        <Text
          style={[theme.typography.label, { color: theme.colors.textPrimary }]}
        >
          {label}
        </Text>
        {viewer ? (
          <Text
            style={[
              theme.typography.caption,
              { color: theme.colors.textSecondary },
            ]}
          >
            {busy ? 'Opening…' : 'Open original'}
          </Text>
        ) : null}
      </View>
    </>
  );
  return (
    <View style={styles.card}>
      {viewer ? (
        <PressableScale
          accessibilityLabel={`Open ${label.toLowerCase()}`}
          disabled={busy}
          accessibilityState={{ disabled: busy }}
          onPress={() => void open()}
          style={styles.knockLink}
        >
          {inner}
        </PressableScale>
      ) : (
        <View style={styles.heading}>{inner}</View>
      )}
      {error ? <GroupError message={error} /> : null}
    </View>
  );
}

function LivePoll({
  poll,
  scope,
  viewer,
  messageId,
}: {
  poll: ChatPoll;
  scope: Scope;
  viewer: GroupProfileRef;
  messageId: string;
}) {
  const theme = useTheme();
  const isFocused = useIsFocused();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [voteError, setVoteError] = useState('');
  const [revoked, setRevoked] = useState(false);
  const requestInFlight = useRef(false);
  const path = `/v1/messages/polls/${scope.type}/${encodeURIComponent(
    scope.conversationId,
  )}/${messageId}`;
  const ref = new URLSearchParams({
    profileId: viewer.id,
    profileType: viewer.type,
  });
  const key = [
    'chat-poll',
    scope.type,
    scope.conversationId,
    messageId,
    viewer.type,
    viewer.id,
  ] as const;
  const results = useQuery({
    queryKey: key,
    queryFn: ({ signal }) =>
      apiRequest<ChatPollResults>(`${path}?${ref}`, { signal }),
    enabled: isFocused && !revoked,
    refetchInterval: isFocused && !revoked ? 5000 : false,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
  const stillAllowed =
    !revoked &&
    !(
      results.error instanceof ApiError &&
      [401, 403, 404, 410].includes(results.error.status)
    );
  const data = stillAllowed ? results.data : undefined;
  const vote = async (index: number) => {
    if (!data || requestInFlight.current) return;
    const selected = data.choices.includes(index);
    const choices = selected
      ? data.choices.filter(choice => choice !== index)
      : poll.multiple
      ? [...data.choices, index]
      : [index];
    requestInFlight.current = true;
    setBusy(true);
    setVoteError('');
    try {
      await queryClient.cancelQueries({ queryKey: key, exact: true });
      const updated = await apiRequest<ChatPollResults>(path, {
        method: 'PUT',
        body: JSON.stringify({ viewerProfile: viewer, choices }),
      });
      queryClient.setQueryData(key, updated);
    } catch (error) {
      if (
        error instanceof ApiError &&
        [401, 403, 404, 410].includes(error.status)
      )
        setRevoked(true);
      setVoteError('Could not save your vote. Try again.');
      void results.refetch();
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
  };
  if (!stillAllowed)
    return <GroupError message="This poll is no longer available." />;
  return (
    <View style={styles.card}>
      <Text
        style={[theme.typography.label, { color: theme.colors.textPrimary }]}
      >
        {poll.question}
      </Text>
      <Text
        style={[
          theme.typography.caption,
          { color: theme.colors.textSecondary },
        ]}
      >
        {poll.multiple ? 'Choose any options' : 'Choose one option'}
      </Text>
      {poll.options.map((option, index) => {
        const count = data?.counts[index] ?? 0;
        const checked = data?.choices.includes(index) ?? false;
        const fraction = data?.voterCount ? count / data.voterCount : 0;
        const disabled = busy || !data;
        return (
          <PressableScale
            key={option}
            accessibilityLabel={
              data
                ? `${option}, ${count} ${count === 1 ? 'vote' : 'votes'}`
                : option
            }
            accessibilityState={{ selected: checked, disabled }}
            disabled={disabled}
            onPress={() => void vote(index)}
            style={[
              styles.vote,
              {
                borderRadius: theme.radius.md,
                borderColor: checked
                  ? theme.colors.primary
                  : theme.colors.borderSoft,
              },
            ]}
          >
            <View
              pointerEvents="none"
              style={[
                styles.voteBar,
                {
                  width: `${Math.min(fraction * 100, 100)}%`,
                  backgroundColor: theme.colors.primarySoft,
                },
              ]}
            />
            {checked ? (
              <AppIcon name="check" size={16} color={theme.colors.primary} />
            ) : null}
            <Text
              style={[
                theme.typography.body,
                styles.grow,
                { color: theme.colors.textPrimary },
              ]}
            >
              {option}
            </Text>
            {data ? (
              <Text
                style={[
                  theme.typography.caption,
                  { color: theme.colors.textSecondary },
                ]}
              >
                {count}
              </Text>
            ) : null}
          </PressableScale>
        );
      })}
      {data ? (
        <Text
          style={[
            theme.typography.caption,
            { color: theme.colors.textSecondary },
          ]}
        >
          {data.voterCount} {data.voterCount === 1 ? 'voter' : 'voters'}
        </Text>
      ) : results.isLoading ? (
        <Text
          style={[
            theme.typography.caption,
            { color: theme.colors.textSecondary },
          ]}
        >
          Loading votes…
        </Text>
      ) : results.isError ? (
        <PressableScale
          onPress={() => void results.refetch()}
          style={styles.retry}
        >
          <Text
            style={[theme.typography.caption, { color: theme.colors.primary }]}
          >
            Retry poll
          </Text>
        </PressableScale>
      ) : null}
      {voteError ? <GroupError message={voteError} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { minWidth: 132, gap: 7 },
  grow: { flex: 1, minWidth: 0 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sticker: { padding: 14, alignSelf: 'flex-start' },
  gif: {
    width: 168,
    height: 118,
    alignSelf: 'flex-start',
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  gifMedia: { width: '100%', height: '100%' },
  knockLink: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  vote: {
    minHeight: 48,
    padding: 8,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    overflow: 'hidden',
  },
  voteBar: { position: 'absolute', top: 0, bottom: 0, left: 0 },
  retry: { minHeight: 48, justifyContent: 'center' },
});
