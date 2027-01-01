import React, {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Keyboard, StyleSheet, Text, TextInput, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CHAT_POLL_MAX_OPTIONS,
  CHAT_POLL_OPTION_MAX_LENGTH,
  type ChatPoll,
  type ChatPollResults,
  type ChatPollVoter,
  type GroupProfileRef,
} from '@anticlock/contracts';
import { apiRequest, ApiError } from '@/shared/api/client';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { palette } from '@/shared/theme/colors';
import { ChatDetailsSheet } from './ChatDetailsSheet';
import { GroupButton, GroupError } from './GroupChatUI';
import { ChatPollVotesSheet } from './ChatPollVotesSheet';

type Scope = { type: 'direct' | 'group'; conversationId: string };

export function ChatPollCard({
  poll,
  scope,
  viewer,
  messageId,
  messageTextColor,
}: {
  poll: ChatPoll;
  scope?: Scope;
  viewer?: GroupProfileRef | null;
  messageId?: string;
  messageTextColor?: string;
}) {
  if (!scope || !viewer || !messageId) return <PollContent poll={poll} messageTextColor={messageTextColor} />;
  return (
    <LivePoll
      key={`${scope.type}:${scope.conversationId}:${messageId}:${viewer.type}:${viewer.id}`}
      poll={poll}
      scope={scope}
      viewer={viewer}
      messageId={messageId}
      messageTextColor={messageTextColor}
    />
  );
}

function isAccessError(error: unknown) {
  return (
    error instanceof ApiError && [401, 403, 404, 410].includes(error.status)
  );
}

function LivePoll({
  poll,
  scope,
  viewer,
  messageId,
  messageTextColor,
}: {
  poll: ChatPoll;
  scope: Scope;
  viewer: GroupProfileRef;
  messageId: string;
  messageTextColor?: string;
}) {
  const isFocused = useIsFocused();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [voteError, setVoteError] = useState('');
  const [revoked, setRevoked] = useState(false);
  const [showVotes, setShowVotes] = useState(false);
  const [addingOption, setAddingOption] = useState(false);
  const [optionError, setOptionError] = useState('');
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
    refetchInterval: isFocused && !revoked && !busy ? 5000 : false,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });

  const stillAllowed = !revoked && !isAccessError(results.error);
  const data = stillAllowed ? results.data : undefined;
  const options = data?.options ?? poll.options;
  const displayedPoll = useMemo(() => ({ ...poll, options }), [poll, options]);
  const canAddOption = isFocused && data?.canAddOptions === true && options.length < CHAT_POLL_MAX_OPTIONS;
  const voters = data?.voters;
  const canViewVotes = isFocused && voters !== undefined;
  const votersByOption = useMemo(
    () =>
      voters &&
      options.map((_, index) =>
        voters.filter(voter => voter.choices.includes(index)),
      ),
    [options, voters],
  );
  useEffect(() => {
    if (!canViewVotes) setShowVotes(false);
  }, [canViewVotes]);

  useEffect(() => {
    if (!isFocused || !stillAllowed) setAddingOption(false);
  }, [isFocused, stillAllowed]);

  const vote = async (index: number) => {
    if (!data || requestInFlight.current) return;
    const choices = data.choices.includes(index)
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
      await queryClient.cancelQueries({ queryKey: key, exact: true });
      queryClient.setQueryData(key, updated);
    } catch (error) {
      if (isAccessError(error)) setRevoked(true);
      setVoteError('Could not save your vote. Try again.');
      void results.refetch();
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
  };

  const addOption = async (option: string) => {
    if (!canAddOption || requestInFlight.current) return;
    requestInFlight.current = true;
    setBusy(true);
    setOptionError('');
    try {
      await queryClient.cancelQueries({ queryKey: key, exact: true });
      const updated = await apiRequest<ChatPollResults>(`${path}/options`, {
        method: 'POST',
        body: JSON.stringify({ viewerProfile: viewer, option }),
      });
      await queryClient.cancelQueries({ queryKey: key, exact: true });
      queryClient.setQueryData(key, updated);
      Keyboard.dismiss();
      setAddingOption(false);
    } catch (error) {
      if (error instanceof ApiError && [400, 409].includes(error.status)) {
        setOptionError(error.message || 'Choose a different option.');
      } else {
        setOptionError('Could not add the option. Try again.');
      }
      void results.refetch();
    } finally {
      requestInFlight.current = false;
      setBusy(false);
    }
  };

  if (!stillAllowed)
    return <GroupError message="This poll is no longer available." />;
  return (
    <>
      <PollContent
        poll={displayedPoll}
        messageTextColor={messageTextColor}
        results={data}
        votersByOption={votersByOption}
        busy={busy}
        onVote={index => void vote(index)}
        onAddOption={canAddOption ? () => {
          Keyboard.dismiss();
          setOptionError('');
          setAddingOption(true);
        } : undefined}
        onViewVotes={
          canViewVotes
            ? () => {
                Keyboard.dismiss();
                setShowVotes(true);
              }
            : undefined
        }
      >
        {results.isLoading ? <PollStatus>Loading votes…</PollStatus> : null}
        {!data && results.isError ? (
          <PressableScale
            style={styles.retry}
            onPress={() => void results.refetch()}
          >
            <PollStatus>Retry poll</PollStatus>
          </PressableScale>
        ) : null}
        {voteError ? <GroupError message={voteError} /> : null}
      </PollContent>
      {canViewVotes && showVotes && data && votersByOption ? (
        <ChatPollVotesSheet
          poll={displayedPoll}
          counts={data.counts}
          votersByOption={votersByOption}
          viewer={viewer}
          onClose={() => setShowVotes(false)}
        />
      ) : null}
      {isFocused && addingOption ? (
        <AddPollOption
          options={options}
          busy={busy}
          canAdd={canAddOption}
          error={optionError}
          onClearError={() => setOptionError('')}
          onClose={() => { if (!requestInFlight.current) setAddingOption(false); }}
          onSave={option => void addOption(option)}
        />
      ) : null}
    </>
  );
}

function AddPollOption({ options, busy, canAdd, error, onClearError, onClose, onSave }: {
  options: string[];
  busy: boolean;
  canAdd: boolean;
  error: string;
  onClearError: () => void;
  onClose: () => void;
  onSave: (option: string) => void;
}) {
  const theme = useTheme();
  const [draft, setDraft] = useState('');
  const option = draft.trim();
  const duplicate = Boolean(option) && options.some(existing => existing.toLowerCase() === option.toLowerCase());
  const allowed = canAdd && Boolean(option) && !duplicate && !busy;
  const issue = error || (!canAdd
    ? options.length >= CHAT_POLL_MAX_OPTIONS
      ? `This poll already has ${CHAT_POLL_MAX_OPTIONS} options.`
      : 'You can no longer add options to this poll.'
    : duplicate ? 'This option is already in the poll.' : '');
  const submit = () => {
    if (allowed) onSave(option);
  };

  return (
    <ChatDetailsSheet title="Add poll option" onClose={onClose}>
      <TextInput
        accessibilityLabel="New poll option"
        placeholder="Enter an option"
        placeholderTextColor={theme.colors.textSecondary}
        style={[theme.typography.body, styles.optionInput, {
          color: theme.colors.textPrimary,
          backgroundColor: theme.colors.surfaceMuted,
          borderColor: theme.colors.borderStrong,
        }]}
        value={draft}
        editable={!busy}
        maxLength={CHAT_POLL_OPTION_MAX_LENGTH}
        returnKeyType="done"
        onChangeText={text => {
          setDraft(text);
          onClearError();
        }}
        onSubmitEditing={submit}
      />
      {issue ? <GroupError message={issue} /> : null}
      <GroupButton title={busy ? 'Adding option…' : 'Add option'} variant="primary" disabled={!allowed} onPress={submit} />
    </ChatDetailsSheet>
  );
}

function PollContent({
  poll,
  results,
  votersByOption,
  busy,
  onVote,
  onAddOption,
  onViewVotes,
  children,
  messageTextColor,
}: {
  poll: ChatPoll;
  results?: ChatPollResults;
  votersByOption?: ChatPollVoter[][];
  busy?: boolean;
  onVote?: (index: number) => void;
  onAddOption?: () => void;
  onViewVotes?: () => void;
  children?: ReactNode;
  messageTextColor?: string;
}) {
  const theme = useTheme();
  const accent = messageTextColor ?? (theme.mode === 'dark' ? palette.sky : theme.colors.primary);
  const textColor = messageTextColor ?? theme.colors.textPrimary;
  const secondaryColor = messageTextColor ?? theme.colors.textSecondary;
  const secondary = { color: secondaryColor };
  const markColor = messageTextColor
    ? messageTextColor.toUpperCase() === palette.white ? palette.black : palette.white
    : theme.mode === 'dark' ? palette.black : palette.white;
  const highestCount = Math.max(0, ...(results?.counts ?? []));

  return (
    <View style={styles.card}>
      <Text
        style={[theme.typography.bodyBold, styles.question, { color: textColor }]}
      >
        {poll.question}
      </Text>
      <View style={styles.instruction}>
        <AppIcon name="check" size={12} color={secondaryColor} />
        <Text style={[theme.typography.caption, secondary]}>
          {poll.multiple ? 'Select one or more' : 'Select one option'}
        </Text>
      </View>
      <View style={styles.options}>
        {poll.options.map((option, index) => {
          const count = results?.counts[index] ?? 0;
          const checked = results?.choices.includes(index) ?? false;
          const fraction = highestCount ? count / highestCount : 0;
          const optionVoters = votersByOption?.[index];
          const voteLabel = results
            ? `${option}, ${count} ${count === 1 ? 'vote' : 'votes'}`
            : option;
          const optionContent = (
            <>
              <View
                style={[
                  styles.choiceMark,
                  {
                    borderRadius: poll.multiple ? 5 : 11,
                    borderColor: checked ? accent : messageTextColor ?? theme.colors.textTertiary,
                    backgroundColor: checked ? accent : undefined,
                  },
                ]}
              >
                {checked ? (
                  <AppIcon
                    name="check"
                    size={12}
                    strokeWidth={3}
                    color={markColor}
                  />
                ) : null}
              </View>
              <View style={styles.optionBody}>
                <View style={styles.optionHeading}>
                  <Text
                    style={[
                      theme.typography.bodySmall,
                      styles.optionText,
                      { color: textColor, fontWeight: '600' },
                    ]}
                  >
                    {option}
                  </Text>
                  {optionVoters?.length ? (
                    <PollVoterFaces
                      voters={optionVoters}
                      borderColor={theme.colors.surface}
                    />
                  ) : null}
                  {results ? (
                    <Text
                      style={[
                        theme.typography.caption,
                        {
                          color: textColor,
                        },
                      ]}
                    >
                      {count}
                    </Text>
                  ) : null}
                </View>
                {results ? (
                  <View
                    style={[
                      styles.track,
                      { backgroundColor: messageTextColor ? `${messageTextColor}30` : theme.colors.borderSoft },
                    ]}
                  >
                    <View
                      style={[
                        styles.fill,
                        {
                          width: `${fraction * 100}%`,
                          backgroundColor: accent,
                        },
                      ]}
                    />
                  </View>
                ) : null}
              </View>
            </>
          );
          const rowStyle = styles.option;
          return onVote ? (
            <PressableScale
              key={index}
              accessibilityLabel={voteLabel}
              accessibilityRole={poll.multiple ? 'checkbox' : 'radio'}
              accessibilityState={{ checked, disabled: busy || !results }}
              disabled={busy || !results}
              onPress={() => onVote(index)}
              scaleTo={0.98}
              style={rowStyle}
            >
              {optionContent}
            </PressableScale>
          ) : (
            <View key={index} style={rowStyle}>
              {optionContent}
            </View>
          );
        })}
      </View>
      {onAddOption ? (
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel="Add option"
          disabled={busy}
          style={styles.addOption}
          onPress={onAddOption}
        >
          <AppIcon name="plus" size={18} color={accent} />
          <Text style={[theme.typography.bodySmall, { color: accent }]}>Add option</Text>
        </PressableScale>
      ) : null}
      {results && onViewVotes ? (
        <View style={[styles.footer, { borderTopColor: messageTextColor ? `${messageTextColor}30` : theme.colors.borderSoft }]}>
          <PressableScale
            accessibilityRole="button"
            accessibilityLabel="View votes"
            onPress={onViewVotes}
            style={styles.viewVotes}
          >
            <Text style={[theme.typography.bodySmall, { color: accent }]}>
              View votes
            </Text>
          </PressableScale>
        </View>
      ) : null}
      {children}
    </View>
  );
}

function PollVoterFaces({
  voters,
  borderColor,
}: {
  voters: ChatPollVoter[];
  borderColor: string;
}) {
  return (
    <View
      style={styles.avatarStack}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {voters.slice(0, 3).map(({ profile }, index) => (
        <View
          key={`${profile.type}:${profile.id}`}
          style={[
            styles.avatarRing,
            index > 0 && styles.overlap,
            { borderColor },
          ]}
        >
          <ProfileAvatar
            plain
            circular
            name={profile.displayName}
            uri={profile.avatarUrl}
            size={18}
          />
        </View>
      ))}
    </View>
  );
}

function PollStatus({ children }: { children: ReactNode }) {
  const theme = useTheme();
  return (
    <Text
      style={[theme.typography.caption, { color: theme.colors.textSecondary }]}
    >
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  card: { width: 290, maxWidth: '100%' },
  question: { marginBottom: 3 },
  instruction: { flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 8 },
  options: { gap: 6 },
  addOption: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start' },
  optionInput: { minHeight: 48, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  option: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 3,
  },
  choiceMark: {
    width: 22,
    height: 22,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionBody: { flex: 1, minWidth: 0, gap: 6 },
  optionHeading: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  optionText: { flex: 1, minWidth: 0 },
  avatarStack: { flexDirection: 'row', alignItems: 'center' },
  avatarRing: { borderWidth: 1.5, borderRadius: 12 },
  overlap: { marginStart: -7 },
  track: { height: 6, borderRadius: 3, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 3 },
  footer: {
    marginTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  viewVotes: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  retry: { minHeight: 44, justifyContent: 'center' },
});
