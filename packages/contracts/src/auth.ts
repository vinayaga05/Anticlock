import { z } from 'zod';
import { normalizeUsername, usernameProblem } from './username.js';
import { PermissionSchema, RoleSchema } from './rbac.js';
import { MobileRoleSchema } from './provider.js';

export const UsernameSchema = z.string().superRefine((value, ctx) => {
  const message = usernameProblem(value);
  if (message) ctx.addIssue({ code: z.ZodIssueCode.custom, message });
}).transform(normalizeUsername);

export const ApiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
  }),
});
export type ApiError = z.infer<typeof ApiErrorSchema>;

export const PaginationQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type PaginationQuery = z.infer<typeof PaginationQuerySchema>;

export const PaginatedMetaSchema = z.object({
  nextCursor: z.string().nullable(),
  total: z.number().int().optional(),
});

export function paginatedResponseSchema<T extends z.ZodTypeAny>(item: T) {
  return z.object({
    data: z.array(item),
    meta: PaginatedMetaSchema,
  });
}

export const AdminUserSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  name: z.string(),
  roles: z.array(RoleSchema),
  permissions: z.array(PermissionSchema),
});
export type AdminUser = z.infer<typeof AdminUserSchema>;

export const AdminLoginRequestSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});
export type AdminLoginRequest = z.infer<typeof AdminLoginRequestSchema>;

export const AdminLoginResponseSchema = z.object({
  user: AdminUserSchema,
  token: z.string(),
});
export type AdminLoginResponse = z.infer<typeof AdminLoginResponseSchema>;

export const MobileSessionSchema = z.object({
  userId: z.string(),
  displayName: z.string(),
  token: z.string(),
  expiresAt: z.string().datetime(),
});
export type MobileSession = z.infer<typeof MobileSessionSchema>;

export const MobileTokenRequestSchema = z.object({
  deviceId: z.string().min(1),
  displayName: z.string().optional(),
});
export type MobileTokenRequest = z.infer<typeof MobileTokenRequestSchema>;

export const MobileUserSchema = z.object({
  handle: z.string().nullable().optional(),
  needsUsername: z.boolean().optional(),
  id: z.string().uuid(),
  phone: z.string().min(8),
  displayName: z.string(),
  avatarUrl: z.string().url().nullable().optional(),
  bio: z.string().max(160).nullable().optional(),
  location: z.string().max(80).nullable().optional(),
  website: z.string().url().max(2_000).nullable().optional(),
  roles: z.array(MobileRoleSchema).optional(),
  providerId: z.string().uuid().nullable().optional(),
});
export type MobileUser = z.infer<typeof MobileUserSchema>;

export const UpdateMobileProfileRequestSchema = z.object({
  handle: UsernameSchema.optional(),
  displayName: z.string().trim().min(2).max(80),
  avatarUrl: z.string().url().max(2_000).refine(value => {
    try {
      const url = new URL(value);
      return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
    } catch { return false; }
  }, 'Use a public HTTP or HTTPS photo URL.').nullable(),
  bio: z.string().trim().max(160).nullable(),
  location: z.string().trim().max(80).nullable(),
  website: z.string().url().max(2_000).nullable(),
});
export type UpdateMobileProfileRequest = z.infer<
  typeof UpdateMobileProfileRequestSchema
>;

export const MobileOtpSendRequestSchema = z.object({
  phone: z.string().regex(/^\+91[6-9]\d{9}$/, 'Enter an Indian mobile number in +91 format.'),
  deviceId: z.string().trim().min(8).max(128).optional(),
});
export type MobileOtpSendRequest = z.infer<typeof MobileOtpSendRequestSchema>;

export const MobileOtpSendResponseSchema = z.object({
  requestId: z.string().uuid(),
  expiresInSeconds: z.number().int().positive(),
  expiresAt: z.string().datetime(),
  resendAvailableAt: z.string().datetime(),
});
export type MobileOtpSendResponse = z.infer<typeof MobileOtpSendResponseSchema>;

export const MobileOtpVerifyRequestSchema = z.object({
  phone: z.string().regex(/^\+91[6-9]\d{9}$/, 'Enter an Indian mobile number in +91 format.'),
  code: z.string().regex(/^\d{6}$/, 'Enter the six-digit code.'),
  requestId: z.string().uuid(),
  deviceId: z.string().trim().min(8).max(128).optional(),
  referralCode: z.string().trim().optional().catch(undefined),
});
export type MobileOtpVerifyRequest = z.infer<typeof MobileOtpVerifyRequestSchema>;

export const MobileLoginResponseSchema = z.object({
  user: MobileUserSchema,
  token: z.string(),
  expiresAt: z.string().datetime(),
});
export type MobileLoginResponse = z.infer<typeof MobileLoginResponseSchema>;
