import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { ChatSharePayload, ChatShareScope, GroupProfileRef } from '@anticlock/contracts';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { IconButton } from '@/shared/components/IconButton';
import { useTheme } from '@/shared/hooks/useTheme';
import { ChatLocationCard, ChatLocationPicker } from './components/ChatLocation';
import { ChatRichCard } from './components/ChatRichCard';
import type { ChatComposerAction } from './components/GroupComposer';
import { chatCatalog, knockItemLabel } from './chatRichModel';
import { useRichAttachments } from './useRichAttachments';

type SavedScope = Extract<ChatShareScope, { conversationId: string }>;

export function ChatSharedPayload({ payload, viewer, scope, messageId, messageTextColor }: {
  payload?: ChatSharePayload | null;
  viewer: GroupProfileRef;
  scope?: SavedScope;
  messageId?: string;
  messageTextColor?: string;
}) {
  if (!payload) return null;
  if (payload.kind === 'location' || payload.kind === 'live_location') {
    return <ChatLocationCard payload={payload} viewerProfile={viewer} />;
  }
  return <ChatRichCard payload={payload} viewer={viewer} scope={scope} messageId={messageId} messageTextColor={messageTextColor} />;
}

type DraftSummary = { title: string; icon: IconName; detail?: string };
const knockItemIcon = {
  clip: 'square-play', flash: 'camera', live: 'video', product: 'shop', profile: 'profile',
} satisfies Record<keyof typeof knockItemLabel, IconName>;

function draftSummary(payload: ChatSharePayload): DraftSummary {
  switch (payload.kind) {
    case 'location': return { title: 'Location', icon: 'map-pin', detail: payload.label };
    case 'live_location': return { title: 'Live location', icon: 'activity' };
    case 'poll': return { title: 'Poll', icon: 'chart-columns', detail: payload.question };
    case 'contact': return { title: 'Contact', icon: 'profile', detail: payload.displayName };
    case 'gif':
    case 'sticker': return {
      title: payload.kind === 'gif' ? 'GIF' : 'Sticker',
      icon: 'sparkles',
      detail: chatCatalog.find(item => item.id === payload.id)?.title,
    };
    case 'knock': return { title: knockItemLabel[payload.item.kind], icon: knockItemIcon[payload.item.kind] };
  }
}

function DraftSharePreview({ payload, onRemove }: { payload: ChatSharePayload; onRemove?: () => void }) {
  const theme = useTheme();
  const { title, detail, icon } = draftSummary(payload);
  return (
    <View style={[styles.preview, { backgroundColor: theme.colors.backgroundElevated, borderColor: theme.colors.borderSoft }]}>
      <View accessible={false} style={[styles.icon, { backgroundColor: theme.colors.surfaceMuted }]}>
        <AppIcon name={icon} size={20} color={theme.colors.textPrimary} />
      </View>
      <View style={styles.title}>
        {detail ? <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>{title}</Text> : null}
        <Text numberOfLines={2} style={[theme.typography.bodyBold, { color: theme.colors.textPrimary }]}>{detail || title}</Text>
      </View>
      {onRemove ? <IconButton name="x" size={17} accessibilityLabel="Remove shared item" variant="plain" onPress={onRemove} /> : null}
    </View>
  );
}

export function useChatDraftExtras(viewer: GroupProfileRef, scope: ChatShareScope, chatName: string, seed?: ChatSharePayload, locked = false) {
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
    preview: payload ? <DraftSharePreview payload={payload} onRemove={locked ? undefined : () => setPayload(null)} /> : undefined,
  };
}

const styles = StyleSheet.create({
  preview: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 6, borderWidth: StyleSheet.hairlineWidth, borderRadius: 16 },
  icon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, gap: 2 },
});
