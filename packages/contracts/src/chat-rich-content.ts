import { z } from 'zod';
import { chatProfileRefSchema } from './chat-location.js';

const uuid = z.string().uuid();
const compactText = (maximum: number) => z.string().trim().min(1).max(maximum);

export const chatKnockItemSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('clip'), id: uuid }),
  z.object({ kind: z.literal('flash'), id: uuid }),
  z.object({ kind: z.literal('live'), id: uuid }),
  z.object({ kind: z.literal('product'), id: uuid }),
  z.object({ kind: z.literal('profile'), id: uuid, profileType: z.enum(['personal', 'business']) }),
]);

export const CHAT_POLL_MAX_OPTIONS = 10;
export const CHAT_POLL_OPTION_MAX_LENGTH = 80;
export const chatPollOptionSchema = compactText(CHAT_POLL_OPTION_MAX_LENGTH);
const chatPollOptionsSchema = z.array(chatPollOptionSchema).min(2).max(CHAT_POLL_MAX_OPTIONS);

export const chatPollSchema = z.object({
  kind: z.literal('poll'),
  question: compactText(200),
  options: chatPollOptionsSchema,
  multiple: z.boolean(),
});

const catalogItem = z.enum([
  'gif-wave', 'gif-confetti', 'gif-heart', 'gif-cheers',
  'sticker-hello', 'sticker-nice', 'sticker-thanks', 'sticker-count-me-in',
  'sticker-love', 'sticker-celebrate',
]);

export const chatRichPayloadSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('contact'),
    displayName: compactText(160),
    phones: z.array(compactText(50).regex(/^[+\d().\s#xX*-]+$/)).max(10),
    emails: z.array(z.string().trim().max(254).email()).max(10),
  }),
  chatPollSchema,
  z.object({ kind: z.literal('gif'), id: catalogItem.extract(['gif-wave', 'gif-confetti', 'gif-heart', 'gif-cheers']) }),
  z.object({ kind: z.literal('sticker'), id: catalogItem.extract(['sticker-hello', 'sticker-nice', 'sticker-thanks', 'sticker-count-me-in', 'sticker-love', 'sticker-celebrate']) }),
  z.object({ kind: z.literal('knock'), item: chatKnockItemSchema }),
]).superRefine((payload, ctx) => {
  if (payload.kind === 'contact' && payload.phones.length + payload.emails.length === 0) {
    ctx.addIssue({ code: 'custom', message: 'Choose a phone number or email to share.' });
  }
  if (payload.kind === 'poll' && new Set(payload.options.map(option => option.toLowerCase())).size !== payload.options.length) {
    ctx.addIssue({ code: 'custom', message: 'Enter a different answer for each option.', path: ['options'] });
  }
});

export const chatPollChoicesSchema = z.array(z.number().int().min(0).max(CHAT_POLL_MAX_OPTIONS - 1)).max(CHAT_POLL_MAX_OPTIONS)
  .refine(choices => new Set(choices).size === choices.length, 'Choose each option once.');

export const chatPollVoterSchema = z.object({
  profile: chatProfileRefSchema.extend({ displayName: z.string(), avatarUrl: z.string().nullable() }),
  choices: chatPollChoicesSchema,
  // The voter's most recent selection change. Older responses can omit it.
  votedAt: z.string().datetime().optional(),
});

export const chatPollResultsSchema = z.object({
  counts: z.array(z.number().int().nonnegative()),
  voterCount: z.number().int().nonnegative(),
  choices: chatPollChoicesSchema,
  // Responses from earlier backends can omit these fields.
  voters: z.array(chatPollVoterSchema).optional(),
  options: chatPollOptionsSchema.optional(),
  canAddOptions: z.boolean().optional(),
});

export type ChatRichPayload = z.infer<typeof chatRichPayloadSchema>;
export type ChatKnockItem = z.infer<typeof chatKnockItemSchema>;
export type ChatPoll = z.infer<typeof chatPollSchema>;
export type ChatPollVoter = z.infer<typeof chatPollVoterSchema>;
export type ChatPollResults = z.infer<typeof chatPollResultsSchema>;
export type ChatCatalogItemId = Extract<ChatRichPayload, { kind: 'gif' | 'sticker' }>['id'];
