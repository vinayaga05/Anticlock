import { Hono } from "hono";
import { and, count, desc, eq, isNull, max, min, or, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "../db/client.js";
import {
  contentPostLikes,
  contentPosts,
  contentPostViewEvents,
  mediaAssets,
  mobileUsers,
} from "../db/schema.js";
import { httpError } from "../lib/httpError.js";
import { mediaService } from "../media/MediaService.js";
import { requirePermission, type AppEnv } from "../middleware/auth.js";

export const adminAppUserContentRoutes = new Hono<AppEnv>();
const uuid = z
  .string()
  .uuid()
  .transform((value) => value.toLowerCase());
const pageQuery = z.object({
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(25),
});
const person = {
  id: mobileUsers.id,
  displayName: mobileUsers.displayName,
  handle: mobileUsers.handle,
};
const reader = requirePermission("users.read", "media.read");

adminAppUserContentRoutes.use("*", async (c, next) => {
  c.header("Cache-Control", "private, no-store");
  if (c.get("auth")?.kind !== "admin") {
    return c.json(
      { error: { code: "forbidden", message: "Admin session required" } },
      403
    );
  }
  await next();
});

function mobileUploads(userId: string) {
  // These namespaces are created by authenticated mobile uploads. Admin
  // entity hints are never used to infer a mobile owner.
  return and(
    isNull(mediaAssets.createdBy),
    or(
      sql`starts_with(${
        mediaAssets.storageKey
      }, ${`public/content-${userId}/`})`,
      sql`starts_with(${
        mediaAssets.storageKey
      }, ${`private/content-${userId}/`})`,
      sql`starts_with(${
        mediaAssets.storageKey
      }, ${`public/avatars/${userId}/`})`
    )
  );
}

function pagination<T>(rows: T[], { page, limit }: z.infer<typeof pageQuery>) {
  return {
    data: rows.slice(0, limit),
    meta: { page, hasMore: rows.length > limit },
  };
}

async function userExists(id: string) {
  const [user] = await db
    .select({ id: mobileUsers.id })
    .from(mobileUsers)
    .where(eq(mobileUsers.id, id))
    .limit(1);
  return Boolean(user);
}

const notFound = (message: string) => ({
  error: { code: "not_found", message },
});

adminAppUserContentRoutes.get("/:id/media", reader, async (c) => {
  try {
    const id = uuid.parse(c.req.param("id"));
    const pager = pageQuery.parse(c.req.query());
    const kind = z
      .enum(["all", "image", "video"])
      .default("all")
      .parse(c.req.query("kind"));
    if (!(await userExists(id)))
      return c.json(notFound("App user not found"), 404);
    const rows = await db
      .select({
        id: mediaAssets.id,
        kind: mediaAssets.kind,
        filename: mediaAssets.originalFilename,
        createdAt: mediaAssets.createdAt,
        status: mediaAssets.processingStatus,
        accessLevel: mediaAssets.accessLevel,
        archivedAt: mediaAssets.archivedAt,
      })
      .from(mediaAssets)
      .where(
        and(
          mobileUploads(id),
          isNull(mediaAssets.sourceMediaId),
          isNull(mediaAssets.deletedAt),
          kind === "all"
            ? or(eq(mediaAssets.kind, "image"), eq(mediaAssets.kind, "video"))
            : eq(mediaAssets.kind, kind)
        )
      )
      .orderBy(desc(mediaAssets.createdAt), desc(mediaAssets.id))
      .limit(pager.limit + 1)
      .offset((pager.page - 1) * pager.limit);
    return c.json(pagination(rows, pager));
  } catch (error) {
    const { status, body } = httpError(error, "admin-app-user-media");
    return c.json(body, status);
  }
});

adminAppUserContentRoutes.get("/:id/media/:mediaId", reader, async (c) => {
  try {
    const id = uuid.parse(c.req.param("id"));
    const mediaId = uuid.parse(c.req.param("mediaId"));
    const [allowed] = await db
      .select({ id: mediaAssets.id })
      .from(mediaAssets)
      .where(
        and(
          eq(mediaAssets.id, mediaId),
          isNull(mediaAssets.deletedAt),
          or(
            mobileUploads(id),
            sql`exists (select 1 from ${contentPosts}
          where ${contentPosts.createdByMobileUserId} = ${id}
          and (${contentPosts.mediaIds} @> ${JSON.stringify([mediaId])}::jsonb
            or ${contentPosts.thumbnailMediaId} = ${mediaId}))`
          )
        )
      )
      .limit(1);
    if (!allowed || !(await userExists(id)))
      return c.json(notFound("Media not found for this user"), 404);
    const { asset, streamPlayerUrl } = await mediaService.get(
      c.get("auth"),
      mediaId
    );
    return c.json({
      data: {
        kind: asset.kind,
        filename: asset.originalFilename,
        src:
          asset.storageProvider === "stream" && asset.kind === "video"
            ? null
            : asset.deliveryUrl,
        poster: asset.thumbnailUrl,
        streamPlayerUrl,
      },
    });
  } catch (error) {
    const { status, body } = httpError(error, "admin-app-user-media-preview");
    return c.json(body, status);
  }
});

adminAppUserContentRoutes.get("/:id/posts", reader, async (c) => {
  try {
    const id = uuid.parse(c.req.param("id"));
    const pager = pageQuery.parse(c.req.query());
    if (!(await userExists(id)))
      return c.json(notFound("App user not found"), 404);
    const rows = await db
      .select({
        id: contentPosts.id,
        format: contentPosts.format,
        mediaType: contentPosts.mediaType,
        caption: contentPosts.caption,
        mediaIds: contentPosts.mediaIds,
        status: contentPosts.status,
        visibility: contentPosts.visibility,
        publishedAt: contentPosts.publishedAt,
        likeCount: contentPosts.likeCount,
        viewCount: contentPosts.viewCount,
      })
      .from(contentPosts)
      .where(eq(contentPosts.createdByMobileUserId, id))
      .orderBy(desc(contentPosts.publishedAt), desc(contentPosts.id))
      .limit(pager.limit + 1)
      .offset((pager.page - 1) * pager.limit);
    return c.json(pagination(rows, pager));
  } catch (error) {
    const { status, body } = httpError(error, "admin-app-user-posts");
    return c.json(body, status);
  }
});

adminAppUserContentRoutes.get(
  "/:id/posts/:postId/engagement",
  reader,
  async (c) => {
    try {
      const id = uuid.parse(c.req.param("id"));
      const postId = uuid.parse(c.req.param("postId"));
      const pager = pageQuery.parse(c.req.query());
      const kind = z.enum(["likes", "views"]).parse(c.req.query("kind"));
      const [post] = await db
        .select({
          likes: contentPosts.likeCount,
          views: contentPosts.viewCount,
        })
        .from(contentPosts)
        .where(
          and(
            eq(contentPosts.id, postId),
            eq(contentPosts.createdByMobileUserId, id)
          )
        )
        .limit(1);
      if (!post) return c.json(notFound("Post not found for this user"), 404);

      const offset = (pager.page - 1) * pager.limit;
      const rows =
        kind === "likes"
          ? await db
              .select({ ...person, likedAt: contentPostLikes.createdAt })
              .from(contentPostLikes)
              .innerJoin(
                mobileUsers,
                eq(contentPostLikes.mobileUserId, mobileUsers.id)
              )
              .where(eq(contentPostLikes.contentPostId, postId))
              .orderBy(desc(contentPostLikes.createdAt), desc(mobileUsers.id))
              .limit(pager.limit + 1)
              .offset(offset)
          : await db
              .select({
                ...person,
                firstViewedAt: min(contentPostViewEvents.createdAt),
                lastViewedAt: max(contentPostViewEvents.createdAt),
                recordedViews: count(),
              })
              .from(contentPostViewEvents)
              .innerJoin(
                mobileUsers,
                eq(contentPostViewEvents.mobileUserId, mobileUsers.id)
              )
              .where(eq(contentPostViewEvents.contentPostId, postId))
              .groupBy(mobileUsers.id)
              .orderBy(
                desc(max(contentPostViewEvents.createdAt)),
                desc(mobileUsers.id)
              )
              .limit(pager.limit + 1)
              .offset(offset);

      return c.json({ ...pagination([...rows], pager), totals: post });
    } catch (error) {
      const { status, body } = httpError(
        error,
        "admin-app-user-post-engagement"
      );
      return c.json(body, status);
    }
  }
);
