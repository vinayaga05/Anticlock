import { z } from 'zod';
import { chatProfileRefSchema } from './chat-location.js';
import { chatAttachmentSchema, chatMessageInputSchema, chatSharePayloadSchema, hasChatMessageContent, hasValidChatAttachments } from './chat-sharing.js';
import { decodeMessageReactionEmoji } from './message-reaction.js';

const uuid = z.string().uuid();
const role = z.enum(['admin', 'member']);
const name = z.string().trim().min(1).max(80);
const sequence = z.number().int().positive().max(2_147_483_647);
const participants = z.array(chatProfileRefSchema).min(1).max(49);

export const groupProfileRefSchema = chatProfileRefSchema;
export const groupProfileSchema = groupProfileRefSchema.extend({
  displayName: z.string(),
  handle: z.string().nullable(),
  avatarUrl: z.string().nullable(),
});
export const groupAttachmentSchema = chatAttachmentSchema;
export const groupMessageReactionTypeSchema = z.union([
  z.enum(['like', 'love', 'laugh', 'wow', 'sad', 'thanks']),
  z.custom<`U+${string}`>(
    type => typeof type === 'string' && decodeMessageReactionEmoji(type) !== undefined,
    { message: 'Expected an emoji reaction' },
  ),
]);
export const groupMessageReactionSummarySchema = z.object({
  counts: z.record(groupMessageReactionTypeSchema, z.number().int().nonnegative()),
  viewerReaction: groupMessageReactionTypeSchema.nullable(),
});
export const groupMessageSchema = z.object({
  id: uuid,
  sequence,
  clientMessageId: uuid.nullable(),
  kind: z.enum(['message', 'system']),
  text: z.string(),
  sender: groupProfileSchema,
  attachments: z.array(groupAttachmentSchema),
  payload: chatSharePayloadSchema.nullable().optional(),
  replyTo: z.object({ id: uuid, text: z.string(), sender: groupProfileSchema }).nullable(),
  createdAt: z.string().datetime(),
  reactions: groupMessageReactionSummarySchema.optional(),
});
export const groupSummarySchema = z.object({
  id: uuid,
  type: z.literal('group'),
  name: name.nullable(),
  photo: groupAttachmentSchema.nullable(),
  members: z.array(z.object({ profile: groupProfileSchema, role })),
  role,
  muted: z.boolean(),
  joinedSequence: sequence,

  unreadCount: z.number().int().nonnegative(),
  latestMessage: groupMessageSchema.nullable(),
  updatedAt: z.string().datetime(),
  pendingInvites: z.array(z.object({ id: uuid, profile: groupProfileSchema, createdAt: z.string().datetime() })),
});
export const groupInvitationSchema = z.object({
  id: uuid,
  groupId: uuid,
  name: name.nullable(),
  inviter: groupProfileSchema,
  members: z.array(groupProfileSchema),
  createdAt: z.string().datetime(),
});
export const groupInboxSchema = z.object({
  groups: z.array(groupSummarySchema),
  requests: z.array(groupInvitationSchema),
  unreadCount: z.number().int().nonnegative(),
  memberLimit: z.number().int().min(3).max(50),
  canCreate: z.boolean(),
});
export const groupMessagePageSchema = z.object({ messages: z.array(groupMessageSchema), hasMore: z.boolean(), joinedSequence: sequence });
export const groupMessageReadersSchema = z.object({
  readers: z.array(groupProfileSchema.extend({ readAt: z.string().datetime().optional() })),
});

const viewer = z.object({ viewerProfile: groupProfileRefSchema });
export const groupMessageReactionSchema = viewer.extend({ reaction: groupMessageReactionTypeSchema.nullable() });
export const groupMessageReactionQuerySchema = z.array(uuid).min(1).max(100);
const messagePayload = chatMessageInputSchema.extend({
  replyToId: uuid.optional(),
});
export const sendGroupMessageSchema = viewer.merge(messagePayload)
  .refine(hasChatMessageContent, 'Enter a message or choose an attachment.')
  .refine(hasValidChatAttachments, 'Choose each attachment once.');
export const createGroupSchema = viewer.extend({
  requestId: uuid,
  participants: participants.min(2),
  name: name.optional(),
  photoId: uuid.optional(),
  message: messagePayload.omit({ replyToId: true })
    .refine(hasChatMessageContent, 'Enter a message or choose an attachment.')
    .refine(hasValidChatAttachments, 'Choose each attachment once.')
    .optional(),
}).refine(input => Boolean(input.name || input.message), {
  path: ['name'], message: 'Enter a group name.',
});
export const readGroupSchema = viewer.extend({ sequence });
export const respondGroupInvitationSchema = viewer.extend({ action: z.enum(['accept', 'decline']) });
export const groupManagementSchema = z.discriminatedUnion('action', [
  viewer.extend({ action: z.literal('invite'), participants }),
  viewer.extend({ action: z.literal('remove'), profile: groupProfileRefSchema }),
  viewer.extend({ action: z.literal('promote'), profile: groupProfileRefSchema }),
  viewer.extend({ action: z.literal('cancel'), inviteId: uuid }),
  viewer.extend({ action: z.literal('leave') }),
  viewer.extend({ action: z.literal('edit'), name: name.nullable().optional(), photoId: uuid.nullable().optional() }),
  viewer.extend({ action: z.literal('mute'), muted: z.boolean() }),
  viewer.extend({ action: z.literal('report'), reason: z.enum(['spam', 'harassment', 'impersonation', 'unsafe', 'other']), details: z.string().trim().max(1000).optional() }),
]);
export const groupMessageQuerySchema = z.object({
  before: z.coerce.number().pipe(sequence).optional(),
  after: z.coerce.number().int().min(0).max(2_147_483_647).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(40),
}).refine(query => query.before === undefined || query.after === undefined, 'Use one message cursor at a time.');

export type GroupProfileRef = z.infer<typeof groupProfileRefSchema>;
export type GroupProfile = z.infer<typeof groupProfileSchema>;
export type GroupAttachment = z.infer<typeof groupAttachmentSchema>;
export type GroupMessage = z.infer<typeof groupMessageSchema>;
export type GroupMessageReactionType = z.infer<typeof groupMessageReactionTypeSchema>;
export type GroupMessageReactionSummary = z.infer<typeof groupMessageReactionSummarySchema>;
export type GroupSummary = z.infer<typeof groupSummarySchema>;
export type GroupInvitation = z.infer<typeof groupInvitationSchema>;
export type GroupInbox = z.infer<typeof groupInboxSchema>;
export type GroupMessagePage = z.infer<typeof groupMessagePageSchema>;
export type GroupMessageReaders = z.infer<typeof groupMessageReadersSchema>;
export type CreateGroupRequest = z.infer<typeof createGroupSchema>;
export type SendGroupMessageRequest = z.infer<typeof sendGroupMessageSchema>;
export type GroupManagementRequest = z.infer<typeof groupManagementSchema>;
export type GroupMessageQuery = z.infer<typeof groupMessageQuerySchema>;
