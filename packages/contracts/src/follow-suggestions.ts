import { z } from 'zod';
import { ContentPublisherSchema, PublisherProfileTypeSchema } from './publishing.js';

export const FollowSuggestionsSurfaceSchema = z.enum(['flash', 'search', 'similar']);
export type FollowSuggestionsSurface = z.infer<typeof FollowSuggestionsSurfaceSchema>;

export const FollowSuggestionSchema = z.object({
  profile: ContentPublisherSchema.pick({ id: true, displayName: true, handle: true, avatarUrl: true, verified: true })
    .extend({ type: PublisherProfileTypeSchema }),
  followStatus: z.literal('not_following'),
  reason: z.string().optional(),
});
export type FollowSuggestion = z.infer<typeof FollowSuggestionSchema>;

export const FollowSuggestionsPageSchema = z.object({
  items: z.array(FollowSuggestionSchema),
  nextCursor: z.string().nullable(),
});
export type FollowSuggestionsPage = z.infer<typeof FollowSuggestionsPageSchema>;
