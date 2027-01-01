import {
  pgTable,
  check,
  uuid,
  text,
  timestamp,
  integer,
  jsonb,
  primaryKey,
  boolean,
  unique,
  uniqueIndex,
  index,
  doublePrecision,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import type { ClipSettings, ContentEditMetadata, FollowSuggestionsSurface, ProfileRef } from "@anticlock/contracts";

export const users = pgTable("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const roles = pgTable("roles", {
  id: text("id").primaryKey(), // super_admin, ops, ...
  name: text("name").notNull(),
  description: text("description"),
});

export const permissions = pgTable("permissions", {
  id: text("id").primaryKey(), // catalog.read, ...
  description: text("description"),
});

export const rolePermissions = pgTable(
  "role_permissions",
  {
    roleId: text("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
    permissionId: text("permission_id")
      .notNull()
      .references(() => permissions.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permissionId] })]
);

export const userRoles = pgTable(
  "user_roles",
  {
    userId: uuid("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    roleId: text("role_id")
      .notNull()
      .references(() => roles.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.roleId] })]
);

export const auditLogs = pgTable("audit_logs", {
  id: uuid("id").defaultRandom().primaryKey(),
  actorId: uuid("actor_id"),
  actorEmail: text("actor_email"),
  action: text("action").notNull(),
  entityType: text("entity_type"),
  entityId: text("entity_id"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const serviceTrees = pgTable("service_trees", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  description: text("description"),
  icon: text("icon"),
  imageUrl: text("image_url"),
  accentColor: text("accent_color"),
  sortOrder: integer("sort_order").notNull().default(0),
  status: text("status").notNull().default("published"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const serviceCategories = pgTable("service_categories", {
  id: text("id").primaryKey(),
  treeId: text("tree_id")
    .notNull()
    .references(() => serviceTrees.id, { onDelete: "cascade" }),
  parentId: text("parent_id"),
  name: text("name").notNull(),
  description: text("description"),
  icon: text("icon"),
  imageUrl: text("image_url"),
  actionType: text("action_type"),
  adsEnabled: boolean("ads_enabled").notNull().default(false),
  adBannerId: text("ad_banner_id").references(() => stubBanners.id, { onDelete: "set null" }),
  sortOrder: integer("sort_order").notNull().default(0),
  status: text("status").notNull().default("published"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const serviceCatalogMigrations = pgTable("service_catalog_migrations", {
  id: text("id").primaryKey(),
  appliedAt: timestamp("applied_at", { withTimezone: true }).notNull().defaultNow(),
});

export const mobileDevices = pgTable("mobile_devices", {
  id: text("id").primaryKey(),
  displayName: text("display_name").notNull().default("Guest"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const mobileUsers = pgTable("mobile_users", {
  handle: text("handle").unique(),
  usernameSetupRequired: boolean("username_setup_required").notNull().default(true),
  id: uuid("id").defaultRandom().primaryKey(),
  phone: text("phone").notNull().unique(),
  displayName: text("display_name").notNull(),
  avatarUrl: text("avatar_url"),
  bio: text("bio"),
  location: text("location"),
  website: text("website"),
  /** Privacy is profile-scoped: a personal profile can differ from its businesses. */
  isPrivate: boolean("is_private").notNull().default(false),
  showInFollowSuggestions: boolean("show_in_follow_suggestions"),
  allowFollowRequests: boolean("allow_follow_requests").notNull().default(true),
  showFollowerLists: boolean("show_follower_lists").notNull().default(true),
  allowMessages: boolean("allow_messages").notNull().default(true),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  interestsCompletedAt: timestamp("interests_completed_at", {
    withTimezone: true,
  }),
}, table => [
  uniqueIndex("mobile_users_username_canonical_unique").on(sql`lower(${table.handle})`),
  check("mobile_users_username_policy", sql`${table.handle} IS NULL OR (${table.handle} = lower(${table.handle}) AND ${table.handle} ~ '^[a-z0-9._]{3,30}$' AND ${table.handle} ~ '[a-z0-9]' AND left(${table.handle}, 1) <> '.' AND right(${table.handle}, 1) <> '.' AND position('..' in ${table.handle}) = 0)`),
]);


export const complaints = pgTable(
  "complaints",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    authorId: uuid("author_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description").notNull(),
    clientRequestId: text("client_request_id"),
    // Millisecond precision keeps the timestamp cursor exact in JavaScript.
    createdAt: timestamp("created_at", { withTimezone: true, precision: 3 })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    uniqueIndex("complaints_author_request_uidx").on(t.authorId, t.clientRequestId),
    index("complaints_created_id_idx").on(t.createdAt.desc(), t.id.desc()),
  ],
);

export const businessReviews = pgTable("business_reviews", {
  id: uuid("id").defaultRandom().primaryKey(),
  providerId: uuid("provider_id").notNull().references(() => providers.id, { onDelete: "cascade" }),
  authorId: uuid("author_id").notNull().references(() => mobileUsers.id, { onDelete: "cascade" }),
  bookingId: uuid("booking_id").notNull().unique().references(() => bookings.id, { onDelete: "cascade" }),
  rating: integer("rating").notNull(), body: text("body").notNull(),
  photoMediaIds: jsonb("photo_media_ids").$type<string[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
}, t => [index("business_reviews_provider_created_idx").on(t.providerId, t.createdAt.desc(), t.id.desc())]);

export const businessProfileSaves = pgTable("business_profile_saves", {
  id: uuid("id").defaultRandom().primaryKey(),
  providerId: uuid("provider_id").notNull().references(() => providers.id, { onDelete: "cascade" }),
  mobileUserId: uuid("mobile_user_id").notNull().references(() => mobileUsers.id, { onDelete: "cascade" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [unique("business_profile_saves_user_provider_uidx").on(t.mobileUserId, t.providerId)]);

export const businessProfileReports = pgTable("business_profile_reports", {
  id: uuid("id").defaultRandom().primaryKey(),
  providerId: uuid("provider_id").notNull().references(() => providers.id, { onDelete: "cascade" }),
  reporterId: uuid("reporter_id").notNull().references(() => mobileUsers.id, { onDelete: "cascade" }),
  reason: text("reason").notNull(), details: text("details"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t => [unique("business_profile_reports_user_provider_uidx").on(t.reporterId, t.providerId)]);

export const mediaAssets = pgTable("media_assets", {
  id: uuid("id").defaultRandom().primaryKey(),
  kind: text("kind").notNull(), // image | document | video
  storageProvider: text("storage_provider").notNull(), // r2 | local | stream | external
  storageKey: text("storage_key").notNull(),
  bucket: text("bucket").notNull(),
  mimeType: text("mime_type"),
  byteSize: integer("byte_size"),
  width: integer("width"),
  height: integer("height"),
  checksumSha256: text("checksum_sha256"),
  originalFilename: text("original_filename"),
  accessLevel: text("access_level").notNull().default("public"),
  processingStatus: text("processing_status").notNull().default("initiated"),
  moderationStatus: text("moderation_status").notNull().default("not_required"),
  /** Cloudflare Stream UID (or null for object/external storage) */
  externalId: text("external_id"),
  durationMs: integer("duration_ms"),
  thumbnailUrl: text("thumbnail_url"),
  /** Null for originals; compatibility videos never replace their source. */
  sourceMediaId: uuid("source_media_id").references((): AnyPgColumn => mediaAssets.id, { onDelete: "set null" }),
  createdBy: uuid("created_by").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

export const mediaUsages = pgTable(
  "media_usages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    mediaId: uuid("media_id")
      .notNull()
      .references(() => mediaAssets.id, { onDelete: "cascade" }),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    usageType: text("usage_type").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("media_usages_slot_uid").on(
      t.mediaId,
      t.entityType,
      t.entityId,
      t.usageType
    ),
  ]
);

export const uploadSessions = pgTable("upload_sessions", {
  id: uuid("id").defaultRandom().primaryKey(),
  mediaId: uuid("media_id")
    .notNull()
    .references(() => mediaAssets.id, { onDelete: "cascade" }),
  createdBy: uuid("created_by").references(() => users.id, {
    onDelete: "set null",
  }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  status: text("status").notNull().default("open"),
  expectedMime: text("expected_mime").notNull(),
  maxBytes: integer("max_bytes").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** Stub domain entities for Media Library vertical slice. */
export const stubProviders = pgTable("stub_providers", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  status: text("status").notNull().default("active"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const stubProducts = pgTable("stub_products", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  status: text("status").notNull().default("draft"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const stubBanners = pgTable("stub_banners", {
  id: text("id").primaryKey(),
  title: text("title").notNull(),
  status: text("status").notNull().default("draft"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** Clips / Reels — publish state lives here; video bytes live in R2, Stream, or an external URL. */
export const reels = pgTable("reels", {
  id: uuid("id").defaultRandom().primaryKey(),
  title: text("title").notNull(),
  caption: text("caption"),
  creatorName: text("creator_name").notNull(),
  category: text("category"),
  /** Draft → review → published lifecycle. */
  status: text("status").notNull().default("draft"), // draft | in_review | published | archived
  /** Editorial label. `test` content never enters the public feed. */
  contentMode: text("content_mode").notNull().default("standard"), // standard | test | sample
  /** Content safety outcome, separate from lifecycle status. */
  moderationStatus: text("moderation_status").notNull().default("clear"), // clear | under_review | restricted | removed
  isSample: boolean("is_sample").notNull().default(true),
  likeCount: integer("like_count").notNull().default(0),
  commentCount: integer("comment_count").notNull().default(0),
  saveCount: integer("save_count").notNull().default(0),
  viewCount: integer("view_count").notNull().default(0),
  completionCount: integer("completion_count").notNull().default(0),
  reportCount: integer("report_count").notNull().default(0),
  displayOrder: integer("display_order").notNull().default(0),
  mediaId: uuid("media_id").references(() => mediaAssets.id, {
    onDelete: "set null",
  }),
  thumbnailMediaId: uuid("thumbnail_media_id").references(
    () => mediaAssets.id,
    {
      onDelete: "set null",
    }
  ),
  ctaEntityType: text("cta_entity_type"),
  ctaEntityId: text("cta_entity_id"),
  ctaLabel: text("cta_label"),
  createdBy: uuid("created_by").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  publishedAt: timestamp("published_at", { withTimezone: true }),
  submittedForReviewAt: timestamp("submitted_for_review_at", {
    withTimezone: true,
  }),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  reviewedBy: uuid("reviewed_by").references(() => users.id, {
    onDelete: "set null",
  }),
});

/** One immutable, idempotent playback-session measurement from a mobile client. */
export const reelViewEvents = pgTable("reel_view_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  /** Client-generated UUID; unique so retries cannot inflate analytics. */
  eventId: uuid("event_id").notNull().unique(),
  reelId: uuid("reel_id")
    .notNull()
    .references(() => reels.id, { onDelete: "cascade" }),
  viewerKey: text("viewer_key").notNull(),
  viewerKind: text("viewer_kind").notNull(), // mobile_user | device
  sessionId: text("session_id"),
  watchedMs: integer("watched_ms").notNull().default(0),
  completed: boolean("completed").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** Current like state per mobile account/device, not an unbounded event log. */
export const reelLikes = pgTable(
  "reel_likes",
  {
    reelId: uuid("reel_id")
      .notNull()
      .references(() => reels.id, { onDelete: "cascade" }),
    actorKey: text("actor_key").notNull(),
    actorKind: text("actor_kind").notNull(), // mobile_user | device
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.reelId, t.actorKey] })]
);

export const reelComments = pgTable("reel_comments", {
  id: uuid("id").defaultRandom().primaryKey(),
  reelId: uuid("reel_id")
    .notNull()
    .references(() => reels.id, { onDelete: "cascade" }),
  actorKey: text("actor_key").notNull(),
  actorKind: text("actor_kind").notNull(), // mobile_user | device
  body: text("body").notNull(),
  status: text("status").notNull().default("visible"), // visible | removed
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  removedAt: timestamp("removed_at", { withTimezone: true }),
});

/** Report queue owned by moderation; a reporter can have one report per Reel. */
export const reelReports = pgTable(
  "reel_reports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    reelId: uuid("reel_id")
      .notNull()
      .references(() => reels.id, { onDelete: "cascade" }),
    reporterKey: text("reporter_key").notNull(),
    reporterKind: text("reporter_kind").notNull(), // mobile_user | device
    reason: text("reason").notNull(),
    details: text("details"),
    status: text("status").notNull().default("open"), // open | resolved | dismissed
    resolutionAction: text("resolution_action"),
    resolutionNote: text("resolution_note"),
    resolvedBy: uuid("resolved_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (t) => [unique("reel_reports_reporter_uid").on(t.reelId, t.reporterKey)]
);

export const mobileUserRoles = pgTable(
  "mobile_user_roles",
  {
    mobileUserId: uuid("mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    roleId: text("role_id").notNull(),
  },
  (t) => [primaryKey({ columns: [t.mobileUserId, t.roleId] })]
);

export const providerFormSchemas = pgTable("provider_form_schemas", {
  id: uuid("id").defaultRandom().primaryKey(),
  scope: text("scope").notNull(),
  categoryId: text("category_id").references(() => serviceCategories.id, {
    onDelete: "cascade",
  }),
  providerKinds: jsonb("provider_kinds").$type<string[]>().notNull(),
  version: integer("version").notNull().default(1),
  status: text("status").notNull().default("published"),
  sections: jsonb("sections").$type<unknown[]>().notNull(),
  fields: jsonb("fields").$type<unknown[]>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const providers = pgTable("providers", {
  id: uuid("id").defaultRandom().primaryKey(),
  businessType: text('business_type').$type<'SERVICE_PROVIDER' | 'ECOMMERCE_SELLER'>(),
  mobileUserId: uuid("mobile_user_id")
    .notNull()
    .references(() => mobileUsers.id, { onDelete: "cascade" }),
  providerKind: text("provider_kind").notNull().default("business"),
  name: text("name").notNull(),
  status: text("status").notNull().default("active"),
  publicProfile: jsonb("public_profile").$type<Record<string, unknown>>(),
  /** Privacy is independent for each business profile. */
  isPrivate: boolean("is_private").notNull().default(false),
  showInFollowSuggestions: boolean("show_in_follow_suggestions"),
  allowFollowRequests: boolean("allow_follow_requests").notNull().default(true),
  showFollowerLists: boolean("show_follower_lists").notNull().default(true),
  allowMessages: boolean("allow_messages").notNull().default(true),
  /** The application that created this business profile. */
  sourceApplicationId: uuid("source_application_id"),
  listingReviewStatus: text("listing_review_status").$type<'pending_review' | 'approved'>().notNull().default('approved'),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
}, table => [
  uniqueIndex("providers_source_application_uid").on(table.sourceApplicationId).where(sql`${table.sourceApplicationId} IS NOT NULL`),
]);

/**
 * A viewer-controlled safety boundary. A personal-account block and a
 * business-profile block are intentionally separate: blocking a business
 * hides that business only, while blocking a user hides that user's posts.
 */
export const mobileUserBlocks = pgTable(
  "mobile_user_blocks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    blockerMobileUserId: uuid("blocker_mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    blockedMobileUserId: uuid("blocked_mobile_user_id").references(
      () => mobileUsers.id,
      { onDelete: "cascade" }
    ),
    blockedProviderId: uuid("blocked_provider_id").references(
      () => providers.id,
      { onDelete: "cascade" }
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    // PostgreSQL treats NULLs as distinct in a normal unique index, so use
    // two partial unique indexes to make each target idempotent.
    uniqueIndex("mobile_user_blocks_user_target_uidx")
      .on(table.blockerMobileUserId, table.blockedMobileUserId)
      .where(sql`${table.blockedMobileUserId} IS NOT NULL`),
    uniqueIndex("mobile_user_blocks_provider_target_uidx")
      .on(table.blockerMobileUserId, table.blockedProviderId)
      .where(sql`${table.blockedProviderId} IS NOT NULL`),
    index("mobile_user_blocks_blocker_created_idx").on(
      table.blockerMobileUserId,
      table.createdAt
    ),
  ]
);

/**
 * Profile-level social graph. IDs are polymorphic (personal/mobile user or
 * business/provider) and their matching type columns keep the identity exact.
 */
export const profileFollows = pgTable(
  "profile_follows",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    followerProfileId: uuid("follower_profile_id").notNull(),
    followerProfileType: text("follower_profile_type").notNull(),
    followedProfileId: uuid("followed_profile_id").notNull(),
    followedProfileType: text("followed_profile_type").notNull(),
    status: text("status").notNull(), // pending | accepted
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("profile_follows_pair_uidx").on(
      table.followerProfileId,
      table.followedProfileId,
    ),
    index("profile_follows_followed_status_idx").on(
      table.followedProfileId,
      table.status,
    ),
    index("profile_follows_follower_status_idx").on(
      table.followerProfileId,
      table.status,
    ),
  ],
);

/** Blocks are profile-scoped and override follow/request state in both directions. */
export const profileBlocks = pgTable(
  "profile_blocks",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    blockerProfileId: uuid("blocker_profile_id").notNull(),
    blockerProfileType: text("blocker_profile_type").notNull(),
    blockedProfileId: uuid("blocked_profile_id").notNull(),
    blockedProfileType: text("blocked_profile_type").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("profile_blocks_pair_uidx").on(
      table.blockerProfileId,
      table.blockedProfileId,
    ),
    index("profile_blocks_blocker_idx").on(table.blockerProfileId, table.blockerProfileType),
    index("profile_blocks_blocked_idx").on(table.blockedProfileId, table.blockedProfileType),
  ],
);

/** Visibility-safe discovery state, scoped to an exact viewer profile. */
export const followSuggestionDismissals = pgTable("follow_suggestion_dismissals", {
  viewerProfileType: text("viewer_profile_type").$type<ProfileRef["type"]>().notNull(),
  viewerProfileId: uuid("viewer_profile_id").notNull(),
  targetProfileType: text("target_profile_type").$type<ProfileRef["type"]>().notNull(),
  targetProfileId: uuid("target_profile_id").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (table) => [
  primaryKey({ columns: [table.viewerProfileType, table.viewerProfileId, table.targetProfileType, table.targetProfileId] }),
  index("follow_suggestion_dismissals_expiry_idx").on(table.expiresAt),
]);

export const followSuggestionPages = pgTable("follow_suggestion_pages", {
  id: uuid("id").defaultRandom().primaryKey(),
  viewerUserId: uuid("viewer_user_id").notNull().references(() => mobileUsers.id, { onDelete: "cascade" }),
  viewerProfileType: text("viewer_profile_type").$type<ProfileRef["type"]>().notNull(),
  viewerProfileId: uuid("viewer_profile_id").notNull(),
  surface: text("surface").$type<FollowSuggestionsSurface>().notNull(),
  seedProfileType: text("seed_profile_type").$type<ProfileRef["type"]>(),
  seedProfileId: uuid("seed_profile_id"),
  items: jsonb("items").$type<ProfileRef[]>().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
}, (table) => [index("follow_suggestion_pages_expiry_idx").on(table.expiresAt)]);

/** User reports for direct and group conversations. */
export const directMessageReports = pgTable(
  "direct_message_reports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    channelId: text("channel_id").notNull(),
    reporterUserId: uuid("reporter_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    reporterProfileId: uuid("reporter_profile_id").notNull(),
    reporterProfileType: text("reporter_profile_type").notNull(),
    conversationType: text("conversation_type").$type<"direct" | "group">().notNull().default("direct"),
    reportedProfileId: uuid("reported_profile_id"),
    reportedProfileType: text("reported_profile_type"),
    reason: text("reason").notNull(),
    details: text("details"),
    status: text("status").notNull().default("open"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("direct_message_reports_reporter_channel_uidx").on(
      table.reporterProfileId,
      table.reporterProfileType,
      table.channelId,
    ),
    index("direct_message_reports_status_created_idx").on(table.status, table.createdAt),
  ],
);

/** Users who can act on behalf of an approved provider/business. */
export const providerMemberships = pgTable(
  "provider_memberships",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    providerId: uuid("provider_id")
      .notNull()
      .references(() => providers.id, { onDelete: "cascade" }),
    mobileUserId: uuid("mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("provider_memberships_member_uid").on(
      table.providerId,
      table.mobileUserId
    ),
    index("provider_memberships_user_idx").on(table.mobileUserId),
  ]
);

/** A pre-publication request. It retains intent and target identity safely. */
export const contentContainers = pgTable(
  "content_containers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    createdByMobileUserId: uuid("created_by_mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    authorMobileUserId: uuid("author_mobile_user_id").references(
      () => mobileUsers.id,
      { onDelete: "cascade" }
    ),
    authorProviderId: uuid("author_provider_id").references(
      () => providers.id,
      {
        onDelete: "cascade",
      }
    ),
    format: text("format").notNull(),
    mediaType: text("media_type").notNull(),
    headline: text("headline"),
    caption: text("caption").notNull().default(""),
    mediaIds: jsonb("media_ids").$type<string[]>().notNull().default([]),
    thumbnailMediaId: uuid("thumbnail_media_id").references(
      () => mediaAssets.id,
      { onDelete: "set null" }
    ),
    hashtags: jsonb("hashtags").$type<string[]>().notNull().default([]),
    taggedMobileUserIds: jsonb("tagged_mobile_user_ids")
      .$type<string[]>()
      .notNull()
      .default([]),
    location: jsonb("location").$type<{
      name: string;
      latitude?: number;
      longitude?: number;
    }>(),
    visibility: text("visibility").notNull().default("public"),
    /** Clip edit metadata or Story canvas presentation, validated by format. */
    edit: jsonb("edit").$type<ContentEditMetadata>(),
    clipSettings: jsonb("clip_settings").$type<ClipSettings>(),
    /**
     * draft | uploading | processing | ready_to_publish (legacy) |
     * pending_review | published | rejected | failed | discarded
     */
    status: text("status").notNull().default("ready_to_publish"),
    failureReason: text("failure_reason"),
    /**
     * Publishing profile (personal = mobile user id, business = provider id).
     * Generated from the author columns so the two can never drift; these are
     * the columns feed/profile queries filter on.
     */
    publisherProfileId: uuid("publisher_profile_id").generatedAlwaysAs(
      sql`COALESCE(author_provider_id, author_mobile_user_id)`
    ),
    publisherProfileType: text("publisher_profile_type").generatedAlwaysAs(
      sql`CASE WHEN author_provider_id IS NOT NULL THEN 'business' ELSE 'personal' END`
    ),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
  },
  (table) => [
    index("content_containers_creator_idx").on(table.createdByMobileUserId),
    index("content_containers_owner_status_idx").on(
      table.createdByMobileUserId,
      table.status,
      table.createdAt
    ),
  ]
);

/** Published, format-neutral post record used by Flash, Stories, and Clips. */
export const contentPosts = pgTable(
  "content_posts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    containerId: uuid("container_id").references(() => contentContainers.id, {
      onDelete: "set null",
    }),
    createdByMobileUserId: uuid("created_by_mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    authorMobileUserId: uuid("author_mobile_user_id").references(
      () => mobileUsers.id,
      { onDelete: "cascade" }
    ),
    authorProviderId: uuid("author_provider_id").references(
      () => providers.id,
      {
        onDelete: "cascade",
      }
    ),
    authorInfluencerProfileId: uuid("author_influencer_profile_id"),
    /** Provider/category discovery metadata fixed when a Clip is published. */
    providerId: uuid("provider_id").references(() => providers.id, {
      onDelete: "cascade",
    }),
    businessId: uuid("business_id").references(() => providers.id, {
      onDelete: "cascade",
    }),
    serviceCategoryId: text("service_category_id").references(
      () => serviceCategories.id,
      { onDelete: "set null" }
    ),
    format: text("format").notNull(),
    mediaType: text("media_type").notNull(),
    headline: text("headline"),
    caption: text("caption").notNull().default(""),
    mediaIds: jsonb("media_ids").$type<string[]>().notNull().default([]),
    thumbnailMediaId: uuid("thumbnail_media_id").references(
      () => mediaAssets.id,
      { onDelete: "set null" }
    ),
    hashtags: jsonb("hashtags").$type<string[]>().notNull().default([]),
    taggedMobileUserIds: jsonb("tagged_mobile_user_ids")
      .$type<string[]>()
      .notNull()
      .default([]),
    location: jsonb("location").$type<{
      name: string;
      latitude?: number;
      longitude?: number;
    }>(),
    /** Exact-media checksum (or media id when no checksum exists) used for feed de-duplication. */
    duplicateClusterId: text("duplicate_cluster_id").notNull(),
    visibility: text("visibility").notNull().default("public"),
    /** Clip edit metadata or Story style copied from the draft at publish time. */
    edit: jsonb("edit").$type<ContentEditMetadata>(),
    clipSettings: jsonb("clip_settings").$type<ClipSettings>(),
    /** Denormalized music track id for future "uses this audio" surfaces. */
    musicTrackId: text("music_track_id"),
    /** published | pending_review | rejected | removed */
    status: text("status").notNull().default("published"),
    /**
     * Publishing profile (personal = mobile user id, business = provider id).
     * Generated from the author columns so the two can never drift; these are
     * the columns feed/profile queries filter on.
     */
    publisherProfileId: uuid("publisher_profile_id").generatedAlwaysAs(
      sql`COALESCE(author_influencer_profile_id, author_provider_id, author_mobile_user_id)`
    ),
    publisherProfileType: text("publisher_profile_type").generatedAlwaysAs(
      sql`CASE WHEN author_influencer_profile_id IS NOT NULL THEN 'influencer' WHEN author_provider_id IS NOT NULL THEN 'business' ELSE 'personal' END`
    ),
    reviewNote: text("review_note"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    viewCount: integer("view_count").notNull().default(0),
    likeCount: integer("like_count").notNull().default(0),
    commentCount: integer("comment_count").notNull().default(0),
    shareCount: integer("share_count").notNull().default(0),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    publishedAt: timestamp("published_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("content_posts_feed_idx").on(table.format, table.publishedAt),
    index("content_posts_expiry_idx").on(table.expiresAt),
    index("content_posts_cluster_idx").on(table.duplicateClusterId),
    index("content_posts_publisher_status_published_idx").on(
      table.publisherProfileId,
      table.status,
      table.publishedAt
    ),
    index("content_posts_status_visibility_published_idx").on(
      table.status,
      table.visibility,
      table.publishedAt
    ),
    index("content_posts_story_expiry_status_idx").on(
      table.expiresAt,
      table.status
    ),
    index("content_posts_category_provider_published_idx").on(
      table.serviceCategoryId,
      table.providerId,
      table.publishedAt
    ),
  ]
);

/** One current poll choice per Knock account, like Clip likes and saves. */
export const contentClipPollVotes = pgTable(
  "content_clip_poll_votes",
  {
    postId: uuid("post_id").notNull().references(() => contentPosts.id, { onDelete: "cascade" }),
    mobileUserId: uuid("mobile_user_id").notNull().references(() => mobileUsers.id, { onDelete: "cascade" }),
    choice: integer("choice").notNull(),
  },
  table => [
    primaryKey({ columns: [table.postId, table.mobileUserId] }),
    index("content_clip_poll_votes_user_idx").on(table.mobileUserId),
    check("content_clip_poll_votes_choice_check", sql`${table.choice} BETWEEN 0 AND 3`),
  ]
);

/**
 * Comments on content posts. The commenter's account owns the row; the
 * publisher columns say which of their profiles (personal or a business)
 * the comment is shown as.
 */
export const contentPostComments = pgTable(
  "content_post_comments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    contentPostId: uuid("content_post_id")
      .notNull()
      .references(() => contentPosts.id, { onDelete: "cascade" }),
    ownerMobileUserId: uuid("owner_mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    authorMobileUserId: uuid("author_mobile_user_id").references(
      () => mobileUsers.id,
      { onDelete: "cascade" }
    ),
    authorProviderId: uuid("author_provider_id").references(
      () => providers.id,
      { onDelete: "cascade" }
    ),
    /**
     * Publishing profile (personal = mobile user id, business = provider id).
     * Generated from the author columns so the two can never drift; these are
     * the columns feed/profile queries filter on.
     */
    publisherProfileId: uuid("publisher_profile_id").generatedAlwaysAs(
      sql`COALESCE(author_provider_id, author_mobile_user_id)`
    ),
    publisherProfileType: text("publisher_profile_type").generatedAlwaysAs(
      sql`CASE WHEN author_provider_id IS NOT NULL THEN 'business' ELSE 'personal' END`
    ),
    body: text("body").notNull(),
    status: text("status").notNull().default("published"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("content_post_comments_post_created_idx").on(
      table.contentPostId,
      table.createdAt
    ),
  ]
);

/** One account has at most one like per comment, matching post likes. */
export const contentCommentLikes = pgTable(
  "content_comment_likes",
  {
    commentId: uuid("comment_id").notNull()
      .references(() => contentPostComments.id, { onDelete: "cascade" }),
    mobileUserId: uuid("mobile_user_id").notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.commentId, table.mobileUserId] })]
);

/**
 * Server-managed music for the Clip editor. Rows are inactive by default; an
 * operator activates only tracks they hold the rights to. Audio is either a
 * `media_assets` row (kind `audio`) or an HTTPS URL the operator controls.
 */
export const musicTracks = pgTable("music_tracks", {
  id: uuid("id").defaultRandom().primaryKey(),
  title: text("title").notNull(),
  artist: text("artist"),
  durationMs: integer("duration_ms").notNull(),
  mediaId: uuid("media_id").references(() => mediaAssets.id, {
    onDelete: "set null",
  }),
  audioUrl: text("audio_url"),
  license: text("license").notNull(),
  attribution: text("attribution"),
  isActive: boolean("is_active").notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** Durable per-viewer post claims prevent the same post from returning for 90 days. */
export const contentPostDeliveries = pgTable(
  "content_post_deliveries",
  {
    mobileUserId: uuid("mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    contentPostId: uuid("content_post_id")
      .notNull()
      .references(() => contentPosts.id, { onDelete: "cascade" }),
    claimedAt: timestamp("claimed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.mobileUserId, table.contentPostId] }),
    index("content_post_deliveries_expiry_idx").on(
      table.mobileUserId,
      table.expiresAt
    ),
  ]
);

/** Separate short-lived claims ensure variants of one media item do not repeat together. */
export const contentClusterDeliveries = pgTable(
  "content_cluster_deliveries",
  {
    mobileUserId: uuid("mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    duplicateClusterId: text("duplicate_cluster_id").notNull(),
    claimedAt: timestamp("claimed_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.mobileUserId, table.duplicateClusterId] }),
    index("content_cluster_deliveries_expiry_idx").on(
      table.mobileUserId,
      table.expiresAt
    ),
  ]
);

/** Idempotent viewer events back the aggregate view count used for ranking. */
export const contentPostViewEvents = pgTable(
  "content_post_view_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    contentPostId: uuid("content_post_id")
      .notNull()
      .references(() => contentPosts.id, { onDelete: "cascade" }),
    mobileUserId: uuid("mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    eventId: uuid("event_id").notNull(),
    watchedMs: integer("watched_ms").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("content_post_view_events_event_uid").on(
      table.contentPostId,
      table.mobileUserId,
      table.eventId
    ),
    index("content_post_view_events_post_created_idx").on(
      table.contentPostId,
      table.createdAt
    ),
    // Used by the per-viewer view window before the aggregate is incremented.
    index("content_post_view_events_viewer_idx").on(
      table.contentPostId,
      table.mobileUserId,
      table.createdAt
    ),
  ]
);

/** Sampled playback-quality events used to tune Clip startup and buffering. */
export const contentClipPlaybackEvents = pgTable(
  "content_clip_playback_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    contentPostId: uuid("content_post_id")
      .notNull()
      .references(() => contentPosts.id, { onDelete: "cascade" }),
    mobileUserId: uuid("mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    eventId: uuid("event_id").notNull(),
    eventType: text("event_type").notNull(),
    valueMs: integer("value_ms").notNull(),
    sourceType: text("source_type").notNull(),
    networkType: text("network_type"),
    preloaded: boolean("preloaded").notNull().default(false),
    sessionId: uuid("session_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("content_clip_playback_events_event_uid").on(
      table.contentPostId,
      table.mobileUserId,
      table.eventId
    ),
    index("content_clip_playback_events_post_created_idx").on(
      table.contentPostId,
      table.createdAt
    ),
  ]
);

/** A unique row per viewer keeps like/unlike state and counters race-safe. */
export const contentPostLikes = pgTable(
  "content_post_likes",
  {
    contentPostId: uuid("content_post_id")
      .notNull()
      .references(() => contentPosts.id, { onDelete: "cascade" }),
    mobileUserId: uuid("mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.contentPostId, table.mobileUserId] }),
    index("content_post_likes_user_created_idx").on(
      table.mobileUserId,
      table.createdAt
    ),
    index("content_post_likes_post_created_idx").on(table.contentPostId, table.createdAt.desc(), table.mobileUserId.desc()),
  ]
);

/** Moderation queue for user- and business-published content, including Clips. */
export const contentPostReports = pgTable(
  "content_post_reports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    contentPostId: uuid("content_post_id")
      .notNull()
      .references(() => contentPosts.id, { onDelete: "cascade" }),
    reporterMobileUserId: uuid("reporter_mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
    details: text("details"),
    status: text("status").notNull().default("open"),
    resolutionAction: text("resolution_action"),
    resolutionNote: text("resolution_note"),
    resolvedBy: uuid("resolved_by").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (table) => [
    unique("content_post_reports_reporter_uid").on(
      table.contentPostId,
      table.reporterMobileUserId
    ),
    index("content_post_reports_status_created_idx").on(
      table.status,
      table.createdAt
    ),
  ]
);

export const providerServiceOfferings = pgTable(
  "provider_service_offerings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    providerId: uuid("provider_id")
      .notNull()
      .references(() => providers.id, { onDelete: "cascade" }),
    categoryId: text("category_id")
      .notNull()
      .references(() => serviceCategories.id, { onDelete: "cascade" }),
    pricingStartsAt: integer("pricing_starts_at"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("provider_service_offerings_uid").on(t.providerId, t.categoryId),
  ]
);

export const providerApplications = pgTable("provider_applications", {
  id: uuid("id").defaultRandom().primaryKey(),
  businessType: text('business_type').$type<'SERVICE_PROVIDER' | 'ECOMMERCE_SELLER'>(),
  revision: integer('revision').notNull().default(0),
  shopDraft: jsonb('shop_draft').$type<import('@anticlock/contracts').ShopApplicationDraft>(),
  mobileUserId: uuid("mobile_user_id")
    .notNull()
    .references(() => mobileUsers.id, { onDelete: "cascade" }),
  providerKind: text("provider_kind").notNull().default("business"),
  status: text("status").notNull().default("draft"),
  referrerId: uuid("referrer_id").references(() => mobileUsers.id, { onDelete: 'set null' }),
  submissionSource: text("submission_source").$type<'direct' | 'influencer'>().notNull().default('direct'),
  intendedOwnerId: uuid("intended_owner_id").references(() => mobileUsers.id, { onDelete: 'set null' }),
  ownerInviteState: text("owner_invite_state").$type<'pending' | 'accepted' | 'declined' | 'revoked'>(),
  ownerInviteExpiresAt: timestamp("owner_invite_expires_at", { withTimezone: true }),
  referralVersion: integer("referral_version").notNull().default(1),
  influencerConfirmedVersion: integer("influencer_confirmed_version"),
  businessPlanId: text('business_plan_id').$type<import('@anticlock/contracts').BusinessPlanId>(),
  publicationAmountPaise: integer("publication_amount_paise"),
  publicationPaymentVerifiedAt: timestamp("publication_payment_verified_at", { withTimezone: true }),
  publicationVisibility: text("publication_visibility").$type<'private' | 'public'>().notNull().default('private'),
  commonPayload: jsonb("common_payload").$type<Record<string, unknown>>(),
  dynamicPayload: jsonb("dynamic_payload").$type<Record<string, unknown>>(),
  workflowSnapshot: jsonb("workflow_snapshot").$type<import("@anticlock/contracts").ProviderServiceWorkflowSnapshot>(),
  reviewNotes: text("review_notes"),
  infoRequestMessage: text("info_request_message"),
  providerId: uuid("provider_id").references(() => providers.id, {
    onDelete: "set null",
  }),
  submittedAt: timestamp("submitted_at", { withTimezone: true }),
  reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
  reviewedBy: uuid("reviewed_by").references(() => users.id, {
    onDelete: "set null",
  }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const providerApplicationServices = pgTable(
  "provider_application_services",
  {
    applicationId: uuid("application_id")
      .notNull()
      .references(() => providerApplications.id, { onDelete: "cascade" }),
    categoryId: text("category_id")
      .notNull()
      .references(() => serviceCategories.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.applicationId, t.categoryId] })]
);

export const providerApplicationDocuments = pgTable(
  "provider_application_documents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    applicationId: uuid("application_id")
      .notNull()
      .references(() => providerApplications.id, { onDelete: "cascade" }),
    fieldKey: text("field_key").notNull(),
    mediaAssetId: uuid("media_asset_id")
      .notNull()
      .references(() => mediaAssets.id, { onDelete: "cascade" }),
    aadhaarEncrypted: text("aadhaar_encrypted"),
    applicantId: uuid("applicant_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("provider_application_documents_field_uid").on(
      t.applicationId,
      t.fieldKey
    ),
  ]
);

export const assistantConversations = pgTable("assistant_conversations", {
  id: uuid("id").defaultRandom().primaryKey(),
  mobileUserId: uuid("mobile_user_id")
    .notNull()
    .references(() => mobileUsers.id, { onDelete: "cascade" }),
  title: text("title"),
  personaVersion: text("persona_version").notNull().default("1"),
  status: text("status").notNull().default("active"),
  lastResponseId: text("last_response_id"),
  currentScreen: text("current_screen"),
  metadata: jsonb("metadata").$type<Record<string, unknown>>(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  archivedAt: timestamp("archived_at", { withTimezone: true }),
});

export const assistantMessages = pgTable("assistant_messages", {
  id: uuid("id").defaultRandom().primaryKey(),
  conversationId: uuid("conversation_id")
    .notNull()
    .references(() => assistantConversations.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  content: text("content"),
  toolCalls: jsonb("tool_calls").$type<unknown[]>(),
  toolResults: jsonb("tool_results").$type<unknown[]>(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const assistantAnalyticsEvents = pgTable("assistant_analytics_events", {
  id: uuid("id").defaultRandom().primaryKey(),
  mobileUserId: uuid("mobile_user_id")
    .notNull()
    .references(() => mobileUsers.id, { onDelete: "cascade" }),
  conversationId: uuid("conversation_id").references(
    () => assistantConversations.id,
    { onDelete: "set null" }
  ),
  type: text("type").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

/** Raw per-user behavior events for Genie personalization (isolated by user). */
export const userBehaviorEvents = pgTable(
  "user_behavior_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    mobileUserId: uuid("mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    idempotencyKey: text("idempotency_key"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("user_behavior_events_idempotency_idx").on(
      table.mobileUserId,
      table.idempotencyKey
    ),
    index("user_behavior_events_user_created_idx").on(
      table.mobileUserId,
      table.createdAt
    ),
  ]
);

export const userPreferenceSettings = pgTable("user_preference_settings", {
  mobileUserId: uuid("mobile_user_id")
    .primaryKey()
    .references(() => mobileUsers.id, { onDelete: "cascade" }),
  personalizationEnabled: boolean("personalization_enabled")
    .notNull()
    .default(true),
  explicitPrefs: jsonb("explicit_prefs")
    .$type<Record<string, unknown>>()
    .notNull()
    .default({}),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const userPreferenceScores = pgTable(
  "user_preference_scores",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    mobileUserId: uuid("mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id").notNull(),
    score: doublePrecision("score").notNull().default(0),
    confidence: doublePrecision("confidence").notNull().default(0),
    evidenceCount: integer("evidence_count").notNull().default(0),
    lastInteractionAt: timestamp("last_interaction_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("user_preference_scores_user_entity_uidx").on(
      table.mobileUserId,
      table.entityType,
      table.entityId
    ),
    index("user_preference_scores_user_score_idx").on(
      table.mobileUserId,
      table.score
    ),
  ]
);

/** Server-managed interest choices shown in mobile onboarding and settings. */
export const interestOptions = pgTable(
  "interest_options",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    imageUrl: text("image_url"),
    sortOrder: integer("sort_order").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("interest_options_active_order_idx").on(
      table.isActive,
      table.sortOrder
    ),
  ]
);

/** Explicit user choices; separate from inferred Genie preference scores. */
export const mobileUserInterests = pgTable(
  "mobile_user_interests",
  {
    mobileUserId: uuid("mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    interestId: text("interest_id")
      .notNull()
      .references(() => interestOptions.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.mobileUserId, table.interestId] }),
    index("mobile_user_interests_interest_idx").on(table.interestId),
  ]
);

/** Bookings table for end-to-end booking flow */
export const bookings = pgTable(
  "bookings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    mobileUserId: uuid("mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    providerId: uuid("provider_id").references(() => providers.id, {
      onDelete: "set null",
    }),
    categoryId: text("category_id").references(() => serviceCategories.id, {
      onDelete: "set null",
    }),
    category: text("category").notNull(),
    status: text("status").notNull().default("pending"),
    serviceMode: text("service_mode").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    durationMinutes: integer("duration_minutes"),
    amount: integer("amount"),
    paymentStatus: text("payment_status").notNull().default("pending"),
    creditDiscountPaise: integer("credit_discount_paise"),
    creditPayablePaise: integer("credit_payable_paise"),
    creditStatus: text("credit_status").$type<"reserved" | "applied" | "released" | "restored">(),
    creditReservationExpiresAt: timestamp("credit_reservation_expires_at", { withTimezone: true }),
    paymentHoldUntil: timestamp("payment_hold_until", { withTimezone: true }),
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull(),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    reminderSentAt: timestamp("reminder_sent_at", { withTimezone: true }),
  },
  (table) => [
    index("bookings_user_starts_idx").on(table.mobileUserId, table.startsAt),
    index("bookings_provider_starts_idx").on(table.providerId, table.startsAt),
    index("bookings_status_starts_idx").on(table.status, table.startsAt),
  ]
);

/** Product categories for shop */
export const productCategories = pgTable(
  "product_categories",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    description: text("description"),
    imageUrl: text("image_url"),
    sortOrder: integer("sort_order").notNull().default(0),
    status: text("status").notNull().default("published"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("product_categories_status_sort_idx").on(table.status, table.sortOrder)]
);

/** Products for shop */
export const products = pgTable(
  "products",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => productCategories.id, { onDelete: "cascade" }),
    slug: text("slug").notNull().unique(),
    name: text("name").notNull(),
    description: text("description"),
    price: integer("price").notNull(),
    compareAtPrice: integer("compare_at_price"),
    inventory: integer("inventory").notNull().default(0),
    fulfillmentType: text("fulfillment_type").$type<"unclassified" | "physical" | "digital">().notNull().default("unclassified"),
    status: text("status").notNull().default("draft"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    ownerMobileUserId: uuid("owner_mobile_user_id").references(
      () => mobileUsers.id,
      { onDelete: "set null" },
    ),
    authorMobileUserId: uuid("author_mobile_user_id").references(
      () => mobileUsers.id,
      { onDelete: "set null" },
    ),
    authorProviderId: uuid("author_provider_id").references(
      () => providers.id,
      { onDelete: "set null" },
    ),
    reviewStatus: text("review_status").notNull().default("approved"),
    requestedVisibility: text("requested_visibility").notNull().default("public"),
    reviewReason: text("review_reason"),
    reviewVersion: integer("review_version").notNull().default(1),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("products_category_status_idx").on(table.categoryId, table.status),
    index("products_slug_idx").on(table.slug),
    index("products_owner_updated_idx").on(table.ownerMobileUserId, table.updatedAt),
    index("products_review_created_idx").on(table.reviewStatus, table.createdAt),
  ]
);

/** Product images linking to media assets */
export const productImages = pgTable(
  "product_images",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    productId: uuid("product_id")
      .notNull()
      .references(() => products.id, { onDelete: "cascade" }),
    mediaAssetId: uuid("media_asset_id")
      .notNull()
      .references(() => mediaAssets.id, { onDelete: "cascade" }),
    alt: text("alt"),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [
    index("product_images_product_idx").on(table.productId, table.sortOrder),
  ]
);

/** User-created Explore events. Events are deliberately separate from Trips. */
export const exploreEvents = pgTable(
  "explore_events",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ownerMobileUserId: uuid("owner_mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    authorMobileUserId: uuid("author_mobile_user_id").references(
      () => mobileUsers.id,
      { onDelete: "cascade" },
    ),
    authorProviderId: uuid("author_provider_id").references(
      () => providers.id,
      { onDelete: "cascade" },
    ),
    title: text("title").notNull(),
    description: text("description").notNull(),
    categoryId: text("category_id")
      .notNull()
      .references(() => serviceCategories.id, { onDelete: "restrict" }),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    timezone: text("timezone").notNull(),
    venueType: text("venue_type").notNull(),
    location: jsonb("location").$type<{
      name: string;
      address: string;
      latitude?: number;
      longitude?: number;
    }>(),
    onlineUrl: text("online_url"),
    ticketType: text("ticket_type").notNull(),
    capacity: integer("capacity").notNull(),
    registrationCount: integer("registration_count").notNull().default(0),
    price: integer("price").notNull().default(0),
    currency: text("currency").notNull().default("INR"),
    contact: jsonb("contact").$type<{
      name: string;
      email?: string;
      phone?: string;
    }>().notNull(),
    requestedVisibility: text("requested_visibility").notNull(),
    reviewStatus: text("review_status").notNull().default("draft"),
    reviewReason: text("review_reason"),
    reviewVersion: integer("review_version").notNull().default(1),
    challengeId: uuid("challenge_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("explore_events_review_created_idx").on(table.reviewStatus, table.createdAt),
    index("explore_events_owner_updated_idx").on(table.ownerMobileUserId, table.updatedAt),
    index("explore_events_category_start_idx").on(table.categoryId, table.startsAt),
    index("explore_events_start_idx").on(table.startsAt),
  ],
);

export const exploreEventMedia = pgTable(
  "explore_event_media",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => exploreEvents.id, { onDelete: "cascade" }),
    mediaAssetId: uuid("media_asset_id")
      .notNull()
      .references(() => mediaAssets.id, { onDelete: "cascade" }),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [
    unique("explore_event_media_asset_uidx").on(table.eventId, table.mediaAssetId),
    index("explore_event_media_event_idx").on(table.eventId, table.sortOrder),
  ],
);

export const exploreEventRegistrations = pgTable(
  "explore_event_registrations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    eventId: uuid("event_id")
      .notNull()
      .references(() => exploreEvents.id, { onDelete: "cascade" }),
    mobileUserId: uuid("mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("registered"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  },
  (table) => [
    unique("explore_event_registration_uidx").on(table.eventId, table.mobileUserId),
    index("explore_event_registration_user_idx").on(table.mobileUserId, table.createdAt),
  ],
);

export const exploreSaves = pgTable(
  "explore_saves",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    mobileUserId: uuid("mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("explore_save_user_entity_uidx").on(table.mobileUserId, table.entityType, table.entityId),
    index("explore_save_user_created_idx").on(table.mobileUserId, table.createdAt),
    check("explore_saves_entity_type_check", sql`${table.entityType} IN ('event', 'product', 'clip')`),
  ],
);

/** Orders table for shop checkout and fulfillment */
export const orders = pgTable(
  "orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    orderNumber: text("order_number").notNull().unique(),
    mobileUserId: uuid("mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    items: jsonb("items").$type<Record<string, unknown>[]>().notNull(),
    subtotal: integer("subtotal").notNull(),
    shipping: integer("shipping").notNull(),
    tax: integer("tax").notNull(),
    total: integer("total").notNull(),
    shippingAddress: jsonb("shipping_address")
      .$type<Record<string, unknown>>()
      .notNull(),
    status: text("status").notNull().default("pending"),
    paymentStatus: text("payment_status").notNull().default("pending"),
    paymentHoldUntil: timestamp("payment_hold_until", { withTimezone: true }),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [
    index("orders_user_created_idx").on(table.mobileUserId, table.createdAt),
    index("orders_status_created_idx").on(table.status, table.createdAt),
    index("orders_number_idx").on(table.orderNumber),
  ]
);

/** Notifications for mobile push + inbox */
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    mobileUserId: uuid("mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>(),
    pushDelivery: jsonb("push_delivery").$type<{ status: string; accepted?: number; failed?: number; errors?: string[]; attemptedAt?: string }>(),
    readAt: timestamp("read_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("notifications_user_created_idx").on(
      table.mobileUserId,
      table.createdAt,
    ),
    index("notifications_user_unread_idx").on(
      table.mobileUserId,
      table.readAt,
    ),
    index('notifications_group_push_queue_idx').on(table.createdAt).where(
      sql`${table.data}->>'kind' = 'group_message' AND ${table.pushDelivery}->>'status' IN ('queued', 'sending')`,
    ),
  ],
);

// Retain exact-message receipts even when the signed Stream webhook arrives later.
export const messageNotificationReads = pgTable('message_notification_reads', {
  mobileUserId: uuid('mobile_user_id').notNull().references(() => mobileUsers.id, { onDelete: 'cascade' }),
  channelId: text('channel_id').notNull(),
  messageId: text('message_id').notNull(),
  readAt: timestamp('read_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [primaryKey({ columns: [table.mobileUserId, table.channelId, table.messageId] })]);

export const deviceTokens = pgTable(
  "device_tokens",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    mobileUserId: uuid("mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    token: text("token").notNull(),
    sessionId: uuid("session_id"),
    platform: text("platform").notNull(),
    supportsGroupChat: boolean("supports_group_chat").notNull().default(false),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("device_tokens_token_uid").on(table.token),
    index("device_tokens_user_idx").on(table.mobileUserId),
  ],
);

/** Communities */
export const communities = pgTable(
  "communities",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    ownerId: uuid("owner_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    slug: text("slug").notNull().unique(),
    description: text("description"),
    imageUrl: text("image_url"),
    coverUrl: text("cover_url"),
    memberCount: integer("member_count").notNull().default(1),
    postCount: integer("post_count").notNull().default(0),
    tags: jsonb("tags").$type<string[]>().notNull().default([]),
    status: text("status").notNull().default("published"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    suspendedAt: timestamp("suspended_at", { withTimezone: true }),
  },
  (table) => [
    index("communities_status_created_idx").on(table.status, table.createdAt),
  ],
);

export const communityMembers = pgTable(
  "community_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    communityId: uuid("community_id")
      .notNull()
      .references(() => communities.id, { onDelete: "cascade" }),
    mobileUserId: uuid("mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    role: text("role").notNull().default("member"),
    joinedAt: timestamp("joined_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("community_members_uid").on(table.communityId, table.mobileUserId),
    index("community_members_user_idx").on(table.mobileUserId),
    index("community_members_community_joined_idx").on(
      table.communityId,
      table.joinedAt,
    ),
  ],
);

export const communityPosts = pgTable(
  "community_posts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    communityId: uuid("community_id")
      .notNull()
      .references(() => communities.id, { onDelete: "cascade" }),
    authorId: uuid("author_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    mediaAssetId: uuid("media_asset_id").references(() => mediaAssets.id, {
      onDelete: "set null",
    }),
    likeCount: integer("like_count").notNull().default(0),
    commentCount: integer("comment_count").notNull().default(0),
    status: text("status").notNull().default("visible"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
  },
  (table) => [
    index("community_posts_community_created_idx").on(
      table.communityId,
      table.createdAt,
    ),
    index("community_posts_author_idx").on(table.authorId),
  ],
);

export const communityPostLikes = pgTable(
  "community_post_likes",
  {
    postId: uuid("post_id")
      .notNull()
      .references(() => communityPosts.id, { onDelete: "cascade" }),
    mobileUserId: uuid("mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.postId, table.mobileUserId] }),
    index("community_post_likes_user_created_idx").on(
      table.mobileUserId,
      table.createdAt,
    ),
  ],
);

export const communityPostComments = pgTable(
  "community_post_comments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    postId: uuid("post_id")
      .notNull()
      .references(() => communityPosts.id, { onDelete: "cascade" }),
    authorId: uuid("author_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    content: text("content").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("community_post_comments_post_created_idx").on(
      table.postId,
      table.createdAt,
    ),
  ],
);

export const communityPostReports = pgTable(
  "community_post_reports",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    postId: uuid("post_id")
      .notNull()
      .references(() => communityPosts.id, { onDelete: "cascade" }),
    reporterMobileUserId: uuid("reporter_mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    reason: text("reason").notNull(),
    details: text("details"),
    status: text("status").notNull().default("open"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
  },
  (table) => [
    unique("community_post_reports_reporter_uid").on(
      table.postId,
      table.reporterMobileUserId,
    ),
    index("community_post_reports_status_created_idx").on(
      table.status,
      table.createdAt,
    ),
  ],
);

/** Courses */
export const courses = pgTable(
  "courses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    shortDescription: text("short_description").notNull(),
    description: text("description").notNull(),
    difficulty: text("difficulty").notNull(),
    durationHours: integer("duration_hours").notNull(),
    price: integer("price").notNull(),
    compareAtPrice: integer("compare_at_price"),
    imageId: uuid("image_id").references(() => mediaAssets.id, {
      onDelete: "set null",
    }),
    instructorName: text("instructor_name").notNull(),
    instructorBio: text("instructor_bio"),
    learningOutcomes: jsonb("learning_outcomes")
      .$type<string[]>()
      .notNull()
      .default([]),
    prerequisites: jsonb("prerequisites")
      .$type<string[]>()
      .notNull()
      .default([]),
    status: text("status").notNull().default("draft"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    publishedAt: timestamp("published_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("courses_slug_uidx").on(table.slug),
    index("courses_status_created_idx").on(table.status, table.createdAt),
    index("courses_difficulty_status_idx").on(table.difficulty, table.status),
  ],
);

export const courseLessons = pgTable(
  "course_lessons",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    moduleNumber: integer("module_number").notNull(),
    moduleName: text("module_name").notNull(),
    lessonNumber: integer("lesson_number").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    type: text("type").notNull(),
    durationMinutes: integer("duration_minutes"),
    contentUrl: text("content_url"),
    contentText: text("content_text"),
    mediaId: uuid("media_id").references(() => mediaAssets.id, {
      onDelete: "set null",
    }),
    sortOrder: integer("sort_order").notNull().default(0),
    isFree: boolean("is_free").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("course_lessons_course_sort_idx").on(table.courseId, table.sortOrder),
  ],
);

export const courseEnrollments = pgTable(
  "course_enrollments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    mobileUserId: uuid("mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("active"),
    paymentStatus: text("payment_status").notNull().default("pending"),
    paymentAmount: integer("payment_amount").notNull(),
    progress: jsonb("progress").$type<unknown[]>().notNull().default([]),
    completedLessonsCount: integer("completed_lessons_count").notNull().default(0),
    totalLessonsCount: integer("total_lessons_count").notNull().default(0),
    lastAccessedAt: timestamp("last_accessed_at", { withTimezone: true }),
    enrolledAt: timestamp("enrolled_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("course_enrollments_uid").on(table.courseId, table.mobileUserId),
    index("course_enrollments_user_idx").on(table.mobileUserId),
  ],
);

/** Trips */
export const trips = pgTable(
  "trips",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description").notNull(),
    destination: text("destination").notNull(),
    durationDays: integer("duration_days").notNull(),
    basePrice: integer("base_price").notNull(),
    maxGroupSize: integer("max_group_size").notNull(),
    itinerary: jsonb("itinerary").$type<unknown[]>().notNull(),
    inclusions: jsonb("inclusions").$type<string[]>().notNull().default([]),
    exclusions: jsonb("exclusions").$type<string[]>().notNull().default([]),
    difficulty: text("difficulty").notNull(),
    imageIds: jsonb("image_ids").$type<string[]>().notNull().default([]),
    status: text("status").notNull().default("draft"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("trips_slug_uidx").on(table.slug),
    index("trips_destination_status_idx").on(table.destination, table.status),
    index("trips_status_created_idx").on(table.status, table.createdAt),
  ],
);

export const tripBookings = pgTable(
  "trip_bookings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    bookingNumber: text("booking_number").notNull().unique(),
    tripId: uuid("trip_id")
      .notNull()
      .references(() => trips.id, { onDelete: "cascade" }),
    mobileUserId: uuid("mobile_user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    startDate: timestamp("start_date", { withTimezone: true }).notNull(),
    numberOfTravelers: integer("number_of_travelers").notNull(),
    totalPrice: integer("total_price").notNull(),
    status: text("status").notNull().default("pending"),
    paymentStatus: text("payment_status").notNull().default("pending"),
    travelerDetails: jsonb("traveler_details")
      .$type<Record<string, unknown>[]>()
      .notNull(),
    specialRequests: text("special_requests"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
  },
  (table) => [
    index("trip_bookings_trip_start_idx").on(table.tripId, table.startDate),
    index("trip_bookings_user_created_idx").on(
      table.mobileUserId,
      table.createdAt,
    ),
    index("trip_bookings_status_created_idx").on(table.status, table.createdAt),
    index("trip_bookings_number_idx").on(table.bookingNumber),
  ],
);

/** Server-owned phone authentication. No plaintext phone/code is persisted here. */
export const otpPhoneStates = pgTable('otp_phone_states', {
  phoneHash: text('phone_hash').primaryKey(),
  activeRequestId: uuid('active_request_id'),
  lastSentAt: timestamp('last_sent_at', { withTimezone: true }),
  failedAttempts: integer('failed_attempts').notNull().default(0),
  lockedUntil: timestamp('locked_until', { withTimezone: true }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
export const otpChallenges = pgTable('otp_challenges', {
  id: uuid('id').primaryKey(), phoneHash: text('phone_hash').notNull(), codeHash: text('code_hash').notNull(),
  deviceHash: text('device_hash'), status: text('status').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [index('otp_challenges_phone_idx').on(table.phoneHash), index('otp_challenges_expiry_idx').on(table.expiresAt)]);
export const otpRateLimits = pgTable('otp_rate_limits', {
  id: text('id').primaryKey(), count: integer('count').notNull(), resetAt: timestamp('reset_at', { withTimezone: true }).notNull(),
}, table => [index('otp_rate_limits_reset_idx').on(table.resetAt)]);
export const mobileAuthSessions = pgTable('mobile_auth_sessions', {
  id: uuid('id').primaryKey(), userId: uuid('user_id').notNull().references(() => mobileUsers.id, { onDelete: 'cascade' }),
  deviceHash: text('device_hash'), ipHash: text('ip_hash'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(), revokedAt: timestamp('revoked_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, table => [index('mobile_auth_sessions_user_idx').on(table.userId), index('mobile_auth_sessions_expiry_idx').on(table.expiresAt)]);

/** Private fitness data. Only ownership/date/state metadata is stored outside encrypted payloads. */
export const fitnessProfiles = pgTable("fitness_profiles", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .unique()
    .references(() => mobileUsers.id, { onDelete: "cascade" }),
  status: text("status").notNull().default("draft"),
  remindersEnabled: boolean("reminders_enabled").notNull().default(false),
  encryptedData: text("encrypted_data").notNull(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
function fitnessPrivateLogTable(name: string) {
  return pgTable(
    name,
    {
      id: uuid("id").defaultRandom().primaryKey(),
      userId: uuid("user_id")
        .notNull()
        .references(() => mobileUsers.id, { onDelete: "cascade" }),
      date: text("date").notNull(),
      encryptedData: text("encrypted_data").notNull(),
      clientRequestId: uuid("client_request_id"),
      createdAt: timestamp("created_at", { withTimezone: true })
        .notNull()
        .defaultNow(),
      updatedAt: timestamp("updated_at", { withTimezone: true })
        .notNull()
        .defaultNow(),
    },
    (table) => [
      index(`${name}_user_date_idx`).on(table.userId, table.date),
      uniqueIndex(`${name}_user_request_uidx`).on(
        table.userId,
        table.clientRequestId
      ),
    ]
  );
}
export const fitnessGoals = fitnessPrivateLogTable("fitness_goals");
export const workoutLogs = fitnessPrivateLogTable("workout_logs");
export const mealLogs = fitnessPrivateLogTable("meal_logs");
export const waterLogs = fitnessPrivateLogTable("water_logs");
export const habitLogs = fitnessPrivateLogTable("habit_logs");
export const sleepLogs = fitnessPrivateLogTable("sleep_logs");
export const stepLogs = fitnessPrivateLogTable("step_logs");
export const bodyMeasurements = fitnessPrivateLogTable("body_measurements");
export const exerciseLogs = pgTable(
  "exercise_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    workoutLogId: uuid("workout_log_id")
      .notNull()
      .references(() => workoutLogs.id, { onDelete: "cascade" }),
    encryptedData: text("encrypted_data").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("exercise_logs_workout_idx").on(table.workoutLogId)]
);
export const foodItems = pgTable(
  "food_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id").references(() => mobileUsers.id, {
      onDelete: "cascade",
    }),
    source: text("source").notNull().default("custom"),
    encryptedData: text("encrypted_data").notNull(),
    clientRequestId: uuid("client_request_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("food_items_user_idx").on(table.userId),
    uniqueIndex("food_items_user_request_uidx").on(
      table.userId,
      table.clientRequestId
    ),
  ]
);
export const fitnessRecipes = pgTable(
  "fitness_recipes",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    encryptedData: text("encrypted_data").notNull(),
    clientRequestId: uuid("client_request_id"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("fitness_recipes_user_idx").on(table.userId),
    uniqueIndex("fitness_recipes_user_request_uidx").on(
      table.userId,
      table.clientRequestId
    ),
  ]
);
export const workoutTemplates = pgTable("workout_templates", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  content: jsonb("content").$type<Record<string, unknown>>().notNull(),
  status: text("status").notNull().default("published"),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
export const fitnessPlans = pgTable(
  "fitness_plans",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    providerId: uuid("provider_id").references(() => providers.id, {
      onDelete: "set null",
    }),
    title: text("title").notNull(),
    status: text("status").notNull().default("active"),
    currentVersion: integer("current_version").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("fitness_plans_user_idx").on(table.userId)]
);
export const fitnessPlanVersions = pgTable(
  "fitness_plan_versions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    planId: uuid("plan_id")
      .notNull()
      .references(() => fitnessPlans.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    authorUserId: uuid("author_user_id").references(() => mobileUsers.id, {
      onDelete: "set null",
    }),
    authorProviderId: uuid("author_provider_id").references(
      () => providers.id,
      { onDelete: "set null" }
    ),
    encryptedData: text("encrypted_data").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("fitness_plan_versions_revision_uidx").on(
      table.planId,
      table.version
    ),
  ]
);
export const healthConsents = pgTable(
  "health_consents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    providerId: uuid("provider_id")
      .notNull()
      .references(() => providers.id, { onDelete: "cascade" }),
    scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
    resourceIds: jsonb("resource_ids").$type<string[]>().notNull().default([]),
    status: text("status").notNull().default("active"),
    grantedAt: timestamp("granted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("health_consents_user_provider_idx").on(
      table.userId,
      table.providerId
    ),
  ]
);
export const providerClientRelationships = pgTable(
  "provider_client_relationships",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    providerId: uuid("provider_id")
      .notNull()
      .references(() => providers.id, { onDelete: "cascade" }),
    bookingId: uuid("booking_id").references(() => bookings.id, {
      onDelete: "cascade",
    }),
    status: text("status").notNull().default("active"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    uniqueIndex("provider_client_relationships_pair_uidx").on(
      table.userId,
      table.providerId
    ),
  ]
);
export const fitnessConsultations = pgTable(
  "fitness_consultations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    providerId: uuid("provider_id")
      .notNull()
      .references(() => providers.id, { onDelete: "cascade" }),
    bookingId: uuid("booking_id")
      .unique()
      .references(() => bookings.id, { onDelete: "set null" }),
    status: text("status").notNull().default("scheduled"),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    mode: text("mode").notNull().default("audio"),
    encryptedData: text("encrypted_data"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("fitness_consultations_user_idx").on(table.userId)]
);
export const progressMedia = pgTable(
  "progress_media",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => mobileUsers.id, { onDelete: "cascade" }),
    purpose: text("purpose").notNull(),
    kind: text("kind").notNull(),
    storageProvider: text("storage_provider").notNull(),
    storageKey: text("storage_key").notNull(),
    bucket: text("bucket").notNull(),
    contentType: text("content_type").notNull(),
    byteSize: integer("byte_size").notNull(),
    clientRequestId: uuid("client_request_id"),
    encryptedData: text("encrypted_data"),
    status: text("status").notNull().default("ready"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [
    index("progress_media_user_idx").on(table.userId),
    uniqueIndex("progress_media_user_request_uidx").on(
      table.userId,
      table.clientRequestId
    ),
  ]
);

/** Shared external catalog request budget; contains no customer or health information. */
export const fitnessCatalogLimits = pgTable('fitness_catalog_limits', {
  id:text('id').primaryKey(), count:integer('count').notNull(), resetAt:timestamp('reset_at',{withTimezone:true}).notNull(),
});

export * from "./groupChatSchema.js";
export * from "./chatPollSchema.js";
export * from "./chatLocationSchema.js";
export * from "./liveSchema.js";
export * from "./liveProgrammingSchema.js";
