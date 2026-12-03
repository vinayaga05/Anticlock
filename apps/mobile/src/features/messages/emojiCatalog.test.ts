import {
  ALL_MESSAGE_EMOJI,
  EMOJI_CATEGORIES,
  getEmoji,
  getEmojiByType,
  getEmojiCategory,
  searchEmoji,
} from './emojiCatalog';

describe('Knock message emoji catalog', () => {
  it('makes each fully qualified Emoji 18.0 sequence available in exactly one category', () => {
    const selectable = EMOJI_CATEGORIES.flatMap(({ id }) =>
      getEmojiCategory(id).flatMap(entry => [entry, ...(entry.variants ?? [])]),
    );
    expect(selectable).toEqual(ALL_MESSAGE_EMOJI);
    expect(selectable).toHaveLength(3963);
    expect(new Set(selectable.map(entry => entry.type)).size).toBe(
      selectable.length,
    );
  });

  it('groups skin tones under their base, including mixed tones and variation selectors', () => {
    expect(getEmoji('🤝')?.variants).toContain(getEmoji('🫱🏻‍🫲🏼'));
    expect(getEmoji('✌')?.variants).toContain(getEmoji('✌🏽'));
    expect(getEmojiByType('U+2764-U+FE0F')).toBe(getEmoji('❤'));
    expect(getEmojiByType('U+D83D')).toBeUndefined();
  });

  it('finds names, local spellings, and CLDR synonyms', () => {
    expect(searchEmoji('flag india')[0]?.emoji).toBe('🇮🇳');
    expect(searchEmoji('reunion')[0]?.emoji).toBe('🇷🇪');
    expect(searchEmoji('LOL')).toContain(getEmoji('😂'));
    expect(searchEmoji('knocknotarealemoji')).toEqual([]);
  });

  it('returns exact emoji and tone names while keeping base emoji first for broad searches', () => {
    expect(searchEmoji('❤️')).toEqual([getEmoji('❤️')]);
    expect(searchEmoji('thumbs up')[0]?.emoji).toBe('👍');
    expect(searchEmoji('thumbs up medium skin tone')[0]?.emoji).toBe('👍🏽');
  });
});
