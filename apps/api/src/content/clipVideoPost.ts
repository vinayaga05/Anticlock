import { and, eq, inArray, isNull, or, sql } from "drizzle-orm";
import { contentPosts, mediaAssets } from "../db/schema.js";

type PostKind = { format: string; mediaType: string; visibility: string };

/** A Flash post can be represented in Clips without creating a second post. */
export function isClipVideoPost(post: PostKind) {
  if (post.format === "clip") return post.mediaType === "video";
  return post.format === "flash" &&
    (post.mediaType === "video" || post.mediaType === "hybrid") &&
    (post.visibility === "public" || post.visibility === "followers");
}

export function flashVideoPostCondition() {
  return and(
    eq(contentPosts.format, "flash"),
    inArray(contentPosts.mediaType, ["video", "hybrid"]),
    inArray(contentPosts.visibility, ["public", "followers"]),
    // Mixed Flash posts can start with images. Check their attached assets
    // before pagination so image-only Flash posts cannot fill a Clips page.
    sql`exists (
      select 1 from ${mediaAssets}
      where ${mediaAssets.id} in (
        select asset_id::uuid
        from jsonb_array_elements_text(${contentPosts.mediaIds}) as assets(asset_id)
      )
      and ${and(
        eq(mediaAssets.kind, "video"),
        eq(mediaAssets.processingStatus, "ready"),
        isNull(mediaAssets.deletedAt),
        isNull(mediaAssets.archivedAt),
        inArray(mediaAssets.moderationStatus, ["approved", "not_required"]),
      )}
    )`,
  )!;
}

export function clipVideoPostCondition() {
  return or(
    and(eq(contentPosts.format, "clip"), eq(contentPosts.mediaType, "video")),
    flashVideoPostCondition(),
  )!;
}

export function clipPlaybackVideo<T extends { kind: string }>(post: PostKind & { media: T[] }) {
  return isClipVideoPost(post) ? post.media.find(item => item.kind === "video") : undefined;
}

/** Call only after checking the post's audience for the active viewer. */
export function canSaveClip(post: PostKind & { media: Array<{ kind: string }> }) {
  return Boolean(clipPlaybackVideo(post)) ||
    (post.format === "flash" && post.media.some(item => item.kind === "video"));
}
