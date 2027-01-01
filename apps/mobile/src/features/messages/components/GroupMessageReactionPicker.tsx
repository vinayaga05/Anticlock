import React, { useRef, useState } from 'react';
import { Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { GroupMessageReactionSummary, GroupMessageReactionType } from '@anticlock/contracts';
import { decodeMessageReactionEmoji, encodeMessageReactionEmoji } from '@anticlock/contracts/message-reaction';
import { AppIcon } from '@/shared/components/AppIcon';
import { GlassBackdrop } from '@/shared/components/GlassSurface';
import { IconButton } from '@/shared/components/IconButton';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { useGlassAccessibility } from '@/shared/theme/GlassAccessibility';
import { glassTokens } from '@/shared/theme/glassTokens';
import { getEmojiByType } from '../emojiCatalog';
import { MESSAGE_REACTIONS } from '../messageReactionPresets';
import { MessageEmojiSheet, rememberMessageEmoji } from './MessageEmojiSheet';

const presetForType = (type: string) => MESSAGE_REACTIONS.find(preset => preset.type === type);

type Props = {
  summary?: GroupMessageReactionSummary;
  onSelect: (type: GroupMessageReactionType) => void;
  onClose: () => void;
  onCopy?: () => void;
  onInfo?: () => void;
  onReply?: () => void;
};

export function GroupMessageReactionPicker({
  summary,
  onSelect,
  onClose,
  onCopy,
  onInfo,
  onReply,
}: Props) {
  const theme = useTheme();
  const { reduceMotion } = useGlassAccessibility();
  const [picker, setPicker] = useState<'quick' | 'dismissing' | 'catalog' | 'info'>('quick');
  const handled = useRef(false);
  const selectedReaction = summary?.viewerReaction;
  const selectedEmoji = selectedReaction
    ? presetForType(selectedReaction)?.emoji ?? decodeMessageReactionEmoji(selectedReaction)
    : undefined;
  const selectReaction = (type: GroupMessageReactionType, quickEmoji?: string) => {
    if (handled.current) return;
    handled.current = true;
    if (quickEmoji && selectedReaction !== type) rememberMessageEmoji(quickEmoji);
    onSelect(type);
  };

  if (picker === 'catalog') {
    return (
      <MessageEmojiSheet
        visible
        onClose={onClose}
        selectedEmoji={selectedEmoji}
        onSelect={emoji => {
          const preset = MESSAGE_REACTIONS.find(reaction => reaction.emoji === emoji);
          selectReaction(preset?.type ?? encodeMessageReactionEmoji(emoji));
        }}
      />
    );
  }

  return (
    <Modal
      visible={picker === 'quick'}
      transparent
      animationType={reduceMotion ? 'none' : 'fade'}
      onRequestClose={onClose}
      onDismiss={() => {
        if (picker === 'dismissing') setPicker('catalog');
        if (picker === 'info') onInfo?.();
      }}
    >
      <View
        style={[styles.backdrop, { backgroundColor: theme.colors.overlay }]}
      >
        <Pressable
          accessible={false}
          importantForAccessibility="no"
          style={StyleSheet.absoluteFill}
          onPress={onClose}
        />
        <SafeAreaView
          edges={['bottom', 'left', 'right']}
          accessibilityViewIsModal
          style={styles.sheet}
        >
          <GlassBackdrop variant="sheet" radius={glassTokens.radius.sheet} squareBottom />
          <View style={styles.header}>
            <Text
              accessibilityRole="header"
              style={[
                theme.typography.section,
                styles.title,
                { color: theme.colors.textPrimary },
              ]}
            >
              Message actions
            </Text>
            <IconButton
              name="x"
              variant="plain"
              accessibilityLabel="Close reactions"
              onPress={onClose}
            />
          </View>
          <View style={styles.choices}>
            {MESSAGE_REACTIONS.map(({ type, emoji, label }) => {
              const selected = selectedReaction === type;
              return (
                <PressableScale
                  key={type}
                  accessibilityLabel={
                    selected
                      ? `Remove ${label} reaction`
                      : `React with ${label}`
                  }
                  accessibilityState={{ selected }}
                  onPress={() => selectReaction(type, emoji)}
                  style={[
                    styles.choice,
                    {
                      backgroundColor: selected
                        ? theme.colors.primarySoft
                        : theme.colors.surfaceMuted,
                      borderColor: selected
                        ? theme.colors.primary
                        : theme.colors.surfaceMuted,
                    },
                  ]}
                >
                  <Text
                    accessible={false}
                    allowFontScaling={false}
                    style={styles.emoji}
                  >
                    {emoji}
                  </Text>
                </PressableScale>
              );
            })}
            <PressableScale
              accessibilityLabel="More reactions"
              onPress={() => setPicker(Platform.OS === 'ios' ? 'dismissing' : 'catalog')}
              style={[styles.choice, { backgroundColor: theme.colors.primarySoft }]}
            >
              <AppIcon name="plus" size={22} color={theme.colors.primary} />
            </PressableScale>
          </View>
          {onReply ? (
            <PressableScale accessibilityRole="button" onPress={onReply} style={styles.action}>
              <AppIcon name="undo" size={18} color={theme.colors.primary} />
              <Text style={[theme.typography.bodyBold, { color: theme.colors.primary }]}>Reply</Text>
            </PressableScale>
          ) : null}
          {onInfo ? (
            <PressableScale
              accessibilityRole="button"
              onPress={() => {
                if (Platform.OS === 'ios') setPicker('info');
                else onInfo();
              }}
              style={styles.action}
            >
              <AppIcon name="info" size={18} color={theme.colors.primary} />
              <Text style={[theme.typography.bodyBold, { color: theme.colors.primary }]}>Message info</Text>
            </PressableScale>
          ) : null}
          {onCopy ? (
            <PressableScale onPress={onCopy} style={styles.action}>
              <Text
                style={[
                  theme.typography.bodyBold,
                  { color: theme.colors.primary },
                ]}
              >
                Copy message
              </Text>
            </PressableScale>
          ) : null}
        </SafeAreaView>
      </View>
    </Modal>
  );
}

export function GroupMessageReactionBadges({
  summary,
  onPress,
}: {
  summary?: GroupMessageReactionSummary;
  onPress: () => void;
}) {
  const theme = useTheme();
  const reactions = Object.entries(summary?.counts ?? {}).flatMap(([type, count]) => {
    const preset = presetForType(type);
    const emoji = preset?.emoji ?? decodeMessageReactionEmoji(type);
    return emoji && typeof count === 'number' && count > 0
      ? [{ type, emoji, count, label: preset?.label ?? getEmojiByType(type)?.name ?? emoji }]
      : [];
  });
  if (!reactions.length) return null;
  const label = reactions
    .map(reaction => `${reaction.label}, ${reaction.count}`)
    .join('. ');
  return (
    <PressableScale
      accessibilityLabel={`Reactions. ${label}`}
      onPress={onPress}
      style={styles.badges}
    >
      {reactions.map(({ type, emoji, count }) => (
        <View
          key={type}
          style={[
            styles.badge,
            {
              backgroundColor: theme.colors.backgroundElevated,
              borderColor:
                summary?.viewerReaction === type
                  ? theme.colors.primary
                  : theme.colors.borderSoft,
            },
          ]}
        >
          <Text style={styles.badgeEmoji} allowFontScaling={false}>
            {emoji}
          </Text>
          {count > 1 ? (
            <Text
              style={[
                theme.typography.caption,
                { color: theme.colors.textPrimary },
              ]}
            >
              {count}
            </Text>
          ) : null}
        </View>
      ))}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end' },
  sheet: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12, gap: 8 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1 },
  choices: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 4,
  },
  choice: {
    flex: 1,
    maxWidth: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emoji: { fontSize: 26 },
  action: { minHeight: 48, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center' },
  badges: {
    minHeight: 48,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 4,
  },
  badge: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 6,
    paddingVertical: 2,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  badgeEmoji: { fontSize: 13 },
});
