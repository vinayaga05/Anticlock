import { z } from 'zod';
import { PublisherProfileTypeSchema, ContentPublisherSchema } from './publishing.js';

/** A profile is either the account's personal profile or one business profile. */
export const ProfileRefSchema = z
  .object({
    id: z.string().uuid(),
    type: PublisherProfileTypeSchema,
  })
  .strict();
export type ProfileRef = z.infer<typeof ProfileRefSchema>;

export const ProfileFollowStatusSchema = z.enum(['not_following', 'requested', 'following', 'blocked']);
export type ProfileFollowStatus = z.infer<typeof ProfileFollowStatusSchema>;

/** Follow writes always name both profiles. Ownership is verified server-side. */
export const CreateProfileFollowRequestSchema = z
  .object({
    followerProfileId: z.string().uuid(),
    followerProfileType: PublisherProfileTypeSchema,
    followedProfileId: z.string().uuid(),
    followedProfileType: PublisherProfileTypeSchema,
    source: z.literal('suggestion').optional(),
  })
  .strict();
export type CreateProfileFollowRequest = z.infer<typeof CreateProfileFollowRequestSchema>;

export const ProfileFollowTargetSchema = z
  .object({
    profileId: z.string().uuid(),
    profileType: PublisherProfileTypeSchema,
  })
  .strict();
export type ProfileFollowTarget = z.infer<typeof ProfileFollowTargetSchema>;

export const ProfilePrivacyUpdateSchema = z
  .object({
    isPrivate: z.boolean().optional(),
    showInFollowSuggestions: z.boolean().optional(),
    allowFollowRequests: z.boolean().optional(),
    showFollowerLists: z.boolean().optional(),
    allowMessages: z.boolean().optional(),
  })
  .strict()
  .refine(value => Object.values(value).some(item => item !== undefined), {
    message: 'Choose at least one privacy setting to update',
  });
export type ProfilePrivacyUpdate = z.infer<typeof ProfilePrivacyUpdateSchema>;

export const ProfileRelationshipSchema = z.object({
  canFollow: z.boolean(),
  followStatus: ProfileFollowStatusSchema,
  isFollowing: z.boolean(),
  isRequested: z.boolean(),
  isBlocked: z.boolean(),
  canViewContent: z.boolean(),
  canMessage: z.boolean(),
});
export type ProfileRelationship = z.infer<typeof ProfileRelationshipSchema>;

export const ProfileFollowSchema = z.object({
  id: z.string().uuid(),
  follower: ProfileRefSchema,
  followed: ProfileRefSchema,
  status: z.enum(['pending', 'accepted']),
  createdAt: z.string().datetime(),
  acceptedAt: z.string().datetime().nullable(),
  updatedAt: z.string().datetime(),
});
export type ProfileFollow = z.infer<typeof ProfileFollowSchema>;

export const ProfileConnectionsQuerySchema = z.object({
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export const ProfileConnectionsPageSchema = z.object({
  items: z.array(z.object({ profile: ContentPublisherSchema.extend({ type: PublisherProfileTypeSchema }), relationship: ProfileRelationshipSchema, canRemove: z.boolean() })),
  nextCursor: z.string().uuid().nullable(),
  counts: z.object({ followers: z.number(), following: z.number(), pendingRequests: z.number() }),
  isOwner: z.boolean(),
});
export type ProfileConnectionsPage = z.infer<typeof ProfileConnectionsPageSchema>;
