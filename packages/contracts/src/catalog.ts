import { z } from "zod";
import { ContentStatusSchema, RoleSchema } from "./rbac.js";

export const ServiceTreeIdSchema = z.enum([
  "health",
  "fitness",
  "sports",
  "wellness",
  "tours_events",
  "beauty_spa",
  "course_training",
  "home_services",
  "ecommerce",
  "rooms_restaurant",
  "local_services",
  "entertainment",
]);
export type ServiceTreeId = z.infer<typeof ServiceTreeIdSchema>;

export const ServiceTreeSchema = z.object({
  id: z.string().trim().min(1).max(120).regex(/^[a-z0-9_.-]+$/),
  slug: z.string().trim().min(1).max(100),
  name: z.string().trim().min(1).max(180),
  description: z.string().optional(),
  icon: z.string().optional(),
  imageUrl: z.preprocess(value => value === "" ? null : value, z.string().url().startsWith("https://").max(2048).nullable().optional()),
  accentColor: z.string().optional(),
  sortOrder: z.number().int().default(0),
  status: ContentStatusSchema,
});
export const ManageServiceTreeSchema = ServiceTreeSchema;
export type ServiceTree = z.infer<typeof ServiceTreeSchema>;

export const ServiceCategorySchema = z.object({
  id: z.string().trim().min(1).max(120).regex(/^[a-z0-9_.-]+$/),
  treeId: z.string().trim().min(1).max(120),
  parentId: z.string().nullable().optional(),
  name: z.string().trim().min(1).max(180),
  description: z.string().optional(),
  icon: z.string().optional(),
  imageUrl: z.preprocess(value => value === "" ? null : value, z.string().url().startsWith("https://").max(2048).nullable().optional()),
  actionType: z.string().optional(),
  adsEnabled: z.boolean().optional(),
  adBannerId: z.string().trim().min(1).max(120).nullable().optional(),
  sortOrder: z.number().int().default(0),
  status: ContentStatusSchema,
});
export type ServiceCategory = z.infer<typeof ServiceCategorySchema>;

export const ManageServiceCategorySchema = ServiceCategorySchema.omit({
  status: true,
}).extend({
  status: ContentStatusSchema.optional(),
});
export type ManageServiceCategory = z.infer<typeof ManageServiceCategorySchema>;

export const ServiceDetailAdSchema = z.object({
  id: z.string(),
  title: z.string(),
  imageUrl: z.string().url(),
});
export const ServiceDetailSchema = z.object({
  id: ServiceCategorySchema.shape.id,
  ad: ServiceDetailAdSchema.nullable(),
});
export type ServiceDetailAd = z.infer<typeof ServiceDetailAdSchema>;
export type ServiceDetail = z.infer<typeof ServiceDetailSchema>;

export const AuditLogSchema = z.object({
  id: z.string().uuid(),
  actorId: z.string().nullable(),
  actorEmail: z.string().nullable(),
  action: z.string(),
  entityType: z.string().nullable(),
  entityId: z.string().nullable(),
  metadata: z.record(z.unknown()).optional(),
  createdAt: z.string().datetime(),
});
export type AuditLog = z.infer<typeof AuditLogSchema>;

export const AdminUserListItemSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  name: z.string(),
  roles: z.array(z.string()),
  createdAt: z.string().datetime(),
});
export type AdminUserListItem = z.infer<typeof AdminUserListItemSchema>;

export const AssignRolesRequestSchema = z.object({
  roles: z.array(RoleSchema).min(1),
});
export type AssignRolesRequest = z.infer<typeof AssignRolesRequestSchema>;
