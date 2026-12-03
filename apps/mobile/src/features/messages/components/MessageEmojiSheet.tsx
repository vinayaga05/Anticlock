import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { IconButton } from '@/shared/components/IconButton';
import { useTheme } from '@/shared/hooks/useTheme';
import { storage } from '@/shared/services/storage';
import {
  EMOJI_CATEGORIES,
  getEmoji,
  getEmojiCategory,
  searchEmoji,
  type EmojiCategoryId,
  type EmojiEntry,
} from '../emojiCatalog';
import { MESSAGE_REACTIONS } from '../messageReactionPresets';

type Props = {
  visible: boolean;
  onClose: () => void;
  onDismiss?: () => void;
  onSelect: (emoji: string) => void;
  selectedEmoji?: string | null;
};

type EmojiChoice = Pick<EmojiEntry, 'emoji' | 'name' | 'variants'>;
type Category = EmojiCategoryId | 'recent';
type GridRow =
  | { key: string; label: string }
  | { key: string; emojis: readonly EmojiChoice[] };

type Usage = { emoji: string; count: number; usedAt: number };
const RECENT_KEY = 'knock:message-emoji-recent:v1';
const MAX_STORED = 48;
const MAX_VISIBLE_RECENT = 18;
const QUICK_CHOICES = MESSAGE_REACTIONS.map(({ emoji, label }) => ({
  emoji,
  name: label,
  variants: getEmoji(emoji)?.variants,
}));
const CATEGORY_TABS = [
  { id: 'recent', label: 'Frequently used' } as const,
  ...EMOJI_CATEGORIES,
];

const CATEGORY_ICONS: Record<Category, IconName> = {
  recent: 'clock',
  people: 'user',
  animals: 'leaf',
  food: 'coffee',
  activity: 'trophy',
  travel: 'map-pin',
  objects: 'lightbulb',
  symbols: 'heart',
  flags: 'flag',
};

function readUsage(): Usage[] {
  try {
    const stored: unknown = JSON.parse(storage.getString(RECENT_KEY) ?? '[]');
    if (!Array.isArray(stored)) return [];
    return stored.filter(
      (entry): entry is Usage =>
        Boolean(entry) &&
        typeof entry.emoji === 'string' &&
        Number.isSafeInteger(entry.count) &&
        entry.count > 0 &&
        Number.isFinite(entry.usedAt),
    );
  } catch {
    return [];
  }
}

export function rememberMessageEmoji(emoji: string) {
  if (!getEmoji(emoji) && !QUICK_CHOICES.some(item => item.emoji === emoji)) {
    return;
  }
  const usage = readUsage();
  const count = usage.find(entry => entry.emoji === emoji)?.count ?? 0;
  const next = [
    { emoji, count: count + 1, usedAt: Date.now() },
    ...usage.filter(entry => entry.emoji !== emoji),
  ].slice(0, MAX_STORED);
  try {
    storage.set(RECENT_KEY, JSON.stringify(next));
  } catch {
    // A preference storage failure should never prevent sending a reaction.
  }
}

function frequentEmoji(): EmojiChoice[] {
  return readUsage()
    .sort(
      (left, right) => right.count - left.count || right.usedAt - left.usedAt,
    )
    .slice(0, MAX_VISIBLE_RECENT)
    .flatMap(({ emoji }) => {
      const item =
        getEmoji(emoji) ?? QUICK_CHOICES.find(choice => choice.emoji === emoji);
      return item ? [item] : [];
    });
}

function emojiRows(
  sections: { key: string; label?: string; emojis: readonly EmojiChoice[] }[],
  columns: number,
) {
  const rows: GridRow[] = [];
  for (const section of sections) {
    if (!section.emojis.length) continue;
    if (section.label)
      rows.push({ key: `${section.key}:label`, label: section.label });
    for (let index = 0; index < section.emojis.length; index += columns) {
      rows.push({
        key: `${section.key}:${index}`,
        emojis: section.emojis.slice(index, index + columns),
      });
    }
  }
  return rows;
}

export function MessageEmojiSheet({
  visible,
  onClose,
  onDismiss,
  onSelect,
  selectedEmoji,
}: Props) {
  const theme = useTheme();
  const reduceMotion = useReducedMotion();
  const { width, height, fontScale } = useWindowDimensions();
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<Category>('people');
  const [variant, setVariant] = useState<EmojiChoice | null>(null);
  const [recent, setRecent] = useState<EmojiChoice[]>([]);
  const list = useRef<FlatList<GridRow>>(null);
  const selectedThisOpen = useRef(false);
  const columns = Math.max(
    3,
    Math.min(10, Math.floor((Math.min(width, 600) - 24) / 48)),
  );
  const term = query.trim();
  const selectedGlyph =
    selectedEmoji && (getEmoji(selectedEmoji)?.emoji ?? selectedEmoji);

  useEffect(() => {
    if (visible) {
      setRecent(frequentEmoji());
    } else {
      setQuery('');
      setCategory('people');
      setVariant(null);
      selectedThisOpen.current = false;
    }
  }, [visible]);

  useEffect(() => {
    if (term) list.current?.scrollToOffset({ offset: 0, animated: false });
  }, [term]);

  const rows = useMemo(() => {
    if (variant) {
      return emojiRows(
        [
          {
            key: 'variants',
            label: 'Skin tone options',
            emojis: [variant, ...(variant.variants ?? [])],
          },
        ],
        columns,
      );
    }
    if (term) {
      return emojiRows([{ key: 'search', emojis: searchEmoji(term) }], columns);
    }
    const sections: Parameters<typeof emojiRows>[0] = [];
    if (category === 'people' || category === 'recent') {
      sections.push(
        { key: 'quick', label: 'Quick reactions', emojis: QUICK_CHOICES },
        { key: 'recent', label: 'Frequently used', emojis: recent },
      );
    }
    if (category !== 'recent') {
      sections.push({
        key: category,
        label: EMOJI_CATEGORIES.find(item => item.id === category)?.label,
        emojis: getEmojiCategory(category),
      });
    }
    return emojiRows(sections, columns);
  }, [category, columns, recent, term, variant]);

  const choose = (emoji: string) => {
    if (!visible || selectedThisOpen.current) return;
    selectedThisOpen.current = true;
    Keyboard.dismiss();
    if (selectedGlyph !== emoji) rememberMessageEmoji(emoji);
    onSelect(emoji);
  };

  const close = () => {
    if (variant) {
      setVariant(null);
      return;
    }
    Keyboard.dismiss();
    onClose();
  };

  const showVariants = (item: EmojiChoice) => {
    Keyboard.dismiss();
    setVariant(item);
  };

  return (
    <Modal
      visible={visible}
      transparent
      statusBarTranslucent
      navigationBarTranslucent
      animationType={reduceMotion ? 'none' : 'slide'}
      onRequestClose={close}
      onDismiss={onDismiss}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={[styles.overlay, { backgroundColor: theme.colors.overlay }]}
      >
        <Pressable
          style={StyleSheet.absoluteFill}
          accessible={false}
          importantForAccessibility="no"
          onPress={close}
        />
        <SafeAreaView
          accessibilityViewIsModal
          onAccessibilityEscape={close}
          edges={['left', 'right', 'bottom']}
          style={[
            styles.sheet,
            {
              height: Math.min(height * (fontScale > 1.3 ? 0.8 : 0.71), 650),
              backgroundColor: theme.colors.backgroundElevated,
              borderTopColor: theme.colors.borderSoft,
            },
          ]}
        >
          <View
            style={[
              styles.grabber,
              { backgroundColor: theme.colors.borderStrong },
            ]}
          />
          <View style={styles.heading}>
            <Text
              accessibilityRole="header"
              style={[
                theme.typography.section,
                styles.title,
                { color: theme.colors.textPrimary },
              ]}
            >
              {variant ? variant.name : 'Message reactions'}
            </Text>
            <IconButton
              name={variant ? 'back' : 'x'}
              variant="plain"
              accessibilityLabel={
                variant ? 'Back to emoji' : 'Close emoji picker'
              }
              onPress={close}
            />
          </View>

          {!variant ? (
            <View
              style={[
                styles.search,
                { backgroundColor: theme.colors.surfaceMuted },
              ]}
            >
              <AppIcon
                name="search"
                size={20}
                color={theme.colors.textSecondary}
              />
              <TextInput
                accessibilityLabel="Search emoji"
                placeholder="Search emoji"
                placeholderTextColor={theme.colors.textSecondary}
                value={query}
                onChangeText={setQuery}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="search"
                style={[
                  theme.typography.body,
                  styles.input,
                  { color: theme.colors.textPrimary },
                ]}
              />
              {query ? (
                <IconButton
                  name="x"
                  variant="plain"
                  accessibilityLabel="Clear emoji search"
                  onPress={() => setQuery('')}
                />
              ) : null}
            </View>
          ) : null}

          <FlatList
            ref={list}
            key={variant ? 'variants' : term ? 'search' : category}
            style={styles.list}
            contentContainerStyle={styles.grid}
            data={rows}
            keyExtractor={row => row.key}
            initialNumToRender={9}
            maxToRenderPerBatch={8}
            windowSize={5}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            ListEmptyComponent={
              <Text
                style={[
                  theme.typography.body,
                  styles.empty,
                  { color: theme.colors.textSecondary },
                ]}
              >
                No matching emoji
              </Text>
            }
            ListFooterComponent={
              category === 'recent' && !recent.length && !term && !variant ? (
                <Text
                  style={[
                    theme.typography.body,
                    styles.empty,
                    { color: theme.colors.textSecondary },
                  ]}
                >
                  Your frequently used emoji will appear here.
                </Text>
              ) : null
            }
            renderItem={({ item: row }) => {
              if ('label' in row) {
                return (
                  <Text
                    accessibilityRole="header"
                    style={[
                      theme.typography.bodySmall,
                      styles.sectionTitle,
                      { color: theme.colors.textSecondary },
                    ]}
                  >
                    {row.label}
                  </Text>
                );
              }
              return (
                <View style={styles.row}>
                  {row.emojis.map(item => {
                    const selected = selectedGlyph === item.emoji;
                    const hasVariants =
                      !variant && Boolean(item.variants?.length);
                    return (
                      <Pressable
                        key={item.emoji}
                        accessibilityRole="button"
                        accessibilityLabel={
                          selected ? `Remove ${item.name} reaction` : item.name
                        }
                        accessibilityState={{ selected }}
                        accessibilityHint={
                          hasVariants
                            ? 'Skin tone options available'
                            : undefined
                        }
                        accessibilityActions={
                          hasVariants
                            ? [{ name: 'showTones', label: 'Choose skin tone' }]
                            : undefined
                        }
                        onAccessibilityAction={
                          hasVariants
                            ? event => {
                                if (
                                  event.nativeEvent.actionName === 'showTones'
                                )
                                  showVariants(item);
                              }
                            : undefined
                        }
                        onPress={() => choose(item.emoji)}
                        onLongPress={
                          hasVariants ? () => showVariants(item) : undefined
                        }
                        style={({ pressed }) => [
                          styles.cell,
                          { width: `${100 / columns}%` },
                          (pressed || selected) && {
                            backgroundColor: theme.colors.primarySoft,
                          },
                        ]}
                      >
                        <Text
                          maxFontSizeMultiplier={1.1}
                          style={[
                            styles.emoji,
                            { color: theme.colors.textPrimary },
                          ]}
                        >
                          {item.emoji}
                        </Text>
                        {hasVariants ? (
                          <View
                            style={[
                              styles.variantDot,
                              { backgroundColor: theme.colors.textSecondary },
                            ]}
                          />
                        ) : null}
                      </Pressable>
                    );
                  })}
                </View>
              );
            }}
          />

          {!variant ? (
            <View
              style={[
                styles.categoryBar,
                { borderColor: theme.colors.borderSoft },
              ]}
            >
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                accessibilityRole="tablist"
                contentContainerStyle={styles.categoryRow}
              >
                {CATEGORY_TABS.map(tab => {
                  const active = !term && tab.id === category;
                  return (
                    <Pressable
                      key={tab.id}
                      accessibilityRole="tab"
                      accessibilityLabel={tab.label}
                      accessibilityState={{ selected: active }}
                      onPress={() => {
                        Keyboard.dismiss();
                        setQuery('');
                        setCategory(tab.id);
                      }}
                      style={[
                        styles.category,
                        active && { backgroundColor: theme.colors.primarySoft },
                      ]}
                    >
                      <AppIcon
                        name={CATEGORY_ICONS[tab.id]}
                        size={21}
                        color={
                          active
                            ? theme.colors.primary
                            : theme.colors.textSecondary
                        }
                      />
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          ) : null}
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end' },
  sheet: {
    flexShrink: 1,
    width: '100%',
    maxWidth: 600,
    alignSelf: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    overflow: 'hidden',
  },
  grabber: {
    alignSelf: 'center',
    marginTop: 9,
    width: 32,
    height: 4,
    borderRadius: 4,
  },
  heading: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 4,
  },
  title: { flex: 1, textTransform: 'capitalize' },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 16,
    marginHorizontal: 12,
    paddingHorizontal: 12,
  },
  input: { paddingVertical: 6, flex: 1, minHeight: 48 },
  list: { flex: 1, marginTop: 6 },
  grid: { paddingHorizontal: 12, paddingBottom: 8 },
  empty: { textAlign: 'center', padding: 22 },
  sectionTitle: {
    minHeight: 28,
    paddingHorizontal: 5,
    paddingTop: 6,
    fontWeight: '700',
  },
  row: { flexDirection: 'row' },
  cell: {
    minHeight: 48,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  emoji: { fontSize: 29, lineHeight: 40, includeFontPadding: false },
  variantDot: {
    width: 3,
    height: 3,
    borderRadius: 2,
    position: 'absolute',
    right: 5,
    bottom: 5,
  },
  categoryBar: { borderTopWidth: StyleSheet.hairlineWidth },
  categoryRow: { paddingHorizontal: 12, paddingVertical: 5, gap: 3 },
  category: {
    width: 48,
    height: 48,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
