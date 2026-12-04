import React, { useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import {
  reactionData,
  scheduleActionOnClose,
  useMessageContext,
  useOwnCapabilitiesContext,
  type MessageReactionPickerProps,
  type ReactionData,
} from 'stream-chat-react-native';
import { decodeMessageReactionEmoji, encodeMessageReactionEmoji } from '@anticlock/contracts/message-reaction';
import { AppIcon } from '@/shared/components/AppIcon';
import { GlassBackdrop } from '@/shared/components/GlassSurface';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { glassTokens } from '@/shared/theme/glassTokens';
import { ALL_MESSAGE_EMOJI, getEmoji, getEmojiByType } from '../emojiCatalog';
import { MESSAGE_REACTIONS } from '../messageReactionPresets';
import { MessageEmojiSheet, rememberMessageEmoji } from './MessageEmojiSheet';

const quickReactionTypes = new Set<string>(MESSAGE_REACTIONS.map(reaction => reaction.type));

function emojiIcon(emoji: string) {
  return function ReactionEmoji({ size = 16 }: { size?: number }) {
    return <Text style={{ fontSize: size, lineHeight: size + 4 }} numberOfLines={1}>{emoji}</Text>;
  };
}

// Keep definitions for emoji already stored on Stream, including its old Laugh ID.
export const directMessageReactions: ReactionData[] = [
  ...MESSAGE_REACTIONS.map(({ type, emoji }) => ({
    type,
    isMain: true,
    Icon: emojiIcon(emoji),
  })),
  ...reactionData.filter(reaction => !quickReactionTypes.has(reaction.type))
    .map(reaction => reaction.isMain ? { ...reaction, isMain: false } : reaction),
];

const registeredReactionTypes = new Set(directMessageReactions.map(reaction => reaction.type));
for (const { type, emoji } of ALL_MESSAGE_EMOJI) {
  if (registeredReactionTypes.has(type)) continue;
  directMessageReactions.push({ type, isMain: false, Icon: emojiIcon(emoji) });
  registeredReactionTypes.add(type);
}

function emojiForStoredReaction(type: string): string | undefined {
  const preset = MESSAGE_REACTIONS.find(reaction => reaction.type === (type === 'haha' ? 'laugh' : type));
  if (preset) return preset.emoji;
  const entry = getEmojiByType(type);
  if (entry) return entry.emoji;
  const emoji = decodeMessageReactionEmoji(type);
  return emoji ? getEmoji(emoji)?.emoji ?? emoji : undefined;
}

export function DirectMessageReactionPicker({ dismissOverlay, handleReaction }: MessageReactionPickerProps) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const { sendReaction } = useOwnCapabilitiesContext();
  const { message } = useMessageContext();
  const chosen = useRef(false);
  const pendingReaction = useRef<string | undefined>(undefined);
  const [expanded, setExpanded] = useState(false);
  if (!sendReaction || !handleReaction || message.type !== 'regular' || message.deleted_at ||
    message.status === 'sending' || message.status === 'failed') return null;

  const choose = (type: string) => {
    if (chosen.current) return;
    chosen.current = true;
    dismissOverlay();
    // Stream uses the current message to remove an existing emoji, or sends a
    // replacement with its enforce-unique option. Wait for its menu to close.
    scheduleActionOnClose(() => handleReaction(type));
  };
  const ownTypeFor = (emoji: string) =>
    message.own_reactions?.find(reaction => emojiForStoredReaction(reaction.type) === emoji)?.type;
  const ownType = message.own_reactions?.[0]?.type;
  const selectedEmoji = ownType ? emojiForStoredReaction(ownType) : undefined;

  const chooseFromSheet = (emoji: string) => {
    if (chosen.current || pendingReaction.current) return;
    const quick = MESSAGE_REACTIONS.find(reaction => reaction.emoji === emoji);
    const type = ownTypeFor(emoji) ?? quick?.type ?? encodeMessageReactionEmoji(emoji);
    if (Platform.OS === 'ios') {
      pendingReaction.current = type;
    }
    setExpanded(false);
    if (Platform.OS !== 'ios') choose(type);
  };

  return (
    <View
      accessibilityRole="menu"
      accessibilityLabel="React to message"
      style={[styles.menu, { maxWidth: Math.max(48, width - 24) }]}
    >
      <GlassBackdrop variant="floating" radius={glassTokens.radius.control} />
      {MESSAGE_REACTIONS.map(({ type, emoji, label }) => {
        const selected = ownTypeFor(emoji);
        return (
          <PressableScale
            key={type}
            accessibilityRole="button"
            accessibilityLabel={selected ? `Remove ${label} reaction` : `React with ${label}`}
            accessibilityState={{ selected: Boolean(selected) }}
            onPress={() => {
              if (!selected && !chosen.current) rememberMessageEmoji(emoji);
              choose(selected ?? type);
            }}
            style={[styles.choice, selected && { backgroundColor: theme.colors.primarySoft }]}
          >
            <Text maxFontSizeMultiplier={1.2} style={styles.emoji}>{emoji}</Text>
          </PressableScale>
        );
      })}
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel="Open full emoji picker"
        onPress={() => setExpanded(true)}
        style={[styles.choice, styles.more, { backgroundColor: theme.colors.primarySoft }]}
      >
        <AppIcon name="plus" color={theme.colors.primary} size={22} />
      </PressableScale>
      <MessageEmojiSheet
        visible={expanded}
        onClose={() => setExpanded(false)}
        selectedEmoji={selectedEmoji}
        onSelect={chooseFromSheet}
        onDismiss={() => {
          const type = pendingReaction.current;
          pendingReaction.current = undefined;
          if (type) choose(type);
        }}
      />
    </View>
  );
}

export const directReactionComponents = { MessageReactionPicker: DirectMessageReactionPicker };

const styles = StyleSheet.create({
  menu: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    padding: 4,
    marginVertical: 8,
  },
  choice: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 24,
  },
  emoji: { fontSize: 24, lineHeight: 28 },
  more: { marginLeft: 4 },
});
