import { z } from 'zod';
import { chatLiveLocationScopeSchema, chatLocationPayloadSchema, chatProfileRefSchema } from './chat-location.js';
import { chatRichPayloadSchema } from './chat-rich-content.js';

const uuid = z.string().uuid();
export const chatShareScopeSchema = chatLiveLocationScopeSchema;
export const chatSharePayloadSchema = z.union([chatLocationPayloadSchema, chatRichPayloadSchema]);
export type ChatShareScope = z.infer<typeof chatShareScopeSchema>;
export type ChatSharePayload = z.infer<typeof chatSharePayloadSchema>;

export const chatContentShareItemSchema = z.object({ kind: z.enum(['clip', 'flash', 'live']), id: uuid });
const chatContentShareRecipientSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('direct'), conversationId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/) }),
  z.object({ kind: z.literal('profile'), profile: chatProfileRefSchema }),
  z.object({ kind: z.literal('group'), conversationId: uuid }),
]);
export const CHAT_CONTENT_SHARE_RECIPIENT_LIMIT = 10;
export const chatContentShareRequestSchema = z.object({
  viewerProfile: chatProfileRefSchema,
  requestId: uuid,
  item: chatContentShareItemSchema,
  caption: z.string().trim().max(5000).optional(),
  recipients: z.array(chatContentShareRecipientSchema).min(1).max(CHAT_CONTENT_SHARE_RECIPIENT_LIMIT),
}).refine(({ recipients }) => new Set(recipients.map(chatContentShareRecipientKey)).size === recipients.length, {
  path: ['recipients'],
  message: 'Choose each recipient only once.',
});

export type ChatContentShareItem = z.infer<typeof chatContentShareItemSchema>;
export type ChatContentShareRecipient = z.infer<typeof chatContentShareRecipientSchema>;
export type ChatContentShareRequest = z.infer<typeof chatContentShareRequestSchema>;
export type ChatContentShareResponse = { results: Array<
  { recipient: ChatContentShareRecipient; status: 'sent'; messageId: string }
  | { recipient: ChatContentShareRecipient; status: 'failed'; message: string; retryable: boolean }
> };

export function chatContentShareRecipientKey(recipient: ChatContentShareRecipient) {
  return recipient.kind === 'profile'
    ? `${recipient.kind}:${recipient.profile.type}:${recipient.profile.id}`
    : `${recipient.kind}:${recipient.conversationId}`;
}

export const CHAT_ATTACHMENT_LIMIT = 10;
export const MAX_CHAT_ATTACHMENT_BYTES = 40 * 1024 * 1024;
export const CHAT_VOICE_WAVEFORM_BARS = 40;
export const chatAttachmentKindSchema = z.enum(['image', 'video', 'audio', 'voice_note', 'file']);
export const chatAttachmentSchema = z.object({
  id: uuid,
  kind: chatAttachmentKindSchema,
  name: z.string(),
  mimeType: z.string(),
  size: z.number().int().positive(),
  caption: z.string().nullable().optional(),
  durationMs: z.number().int().positive().nullable().optional(),
  waveform: z.array(z.number().int().min(0).max(100)).min(1).max(CHAT_VOICE_WAVEFORM_BARS).nullable().optional(),
  hasThumbnail: z.boolean().optional(),
});
export const chatUploadSessionSchema = z.object({
  uploadId: uuid,
  viewerProfile: chatProfileRefSchema,
  name: z.string().trim().min(1).max(255),
  mimeType: z.string().trim().min(1).max(150),
  size: z.number().int().positive().max(MAX_CHAT_ATTACHMENT_BYTES).optional(),
  kind: chatAttachmentKindSchema.optional(),
  durationMs: z.number().int().positive().max(86_400_000).optional(),
});
export const chatMessageInputSchema = z.object({
  clientMessageId: uuid,
  text: z.string().trim().max(5000).optional(),
  attachmentIds: z.array(uuid).max(CHAT_ATTACHMENT_LIMIT).optional(),
  attachmentCaptions: z.record(uuid, z.string().trim().max(1000)).optional(),
  payload: chatSharePayloadSchema.optional(),
});

export function hasChatMessageContent(message: z.infer<typeof chatMessageInputSchema>) {
  return Boolean(message.text || message.attachmentIds?.length || message.payload);
}

export function hasValidChatAttachments(message: z.infer<typeof chatMessageInputSchema>) {
  const attachments = new Set(message.attachmentIds);
  return attachments.size === (message.attachmentIds?.length ?? 0)
    && Object.keys(message.attachmentCaptions ?? {}).every(id => attachments.has(id));
}

export type ChatAttachment = z.infer<typeof chatAttachmentSchema>;
export type ChatUploadSessionRequest = z.infer<typeof chatUploadSessionSchema>;
export type ChatMessageInput = z.infer<typeof chatMessageInputSchema>;
export type DirectChatShare = {
  id: string;
  attachments: ChatAttachment[];
  payload: ChatSharePayload | null;
  createdAt: string;
};

export function chatSharePreview(payload?: ChatSharePayload | null, attachments: Pick<ChatAttachment, 'kind'>[] = []) {
  switch (payload?.kind) {
    case 'location': return 'Shared a location';
    case 'live_location': return 'Shared live location';
    case 'contact': return 'Contact';
    case 'poll': return 'Poll';
    case 'gif': return 'GIF';
    case 'sticker': return 'Sticker';
    case 'knock': return payload.item.kind === 'live' ? 'Knock Live' : 'Shared Knock content';
  }
  if (attachments.length > 1 && attachments.every(item => item.kind === 'image' || item.kind === 'video')) return 'Album';
  if (attachments.length > 1) return 'Attachments';
  switch (attachments[0]?.kind) {
    case 'image': return 'Photo';
    case 'video': return 'Video';
    case 'audio': return 'Audio';
    case 'voice_note': return 'Voice message';
    case 'file': return 'Document';
    default: return 'Message';
  }
}
