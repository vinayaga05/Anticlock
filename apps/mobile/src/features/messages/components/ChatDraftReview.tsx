import React, { useRef, useState } from 'react';
import {
  Image,
  Keyboard,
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
import { IconButton } from '@/shared/components/IconButton';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { palette } from '@/shared/theme/colors';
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
  const accent = theme.mode === 'dark' ? palette.sky : theme.colors.primary;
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
            onAccessibilityEscape={onClose}
            style={[styles.root, { backgroundColor: theme.colors.background }]}
          >
            <View style={[styles.header, { borderColor: theme.colors.border }]}>
              <IconButton
                name="x"
                accessibilityLabel="Cancel"
                variant="plain"
                onPress={onClose}
              />
              <View style={styles.title}>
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
                  <Text
                    style={[
                      theme.typography.caption,
                      { color: theme.colors.textSecondary },
                    ]}
                  >
                    {index + 1} of {review.files.length}
                  </Text>
                ) : null}
              </View>
              {review.captureKind ? (
                <GroupButton title="Retake" icon="camera" onPress={retake} />
              ) : null}
            </View>
            <KeyboardAvoidingView
              behavior={Platform.OS === 'ios' ? 'padding' : undefined}
              style={styles.flex}
            >
              <ScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={styles.body}
              >
                {review.files.length > 1 ? (
                  <ScrollView
                    horizontal
                    contentContainerStyle={styles.thumbnails}
                    showsHorizontalScrollIndicator={false}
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
                                item === file ? accent : theme.colors.border,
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
                              color={accent}
                            />
                          )}
                        </PressableScale>
                      );
                    })}
                  </ScrollView>
                ) : null}
                <Text
                  numberOfLines={2}
                  style={[
                    theme.typography.bodyBold,
                    { color: theme.colors.textPrimary },
                  ]}
                >
                  {file.name}
                </Text>
                {kind === 'image' ? (
                  <Image
                    source={{ uri: file.uri }}
                    accessibilityLabel={file.name}
                    accessibilityIgnoresInvertColors
                    style={[
                      styles.preview,
                      { backgroundColor: theme.colors.surfaceMuted },
                    ]}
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
                ) : (
                  <View
                    style={[
                      styles.document,
                      { backgroundColor: theme.colors.surfaceMuted },
                    ]}
                  >
                    <AppIcon name="file-text" size={42} color={accent} />
                  </View>
                )}
                {review.files.length > 1 ? (
                  <View style={styles.actions}>
                    <View style={styles.flex}>
                      <GroupButton
                        title="Move earlier"
                        icon="chevron-left"
                        disabled={index === 0}
                        onPress={() => move(-1)}
                      />
                    </View>
                    <View style={styles.flex}>
                      <GroupButton
                        title="Move later"
                        icon="chevron-right"
                        disabled={index === review.files.length - 1}
                        onPress={() => move(1)}
                      />
                    </View>
                  </View>
                ) : null}
              </ScrollView>
              <View
                style={[styles.footer, { borderColor: theme.colors.border }]}
              >
                {kind === 'image' || kind === 'video' ? (
                  <View style={styles.captionArea}>
                    <Text
                      style={[
                        theme.typography.caption,
                        { color: theme.colors.textSecondary },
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
                  </View>
                ) : null}
                <GroupButton
                  title={review.existing ? 'Apply changes' : 'Add to message'}
                  icon="check"
                  variant="primary"
                  onPress={() => {
                    Keyboard.dismiss();
                    onConfirm();
                  }}
                />
              </View>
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
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  title: { flex: 1, minWidth: 0 },
  body: {
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
    gap: 12,
    padding: 16,
  },
  footer: {
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    gap: 8,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  thumbnails: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  preview: {
    width: '100%',
    aspectRatio: 4 / 3,
    maxHeight: 420,
    borderRadius: 16,
    overflow: 'hidden',
  },
  document: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 16,
    minHeight: 124,
  },
  thumbnail: {
    width: 60,
    height: 60,
    borderWidth: 2,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  captionArea: { gap: 4 },
  caption: {
    minHeight: 48,
    maxHeight: 110,
    paddingHorizontal: 12,
    paddingVertical: 10,
    textAlignVertical: 'top',
  },
});
