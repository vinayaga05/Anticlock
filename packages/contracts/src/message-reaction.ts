const reactionIdPattern = /^U\+[A-F0-9]{4,6}(?:-U\+[A-F0-9]{4,6}){0,15}$/;
const emojiSequencePattern = /^(?:\p{Regional_Indicator}{2}|[#*0-9]\uFE0F?\u20E3|\u{1F3F4}[\u{E0020}-\u{E007E}]+\u{E007F}|\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*)$/u;

export function encodeMessageReactionEmoji(emoji: string): `U+${string}` {
  const scalars = Array.from(emoji, character =>
    character.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0'),
  );
  return `U+${scalars.join('-U+')}`;
}

export function decodeMessageReactionEmoji(type: string): string | undefined {
  if (!reactionIdPattern.test(type)) return undefined;

  const codePoints = type.split('-').map(scalar => Number.parseInt(scalar.slice(2), 16));
  if (codePoints.some(point => point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff))) {
    return undefined;
  }

  const emoji = String.fromCodePoint(...codePoints);
  if (encodeMessageReactionEmoji(emoji) !== type || !emojiSequencePattern.test(emoji)) {
    return undefined;
  }

  return emoji;
}
