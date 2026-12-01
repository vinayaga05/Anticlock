import { z } from 'zod';

export const chatProfileRefSchema = z.object({ id: z.string().uuid(), type: z.enum(['personal', 'business']) });

export const chatCoordinatesSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
});

export const chatStaticLocationSchema = chatCoordinatesSchema.extend({
  kind: z.literal('location'),
  label: z.string().trim().max(180).optional(),
});

export const chatLiveLocationSchema = z.object({
  kind: z.literal('live_location'),
  sessionId: z.string().uuid(),
});

export const chatLocationPayloadSchema = z.discriminatedUnion('kind', [
  chatStaticLocationSchema,
  chatLiveLocationSchema,
]);

export const chatLiveLocationScopeSchema = z.union([
  z.object({
    type: z.literal('direct'),
    conversationId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  }),
  z.object({ type: z.literal('group'), conversationId: z.string().uuid() }),
  z.object({ type: z.literal('group-draft'), requestId: z.string().uuid() }),
]);

export const chatLiveLocationDurationSchema = z.union([
  z.literal(15), z.literal(60), z.literal(480),
]);

export const prepareChatLiveLocationSchema = z.object({
  viewerProfile: chatProfileRefSchema,
  scope: chatLiveLocationScopeSchema,
  durationMinutes: chatLiveLocationDurationSchema,
});

export const chatLiveLocationPointSchema = chatCoordinatesSchema.extend({
  accuracy: z.number().min(0).max(100000).optional(),
  recordedAt: z.string().datetime(),
});

export const chatLiveLocationStateSchema = z.object({
  status: z.enum(['active', 'ended']),
  expiresAt: z.string().datetime(),
  point: chatLiveLocationPointSchema.nullable(),
  updatedAt: z.string().datetime().nullable(),
  canStop: z.boolean(),
});

export type ChatLocationPayload = z.infer<typeof chatLocationPayloadSchema>;
export type ChatLiveLocationScope = z.infer<typeof chatLiveLocationScopeSchema>;
export type ChatLiveLocationDuration = z.infer<typeof chatLiveLocationDurationSchema>;
export type ChatLiveLocationPoint = z.infer<typeof chatLiveLocationPointSchema>;
export type ChatLiveLocationState = z.infer<typeof chatLiveLocationStateSchema>;
