import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { chatSharePreview, type ChatSharePayload, type ChatShareScope, type GroupProfileRef } from '@anticlock/contracts';
import { IconButton } from '@/shared/components/IconButton';
import { useTheme } from '@/shared/hooks/useTheme';
import { ChatLocationCard, ChatLocationPicker } from './components/ChatLocation';
import { ChatRichCard } from './components/ChatRichCard';
import type { ChatComposerAction } from './components/GroupComposer';
import { useRichAttachments } from './useRichAttachments';

type SavedScope = Extract<ChatShareScope, { conversationId: string }>;

export function ChatSharedPayload({ payload, viewer, scope, messageId }: {
  payload?: ChatSharePayload | null;
  viewer: GroupProfileRef;
  scope?: SavedScope;
  messageId?: string;
}) {
  if (!payload) return null;
  if (payload.kind === 'location' || payload.kind === 'live_location') {
    return <ChatLocationCard payload={payload} viewerProfile={viewer} />;
  }
  return <ChatRichCard payload={payload} viewer={viewer} scope={scope} messageId={messageId} />;
}

export function useChatDraftExtras(viewer: GroupProfileRef, scope: ChatShareScope, chatName: string, seed?: ChatSharePayload, locked = false) {
  const theme = useTheme();
  const [payload, setPayload] = useState<ChatSharePayload | null>(seed ?? null);
  const [locationOpen, setLocationOpen] = useState(false);
  const rich = useRichAttachments({ viewer, onSelect: setPayload });
  const actions: ChatComposerAction[] = [
    { title: 'Location', icon: 'map-pin', onPress: () => setLocationOpen(true) },
    ...rich.actions,
  ];
  return {
    payload, setPayload, actions,
    picker: <>
      {rich.picker}
      <ChatLocationPicker visible={locationOpen} viewerProfile={viewer} scope={scope}
        chatName={chatName} onChoose={setPayload} onClose={() => setLocationOpen(false)} />
    </>,
    preview: payload ? <View style={[styles.preview, { backgroundColor: theme.colors.surfaceMuted, borderRadius: theme.radius.md }]}>
      <Text style={[theme.typography.body, styles.title, { color: theme.colors.textPrimary }]}>
        {chatSharePreview(payload)}
      </Text>
      {!locked ? <IconButton name="x" accessibilityLabel="Remove shared item" glass={false} onPress={() => setPayload(null)} /> : null}
    </View> : undefined,
  };
}

const styles = StyleSheet.create({
  preview: { flexDirection: 'row', alignItems: 'center', paddingLeft: 12 },
  title: { flex: 1 },
});
