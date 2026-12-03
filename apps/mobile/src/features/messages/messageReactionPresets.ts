import type { GroupMessageReactionType } from '@anticlock/contracts';

export const MESSAGE_REACTIONS = [
  { type: 'like', emoji: '👍', label: 'Thumbs up' },
  { type: 'love', emoji: '❤️', label: 'Heart' },
  { type: 'laugh', emoji: '😂', label: 'Laughing' },
  { type: 'wow', emoji: '😮', label: 'Surprised' },
  { type: 'sad', emoji: '😢', label: 'Sad' },
  { type: 'thanks', emoji: '🙏', label: 'Thank you' },
] as const satisfies ReadonlyArray<{
  type: GroupMessageReactionType;
  emoji: string;
  label: string;
}>;
