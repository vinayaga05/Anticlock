import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, View } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { useIsFocused } from '@react-navigation/native';
import { MessageComposer, MessageContent, MessageList, MessageProvider, WithComponents, useChannelContext, useMessageContext, useMessageInputContext, useOwnCapabilitiesContext, useStateStore, useTheme as useStreamTheme } from 'stream-chat-react-native';
import type { Channel, LocalMessage } from 'stream-chat';
import type { ChatAttachment, ChatRichPayload, ChatSharePayload, GroupProfileRef } from '@anticlock/contracts';
import { useTheme } from '@/shared/hooks/useTheme';
import { ApiError } from '@/shared/api/client';
import { useAuth } from '@/shared/context/AuthProvider';
import { ChatSharedPayload, useChatDraftExtras } from '../chatDraftExtras';
import { confirmChatLiveLocationSent } from '../chatLiveLocation';
import { chatSharingClient, directMediaSource, uploadChatFiles } from '../chatSharingClient';
import { createGroupChatId, groupErrorMessage } from '../groupChatClient';
import { saveChatDocument } from '../groupDocuments';
import { ChatAttachmentView, pauseChatPlayback } from './ChatAttachmentView';
import { GroupComposer, type DraftAttachment } from './GroupComposer';
import { GroupError } from './GroupChatUI';

type Frame = { id: string; viewer: GroupProfileRef; name: string };
type ShareDisplay = Frame & { openDocument: (shareId: string, item: ChatAttachment) => void; saving?: string };
const DirectShareContext = createContext<ShareDisplay | null>(null);

type ShareMessage = LocalMessage & { knock_share_id?: unknown; knock_share_preview?: unknown };

function getShareId(message: ShareMessage) {
  const shareId = message.knock_share_id;
  return typeof shareId === 'string' && shareId === message.id && !message.deleted_at && message.type === 'regular'
    ? shareId
    : null;
}

function getShareCaption(message: ShareMessage) {
  const { text, knock_share_preview: preview } = message;
  if (!text || typeof preview !== 'string' || !preview) return text;
  if (text === preview) return '';
  const suffix = `\n${preview}`;
  return text.endsWith(suffix) ? text.slice(0, -suffix.length) : text;
}

function DirectMessageContent(props: React.ComponentProps<typeof MessageContent>) {
  const value = useMessageContext();
  const frame = useContext(DirectShareContext);
  if (!frame || !getShareId(value.message)) return <MessageContent {...props} />;

  // The last line is the preview Stream uses for inboxes, notifications and older clients.
  const { message, messageContentOrder } = value;
  const text = getShareCaption(message);
  const contentOrder = text ? messageContentOrder : messageContentOrder.filter(part => part !== 'text');
  return (
    <MessageProvider value={{
      ...value,
      message: text === message.text ? message : { ...message, text, i18n: undefined },
      messageContentOrder: contentOrder,
      hasInteractiveAccessibilityContent: true,
    }}>
      <MessageContent {...props} hidePaddingTop={!contentOrder.length} hidePaddingBottom />
    </MessageProvider>
  );
}

function DirectShareMessage() {
  const { message } = useMessageContext();
  const context = useContext(DirectShareContext);
  const shareId = getShareId(message);
  if (!context || !shareId) return null;
  return <DirectShareBody frame={context} shareId={shareId} />;
}

function DirectShareBody({ frame, shareId }: { frame: ShareDisplay; shareId: string }) {
  const theme = useTheme();
  const { isMyMessage } = useMessageContext();
  const { theme: { semantics } } = useStreamTheme();
  const textColor = isMyMessage ? semantics.chatTextOutgoing : semantics.chatTextIncoming;
  const result = useQuery({
    queryKey: ['direct-chat-share', frame.id, frame.viewer.type, frame.viewer.id, shareId],
    queryFn: () => chatSharingClient.directShare(frame.id, shareId, frame.viewer),
    gcTime: 0,
    retry: (failureCount, cause) => failureCount < 1 && !(cause instanceof ApiError && cause.status >= 400 && cause.status < 500),
  });
  if (!result.data || result.isError) {
    return (
      <View style={styles.shareStatus}>
        {!result.isError ? <ActivityIndicator size="small" color={textColor} /> : null}
        <Text style={[theme.typography.caption, { color: textColor }]}>
          {result.isError ? 'Shared item unavailable' : 'Loading shared item…'}
        </Text>
      </View>
    );
  }
  const { attachments, payload } = result.data;
  return <View style={styles.shareBody}>
    {attachments.length ? <ChatAttachmentView
      items={attachments.map(item => ({
        ...item, source: directMediaSource(frame.viewer, frame.id, shareId, item.id),
        thumbnail: item.hasThumbnail ? directMediaSource(frame.viewer, frame.id, shareId, item.id, true) : undefined,
      }))}
      onOpenDocument={item => {
        const attachment = attachments.find(file => file.id === item.id);
        if (attachment) frame.openDocument(shareId, attachment);
      }}
      savingAttachmentId={frame.saving}
    /> : null}
    <ChatSharedPayload
      payload={payload}
      viewer={frame.viewer}
      scope={{ type: 'direct', conversationId: frame.id }}
      messageId={shareId}
      messageTextColor={isMyMessage && typeof textColor === 'string' && /^#[\da-f]{6}$/i.test(textColor) ? textColor : undefined}
    />
  </View>;
}

const overrides = { MessageContent: DirectMessageContent, MessageContentBottomView: DirectShareMessage };

export function DirectChatContent({ channel, frame, visible, sharePayload, shareCaption, targetMessageId, onTargetMessageHandled }: {
  channel: Channel;
  frame: Frame;
  visible: boolean;
  sharePayload?: ChatRichPayload;
  shareCaption?: string;
  targetMessageId?: string;
  onTargetMessageHandled?: () => void;
}) {
  const [saving, setSaving] = useState<string>();
  const document = useRef<AbortController | null>(null);
  useEffect(() => () => document.current?.abort(), []);
  useEffect(() => { if (!visible) pauseChatPlayback(); }, [visible]);
  const context = useMemo<ShareDisplay>(() => ({
    ...frame, saving,
    openDocument(shareId, item) {
      if (document.current) return;
      const request = new AbortController();
      document.current = request;
      setSaving(item.id);
      void saveChatDocument(directMediaSource(frame.viewer, frame.id, shareId, item.id), item, request.signal)
        .catch(cause => { if (!request.signal.aborted) Alert.alert('Couldn’t save document', groupErrorMessage(cause)); })
        .finally(() => { document.current = null; setSaving(undefined); });
    },
  }), [frame, saving]);
  return (
    <DirectShareContext.Provider value={context}>
      <WithComponents overrides={overrides}>
        {visible ? <MessageList /> : null}
        {visible && targetMessageId ? (
          <JumpToDirectMessage messageId={targetMessageId} onHandled={onTargetMessageHandled} />
        ) : null}
        <DirectChatComposer channel={channel} frame={frame} visible={visible} sharePayload={sharePayload} shareCaption={shareCaption} />
      </WithComponents>
    </DirectShareContext.Provider>
  );
}

function JumpToDirectMessage({ messageId, onHandled }: {
  messageId: string;
  onHandled?: () => void;
}) {
  const { loadChannelAroundMessage } = useChannelContext();
  useEffect(() => {
    void loadChannelAroundMessage({ messageId });
    onHandled?.();
  }, [loadChannelAroundMessage, messageId, onHandled]);
  return null;
}

type DirectDraft = {
  id: string;
  attachments: DraftAttachment[];
  text: string;
  payload: ChatSharePayload | null;
  replyToId?: string;
};

function DirectChatComposer({ channel, frame, visible, sharePayload, shareCaption }: {
  channel: Channel;
  frame: Frame;
  visible: boolean;
  sharePayload?: ChatRichPayload;
  shareCaption?: string;
}) {
  const { user } = useAuth();
  const focused = useIsFocused();
  const capabilities = useOwnCapabilitiesContext();
  const { sendMessage } = useMessageInputContext();
  const composer = channel.messageComposer;
  const { text } = useStateStore(composer.textComposer.state, state => ({ text: state.text }));
  const { quotedMessage, editedMessage } = useStateStore(composer.state, state => ({
    quotedMessage: state.quotedMessage, editedMessage: state.editedMessage,
  }));
  const [files, setFiles] = useState<DraftAttachment[]>([]);
  const [progress, setProgress] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  const unconfirmed = useRef<DirectDraft | null>(null);
  const extras = useChatDraftExtras(frame.viewer, { type: 'direct', conversationId: frame.id }, frame.name, sharePayload, busy || locked);
  useEffect(() => {
    if (shareCaption) composer.textComposer.setText(shareCaption);
    return () => request.current?.abort();
  }, [composer, shareCaption]);

  const submit = async () => {
    if (request.current || !(text.trim() || files.length || extras.payload)) return;
    const controller = new AbortController();
    request.current = controller;
    setError('');
    setBusy(true);
    let attemptedSend = false;
    try {
      if (!files.length && !extras.payload && !unconfirmed.current) {
        await sendMessage();
        return;
      }
      const draft = unconfirmed.current ?? {
        id: createGroupChatId(), attachments: files,
        text: text.trim(), payload: extras.payload, replyToId: quotedMessage?.id,
      };
      if (draft.attachments.length) setProgress(0);
      const uploaded = await uploadChatFiles(frame.viewer, draft.attachments, controller.signal, setProgress, (localId, attachmentId) =>
        setFiles(current => current.map(file => file.localId === localId ? { ...file, attachmentId } : file)),
      );
      if (controller.signal.aborted) return;
      setProgress(undefined);
      attemptedSend = true;
      unconfirmed.current = draft;
      await chatSharingClient.sendDirect(frame.id, frame.viewer, {
        clientMessageId: draft.id, text: draft.text || undefined, ...uploaded,
        payload: draft.payload ?? undefined, replyToId: draft.replyToId,
      });
      unconfirmed.current = null;
      if (draft.payload?.kind === 'live_location' && user?.id && !controller.signal.aborted) {
        void confirmChatLiveLocationSent(draft.payload, { viewerProfile: frame.viewer, userId: user.id, chatName: frame.name });
      }
      if (!controller.signal.aborted) {
        composer.clear();
        extras.setPayload(null);
        setFiles([]);
        setLocked(false);
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        const retryAsSent = attemptedSend && (!(cause instanceof ApiError) || cause.status === 0 || cause.status >= 500);
        if (!retryAsSent) unconfirmed.current = null;
        setLocked(retryAsSent);
        setError(retryAsSent ? 'Delivery is unconfirmed. Tap send to retry.' : groupErrorMessage(cause));
      }
    } finally {
      request.current = null;
      setBusy(false);
      setProgress(undefined);
    }
  };

  // Preserve the SDK's editing mode and restrictions on sending.
  if (editedMessage || !capabilities.sendMessage) return visible ? <MessageComposer /> : null;
  return <>
    <View style={!visible ? styles.hidden : undefined} accessibilityElementsHidden={!visible}>
    {error ? <View style={styles.error}><GroupError message={error} /></View> : null}
    <GroupComposer
      text={text}
      onChangeText={value => {
        composer.textComposer.setText(value);
        void channel.keystroke().catch(() => undefined);
      }}
      replyTo={quotedMessage ? { sender: { displayName: quotedMessage.user?.name ?? 'Message' }, text: quotedMessage.text ?? 'Attachment' } : null}
      onClearReply={() => composer.setQuotedMessage(null)}
      attachments={files}
      onAttachmentsChange={setFiles}
      onAttach={file => setFiles(current => [...current, { ...file, localId: createGroupChatId() }])}
      onRemoveAttachment={id => setFiles(current => current.filter(file => file.localId !== id))}
      attachmentActions={extras.actions}
      extraPreview={extras.preview}
      hasExtraContent={Boolean(extras.payload)}
      uploadProgress={progress}
      onCancelUpload={progress !== undefined ? () => request.current?.abort() : undefined}
      busy={busy}
      locked={locked}
      suspended={!visible}
      focused={focused}
      onSend={() => void submit()}
    />
    </View>
    {focused ? extras.picker : null}
  </>;
}

const styles = StyleSheet.create({
  hidden: { display: 'none' },
  error: { paddingHorizontal: 12, paddingBottom: 5 },
  shareBody: { gap: 6, padding: 4 },
  shareStatus: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, minHeight: 48 },
});
