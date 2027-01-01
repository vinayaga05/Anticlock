import React, { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Image,
  Keyboard,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { GlassBackdrop } from '@/shared/components/GlassSurface';
import { IconButton } from '@/shared/components/IconButton';
import { useTheme } from '@/shared/hooks/useTheme';
import { palette } from '@/shared/theme/colors';
import { glassTokens } from '@/shared/theme/glassTokens';
import {
  captureChatMedia,
  pickChatAlbum,
  pickChatFile,
} from '../chatMediaPicker';
import { createGroupChatId, type GroupUpload } from '../groupChatClient';
import { ChatDraftReview, type ChatDraftMedia } from './ChatDraftReview';
import { GroupActions, GroupButton } from './GroupChatUI';
import { discardVoiceNote, VoiceNoteControls } from './VoiceNoteControls';

export type DraftAttachment = GroupUpload & {
  localId: string;
  attachmentId?: string;
  recordingId?: string;
};

export type ChatComposerAction = {
  title: string;
  icon: IconName;
  onPress: () => void;
};

type Props = {
  text: string;
  onChangeText: (text: string) => void;
  attachments: DraftAttachment[];
  onAttach: (file: GroupUpload) => void;
  onAttachmentsChange?: (files: DraftAttachment[]) => void;
  onRemoveAttachment: (id: string) => void;
  replyTo?: { sender: { displayName: string }; text: string } | null;
  onClearReply?: () => void;
  onSend: () => void;
  busy?: boolean;
  locked?: boolean;
  suspended?: boolean;
  focused?: boolean;
  firstMessage?: boolean;
  attachmentLimit?: number;
  attachmentActions?: ChatComposerAction[];
  hasExtraContent?: boolean;
  extraPreview?: React.ReactNode;
  uploadProgress?: number;
  onCancelUpload?: () => void;
};

/** The direct thread, group thread and group draft share their compose controls. */
export function GroupComposer({
  text,
  onChangeText,
  attachments,
  onAttach,
  onAttachmentsChange,
  onRemoveAttachment,
  replyTo,
  onClearReply,
  onSend,
  busy,
  locked,
  suspended,
  focused = true,
  firstMessage,
  attachmentLimit = 10,
  attachmentActions = [],
  hasExtraContent,
  extraPreview,
  uploadProgress,
  onCancelUpload,
}: Props) {
  const theme = useTheme();
  const [menu, setMenu] = useState<'sources' | 'camera' | null>(null);
  const [review, setReview] = useState<ChatDraftMedia | null>(null);
  const [picking, setPicking] = useState(false);
  const [voice, setVoice] = useState(false);
  const pickingRef = useRef(false);
  const mounted = useRef(true);
  const previousVoiceFiles = useRef<string[]>([]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (suspended) setMenu(null);
  }, [suspended]);
  useEffect(() => {
    if (!focused) setVoice(false);
  }, [focused]);

  useEffect(() => {
    // The same draft can stay alive while its group creator returns to People.
    // Only discard recordings if the user removes them or the send clears them.
    const active = attachments.flatMap(file =>
      file.recordingId ? [file.recordingId] : [],
    );
    const remaining = new Set(active);
    previousVoiceFiles.current
      .filter(id => !remaining.has(id))
      .forEach(discardVoiceNote);
    previousVoiceFiles.current = active;
  }, [attachments]);

  const editingDisabled = Boolean(
    busy || locked || picking || voice || suspended,
  );
  const available = Math.max(0, attachmentLimit - attachments.length);
  const hasMessage = Boolean(
    text.trim() || attachments.length || hasExtraContent,
  );
  const sendDisabled = Boolean(busy || picking || suspended || !hasMessage);
  const placeholder = firstMessage ? 'Write the first message' : 'Message';
  const composerAccent =
    theme.mode === 'dark' ? palette.sky : theme.colors.primary;
  const progress =
    typeof uploadProgress === 'number' && Number.isFinite(uploadProgress)
      ? Math.round(100 * Math.max(0, Math.min(1, uploadProgress)))
      : undefined;

  const addFiles = (files: DraftAttachment[]) => {
    const selected = files.slice(0, available);
    if (onAttachmentsChange) onAttachmentsChange([...attachments, ...selected]);
    else selected.forEach(onAttach);
  };

  const openPicker = async (
    pick: () => Promise<GroupUpload[]>,
    captureKind?: 'photo' | 'video',
  ) => {
    if (pickingRef.current || !available) return;
    pickingRef.current = true;
    setPicking(true);
    try {
      const files = await pick();
      if (mounted.current && files.length) {
        setReview({
          files: files.map(file => ({ ...file, localId: createGroupChatId() })),
          existing: false,
          captureKind,
        });
      }
    } catch (error) {
      if (mounted.current)
        Alert.alert(
          'Couldn’t attach file',
          error instanceof Error ? error.message : 'Choose another file.',
        );
    } finally {
      pickingRef.current = false;
      if (mounted.current) setPicking(false);
    }
  };

  const capture = (kind: 'photo' | 'video') =>
    void openPicker(async () => {
      const file = await captureChatMedia(kind);
      return file ? [file] : [];
    }, kind);

  const file = (kind: 'audio' | 'file') =>
    void openPicker(async () => {
      const selected = await pickChatFile(kind);
      return selected ? [selected] : [];
    });

  const record = () => {
    Keyboard.dismiss();
    setVoice(true);
  };

  const reviewExisting = () =>
    setReview({ files: attachments, existing: true });

  return (
    <View style={styles.wrapper}>
      <GlassBackdrop variant="floating" radius={glassTokens.radius.control} />
      {replyTo ? (
        <View style={styles.previewRow}>
          <View style={styles.flex}>
            <Text
              style={[
                theme.typography.label,
                { color: theme.colors.textPrimary },
              ]}
            >
              Replying to {replyTo.sender.displayName}
            </Text>
            <Text
              numberOfLines={2}
              style={[
                theme.typography.caption,
                { color: theme.colors.textSecondary },
              ]}
            >
              {replyTo.text || 'Attachment'}
            </Text>
          </View>
          <IconButton
            name="x"
            accessibilityLabel="Cancel reply"
            disabled={editingDisabled}
            onPress={onClearReply}
            color={theme.colors.textSecondary}
            variant="plain"
          />
        </View>
      ) : null}
      {extraPreview}
      {attachments.length > 0 ? (
        <View style={styles.attachmentArea}>
          <ScrollView
            horizontal
            style={styles.attachmentScroll}
            contentContainerStyle={styles.attachmentList}
            keyboardShouldPersistTaps="handled"
          >
            {attachments.map(item => {
              const thumbnail =
                item.thumbnailUri ??
                (item.type.startsWith('image/') ? item.uri : undefined);
              const icon = item.type.startsWith('audio/')
                ? 'music'
                : item.type.startsWith('video/')
                ? 'video'
                : 'file-text';
              return (
                <View
                  key={item.localId}
                  style={[
                    styles.attachment,
                    {
                      backgroundColor: theme.colors.surfaceMuted,
                      borderRadius: theme.radius.md,
                    },
                  ]}
                >
                  {thumbnail ? (
                    <Image
                      source={{ uri: thumbnail }}
                      style={styles.thumbnail}
                      accessibilityIgnoresInvertColors
                    />
                  ) : (
                    <View
                      style={[
                        styles.thumbnail,
                        styles.attachmentIcon,
                        { backgroundColor: theme.colors.primarySoft },
                      ]}
                    >
                      <AppIcon name={icon} size={17} color={composerAccent} />
                    </View>
                  )}
                  <Text
                    numberOfLines={2}
                    style={[
                      theme.typography.caption,
                      styles.attachmentName,
                      { color: theme.colors.textPrimary },
                    ]}
                  >
                    {item.name}
                  </Text>
                  <IconButton
                    name="x"
                    accessibilityLabel={`Remove ${item.name}`}
                    onPress={() => onRemoveAttachment(item.localId)}
                    disabled={editingDisabled}
                    color={theme.colors.textSecondary}
                    variant="plain"
                  />
                </View>
              );
            })}
          </ScrollView>
          {onAttachmentsChange ? (
            <GroupButton
              title={
                attachments.length > 1
                  ? 'Review attachments'
                  : 'Review attachment'
              }
              disabled={editingDisabled}
              onPress={reviewExisting}
            />
          ) : null}
        </View>
      ) : null}
      {busy && (progress !== undefined || onCancelUpload) ? (
        <View style={styles.previewRow}>
          <View style={styles.flex}>
            <Text
              accessibilityLiveRegion="polite"
              style={[
                theme.typography.caption,
                { color: theme.colors.textSecondary },
              ]}
            >
              {progress === undefined ? 'Uploading…' : `Uploading ${progress}%`}
            </Text>
            {progress === undefined ? null : (
              <View
                accessibilityRole="progressbar"
                accessibilityLabel="Upload progress"
                accessibilityValue={{ min: 0, max: 100, now: progress }}
                style={[
                  styles.progress,
                  { backgroundColor: theme.colors.borderSoft },
                ]}
              >
                <View
                  style={{
                    height: '100%',
                    width: `${progress}%`,
                    backgroundColor: theme.colors.primary,
                  }}
                />
              </View>
            )}
          </View>
          {onCancelUpload ? (
            <GroupButton title="Cancel upload" onPress={onCancelUpload} />
          ) : null}
        </View>
      ) : null}
      {voice && focused ? (
        <VoiceNoteControls
          onCancel={() => setVoice(false)}
          onAttach={recording => {
            addFiles([{ ...recording, localId: createGroupChatId() }]);
            setVoice(false);
          }}
        />
      ) : (
        <View style={styles.inputRow}>
          <IconButton
            name="plus"
            accessibilityLabel="Add attachment"
            disabled={
              editingDisabled || (!available && !attachmentActions.length)
            }
            onPress={() => {
              Keyboard.dismiss();
              setMenu('sources');
            }}
            style={[
              styles.composerButton,
              { backgroundColor: theme.colors.primarySoft },
            ]}
            color={composerAccent}
            variant="plain"
          />
          <TextInput
            accessibilityLabel={placeholder}
            placeholder={placeholder}
            placeholderTextColor={theme.colors.textSecondary}
            value={text}
            onChangeText={onChangeText}
            editable={!editingDisabled}
            multiline
            maxLength={5000}
            style={[
              theme.typography.body,
              styles.input,
              {
                backgroundColor: theme.colors.surfaceMuted,
                color: theme.colors.textPrimary,
                borderRadius: glassTokens.radius.control,
              },
            ]}
          />
          <IconButton
            name="mic"
            accessibilityLabel="Record voice note"
            disabled={editingDisabled || !available}
            onPress={record}
            style={styles.composerButton}
            variant="plain"
            color={composerAccent}
          />
          {hasMessage || busy || locked ? (
            <IconButton
              name="send"
              accessibilityLabel={
                firstMessage ? 'Send first message' : 'Send message'
              }
              disabled={sendDisabled}
              loading={busy}
              onPress={onSend}
              style={{
                ...styles.composerButton,
                backgroundColor: theme.colors.primary,
              }}
              color={palette.white}
            />
          ) : null}
        </View>
      )}
      <GroupActions
        title={menu === 'camera' ? 'Camera' : 'Share'}
        visible={!suspended && menu !== null}
        onClose={() => setMenu(null)}
        share
        actions={
          menu === 'camera'
            ? [
                {
                  title: 'Take photo',
                  icon: 'camera',
                  onPress: () => capture('photo'),
                },
                {
                  title: 'Record video',
                  icon: 'video',
                  onPress: () => capture('video'),
                },
              ]
            : [
                {
                  title: 'Camera',
                  icon: 'camera',
                  disabled: !available,
                  onPress: () => setMenu('camera'),
                },
                {
                  title: 'Photos & videos',
                  icon: 'images',
                  disabled: !available,
                  onPress: () =>
                    void openPicker(() => pickChatAlbum(available)),
                },
                {
                  title: 'Voice note',
                  icon: 'mic',
                  disabled: !available,
                  onPress: record,
                },
                {
                  title: 'Audio file',
                  icon: 'music',
                  disabled: !available,
                  onPress: () => file('audio'),
                },
                {
                  title: 'Document',
                  icon: 'file-text',
                  disabled: !available,
                  onPress: () => file('file'),
                },
                ...attachmentActions,
              ]
        }
      />
      <ChatDraftReview
        review={suspended ? null : review}
        onChange={setReview}
        onClose={() => setReview(null)}
        onRetake={capture}
        onConfirm={() => {
          if (!review) return;
          if (review.existing) onAttachmentsChange?.(review.files);
          else addFiles(review.files);
          setReview(null);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    marginHorizontal: 8,
    marginBottom: 4,
    paddingHorizontal: 6,
    paddingVertical: 6,
    gap: 8,
  },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  input: {
    minHeight: 48,
    maxHeight: 150,
    flex: 1,
    paddingHorizontal: 14,
    paddingVertical: 12,
    textAlignVertical: 'center',
  },
  composerButton: { width: 48, height: 48 },
  previewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 8,
    gap: 8,
  },
  flex: { flex: 1, minWidth: 0, gap: 4 },
  attachmentArea: { gap: 8, alignItems: 'flex-start' },
  attachmentScroll: { alignSelf: 'stretch', flexGrow: 0 },
  attachmentList: { flexDirection: 'row', gap: 8 },
  attachment: {
    minHeight: 48,
    maxWidth: 250,
    paddingLeft: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  thumbnail: { width: 32, height: 32, borderRadius: 5 },
  attachmentIcon: { alignItems: 'center', justifyContent: 'center' },
  attachmentName: { flexShrink: 1 },
  progress: { height: 4, borderRadius: 2, overflow: 'hidden' },
});
