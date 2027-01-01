import React, { useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import type { ChatRichPayload } from '@anticlock/contracts';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import { palette } from '@/shared/theme/colors';
import { chatCatalog } from '../chatRichModel';
import { ChatDetailsSheet } from './ChatDetailsSheet';

export function ChatContactCard({
  contact,
}: {
  contact: Extract<ChatRichPayload, { kind: 'contact' }>;
}) {
  const theme = useTheme();
  const accent = theme.mode === 'dark' ? palette.sky : theme.colors.primary;
  const [open, setOpen] = useState(false);
  const fields = [
    { label: 'Phone', values: contact.phones },
    { label: 'Email', values: contact.emails },
  ].filter(field => field.values.length > 0);

  return (
    <>
      <PressableScale
        accessibilityLabel={`View contact for ${contact.displayName}`}
        onPress={() => setOpen(true)}
        style={[
          styles.contact,
          { backgroundColor: theme.colors.surface, borderColor: theme.colors.border },
        ]}
      >
        <View style={styles.contactHeader}>
          <ProfileAvatar name={contact.displayName} size={44} plain />
          <View style={styles.contactName}>
            <Text numberOfLines={2} style={[theme.typography.bodyBold, { color: theme.colors.textPrimary }]}>
              {contact.displayName}
            </Text>
            <Text style={[theme.typography.caption, { color: accent }]}>View contact</Text>
          </View>
          <AppIcon name="chevron-right" size={17} color={accent} />
        </View>
      </PressableScale>
      {open ? (
        <ChatDetailsSheet title="Contact details" onClose={() => setOpen(false)}>
          <View style={[styles.contactDetails, { backgroundColor: theme.colors.surfaceMuted }]}>
            <ProfileAvatar name={contact.displayName} size={64} plain />
            <Text accessibilityRole="header" style={[theme.typography.section, styles.contactTitle, { color: theme.colors.textPrimary }]}>
              {contact.displayName}
            </Text>
          </View>
          {fields.map(({ label, values }) => (
            <View key={label} style={[styles.contactFields, { borderColor: theme.colors.border }]}>
              <Text accessibilityRole="header" style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
                {label}
              </Text>
              {values.map((value, index) => (
                <Text key={`${value}:${index}`} selectable style={[theme.typography.body, { color: theme.colors.textPrimary }]}>
                  {value}
                </Text>
              ))}
            </View>
          ))}
        </ChatDetailsSheet>
      ) : null}
    </>
  );
}

const stickerEmoji: Partial<Record<CatalogItem['id'], string>> = {
  'sticker-hello': '👋',
  'sticker-nice': '👏',
  'sticker-thanks': '🙌',
  'sticker-count-me-in': '👍',
  'sticker-love': '💛',
  'sticker-celebrate': '🎉',
};

const gifPoster: Partial<Record<CatalogItem['id'], string>> = {
  'gif-wave': '👋',
  'gif-confetti': '🎉',
  'gif-heart': '💗',
  'gif-cheers': '🥂',
};

type CatalogItem = (typeof chatCatalog)[number];

export function ChatReactionCard({ id }: { id: CatalogItem['id'] }) {
  const theme = useTheme();
  const item = chatCatalog.find(candidate => candidate.id === id);
  if (!item) return null;
  if (item.source) return <PlayableGif item={item} />;
  const emoji = stickerEmoji[id];
  return (
    <View accessible accessibilityLabel={item.title} style={styles.sticker}>
      {emoji ? <Text style={styles.stickerEmoji}>{emoji}</Text> : null}
      <Text
        style={[
          theme.typography.bodyBold,
          styles.stickerLabel,
          {
            color: item.foreground,
            backgroundColor: item.background,
          },
        ]}
      >
        {item.title}
      </Text>
    </View>
  );
}

function PlayableGif({ item }: { item: CatalogItem }) {
  const theme = useTheme();
  const isFocused = useIsFocused();
  const [playing, setPlaying] = useState(false);
  const showImage = playing && isFocused;
  return (
    <PressableScale
      accessibilityLabel={`${showImage ? 'Pause' : 'Play'} ${item.title} GIF`}
      onPress={() => setPlaying(!showImage)}
      style={[styles.gif, { backgroundColor: item.background }]}
    >
      {showImage ? (
        <Image
          source={item.source}
          style={styles.gifMedia}
          resizeMode="cover"
          onError={() => setPlaying(false)}
          accessibilityIgnoresInvertColors
        />
      ) : (
        <View style={styles.gifPoster}>
          {gifPoster[item.id] ? <Text style={styles.posterEmoji}>{gifPoster[item.id]}</Text> : null}
          <View style={[styles.play, { backgroundColor: item.foreground }]}>
            <AppIcon
              name="play"
              size={20}
              fill={palette.white}
              color={palette.white}
            />
          </View>
        </View>
      )}
      <Text style={[theme.typography.caption, styles.gifLabel]}>GIF</Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  contact: {
    width: 260,
    maxWidth: '100%',
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 17,
    overflow: 'hidden',
  },
  contactHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    gap: 11,
  },
  contactName: { flex: 1, minWidth: 0, gap: 3 },
  contactDetails: { alignItems: 'center', borderRadius: 18, padding: 20, gap: 10 },
  contactTitle: { textAlign: 'center' },
  contactFields: { paddingVertical: 12, paddingHorizontal: 4, gap: 8, borderBottomWidth: StyleSheet.hairlineWidth },
  sticker: {
    alignSelf: 'flex-start',
    alignItems: 'center',
    padding: 6,
    gap: 4,
  },
  stickerEmoji: { fontSize: 46, textAlign: 'center' },
  stickerLabel: {
    overflow: 'hidden',
    borderRadius: 12,
    paddingVertical: 4,
    paddingHorizontal: 10,
  },
  gif: {
    width: 224,
    maxWidth: '100%',
    aspectRatio: 10 / 7,
    borderRadius: 16,
    padding: 10,
    alignSelf: 'flex-start',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  gifPoster: { alignItems: 'center', justifyContent: 'center' },
  posterEmoji: { fontSize: 68 },
  gifMedia: { position: 'absolute', width: '100%', height: '100%' },
  play: {
    position: 'absolute',
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  gifLabel: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 7,
    overflow: 'hidden',
    color: palette.white,
    backgroundColor: 'rgba(0,0,0,0.65)',
  },
});
