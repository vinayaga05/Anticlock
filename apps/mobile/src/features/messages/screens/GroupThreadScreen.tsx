import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ViewToken,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import { useIsFocused } from '@react-navigation/native';
import { useQueryClient } from '@tanstack/react-query';
import Clipboard from '@react-native-clipboard/clipboard';
import {
  CHAT_ATTACHMENT_LIMIT,
  chatSharePreview,
  type ChatSharePayload,
  type GroupAttachment,
  type GroupMessage,
  type GroupMessageReactionSummary,
} from '@anticlock/contracts';
import { ApiError } from '@/shared/api/client';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { useAuth } from '@/shared/context/AuthProvider';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import type { RootStackParamList } from '@/shared/navigation/types';
import { getGlassMaterial, glassTokens } from '@/shared/theme/glassTokens';
import {
  GroupAvatar,
  GroupButton,
  GroupError,
  GroupPage,
  GroupStatus,
  groupDisplayName,
} from '../components/GroupChatUI';
import {
  GroupComposer,
  type DraftAttachment,
} from '../components/GroupComposer';
import {
  createGroupChatId,
  groupChatClient,
  groupErrorMessage,
  groupMediaSource,
  profileKey,
  useGroupViewer,
  type GroupUpload,
  type GroupViewer,
} from '../groupChatClient';
import { groupChatKeys } from '../groupInbox';
import { saveGroupDocument } from '../groupDocuments';
import { useGroupConversation } from '../useGroupConversation';
import { ChatAttachmentView, pauseChatPlayback } from '../components/ChatAttachmentView';
import { ChatSharedPayload, useChatDraftExtras } from '../chatDraftExtras';
import { confirmChatLiveLocationSent } from '../chatLiveLocation';
import { uploadChatFiles } from '../chatSharingClient';
import {
  GroupMessageReactionBadges,
  GroupMessageReactionPicker,
} from '../components/GroupMessageReactionPicker';
import { useGroupMessageReactions } from '../useGroupMessageReactions';

type Props = NativeStackScreenProps<RootStackParamList, 'GroupThread'>;
type Pending = {
  id: string;
  interval: number;
  text: string;
  attachments: DraftAttachment[];
  reply: GroupMessage | null;
  payload?: ChatSharePayload | null;
  failed?: boolean;
  confirmed?: GroupMessage;
};
type Row =
  | { message: GroupMessage; pending?: never }
  | { message?: never; pending: Pending };

const visibleMessageConfig = {
  viewAreaCoveragePercentThreshold: 50,
  minimumViewTime: 150,
};
const keepVisible = { minIndexForVisible: 0, autoscrollToTopThreshold: 48 };

function hasMessageText(message: GroupMessage) {
  return Boolean(message.text && (!message.payload || message.text !== chatSharePreview(message.payload)));
}

function groupBubbleSurface(own: boolean, dark: boolean) {
  const { tint, border } = getGlassMaterial('dense', dark, true);
  return {
    backgroundColor: own
      ? glassTokens.message[dark ? 'outgoingDark' : 'outgoingLight']
      : tint,
    borderColor: border,
  };
}

export function GroupThreadScreen(props: Props) {
  const { user } = useAuth();
  const { viewer, isLoading } = useGroupViewer(
    props.route.params.viewerProfile,
  );
  const back = () =>
    props.navigation.canGoBack()
      ? props.navigation.goBack()
      : props.navigation.navigate('Main', {
          screen: 'Knock',
        });
  if (!viewer)
    return (
      <GroupPage title="Group chat" onBack={back}>
        <GroupStatus
          loading={isLoading}
          message={
            isLoading
              ? undefined
              : 'Choose a profile to open this conversation.'
          }
        />
      </GroupPage>
    );
  return (
    <GroupThread
      key={`${user?.id}:${profileKey(viewer)}:${
        props.route.params.conversationId
      }`}
      {...props}
      viewer={viewer}
      onBack={back}
    />
  );
}

function GroupThread({
  navigation,
  route,
  viewer,
  onBack,
}: Props & { viewer: GroupViewer; onBack: () => void }) {
  const theme = useTheme();
  const pendingBubble = groupBubbleSurface(true, theme.mode === 'dark');
  const { user } = useAuth();
  const focused = useIsFocused();
  const id = route.params.conversationId;
  const query = useQueryClient();
  const chat = useGroupConversation(id, viewer);
  const { snapshot, unavailable, handleWriteError } = chat;
  const group = snapshot?.group;
  const storedGroup = group ?? chat.retainedGroup;
  const messages = snapshot?.messages;
  const interval = group?.joinedSequence;
  const intervalRef = useRef<number | undefined>(undefined);
  const list = useRef<FlatList<Row>>(null);
  const [nearLatest, setNearLatest] = useState(true);
  const [newMessages, setNewMessages] = useState(false);
  const lastArrival = useRef(0);
  const [visibleSequence, setVisibleSequence] = useState(0);
  const [visibleMessageIds, setVisibleMessageIds] = useState<string[]>([]);
  const [reactionMessageId, setReactionMessageId] = useState<string>();
  const [readInFlight, setReadInFlight] = useState(false);
  const lastRead = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [waitingToRetry, setWaitingToRetry] = useState(false);
  const [text, setText] = useState(route.params.shareCaption ?? '');
  const [attachments, setAttachments] = useState<DraftAttachment[]>([]);
  const [reply, setReply] = useState<GroupMessage | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState('');
  const write = useRef<AbortController | null>(null);
  const documentRequest = useRef<AbortController | null>(null);
  const [savingAttachment, setSavingAttachment] = useState<string>();
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number>();
  const gone = useRef(false);
  const people = storedGroup?.members.map(member => member.profile) ?? [];
  const peers = people.filter(person => profileKey(person) !== profileKey(viewer));
  const display = peers.length ? peers : people;
  const title = groupDisplayName(storedGroup?.name, display);
  const extras = useChatDraftExtras(viewer, { type: 'group', conversationId: id }, title, route.params.sharePayload, Boolean(pending) || uploading || !group);
  const setDraftPayload = extras.setPayload;
  const refreshChat = chat.refresh;

  const canViewGroup = Boolean(group);
  const reactionMessage = messages?.find(message => message.id === reactionMessageId);
  const reactionIds = useMemo(() => {
    const ids = visibleMessageIds.length ? visibleMessageIds : (messages ?? [])
      .filter(message => message.kind === 'message')
      .slice(-20)
      .map(message => message.id);
    return reactionMessage && !ids.includes(reactionMessage.id) ? [...ids, reactionMessage.id] : ids;
  }, [messages, reactionMessage, visibleMessageIds]);
  const { reactionsById, toggleReaction, error: reactionError, clearError: clearReactionError } =
    useGroupMessageReactions(id, viewer, reactionIds, focused && canViewGroup, interval);
  useEffect(() => {
    if (!canViewGroup) pauseChatPlayback();
    if (!canViewGroup || !focused) setReactionMessageId(undefined);
  }, [canViewGroup, focused]);

  useEffect(
    () => () => {
      write.current?.abort();
      documentRequest.current?.abort();
      if (retryTimer.current) clearTimeout(retryTimer.current);
    },
    [],
  );
  useEffect(() => {
    if (!unavailable || gone.current || !focused) return;
    gone.current = true;
    write.current?.abort();
    documentRequest.current?.abort();
    setPending(null);
    setText('');
    setAttachments([]);
    setReply(null);
    setDraftPayload(null);
    navigation.popTo('Main', {
      screen: 'Knock',
    });
    Alert.alert('This group is no longer available');
  }, [focused, navigation, setDraftPayload, unavailable]);
  useLayoutEffect(() => {
    if (interval === undefined || intervalRef.current === interval) return;
    if (intervalRef.current !== undefined) {
      write.current?.abort();
      documentRequest.current?.abort();
      setText('');
      setAttachments([]);
      setReply(null);
      setDraftPayload(null);
      setPending(null);
      setVisibleSequence(0);
      setVisibleMessageIds([]);
      setReactionMessageId(undefined);
      setNewMessages(false);
      setError('');
    }
    intervalRef.current = interval;
    lastRead.current = interval - 1;
    lastArrival.current = 0;
  }, [interval, setDraftPayload]);

  useEffect(() => {
    if (
      !pending ||
      !messages?.some(
        message =>
          message.clientMessageId === pending.id &&
          profileKey(message.sender) === profileKey(viewer),
      )
    )
      return;
    setPending(null);
    setText('');
    setAttachments([]);
    setReply(null);
    setDraftPayload(null);
    setError('');
    if (pending.payload?.kind === 'live_location' && user?.id) {
      void confirmChatLiveLocationSent(pending.payload, { viewerProfile: viewer, userId: user.id, chatName: title });
    }
  }, [messages, pending, setDraftPayload, title, user?.id, viewer]);

  const newest = messages?.at(-1)?.sequence ?? 0;
  const onViewableItemsChanged = useRef(
    ({ viewableItems }: { viewableItems: ViewToken<Row>[] }) => {
      setVisibleSequence(
        Math.max(
          0,
          ...viewableItems.map(row => row.item.message?.sequence ?? 0),
        ),
      );
      const ids = viewableItems.flatMap(({ item }) =>
        item.message?.kind === 'message' ? [item.message.id] : [],
      );
      setVisibleMessageIds(previous => previous.length === ids.length &&
        previous.every((value, index) => value === ids[index]) ? previous : ids);
    },
  ).current;
  useEffect(() => {
    if (!newest) return;
    if (lastArrival.current > 0 && newest > lastArrival.current && !nearLatest)
      setNewMessages(true);
    lastArrival.current = newest;
    if (nearLatest) setNewMessages(false);
  }, [nearLatest, newest]);
  useEffect(() => {
    if (interval === undefined) {
      setVisibleSequence(0);
      return;
    }
    if (
      !nearLatest ||
      visibleSequence < interval ||
      visibleSequence <= lastRead.current ||
      readInFlight ||
      waitingToRetry
    )
      return;
    const readInterval = interval;
    const sequence = Math.min(visibleSequence, newest);
    if (sequence <= lastRead.current) return;
    const previous = lastRead.current;
    lastRead.current = sequence;
    setReadInFlight(true);
    void groupChatClient
      .read(id, viewer, sequence)
      .then(() => {
        void query.invalidateQueries({
          queryKey: groupChatKeys.profile(viewer),
        });
      })
      .catch(cause => {
        handleWriteError(cause);
        if (
          intervalRef.current === readInterval &&
          lastRead.current === sequence
        ) {
          lastRead.current = previous;
          setWaitingToRetry(true);
          retryTimer.current = setTimeout(() => {
            retryTimer.current = null;
            setWaitingToRetry(false);
          }, 3_000);
          void refreshChat();
        }
      })
      .finally(() => {
        setReadInFlight(false);
      });
  }, [
    refreshChat,
    handleWriteError,
    id,
    interval,
    nearLatest,
    newest,
    query,
    readInFlight,
    viewer,
    visibleSequence,
    waitingToRetry,
  ]);

  const rows = useMemo(() => {
    const confirmed: Row[] = [...(messages ?? [])]
      .reverse()
      .map(message => ({ message }));
    if (
      !pending ||
      pending.interval !== interval ||
      messages?.some(
        message =>
          message.clientMessageId === pending.id &&
          profileKey(message.sender) === profileKey(viewer),
      )
    )
      return confirmed;
    if (pending.confirmed) {
      const ordered = [...(messages ?? []), pending.confirmed].sort(
        (a, b) => b.sequence - a.sequence,
      );
      return ordered.map(message => ({ message }));
    }
    return [{ pending }, ...confirmed];
  }, [interval, messages, pending, viewer]);

  const addAttachment = (file: GroupUpload) =>
    setAttachments(current =>
      current.length < CHAT_ATTACHMENT_LIMIT
        ? [...current, { ...file, localId: createGroupChatId() }]
        : current,
    );
  const openDocument = (item: GroupAttachment) => {
    if (!group || documentRequest.current) return;
    const request = new AbortController();
    documentRequest.current = request;
    setSavingAttachment(item.id);
    void saveGroupDocument(viewer, id, item, request.signal)
      .catch(cause => {
        if (!request.signal.aborted)
          Alert.alert('Couldn’t save document', groupErrorMessage(cause));
      })
      .finally(() => {
        if (documentRequest.current === request) {
          documentRequest.current = null;
          setSavingAttachment(undefined);
        }
      });
  };
  const submit = async () => {
    if (
      write.current ||
      !group ||
      !(text.trim() || attachments.length || extras.payload) ||
      (pending && !pending.failed)
    )
      return;
    const controller = new AbortController();
    write.current = controller;
    const draft = pending ?? {
      id: createGroupChatId(),
      interval: group.joinedSequence,
      text: text.trim(),
      attachments,
      reply,
      payload: extras.payload,
    };
    setError('');
    setUploading(true);
    if (draft.attachments.length) setUploadProgress(0);
    let attemptedSend = false;
    try {
      const uploaded = await uploadChatFiles(viewer, draft.attachments, controller.signal, setUploadProgress, (localId, attachmentId) =>
        setAttachments(current => current.map(item => item.localId === localId ? { ...item, attachmentId } : item)),
      );
      if (controller.signal.aborted) return;
      setUploadProgress(undefined);
      const ready = {
        ...draft,
        failed: false,
        attachments: draft.attachments.map((file, index) => ({
          ...file,
          attachmentId: uploaded.attachmentIds[index],
        })),
      };
      setPending(ready);
      attemptedSend = true;
      list.current?.scrollToOffset({ offset: 0, animated: false });
      const result = await groupChatClient.send(id, viewer, {
        clientMessageId: draft.id,
        text: draft.text || undefined,
        ...uploaded,
        ...(draft.payload ? { payload: draft.payload } : {}),
        replyToId: draft.reply?.id,
      });
      void query.invalidateQueries({ queryKey: groupChatKeys.profile(viewer) });
      if (controller.signal.aborted) return;
      setPending(current =>
        current?.id === draft.id && result.joinedSequence === draft.interval
          ? { ...current, confirmed: result.message }
          : null,
      );
      setText('');
      setAttachments([]);
      setReply(null);
      setDraftPayload(null);
      if (draft.payload?.kind === 'live_location' && user?.id && result.joinedSequence === draft.interval) {
        void confirmChatLiveLocationSent(draft.payload, { viewerProfile: viewer, userId: user.id, chatName: title });
      }
      void chat.refresh();
    } catch (cause) {
      if (controller.signal.aborted) return;
      handleWriteError(cause);
      const uncertain =
        attemptedSend &&
        (!(cause instanceof ApiError) ||
          cause.status === 0 ||
          cause.status >= 500);
      setPending(current =>
        uncertain && current ? { ...current, failed: true } : null,
      );
      setError(
        uncertain
          ? 'Delivery is unconfirmed. Tap send to try again.'
          : groupErrorMessage(cause),
      );
      if (uncertain) void chat.refresh();
    } finally {
      if (write.current === controller) {
        write.current = null;
        setUploading(false);
        setUploadProgress(undefined);
      }
    }
  };

  const loadingState = (
        <GroupStatus
          title={unavailable ? 'This group is no longer available' : undefined}
          loading={!unavailable && chat.connected && !chat.error}
          message={
            !chat.connected
              ? 'Reconnect to verify access and load messages.'
              : chat.error
              ? groupErrorMessage(chat.error)
              : undefined
          }
          action={
            chat.error ? (
              <GroupButton
                title="Try again"
                onPress={() => void chat.refresh()}
              />
            ) : undefined
          }
        />
  );

  if (!storedGroup) return <GroupPage title="Group chat" onBack={onBack}>{loadingState}</GroupPage>;
  const viewerName = people.find(
    person => profileKey(person) === profileKey(viewer),
  )?.displayName;
  return (
    <GroupPage
      onBack={onBack}
      title={!group ? 'Group chat' : undefined}
      header={
        group ? <PressableScale
          accessibilityLabel={`Open group details for ${title}`}
          onPress={() =>
            navigation.navigate('GroupDetails', {
              conversationId: id,
              viewerProfile: viewer,
            })
          }
          style={styles.chatHeader}
        >
          <GroupAvatar
            name={group.name}
            members={display}
            photoSource={
              group.photo
                ? groupMediaSource(viewer, id, group.photo.id)
                : undefined
            }
            size={42}
          />
          <View style={styles.headerText}>
            <Text
              style={[
                theme.typography.section,
                { color: theme.colors.textPrimary },
              ]}
              numberOfLines={2}
            >
              {title}
            </Text>
            <Text
              style={[
                theme.typography.caption,
                { color: theme.colors.textSecondary },
              ]}
            >
              {people.length} {people.length === 1 ? 'member' : 'members'}
              {group.muted ? ' · Muted' : ''}
              {viewerName ? ` · As ${viewerName}` : ''}
            </Text>
          </View>
          <AppIcon
            name="chevron-right"
            size={20}
            color={theme.colors.textSecondary}
          />
        </PressableScale> : undefined
      }
    >
      {!group ? loadingState : null}
      <KeyboardAvoidingView
        style={group ? styles.flex : styles.hidden}
        accessibilityElementsHidden={!group}
        importantForAccessibility={group ? 'auto' : 'no-hide-descendants'}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <FlatList
          ref={list}
          data={rows}
          inverted
          keyboardShouldPersistTaps="handled"
          keyExtractor={row =>
            row.message
              ? row.message.clientMessageId &&
                profileKey(row.message.sender) === profileKey(viewer)
                ? `own:${row.message.clientMessageId}`
                : row.message.id
              : `own:${row.pending!.id}`
          }
          maintainVisibleContentPosition={keepVisible}
          viewabilityConfig={visibleMessageConfig}
          onViewableItemsChanged={onViewableItemsChanged}
          onScroll={event =>
            setNearLatest(event.nativeEvent.contentOffset.y < 48)
          }
          onEndReached={() => void chat.loadOlder()}
          onEndReachedThreshold={0.35}
          scrollEventThrottle={32}
          contentContainerStyle={styles.list}
          ListEmptyComponent={
            <Text
              style={[
                theme.typography.body,
                styles.empty,
                { color: theme.colors.textSecondary },
              ]}
            >
              No messages since you joined.
            </Text>
          }
          ListFooterComponent={
            chat.loadingMore ? (
              <ActivityIndicator color={theme.colors.primary} />
            ) : null
          }
          renderItem={({ item }) =>
            item.message ? (
              <GroupBubble
                message={item.message}
                own={profileKey(item.message.sender) === profileKey(viewer)}
                viewer={viewer}
                conversationId={id}
                reactionSummary={reactionsById[item.message.id] ?? item.message.reactions}
                onReact={() => {
                  Keyboard.dismiss();
                  clearReactionError();
                  setReactionMessageId(item.message!.id);
                }}
                savingAttachment={savingAttachment}
                onOpenDocument={openDocument}
                onReply={() => {
                  if (!pending) setReply(item.message!);
                }}
              />
            ) : (
              <View
                style={[
                  styles.bubble,
                  styles.own,
                  pendingBubble,
                ]}
              >
                {item.pending?.text ? (
                  <Text
                    style={[
                      theme.typography.body,
                      { color: theme.colors.textPrimary },
                    ]}
                  >
                    {item.pending.text}
                  </Text>
                ) : null}
                {item.pending?.attachments.map(file => (
                  <Text
                    key={file.localId}
                    style={[
                      theme.typography.caption,
                      { color: theme.colors.textSecondary },
                    ]}
                  >
                    {file.name}
                  </Text>
                ))}
                <Text
                  style={[
                    theme.typography.caption,
                    { color: theme.colors.textSecondary },
                  ]}
                >
                  {item.pending?.failed ? 'Delivery unconfirmed' : 'Sending…'}
                </Text>
              </View>
            )
          }
        />
        {newMessages ? (
          <View style={styles.newMessages}>
            <GroupButton
              title="New messages"
              variant="primary"
              onPress={() => {
                list.current?.scrollToOffset({ offset: 0, animated: true });
                setNearLatest(true);
              }}
            />
          </View>
        ) : null}
        {chat.error ? (
          <View style={styles.error}>
            <GroupError message={groupErrorMessage(chat.error)} />
            <GroupButton
              title="Retry sync"
              onPress={() => void chat.refresh()}
            />
          </View>
        ) : null}
        {error ? (
          <View style={styles.error}>
            <GroupError message={error} />
          </View>
        ) : null}
        {reactionError ? (
          <View style={styles.error}>
            <GroupError message={groupErrorMessage(reactionError)} />
          </View>
        ) : null}
        <GroupComposer
          text={text}
          onChangeText={setText}
          attachments={attachments}
          onAttach={addAttachment}
          onAttachmentsChange={setAttachments}
          onRemoveAttachment={fileId =>
            setAttachments(current =>
              current.filter(file => file.localId !== fileId),
            )
          }
          replyTo={reply}
          onClearReply={() => setReply(null)}
          busy={uploading || Boolean(pending && !pending.failed)}
          locked={Boolean(pending)}
          suspended={!group}
          focused={focused}
          attachmentActions={extras.actions}
          hasExtraContent={Boolean(extras.payload)}
          extraPreview={extras.preview}
          uploadProgress={uploadProgress}
          onCancelUpload={uploadProgress !== undefined ? () => write.current?.abort() : undefined}
          onSend={() => void submit()}
        />
      </KeyboardAvoidingView>
      {focused ? extras.picker : null}
      {focused && group && reactionMessage ? (
        <GroupMessageReactionPicker
          summary={reactionsById[reactionMessage.id] ?? reactionMessage.reactions}
          onClose={() => setReactionMessageId(undefined)}
          onSelect={type => {
            setReactionMessageId(undefined);
            toggleReaction(reactionMessage.id, type, reactionMessage.reactions);
          }}
          onCopy={hasMessageText(reactionMessage)
            ? () => {
                Clipboard.setString(reactionMessage.text);
                setReactionMessageId(undefined);
              }
            : undefined}
        />
      ) : null}
    </GroupPage>
  );
}

function GroupBubble({
  message,
  own,
  viewer,
  conversationId,
  onReply,
  onReact,
  reactionSummary,
  savingAttachment,
  onOpenDocument,
}: {
  message: GroupMessage;
  own: boolean;
  viewer: GroupViewer;
  conversationId: string;
  onReply: () => void;
  onReact: () => void;
  reactionSummary?: GroupMessageReactionSummary;
  savingAttachment?: string;
  onOpenDocument: (attachment: GroupAttachment) => void;
}) {
  const theme = useTheme();
  if (message.kind === 'system')
    return (
      <Text
        style={[
          theme.typography.caption,
          styles.system,
          { color: theme.colors.textSecondary },
        ]}
      >
        {message.text}
      </Text>
    );
  const time = new Date(message.createdAt).toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
  return (
    <View style={[styles.messageRow, own && styles.ownRow]}>
      {!own ? (
        <ProfileAvatar
          plain
          name={message.sender.displayName}
          uri={message.sender.avatarUrl}
          size={30}
          business={message.sender.type === 'business'}
        />
      ) : null}
      <Pressable
        testID={`group-message-${message.id}`}
        accessible={false}
        onLongPress={onReact}
        style={[
          styles.bubble,
          groupBubbleSurface(own, theme.mode === 'dark'),
        ]}
      >
        {!own ? (
          <Text
            style={[
              theme.typography.label,
              { color: theme.colors.textPrimary },
            ]}
          >
            {message.sender.displayName}
          </Text>
        ) : null}
        {message.replyTo ? (
          <View style={[styles.quoted, { borderColor: theme.colors.primary }]}>
            <Text
              style={[
                theme.typography.label,
                { color: theme.colors.textPrimary },
              ]}
            >
              {message.replyTo.sender.displayName}
            </Text>
            <Text
              numberOfLines={3}
              style={[
                theme.typography.caption,
                { color: theme.colors.textSecondary },
              ]}
            >
              {message.replyTo.text || 'Attachment'}
            </Text>
          </View>
        ) : null}
        {hasMessageText(message) ? (
          <Text
            style={[theme.typography.body, { color: theme.colors.textPrimary }]}
          >
            {message.text}
          </Text>
        ) : null}
        {message.attachments.length ? <ChatAttachmentView
          items={message.attachments.map(item => ({
            ...item, source: groupMediaSource(viewer, conversationId, item.id),
            thumbnail: item.hasThumbnail ? groupMediaSource(viewer, conversationId, item.id, true) : undefined,
          }))}
          savingAttachmentId={savingAttachment}
          onOpenDocument={item => {
            const attachment = message.attachments.find(file => file.id === item.id);
            if (attachment) onOpenDocument(attachment);
          }}
        /> : null}
        <ChatSharedPayload payload={message.payload} viewer={viewer} scope={{ type: 'group', conversationId }} messageId={message.id} />
        <GroupMessageReactionBadges summary={reactionSummary} onPress={onReact} />
        <View style={styles.bubbleFooter}>
          <Text
            style={[
              theme.typography.caption,
              { color: theme.colors.textSecondary },
            ]}
          >
            {time}
          </Text>
          <View style={styles.bubbleActions}>
            <PressableScale
              accessibilityLabel={`React to ${own ? 'your message' : `${message.sender.displayName}’s message`}`}
              onPress={onReact}
              style={styles.messageAction}
            >
              <Text style={[theme.typography.caption, { color: theme.colors.textPrimary }]}>React</Text>
            </PressableScale>
            <PressableScale
              accessibilityLabel={`Reply to ${own ? 'your message' : message.sender.displayName}`}
              onPress={onReply}
              style={styles.messageAction}
            >
              <Text style={[theme.typography.caption, { color: theme.colors.textPrimary }]}>Reply</Text>
            </PressableScale>
          </View>
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  hidden: { display: 'none' },
  chatHeader: {
    flex: 1,
    minWidth: 0,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  headerText: { flex: 1, minWidth: 0, gap: 2 },
  list: { padding: 12, gap: 10 },
  empty: { textAlign: 'center', padding: 20 },
  messageRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  ownRow: { justifyContent: 'flex-end' },
  bubble: {
    maxWidth: '85%',
    minWidth: 96,
    gap: 6,
    paddingHorizontal: 12,
    paddingTop: 9,
    paddingBottom: 4,
    borderRadius: glassTokens.radius.card,
    borderWidth: StyleSheet.hairlineWidth,
  },
  own: { alignSelf: 'flex-end' },
  system: {
    alignSelf: 'center',
    textAlign: 'center',
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  quoted: { borderLeftWidth: 2, paddingLeft: 8, gap: 2 },
  bubbleFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  messageAction: {
    minHeight: 48,
    minWidth: 48,
    justifyContent: 'center',
    alignItems: 'center',
  },
  bubbleActions: { flexDirection: 'row', gap: 8 },
  media: {
    width: 220,
    maxWidth: '100%',
    aspectRatio: 4 / 3,
    alignSelf: 'center',
    borderRadius: 10,
  },
  audio: { height: 55, width: 220, maxWidth: '100%' },
  newMessages: { alignSelf: 'center', paddingBottom: 8 },
  error: { paddingHorizontal: 16, paddingBottom: 8, gap: 4 },
});
