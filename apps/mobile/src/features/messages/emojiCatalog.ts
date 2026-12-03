import { encodeMessageReactionEmoji } from '@anticlock/contracts/message-reaction';

import catalogData from './emojiCatalogData.json';

export type EmojiCategoryId =
  | 'people'
  | 'animals'
  | 'food'
  | 'activity'
  | 'travel'
  | 'objects'
  | 'symbols'
  | 'flags';

export type EmojiEntry = {
  emoji: string;
  name: string;
  type: string;
  category: EmojiCategoryId;
  variants?: readonly EmojiEntry[];
};

export const EMOJI_CATEGORIES = [
  { id: 'people', label: 'Smileys & people', emoji: '😀' },
  { id: 'animals', label: 'Animals & nature', emoji: '🐻' },
  { id: 'food', label: 'Food & drink', emoji: '☕️' },
  { id: 'activity', label: 'Activities', emoji: '⚽' },
  { id: 'travel', label: 'Travel & places', emoji: '🚗' },
  { id: 'objects', label: 'Objects', emoji: '💡' },
  { id: 'symbols', label: 'Symbols', emoji: '#️⃣' },
  { id: 'flags', label: 'Flags', emoji: '🏁' },
] as const satisfies readonly {
  id: EmojiCategoryId;
  label: string;
  emoji: string;
}[];

type VariantRow = [emoji: string, name: string, keywords: string];
type CatalogRow = [...VariantRow, variants?: VariantRow[]];
type SearchEntry = {
  entry: EmojiEntry;
  name: string;
  keywords: string;
  isVariant: boolean;
};

const data = catalogData as unknown as Record<EmojiCategoryId, CatalogRow[]>;
const entriesByCategory = new Map<EmojiCategoryId, EmojiEntry[]>();
const entriesByEmoji = new Map<string, EmojiEntry>();
const entriesByType = new Map<string, EmojiEntry>();
const searchEntries: SearchEntry[] = [];

function normalizeGlyph(emoji: string): string {
  return emoji.replace(/\uFE0F/g, '');
}

function normalizeSearch(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function registerEntry(
  entry: EmojiEntry,
  keywords: string,
  isVariant = false,
): void {
  entriesByEmoji.set(normalizeGlyph(entry.emoji), entry);
  entriesByType.set(entry.type, entry);
  searchEntries.push({
    entry,
    name: normalizeSearch(entry.name),
    keywords: normalizeSearch(keywords),
    isVariant,
  });
}

for (const { id } of EMOJI_CATEGORIES) {
  const categoryEntries = data[id].map(
    ([emoji, name, keywords, variantRows]) => {
      const variants = variantRows?.map(
        ([glyph, variantName]): EmojiEntry => ({
          emoji: glyph,
          name: variantName,
          type: encodeMessageReactionEmoji(glyph),
          category: id,
        }),
      );
      const entry: EmojiEntry = {
        emoji,
        name,
        type: encodeMessageReactionEmoji(emoji),
        category: id,
        variants,
      };
      registerEntry(entry, keywords);
      variants?.forEach((variant, index) => {
        const variantKeywords = variantRows?.[index]?.[2] ?? '';
        registerEntry(variant, `${keywords}|${variantKeywords}`, true);
      });
      return entry;
    },
  );
  entriesByCategory.set(id, categoryEntries);
}

export const ALL_MESSAGE_EMOJI: readonly EmojiEntry[] = [
  ...entriesByType.values(),
];

export function getEmojiCategory(id: EmojiCategoryId): readonly EmojiEntry[] {
  return entriesByCategory.get(id) ?? [];
}

export function getEmoji(emoji: string): EmojiEntry | undefined {
  return entriesByEmoji.get(normalizeGlyph(emoji));
}

export function getEmojiByType(type: string): EmojiEntry | undefined {
  return entriesByType.get(type);
}

export function searchEmoji(query: string): EmojiEntry[] {
  const exactGlyph = getEmoji(query.trim());
  if (exactGlyph) {
    return [exactGlyph];
  }
  const normalizedQuery = normalizeSearch(query);
  if (!normalizedQuery) {
    return [];
  }

  const words = normalizedQuery.split(' ');
  const results: { entry: EmojiEntry; rank: number }[] = [];
  for (const { entry, name, keywords, isVariant } of searchEntries) {
    let rank: number;
    if (name === normalizedQuery) {
      rank = 0;
    } else if (name.startsWith(normalizedQuery)) {
      rank = 1;
    } else if (words.every(word => name.includes(word))) {
      rank = 2;
    } else if (
      words.every(word => name.includes(word) || keywords.includes(word))
    ) {
      rank = 3;
    } else {
      continue;
    }
    // Keep tones after their bases for broad searches, while promoting an exact tone name.
    results.push({ entry, rank: rank + (isVariant && rank !== 0 ? 4 : 0) });
  }
  return results.sort((a, b) => a.rank - b.rank).map(({ entry }) => entry);
}
