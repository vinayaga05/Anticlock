import React, { useRef, useState } from 'react';
import {
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { ChatAudio, ChatVideoPreview } from './ChatAttachmentView';
import { GroupButton } from './GroupChatUI';
import type { DraftAttachment } from './GroupComposer';

export type ChatDraftMedia = {
  files: DraftAttachment[];
  existing: boolean;
  captureKind?: 'photo' | 'video';
};

function kindOf(file: DraftAttachment) {
  if (file.mediaKind) return file.mediaKind;
  if (file.type.startsWith('image/')) return 'image' as const;
  if (file.type.startsWith('video/')) return 'video' as const;
  if (file.type.startsWith('audio/')) return 'audio' as const;
  return 'file' as const;
}

export function ChatDraftReview({
  review,
  onChange,
  onClose,
  onConfirm,
  onRetake,
}: {
  review: ChatDraftMedia | null;
  onChange: (review: ChatDraftMedia) => void;
  onClose: () => void;
  onConfirm: () => void;
  onRetake: (kind: 'photo' | 'video') => void;
}) {
  const theme = useTheme();
  const captureAfterClose = useRef<'photo' | 'video' | undefined>(undefined);
  const [activeId, setActiveId] = useState<string>();
  const file =
    review?.files.find(item => item.localId === activeId) ?? review?.files[0];
  const index = review && file ? review.files.indexOf(file) : -1;
  const kind = file ? kindOf(file) : 'file';
  const retake = () => {
    if (!review?.captureKind) return;
    if (Platform.OS === 'ios') captureAfterClose.current = review.captureKind;
    onClose();
    if (Platform.OS !== 'ios') onRetake(review.captureKind);
  };
  const move = (direction: -1 | 1) => {
    if (
      !review ||
      !file ||
      index + direction < 0 ||
      index + direction >= review.files.length
    )
      return;
    const files = review.files.slice();
    files.splice(index, 1);
    files.splice(index + direction, 0, file);
    setActiveId(file.localId);
    onChange({ ...review, files });
  };

  return (
    <Modal
      animationType="none"
      visible={Boolean(review)}
      onRequestClose={onClose}
      onDismiss={() => {
        if (captureAfterClose.current) onRetake(captureAfterClose.current);
        captureAfterClose.current = undefined;
      }}
    >
      {review && file ? (
        <SafeAreaProvider>
          <SafeAreaView
            accessibilityViewIsModal
            style={[styles.root, { backgroundColor: theme.colors.background }]}
          >
            <KeyboardAvoidingView
              behavior={Platform.OS === 'ios' ? 'padding' : undefined}
              style={styles.flex}
            >
              <ScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.body}
              >
                <Text
                  accessibilityRole="header"
                  style={[
                    theme.typography.section,
                    { color: theme.colors.textPrimary },
                  ]}
                >
                  {review.files.length === 1
                    ? 'Review attachment'
                    : 'Review album'}
                </Text>
                {review.files.length > 1 ? (
                  <ScrollView
                    horizontal
                    contentContainerStyle={styles.actions}
                    keyboardShouldPersistTaps="handled"
                  >
                    {review.files.map(item => {
                      const thumbnail =
                        item.thumbnailUri ??
                        (kindOf(item) === 'image' ? item.uri : undefined);
                      return (
                        <PressableScale
                          key={item.localId}
                          accessibilityLabel={`Preview ${item.name}`}
                          accessibilityState={{ selected: item === file }}
                          onPress={() => setActiveId(item.localId)}
                          style={[
                            styles.thumbnail,
                            {
                              borderRadius: theme.radius.md,
                              borderColor:
                                item === file
                                  ? theme.colors.primary
                                  : theme.colors.border,
                              backgroundColor: theme.colors.surfaceMuted,
                            },
                          ]}
                        >
                          {thumbnail ? (
                            <Image
                              source={{ uri: thumbnail }}
                              style={StyleSheet.absoluteFill}
                            />
                          ) : (
                            <AppIcon
                              name={
                                kindOf(item) === 'video' ? 'video' : 'clipboard'
                              }
                              size={22}
                              color={theme.colors.primary}
                            />
                          )}
                        </PressableScale>
                      );
                    })}
                  </ScrollView>
                ) : null}
                <Text
                  style={[
                    theme.typography.label,
                    { color: theme.colors.textPrimary },
                  ]}
                >
                  {file.name}
                </Text>
                {kind === 'image' ? (
                  <Image
                    source={{ uri: file.uri }}
                    accessibilityLabel={file.name}
                    style={styles.preview}
                    resizeMode="contain"
                  />
                ) : kind === 'video' ? (
                  <View style={styles.preview}>
                    <ChatVideoPreview
                      key={file.localId}
                      item={{
                        id: `draft:${file.localId}`,
                        name: file.name,
                        kind,
                        source: { uri: file.uri },
                        thumbnail: file.thumbnailUri
                          ? { uri: file.thumbnailUri }
                          : undefined,
                      }}
                    />
                  </View>
                ) : kind === 'audio' || kind === 'voice_note' ? (
                  <ChatAudio
                    key={file.localId}
                    item={{
                      id: `draft:${file.localId}`,
                      kind,
                      name: file.name,
                      source: { uri: file.uri },
                      durationMs: file.durationMs,
                    }}
                  />
                ) : null}
                {kind === 'image' || kind === 'video' ? (
                  <>
                    <Text
                      style={[
                        theme.typography.label,
                        { color: theme.colors.textPrimary },
                      ]}
                    >
                      Caption
                    </Text>
                    <TextInput
                      accessibilityLabel={`Caption for ${file.name}`}
                      placeholder="Write a caption"
                      placeholderTextColor={theme.colors.textSecondary}
                      value={file.caption ?? ''}
                      onChangeText={caption =>
                        onChange({
                          ...review,
                          files: review.files.map(item =>
                            item.localId === file.localId
                              ? { ...item, caption }
                              : item,
                          ),
                        })
                      }
                      multiline
                      maxLength={500}
                      style={[
                        theme.typography.body,
                        styles.caption,
                        {
                          color: theme.colors.textPrimary,
                          backgroundColor: theme.colors.surfaceMuted,
                          borderRadius: theme.radius.md,
                        },
                      ]}
                    />
                  </>
                ) : null}
                {review.files.length > 1 ? (
                  <View style={styles.actions}>
                    <GroupButton
                      title="Move earlier"
                      icon="chevron-left"
                      disabled={index === 0}
                      onPress={() => move(-1)}
                    />
                    <GroupButton
                      title="Move later"
                      icon="chevron-right"
                      disabled={index === review.files.length - 1}
                      onPress={() => move(1)}
                    />
                  </View>
                ) : null}
                <View style={styles.actions}>
                  <GroupButton title="Cancel" onPress={onClose} />
                  {review.captureKind ? (
                    <GroupButton
                      title="Retake"
                      icon="camera"
                      onPress={retake}
                    />
                  ) : null}
                  <GroupButton
                    title={review.existing ? 'Apply changes' : 'Add to message'}
                    variant="primary"
                    onPress={onConfirm}
                  />
                </View>
              </ScrollView>
            </KeyboardAvoidingView>
          </SafeAreaView>
        </SafeAreaProvider>
      ) : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  flex: { flex: 1 },
  body: { gap: 12, padding: 16 },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  preview: { height: 238, width: '100%', maxWidth: 640, alignSelf: 'center' },
  thumbnail: {
    width: 56,
    height: 56,
    borderWidth: 2,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  caption: {
    minHeight: 48,
    maxHeight: 110,
    paddingHorizontal: 12,
    paddingVertical: 10,
    textAlignVertical: 'top',
  },
});
