import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  BackHandler,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { GroupProfileRef } from '@anticlock/contracts';
import { KnockShareSheet } from '@/features/messages/components/KnockShareSheet';
import { createGroupChatId } from '@/features/messages/groupChatClient';
import { GuidedReportVideoSheet } from '@/features/reels/components/GuidedReportVideoSheet';
import { GlassIconButton } from '@/features/reels/ui/GlassIconButton';
import {
  GlassActionDialog,
  type GlassDialogContent,
} from '@/shared/components/GlassActionDialog';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import type { RootStackParamList } from '@/shared/navigation/types';
import { useAuth } from '@/shared/context/AuthProvider';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { LiveAction, LiveBadge, LiveNotice, liveColors } from './LiveChrome';
import {
  changeLiveGuest,
  getLiveGuests,
  getLiveSession,
  isLiveAccessError,
  isLiveSessionId,
  isLiveTerminal,
  liveKeys,
  loadLiveComments,
  loadLiveViewers,
  moderateLive,
  reportLive,
  sendLiveComment,
  sendLiveReaction,
  startLiveRecording,
  touchLiveSession,
  useLiveForeground,
  type LiveComment,
  type LiveGuestAction,
  type LiveModerationAction,
  type LiveSession,
} from './liveApi';
import { LiveGuestPreview } from './LiveGuestPreview';
import { LiveReplay, useLiveRecording } from './LiveReplay';
import { useLiveUpdates } from './useLiveUpdates';
import { LiveMediaStage } from './LiveMediaStage';
import type { LiveMediaPreferences } from './useLiveMedia';

type Props = NativeStackScreenProps<RootStackParamList, 'LiveRoom'>;
const emptyComments: LiveComment[] = [];

export function LiveRoomScreen({ navigation, route }: Props) {
  const { user } = useAuth();
  const { active, isLoading: loadingIdentities } = useActiveProfile();
  const focused = useIsFocused();
  const foreground = useLiveForeground();
  const { sessionId, viewer: requestedViewer, setup } = route.params;
  const profileId = requestedViewer?.id ?? active?.id;
  const profileType =
    requestedViewer?.type ?? (active ? identityProfileType(active) : undefined);
  const viewer = useMemo(
    () =>
      profileId && profileType
        ? { id: profileId, type: profileType }
        : undefined,
    [profileId, profileType],
  );
  const close = useCallback(() => {
    if (navigation.canGoBack()) navigation.goBack();
    else navigation.navigate('Main', { screen: 'Flash' });
  }, [navigation]);
  const query = useQuery({
    queryKey: [
      'knock-live',
      'session',
      user?.id,
      sessionId,
      profileType,
      profileId,
    ],
    queryFn: ({ signal }) => getLiveSession(sessionId, viewer, signal),
    enabled: Boolean(
      user?.id &&
        isLiveSessionId(sessionId) &&
        focused &&
        foreground &&
        (!loadingIdentities || requestedViewer),
    ),
    retry: false,
    refetchInterval: snapshot =>
      snapshot.state.data && isLiveTerminal(snapshot.state.data.status)
        ? false
        : 8_000,
  });
  const { refetch } = query;
  const refresh = useCallback(() => {
    void refetch();
  }, [refetch]);
  const unavailable =
    !isLiveSessionId(sessionId) || isLiveAccessError(query.error);
  const session =
    unavailable || !query.isFetchedAfterMount ? undefined : query.data;
  const isHost = Boolean(session && user?.id === session.hostUserId);

  return (
    <View style={styles.page}>
      <StatusBar barStyle="light-content" />
      {session ? (
        <LiveRoom
          key={`${user?.id}:${session.id}:${profileType}:${profileId}`}
          session={session}
          viewer={viewer}
          userId={user?.id}
          isHost={isHost}
          foreground={focused && foreground}
          setup={setup}
          close={close}
          refresh={refresh}
        />
      ) : (
        <LiveNotice
          title={
            unavailable
              ? 'Live is unavailable'
              : query.isError
              ? 'Could not open Live'
              : 'Opening Live…'
          }
          detail={
            unavailable
              ? 'This session may be private or unavailable to this profile.'
              : undefined
          }
          loading={!unavailable && !query.isError}
        >
          {!unavailable && query.isError ? (
            <LiveAction label="Retry" onPress={() => void query.refetch()} />
          ) : null}
          <LiveAction label="Close" onPress={close} />
        </LiveNotice>
      )}
    </View>
  );
}

type RoomProps = {
  session: LiveSession;
  viewer?: GroupProfileRef;
  userId?: string;
  isHost: boolean;
  foreground: boolean;
  setup?: RootStackParamList['LiveRoom']['setup'];
  close: () => void;
  refresh: () => void;
};

function LiveRoom({
  session: latest,
  viewer,
  userId,
  isHost,
  foreground,
  setup,
  close,
  refresh,
}: RoomProps) {
  const [changed, setChanged] = useState<LiveSession>();
  const [guestPreview, setGuestPreview] = useState(false);
  const [guestPublish, setGuestPublish] = useState<LiveMediaPreferences>();
  const guestPublishPending = useRef(false);
  const [sharing, setSharing] = useState(false);
  const [reportTarget, setReportTarget] = useState<{ commentId?: string }>();
  const [dialog, setDialog] = useState<GlassDialogContent>();
  const [feedback, setFeedback] = useState('');
  const [ending, setEnding] = useState(false);
  const endingRef = useRef(false);
  const [heartbeatGood, setHeartbeatGood] = useState(false);
  const [liveUpdatesReady, setLiveUpdatesReady] = useState(false);
  const [startRequested, setStartRequested] = useState(Boolean(setup?.start));
  const query = useQueryClient();
  const insets = useSafeAreaInsets();
  const newlyLive =
    changed?.status === 'live' &&
    (latest.status === 'backstage' || latest.status === 'starting');
  const session =
    changed && (isLiveTerminal(changed.status) || newlyLive) ? changed : latest;
  const terminal = isLiveTerminal(session.status);
  const recordingQuery = useLiveRecording(session, viewer, userId, foreground);
  const recording = recordingQuery.isError
    ? undefined
    : recordingQuery.data?.recording;
  const [recordBusy, setRecordBusy] = useState(false);
  const recordPending = useRef(false);
  function confirmRecording() {
    if (recordPending.current) return;
    setDialog({
      title: 'Record this Live?',
      message: 'Viewers will see that recording has started.',
      buttons: [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Start recording',
          onPress: async () => {
            if (recordPending.current) return;
            recordPending.current = true;
            setRecordBusy(true);
            try {
              await startLiveRecording(session.id);
              await recordingQuery.refetch();
            } catch (error) {
              setFeedback(
                error instanceof Error
                  ? error.message
                  : 'Could not start recording.',
              );
            } finally {
              setRecordBusy(false);
              recordPending.current = false;
            }
          },
        },
      ],
    });
  }

  const confirmEnd = useCallback(() => {
    if (endingRef.current) return;
    setDialog({
      title: session.practice ? 'End practice?' : 'End Live for everyone?',
      message: session.practice
        ? 'This will close your private practice session.'
        : 'Viewers will be disconnected and the Live badge will be removed.',
      buttons: [
        { text: 'Keep session open', style: 'cancel' },
        {
          text: session.practice ? 'End practice' : 'End Live',
          style: 'destructive',
          onPress: async () => {
            if (endingRef.current) return;
            endingRef.current = true;
            setEnding(true);
            setFeedback('');
            try {
              setChanged(await touchLiveSession(session.id, 'end', viewer));
              void query.invalidateQueries({ queryKey: liveKeys.discovery });
              void query.invalidateQueries({ queryKey: liveKeys.config });
              refresh();
            } catch (error) {
              setFeedback(
                error instanceof Error
                  ? error.message
                  : 'Could not end the session. Try again.',
              );
            } finally {
              endingRef.current = false;
              setEnding(false);
            }
          },
        },
      ],
    });
  }, [query, refresh, session.id, session.practice, viewer]);

  const closeRoom = useCallback(
    () =>
      isHost && !terminal && session.status !== 'ending'
        ? confirmEnd()
        : close(),
    [close, confirmEnd, isHost, session.status, terminal],
  );
  useFocusEffect(
    useCallback(() => {
      const listener = BackHandler.addEventListener('hardwareBackPress', () => {
        closeRoom();
        return true;
      });
      return () => listener.remove();
    }, [closeRoom]),
  );

  const allowed = isHost || session.status === 'live';
  const visible = allowed && !terminal && session.status !== 'ending';
  const canDiscuss =
    visible && !session.practice && heartbeatGood && session.status === 'live';
  const showComments =
    visible && !session.practice && session.status === 'live';
  const guests = useQuery({
    queryKey: [
      'knock-live',
      'guests',
      session.id,
      userId,
      viewer?.type,
      viewer?.id,
    ],
    queryFn: ({ signal }) => getLiveGuests(session.id, viewer, signal),
    enabled: foreground && canDiscuss,
    retry: false,
    refetchInterval: 6_000,
  });
  const guestFeature = Boolean(!guests.isError && guests.data?.enabled);
  const selfGuest = guests.data?.items.find(item => item.isSelf);
  async function guestAction(
    action: LiveGuestAction,
    target?: string,
    settings?: LiveMediaPreferences,
  ) {
    if (guestPublishPending.current) return;
    guestPublishPending.current = true;
    setFeedback('');
    try {
      await changeLiveGuest(session.id, action, viewer, target);
      if (settings) setGuestPublish(settings);
      if (!target && action === 'remove') setGuestPublish(undefined);
      await guests.refetch();
    } catch (cause) {
      setFeedback(
        cause instanceof Error
          ? cause.message
          : 'Could not update guest access.',
      );
    } finally {
      guestPublishPending.current = false;
    }
  }
  const comments = useQuery({
    queryKey: [
      'knock-live',
      'comments',
      session.id,
      userId,
      viewer?.type,
      viewer?.id,
    ],
    queryFn: ({ signal }) => loadLiveComments(session.id, viewer, signal),
    enabled: foreground && canDiscuss,
    refetchInterval: liveUpdatesReady ? 15_000 : 4_000,
    retry: false,
  });
  const events = useLiveUpdates(
    session.id,
    viewer,
    foreground && canDiscuss,
    () => {
      void comments.refetch({ cancelRefetch: false });
      refresh();
    },
  );
  useEffect(() => setLiveUpdatesReady(events), [events]);
  const list = isLiveAccessError(comments.error)
    ? emptyComments
    : comments.data?.items ?? emptyComments;
  const commentEnabled =
    session.commentsEnabled && (comments.data?.enabled ?? true);
  const [draft, setDraft] = useState('');
  const request = useRef<{ body: string; key: string } | undefined>(undefined);
  const commentPending = useRef(false);
  const [sending, setSending] = useState(false);
  const reactionPending = useRef(false);
  const pendingReactionId = useRef<string | undefined>(undefined);
  const moderator = session.canModerate || isHost;

  const report = (comment?: LiveComment) =>
    setReportTarget({ commentId: comment?.id });

  async function moderate(
    action: LiveModerationAction,
    target?: { commentId?: string; userId?: string },
  ) {
    setFeedback('');
    try {
      await moderateLive(session.id, action, target, viewer);
      refresh();
      void comments.refetch();
      const viewerAction =
        action === 'restrict_viewer' || action === 'remove_viewer';
      if (viewerAction)
        setFeedback(
          action === 'remove_viewer' ? 'Viewer removed.' : 'Viewer restricted.',
        );
    } catch (error) {
      setFeedback(
        error instanceof Error ? error.message : 'Could not update moderation.',
      );
    }
  }

  function confirmModeration(
    name: string,
    label: string,
    action: LiveModerationAction,
    target: { commentId?: string; userId?: string },
  ) {
    setDialog({
      title: `${label}?`,
      message: name,
      buttons: [
        { text: 'Cancel', style: 'cancel' },
        {
          text: label,
          style: 'destructive',
          onPress: () => void moderate(action, target),
        },
      ],
    });
  }

  async function openViewers() {
    setFeedback('');
    try {
      const { items } = await loadLiveViewers(session.id, viewer);
      const participants = items.filter(
        item =>
          !item.removed &&
          item.userId !== userId &&
          item.userId !== session.hostUserId,
      );
      setDialog({
        title: 'Manage viewers',
        message: participants.length ? undefined : 'No viewers are connected.',
        buttons: [
          ...participants.map(person => ({
            text: person.displayName,
            onPress: () =>
              setDialog({
                title: person.displayName,
                buttons: [
                  ...(isHost &&
                  guestFeature &&
                  !guests.data?.items.some(
                    guest => guest.userId === person.userId,
                  )
                    ? [
                        {
                          text: 'Invite as guest',
                          onPress: () =>
                            void guestAction('invite', person.userId),
                        },
                      ]
                    : []),
                  ...(!person.restricted
                    ? [
                        {
                          text: 'Restrict viewer',
                          onPress: () =>
                            confirmModeration(
                              person.displayName,
                              'Restrict viewer',
                              'restrict_viewer',
                              { userId: person.userId },
                            ),
                        },
                      ]
                    : []),
                  {
                    text: 'Remove viewer',
                    onPress: () =>
                      confirmModeration(
                        person.displayName,
                        'Remove viewer',
                        'remove_viewer',
                        { userId: person.userId },
                      ),
                  },
                  { text: 'Close', style: 'cancel' },
                ],
              }),
          })),
          { text: 'Close', style: 'cancel' },
        ],
      });
    } catch (cause) {
      setFeedback(
        cause instanceof Error
          ? cause.message
          : 'Could not find connected viewers.',
      );
    }
  }

  function manageGuests() {
    const seats = guests.data?.items ?? [];
    setDialog({
      title: 'Live guests',
      message: seats.length ? undefined : 'No requests or invitations.',
      buttons: [
        ...seats.map(seat => ({
          text: `${seat.displayName} · ${seat.status}`,
          onPress: () =>
            setDialog({
              title: seat.displayName,
              buttons: [
                ...(seat.status === 'requested'
                  ? [
                      {
                        text: 'Approve request',
                        onPress: () => void guestAction('approve', seat.userId),
                      },
                    ]
                  : []),
                {
                  text: 'Remove guest',
                  onPress: () =>
                    setDialog({
                      title: 'Remove guest?',
                      message: seat.displayName,
                      buttons: [
                        { text: 'Cancel', style: 'cancel' },
                        {
                          text: 'Remove guest',
                          style: 'destructive',
                          onPress: () =>
                            void guestAction('remove', seat.userId),
                        },
                      ],
                    }),
                },
                { text: 'Close', style: 'cancel' },
              ],
            }),
        })),
        { text: 'Close', style: 'cancel' },
      ],
    });
  }

  function commentActions(comment: LiveComment) {
    const commenter = comment.userId;
    const canTarget =
      moderator &&
      commenter &&
      commenter !== userId &&
      comment.userId !== session.hostUserId;
    setDialog({
      title: `Comment by ${comment.displayName}`,
      buttons: [
        ...(moderator
          ? [
              {
                text: 'Pin comment',
                onPress: () =>
                  void moderate('pin_comment', { commentId: comment.id }),
              },
              {
                text: 'Delete comment',
                onPress: () =>
                  confirmModeration(
                    comment.body,
                    'Delete comment',
                    'delete_comment',
                    { commentId: comment.id },
                  ),
              },
            ]
          : []),
        ...(canTarget
          ? [
              {
                text: 'Restrict viewer',
                onPress: () =>
                  confirmModeration(
                    comment.displayName,
                    'Restrict viewer',
                    'restrict_viewer',
                    { userId: commenter },
                  ),
              },
              {
                text: 'Remove viewer',
                onPress: () =>
                  confirmModeration(
                    comment.displayName,
                    'Remove viewer',
                    'remove_viewer',
                    { userId: commenter },
                  ),
              },
            ]
          : []),
        ...(comment.userId !== userId
          ? [{ text: 'Report comment', onPress: () => report(comment) }]
          : []),
        { text: 'Close', style: 'cancel' },
      ],
    });
  }

  async function sendComment() {
    const body = draft.trim();
    if (!body || !canDiscuss || !commentEnabled || commentPending.current)
      return;
    if (request.current?.body !== body)
      request.current = { body, key: createGroupChatId() };
    commentPending.current = true;
    setSending(true);
    setFeedback('');
    try {
      await sendLiveComment(session.id, body, request.current.key, viewer);
      setDraft(current => (current.trim() === body ? '' : current));
      request.current = undefined;
      void comments.refetch();
    } catch (error) {
      setFeedback(
        error instanceof Error
          ? error.message
          : 'Comment could not send. Retry to send the same comment.',
      );
    } finally {
      setSending(false);
      commentPending.current = false;
    }
  }

  async function react() {
    if (!canDiscuss || reactionPending.current) return;
    reactionPending.current = true;
    try {
      const id =
        pendingReactionId.current ??
        (pendingReactionId.current = createGroupChatId());
      await sendLiveReaction(session.id, id, viewer);
      pendingReactionId.current = undefined;
    } catch (error) {
      setFeedback(
        error instanceof Error ? error.message : 'Could not send reaction.',
      );
    } finally {
      reactionPending.current = false;
    }
  }

  if (
    session.status === 'ended' &&
    recording &&
    (recording.playbackUrl ||
      (recording.canManage && recording.status !== 'disabled'))
  ) {
    return (
      <LiveReplay
        session={session}
        recording={recording}
        playing={foreground}
        refresh={() => void recordingQuery.refetch()}
        close={close}
      />
    );
  }

  if (terminal || !allowed || session.status === 'ending') {
    const title =
      session.status === 'ended'
        ? 'Live ended'
        : session.status === 'canceled'
        ? 'Live canceled'
        : session.status === 'failed'
        ? 'Live could not start'
        : session.status === 'ending'
        ? 'Ending Live…'
        : 'Live has not started';
    const summary = isHost && terminal ? session.summary : null;
    return (
      <LiveNotice
        title={session.practice && terminal ? 'Practice ended' : title}
        loading={session.status === 'ending'}
        detail={session.title}
      >
        {summary ? (
          <View style={styles.summary}>
            <Text style={styles.white}>
              Duration · {Math.floor(summary.durationSeconds / 60)}m{' '}
              {summary.durationSeconds % 60}s
            </Text>
            <Text style={styles.white}>
              Unique viewers · {summary.uniqueViewers}
            </Text>
            <Text style={styles.white}>
              Peak concurrent viewers · {summary.peakConcurrentViewers}
            </Text>
            <Text style={styles.white}>Comments · {summary.comments}</Text>
            <Text style={styles.white}>Reactions · {summary.reactions}</Text>
          </View>
        ) : null}
        <LiveAction label="Close" onPress={closeRoom} />
        {dialog ? (
          <GlassActionDialog
            content={dialog}
            onClose={() => setDialog(undefined)}
          />
        ) : null}
      </LiveNotice>
    );
  }

  const stage = {
    session,
    isHost,
    viewer,
    foreground,
    setup,
    startRequested,
    onStartRequest: () => setStartRequested(true),
    onStart: setChanged,
    onHeartbeat: setHeartbeatGood,
    onAccessChanged: refresh,
    guestPublish: selfGuest?.status === 'active' ? guestPublish : undefined,
  };
  return (
    <View style={styles.page}>
      <LiveMediaStage {...stage} />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.pageOverlay}
        pointerEvents="box-none"
      >
        <View
          style={[
            styles.hud,
            { paddingTop: insets.top + 8, paddingBottom: insets.bottom + 10 },
          ]}
          pointerEvents="box-none"
        >
          <View style={styles.header}>
            <ProfileAvatar
              plain
              uri={session.hostProfile.avatarUrl}
              name={session.hostProfile.displayName}
              business={session.hostProfile.type === 'business'}
              size={36}
            />
            <View style={styles.grow}>
              <Text
                accessibilityRole="header"
                style={styles.heading}
                numberOfLines={2}
              >
                {session.title}
              </Text>
              <Text style={styles.secondary} numberOfLines={1}>
                {session.hostProfile.displayName}
              </Text>
              <View style={styles.metrics}>
                <LiveBadge
                  label={
                    session.practice
                      ? 'PRACTICE'
                      : session.status === 'live'
                      ? 'LIVE'
                      : 'BACKSTAGE'
                  }
                />
                {recording?.status === 'recording' ? (
                  <LiveBadge label="RECORDING" />
                ) : null}
                {session.status === 'live' ? (
                  <Text style={styles.secondary}>
                    {session.viewerCount} watching
                  </Text>
                ) : null}
              </View>
            </View>
            {isHost ? (
              <LiveAction
                label={session.practice ? 'End practice' : 'End Live'}
                emphasis="danger"
                onPress={closeRoom}
                busy={ending}
              />
            ) : (
              <GlassIconButton
                size={48}
                icon="log-out"
                accessibilityLabel="Leave Live"
                onPress={closeRoom}
              />
            )}
          </View>
          <View style={styles.spacer} pointerEvents="none" />
          {showComments ? (
            <View style={styles.footer}>
              <LiveComments comments={list} onActions={commentActions} />
              {feedback ? (
                <Text accessibilityLiveRegion="polite" style={styles.feedback}>
                  {feedback}
                </Text>
              ) : null}
              <View style={styles.controls}>
                {isHost && guestFeature ? (
                  <GlassIconButton
                    size={48}
                    icon="users"
                    accessibilityLabel="Manage Live guests"
                    onPress={manageGuests}
                  />
                ) : null}
                {!isHost && guestFeature && canDiscuss ? (
                  <GlassIconButton
                    size={48}
                    icon="users"
                    accessibilityLabel={
                      selfGuest?.status === 'active' && guestPublish
                        ? 'Stop publishing as a guest'
                        : selfGuest?.status === 'requested'
                        ? 'Guest request sent'
                        : selfGuest
                        ? 'Preview joining as guest'
                        : 'Request to join as guest'
                    }
                    disabled={selfGuest?.status === 'requested'}
                    onPress={() => {
                      if (selfGuest?.status === 'active' && guestPublish) {
                        setDialog({
                          title: 'Stop publishing as a guest?',
                          buttons: [
                            { text: 'Keep publishing', style: 'cancel' },
                            {
                              text: 'Stop publishing',
                              style: 'destructive',
                              onPress: () => void guestAction('remove'),
                            },
                          ],
                        });
                      } else if (selfGuest) setGuestPreview(true);
                      else void guestAction('request');
                    }}
                  />
                ) : null}
                {moderator ? (
                  <GlassIconButton
                    size={48}
                    icon="shield-check"
                    accessibilityLabel="Moderate Live"
                    onPress={() =>
                      setDialog({
                        title: 'Moderate Live',
                        buttons: [
                          {
                            text: commentEnabled
                              ? 'Turn comments off'
                              : 'Turn comments on',
                            onPress: () =>
                              void moderate(
                                commentEnabled
                                  ? 'disable_comments'
                                  : 'enable_comments',
                              ),
                          },
                          {
                            text: 'Manage viewers',
                            onPress: () => void openViewers(),
                          },
                          { text: 'Close', style: 'cancel' },
                        ],
                      })
                    }
                  />
                ) : null}
                {recording?.canManage &&
                (recording.status === 'disabled' ||
                  recording.status === 'starting') ? (
                  <GlassIconButton
                    size={48}
                    icon="camera"
                    accessibilityLabel={
                      recording.status === 'starting'
                        ? 'Retry starting recording'
                        : 'Record Live'
                    }
                    disabled={recordBusy}
                    onPress={confirmRecording}
                  />
                ) : null}
                {!isHost ? (
                  <GlassIconButton
                    size={48}
                    icon="flag"
                    accessibilityLabel="Report Live"
                    disabled={!canDiscuss}
                    onPress={() => report()}
                  />
                ) : null}
                <GlassIconButton
                  size={48}
                  icon="share"
                  accessibilityLabel="Share in Knock chat"
                  disabled={!canDiscuss}
                  onPress={() => setSharing(true)}
                />
                <GlassIconButton
                  size={48}
                  icon="heart"
                  accessibilityLabel={`Send a heart. ${session.reactionCount} reactions`}
                  disabled={!canDiscuss}
                  onPress={() => void react()}
                  badge={
                    session.reactionCount
                      ? session.reactionCount > 99
                        ? '99+'
                        : String(session.reactionCount)
                      : undefined
                  }
                />
              </View>
              {commentEnabled ? (
                <View style={styles.composer}>
                  <TextInput
                    style={styles.commentInput}
                    value={draft}
                    onChangeText={setDraft}
                    editable={canDiscuss && !sending}
                    accessibilityLabel="Write a Live comment"
                    placeholder="Write a comment…"
                    placeholderTextColor={liveColors.muted}
                    maxLength={300}
                    returnKeyType="send"
                    onSubmitEditing={() => void sendComment()}
                  />
                  <GlassIconButton
                    size={48}
                    icon="send"
                    accessibilityLabel="Send comment"
                    disabled={!canDiscuss || !draft.trim() || sending}
                    onPress={() => void sendComment()}
                  />
                </View>
              ) : (
                <Text style={styles.secondary}>Comments are off.</Text>
              )}
            </View>
          ) : feedback ? (
            <Text accessibilityRole="alert" style={styles.feedback}>
              {feedback}
            </Text>
          ) : null}
        </View>
      </KeyboardAvoidingView>
      {guestPreview ? (
        <LiveGuestPreview
          onClose={() => setGuestPreview(false)}
          onPublish={settings => {
            setGuestPreview(false);
            void guestAction('activate', undefined, settings);
          }}
        />
      ) : null}
      {reportTarget ? (
        <GuidedReportVideoSheet
          visible
          subject={reportTarget.commentId ? 'comment' : 'live stream'}
          onClose={() => setReportTarget(undefined)}
          onSubmit={async reason => {
            await reportLive(
              session.id,
              reason,
              reportTarget.commentId,
              viewer,
            );
            setFeedback('Report sent.');
          }}
        />
      ) : null}
      {sharing ? (
        <KnockShareSheet
          item={{ kind: 'live', id: session.id }}
          viewerProfile={viewer}
          onClose={() => setSharing(false)}
        />
      ) : null}
      {dialog ? (
        <GlassActionDialog
          content={dialog}
          onClose={() => setDialog(undefined)}
        />
      ) : null}
    </View>
  );
}

function LiveComments({
  comments,
  onActions,
}: {
  comments: LiveComment[];
  onActions: (comment: LiveComment) => void;
}) {
  const scroll = useRef<ScrollView>(null);
  const hasPinned = comments.some(comment => comment.pinned);
  const ordinary = comments.filter(comment => !comment.pinned);
  const lastComment = ordinary.at(-1)?.id;
  return (
    <View style={styles.comments}>
      {hasPinned
        ? comments
            .filter(comment => comment.pinned)
            .map(comment => (
              <CommentRow
                key={comment.id}
                comment={comment}
                onActions={onActions}
              />
            ))
        : null}
      <ScrollView
        key={lastComment ?? ''}
        ref={scroll}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() =>
          scroll.current?.scrollToEnd({ animated: false })
        }
      >
        {ordinary.map(comment => (
          <CommentRow
            key={comment.id}
            comment={comment}
            onActions={onActions}
          />
        ))}
      </ScrollView>
    </View>
  );
}

function CommentRow({
  comment,
  onActions,
}: {
  comment: LiveComment;
  onActions: (comment: LiveComment) => void;
}) {
  return (
    <PressableScale
      style={styles.comment}
      accessibilityLabel={`${comment.pinned ? 'Pinned comment. ' : ''}${
        comment.displayName
      }: ${comment.body}. Comment options`}
      onPress={() => onActions(comment)}
    >
      <Text style={styles.white}>
        <Text style={styles.bold}>
          {comment.pinned ? 'Pinned · ' : ''}
          {comment.displayName}{' '}
        </Text>
        {comment.body}
      </Text>
      <AppIcon name="more" size={18} color={liveColors.muted} />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: liveColors.background },
  pageOverlay: { flex: 1 },
  hud: {
    flex: 1,
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
    paddingHorizontal: 12,
    gap: 6,
  },
  header: {
    flexDirection: 'row',
    gap: 10,
    alignItems: 'center',
    backgroundColor: liveColors.panel,
    padding: 10,
    borderRadius: 22,
  },
  heading: { color: liveColors.text, fontSize: 18, fontWeight: '800' },
  secondary: { color: liveColors.muted, fontSize: 14 },
  grow: { flex: 1, minWidth: 0 },
  spacer: { flex: 1 },
  metrics: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    marginTop: 4,
  },
  footer: {
    backgroundColor: liveColors.panel,
    borderRadius: 22,
    padding: 8,
    gap: 4,
  },
  composer: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  commentInput: {
    minHeight: 48,
    borderRadius: 20,
    backgroundColor: '#282934',
    flex: 1,
    color: liveColors.text,
    fontSize: 16,
    paddingHorizontal: 12,
  },
  comments: { maxHeight: 180, flexShrink: 1 },
  comment: {
    minHeight: 48,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  white: { color: liveColors.text, fontSize: 15, flexShrink: 1 },
  bold: { fontWeight: '800' },
  controls: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  summary: { padding: 12, gap: 8 },
  feedback: { color: liveColors.error, paddingHorizontal: 8, fontSize: 14 },
});
