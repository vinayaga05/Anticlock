import { z } from 'zod';
import { chatLiveLocationScopeSchema, chatLocationPayloadSchema, chatProfileRefSchema } from './chat-location.js';
import { chatRichPayloadSchema } from './chat-rich-content.js';

const uuid = z.string().uuid();
export const chatShareScopeSchema = chatLiveLocationScopeSchema;
export const chatSharePayloadSchema = z.union([chatLocationPayloadSchema, chatRichPayloadSchema]);
export type ChatShareScope = z.infer<typeof chatShareScopeSchema>;
export type ChatSharePayload = z.infer<typeof chatSharePayloadSchema>;

export const CHAT_ATTACHMENT_LIMIT = 10;
export const MAX_CHAT_ATTACHMENT_BYTES = 40 * 1024 * 1024;
export const chatAttachmentKindSchema = z.enum(['image', 'video', 'audio', 'voice_note', 'file']);
export const chatAttachmentSchema = z.object({
  id: uuid,
  kind: chatAttachmentKindSchema,
  name: z.string(),
  mimeType: z.string(),
  size: z.number().int().positive(),
  caption: z.string().nullable().optional(),
  durationMs: z.number().int().positive().nullable().optional(),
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
    case 'knock': return 'Shared Knock content';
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
