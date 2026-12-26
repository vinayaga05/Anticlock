import { clipSaved, savedClips, setClipSaved } from '../content/ClipSaveService.js';
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { Hono } from "hono";
import {
  ContentFormatSchema,
  ContentPostsQuerySchema,
  CompleteUploadRequestSchema,
  CreateContentCommentRequestSchema,
  CreateContentContainerRequestSchema,
  CreateContentDraftRequestSchema,
  CreateContentUploadRequestSchema,
  PublishContentDraftRequestSchema,
  RecordContentClipPlaybackEventRequestSchema,
  RecordContentClipViewRequestSchema,
  SetContentClipLikeRequestSchema,
  SetClipPollVoteRequestSchema,
  UpdateContentDraftRequestSchema,
} from "@anticlock/contracts";
import { z, ZodError } from "zod";
import { db } from "../db/client.js";
import { isMobileSessionActive } from '../lib/mobileSessions.js';
import { groupEventForViewer } from '../realtime/groupEvents.js';
import { updateContentPostLikeNotification } from '../notifications/contentPostLikeNotifications.js';
import { influencerProfiles } from "../db/influencerSchema.js";
import { promotionCardsForClips } from "../influencers/InfluencerService.js";
import {
  contentClusterDeliveries,
  contentClipPlaybackEvents,
  contentContainers,
  contentPostLikes,
  contentPostDeliveries,
  contentPostViewEvents,
  contentPosts,
  mobileUserBlocks,
  mobileUsers,
  providers,
} from "../db/schema.js";
import { mediaService } from "../media/MediaService.js";
import { clipPollResults } from "../content/ClipPollService.js";
import { requireAuth, type AppEnv } from "../middleware/auth.js";
import {
  listPublishingIdentities,
  resolvePublishingContext,
  toPublishingContext,
} from "../publishing/PublishingContextService.js";
import {
  authorColumnsFor,
  legacyAuthor,
  loadPublishers,
  loadViewerContext,
  normalizePublisherType,
  publisherKey,
  publisherRefFromAuthor,
  resolveOwnedPublisher,
  viewerCanManage,
} from "../publishing/publisher.js";
import {
  createComment,
  createDraft,
  deletePost,
  discardDraft,
  getDraft,
  getProfileSummary,
  listComments,
  setCommentLike,
  listMine,
  listPosts,
  listProviderCategoryClips,
  markDraftUploading,
  publishContainer,
  requireVisiblePost,
  requireVisiblePostRow,
  listVisiblePostLikers,
  updateDraft,
  getVisiblePost,
  viewerCouldSeePost,
} from "../content/ContentPublishingService.js";
import { streamSSE } from "hono/streaming";
import { subscribeContentEvents, type ContentEvent } from "../realtime/contentEvents.js";
import {
  exceedsClipDuration,
  listActiveMusicTracks,
  musicAttributionFromEdit,
} from "../content/musicTracks.js";
import { canProfileViewContent, getProfilePrivacy, hasAcceptedFollow } from "../social/ProfileFollowService.js";
import { canSaveClip, clipPlaybackVideo, clipVideoPostCondition, isClipVideoPost } from "../content/clipVideoPost.js";

function errorResponse(error: unknown) {
  const err = error as { status?: number; code?: string; message?: string };
  const validationError = error instanceof ZodError;
  return {
    status: (validationError ? 400 : err.status ?? 500) as
      | 400
      | 403
      | 404
      | 409
      | 410
      | 500,
    body: {
      error: {
        code: validationError ? "validation_error" : err.code ?? "error",
        message: validationError
          ? "Invalid request"
          : err.message ?? "Unexpected error",
      },
    },
  };
}

function requestContext(c: {
  req: { header: (name: string) => string | undefined };
}) {
  return {
    type: c.req.header("x-anticlock-context-type"),
    id: c.req.header("x-anticlock-context-id"),
  };
}

function requireMobile(auth: { kind: string; sub: string }) {
  if (auth.kind !== "mobile") {
    throw Object.assign(new Error("Mobile session required"), {
      code: "forbidden",
      status: 403,
    });
  }
  return auth.sub;
}

async function requireActiveMobile(auth: { kind: string; sub: string }) {
  const mobileUserId = requireMobile(auth);
  const [user] = await db
    .select({ id: mobileUsers.id })
    .from(mobileUsers)
    .where(
      and(eq(mobileUsers.id, mobileUserId), eq(mobileUsers.isActive, true))
    )
    .limit(1);
  if (!user) {
    throw Object.assign(new Error("Active mobile account required"), {
      code: "mobile_account_required",
      status: 403,
    });
  }
  return mobileUserId;
}

type ClipPost = typeof contentPosts.$inferSelect;

type ClipFeedAuthor = {
  type: "user" | "provider";
  blockUserId?: string;
  id: string;
  name: string;
  avatarUrl: string | null;
};

type PreparedClipCandidate = {
  post: ClipPost;
  author: ClipFeedAuthor;
  playbackUrl: string;
  originalUrl: string | null;
  compatibleUrl: string | null;
  posterUrl: string | null;
  playbackType: "hls" | "mp4";
  durationMs: number | null;
  width: number | null;
  height: number | null;
  trendingScore: number;
};

const DELIVERY_CLAIM_TTL_MS = 90 * 24 * 60 * 60 * 1000;
const CLIP_FEED_CANDIDATE_BATCH_SIZE = 120;
/** One account can contribute one counted view to one post per day. */
export const CONTENT_CLIP_VIEW_WINDOW_MS = 24 * 60 * 60 * 1000;

export function contentClipViewWindowStart(now = new Date()) {
  return new Date(now.getTime() - CONTENT_CLIP_VIEW_WINDOW_MS);
}

/**
 * Rank Clips by weighted engagement while allowing fresh, popular content to
 * surface ahead of an indefinitely dominant historical post. The score is
 * intentionally calculated in application code so the returned score and the
 * sort order cannot diverge due to database-specific numeric coercion.
 */
export function calculateClipTrendingScore(
  post: Pick<
    ClipPost,
    "viewCount" | "likeCount" | "commentCount" | "shareCount" | "publishedAt"
  >,
  now = new Date()
) {
  const count = (value: number) => Math.max(0, value);
  const ageHours = Math.max(
    0,
    (now.getTime() - post.publishedAt.getTime()) / (60 * 60 * 1000)
  );
  const engagement =
    count(post.viewCount) * 0.05 +
    count(post.likeCount) * 4 +
    count(post.commentCount) * 6 +
    count(post.shareCount) * 8;
  const score = (engagement + 1) / Math.pow(ageHours + 2, 1.15);
  return Math.round(score * 1000) / 1000;
}

/**
 * Database counterpart of `calculateClipTrendingScore`. It lets PostgreSQL
 * order the whole eligible catalog before we resolve media URLs, instead of
 * restricting discovery to a recent, arbitrary slice of posts.
 */
function clipTrendingScoreOrder(now: Date) {
  const engagement = sql`
    GREATEST(${contentPosts.viewCount}, 0) * 0.05 +
    GREATEST(${contentPosts.likeCount}, 0) * 4 +
    GREATEST(${contentPosts.commentCount}, 0) * 6 +
    GREATEST(${contentPosts.shareCount}, 0) * 8
  `;
  // Bind the timestamp as an ISO string. Interpolating a raw Date here makes
  // the drizzle/postgres-js driver throw ("argument must be of type string
  // … Received an instance of Date"), which turned every Clips feed request
  // into a 500 and hid all user-published Clips.
  const ageHours = sql`
    GREATEST(
      0,
      EXTRACT(EPOCH FROM (${now.toISOString()}::timestamptz - ${contentPosts.publishedAt})) / 3600.0
    )
  `;
  // PostgreSQL can only round to a precision for numeric values. Matching the
  // returned three-decimal score keeps its tie-break order deterministic.
  return sql<number>`
    ROUND(((${engagement} + 1) / POWER(${ageHours} + 2, 1.15))::numeric, 3)
  `;
}

async function resolveClipAuthor(
  post: ClipPost
): Promise<ClipFeedAuthor | null> {
  if (post.authorInfluencerProfileId) {
    const [row] = await db.select({ id: influencerProfiles.id, displayName: influencerProfiles.displayName, mobileUserId: influencerProfiles.mobileUserId })
      .from(influencerProfiles)
      .innerJoin(mobileUsers, and(eq(mobileUsers.id, influencerProfiles.mobileUserId), eq(mobileUsers.isActive, true)))
      .where(eq(influencerProfiles.id, post.authorInfluencerProfileId)).limit(1);
    return row ? { type: "user", id: row.id, name: row.displayName, avatarUrl: null, blockUserId: row.mobileUserId } : null;
  }
  if (post.authorProviderId) {
    const [provider] = await db
      .select({ id: providers.id, name: providers.name })
      .from(providers)
      .where(
        and(
          eq(providers.id, post.authorProviderId),
          eq(providers.status, "active")
        )
      )
      .limit(1);
    return provider
      ? {
          type: "provider",
          id: provider.id,
          name: provider.name,
          avatarUrl: null,
        }
      : null;
  }

  if (!post.authorMobileUserId) return null;
  const [user] = await db
    .select({
      id: mobileUsers.id,
      displayName: mobileUsers.displayName,
      avatarUrl: mobileUsers.avatarUrl,
    })
    .from(mobileUsers)
    .where(
      and(
        eq(mobileUsers.id, post.authorMobileUserId),
        eq(mobileUsers.isActive, true)
      )
    )
    .limit(1);
  return user
    ? {
        type: "user",
        id: user.id,
        name: user.displayName,
        avatarUrl: user.avatarUrl,
      }
    : null;
}

/**
 * Resolve all delivery dependencies before a row is claimed. Otherwise a
 * deleted asset or inactive author can consume the viewer's no-repeat claim
 * and leave the client with an empty page.
 */
async function prepareClipCandidate(
  post: ClipPost,
  now: Date
): Promise<PreparedClipCandidate | null> {
  const playbackMediaId = await firstPublicClipMediaId(post);
  if (!playbackMediaId) return null;

  const [playbackUrl, playbackMetadata, customPosterUrl, author] = await Promise.all([
    mediaService.getPublicContentDeliveryUrl(playbackMediaId, "video"),
    mediaService.getPublicContentMediaMetadata(playbackMediaId, "video"),
    post.thumbnailMediaId
      ? mediaService.getPublicContentDeliveryUrl(post.thumbnailMediaId, "image")
      : Promise.resolve(null),
    resolveClipAuthor(post),
  ]);
  if (!playbackUrl || !author) return null;

  return {
    post,
    author,
    playbackUrl,
    originalUrl: playbackMetadata?.originalUrl ?? null,
    compatibleUrl: playbackMetadata?.compatibleUrl ?? null,
    posterUrl: customPosterUrl ?? playbackMetadata?.posterUrl ?? null,
    playbackType:
      playbackMetadata?.storageProvider === "stream" ? "hls" : "mp4",
    durationMs: playbackMetadata?.durationMs ?? null,
    width: playbackMetadata?.width ?? null,
    height: playbackMetadata?.height ?? null,
    trendingScore: calculateClipTrendingScore(post, now),
  };
}

async function firstPublicClipMediaId(post: ClipPost) {
  const ids = post.format === "clip" ? post.mediaIds.slice(0, 1) : post.mediaIds;
  const ready = await Promise.all(ids.map(id => mediaService.isPublicContentDeliverable(id, "video")));
  return ids.find((_, index) => ready[index]);
}

function publishedPublicClipCondition(contentPostId: string, now: Date) {
  return and(
    eq(contentPosts.id, contentPostId),
    clipVideoPostCondition(),
    eq(contentPosts.status, "published"),
    eq(contentPosts.visibility, "public"),
    or(isNull(contentPosts.expiresAt), gt(contentPosts.expiresAt, now))
  );
}

function clipNotFoundError() {
  return Object.assign(new Error("Clip not found"), {
    code: "not_found",
    status: 404,
  });
}

function blockConditionForAuthor(mobileUserId: string, author: ClipFeedAuthor) {
  if (author.blockUserId) {
    return or(
      and(eq(mobileUserBlocks.blockerMobileUserId, mobileUserId), eq(mobileUserBlocks.blockedMobileUserId, author.blockUserId)),
      and(eq(mobileUserBlocks.blockerMobileUserId, author.blockUserId), eq(mobileUserBlocks.blockedMobileUserId, mobileUserId)),
    );
  }
  return author.type === "provider"
    ? and(
        eq(mobileUserBlocks.blockerMobileUserId, mobileUserId),
        eq(mobileUserBlocks.blockedProviderId, author.id)
      )
    : and(
        eq(mobileUserBlocks.blockerMobileUserId, mobileUserId),
        eq(mobileUserBlocks.blockedMobileUserId, author.id)
      );
}

/**
 * Engagement is only accepted for the same playable public Clip that can
 * enter the feed. Returning not_found for a block avoids disclosing whether a
 * blocked profile still has a particular post.
 */
async function requireEligiblePublicClipForEngagement(
  mobileUserId: string,
  contentPostId: string,
  now: Date
) {
  const [post] = await db
    .select()
    .from(contentPosts)
    .where(publishedPublicClipCondition(contentPostId, now))
    .limit(1);
  if (!post || !post.mediaIds[0]) throw clipNotFoundError();

  const author = await resolveClipAuthor(post);
  if (!author) throw clipNotFoundError();
  const publisher = publisherRefFromAuthor(post);
  if (!publisher || !(await canProfileViewContent({ type: "personal", id: mobileUserId }, publisher))) {
    throw clipNotFoundError();
  }

  const [block] = await db
    .select({ id: mobileUserBlocks.id })
    .from(mobileUserBlocks)
    .where(blockConditionForAuthor(mobileUserId, author))
    .limit(1);
  if (block) throw clipNotFoundError();

  if (!(await firstPublicClipMediaId(post))) {
    throw clipNotFoundError();
  }

  return { post, author };
}

export const contentMobileRoutes = new Hono<AppEnv>();
type ClipSourcePost = Awaited<ReturnType<typeof listPosts>>["items"][number];

/** Feed shape for published video Clips; anything else is dropped. */
function toClipFeedItems(posts: ClipSourcePost[]) {
  return posts.flatMap((post) => {
    const video = clipPlaybackVideo(post);
    if (!video) return [];
    return [{
      ...post,
      format: "clip" as const,
      ...(post.format === "flash" ? { sourceFormat: "flash" as const } : {}),
      mediaType: "video" as const,
      status: "published" as const,
      playbackUrl: video.url,
      playback: {
        type: /\.m3u8(?:\?|$)/i.test(video.url) ? "hls" as const : "mp4" as const,
        originalUrl: video.originalUrl ?? null,
        compatibleUrl: video.compatibleUrl ?? null,
        hlsUrl: /\.m3u8(?:\?|$)/i.test(video.url) ? video.url : null,
        fallbackMp4Url: /\.m3u8(?:\?|$)/i.test(video.url) ? null : video.url,
        expiresAt: video.playbackExpiresAt ?? null,
      },
      duplicateClusterId: post.duplicateClusterId ?? post.id,
      // Canonical ordering is publishedAt DESC. Recommendation scoring is
      // deliberately out of scope for this complete-feed mode.
      trendingScore: 0,
    }];
  });
}

function parseSince(value: string | undefined) {
  if (!value) return null;
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) {
    throw new ZodError([{ code: "custom", path: ["since"], message: "Invalid since" }]);
  }
  return at;
}

async function clipViewerProfile(
  c: { req: { query: (name: string) => string | undefined } },
  mobileUserId: string,
) {
  const viewerType = normalizePublisherType(c.req.query("viewerProfileType")) ?? "personal";
  const viewerId = c.req.query("viewerProfileId") ?? mobileUserId;
  return (await resolveOwnedPublisher(mobileUserId, { id: viewerId, type: viewerType })).ref;
}

/** What one viewer may learn about a content event, or null for nothing. */
export async function viewerEventPayload(
  mobileUserId: string,
  viewerProfile: Awaited<ReturnType<typeof clipViewerProfile>> | undefined,
  event: ContentEvent,
) {
  if (event.type === 'group.changed') {
    return groupEventForViewer(mobileUserId, viewerProfile, event);
  }
  if (event.type === 'social-inbox.changed') {
    try {
      await resolveOwnedPublisher(mobileUserId,{id:event.businessId,type:'business'});
      const [viewer]=await db.select({id:mobileUsers.id}).from(mobileUsers)
        .where(and(eq(mobileUsers.id,mobileUserId),eq(mobileUsers.isActive,true))).limit(1);
      return viewer ? {type:'social-inbox.changed' as const} : null;
    } catch {
      return null;
    }
  }
  if (event.type === 'social.changed') {
    return !event.affectedUserIds || event.affectedUserIds.includes(mobileUserId)
      ? { type: 'social.changed' as const, ...(event.relationshipChange ? { relationshipChange: event.relationshipChange } : {}) } : null;
  }
  const base = {
    id: event.postId,
    format: event.format,
    publisherProfileType: event.publisherProfileType,
    publisherProfileId: event.publisherProfileId,
  };
  if (event.type === "post.removed") {
    // Only viewers who could have seen the post learn it is gone, and only its id.
    const couldSee = await viewerCouldSeePost(mobileUserId, event.postId, viewerProfile).catch(() => false);
    return couldSee
      ? { type: "post.removed" as const, id: event.postId, format: event.format }
      : null;
  }
  try {
    const post = await getVisiblePost(mobileUserId, event.postId, viewerProfile);
    const [clip] = toClipFeedItems([post]);
    return {
      type: "post.published" as const,
      ...base,
      item: post.format === "flash" ? post : clip ?? post,
      ...(post.format === "flash" && clip ? { clip } : {}),
    };
  } catch {
    return null;
  }
}

contentMobileRoutes.use("/identities", requireAuth);
contentMobileRoutes.use("/uploads", requireAuth);
contentMobileRoutes.use("/uploads/*", requireAuth);
contentMobileRoutes.use("/containers", requireAuth);
contentMobileRoutes.use("/containers/*", requireAuth);
contentMobileRoutes.use("/posts", requireAuth);
contentMobileRoutes.use("/posts/*", requireAuth);
contentMobileRoutes.use("/music-tracks", requireAuth);
contentMobileRoutes.use("/drafts", requireAuth);
contentMobileRoutes.use("/drafts/*", requireAuth);
contentMobileRoutes.use("/profiles/*", requireAuth);
contentMobileRoutes.use("/mine", requireAuth);

/** Saved Clips belong to the signed-in account; active-profile privacy is still enforced. */
contentMobileRoutes.get('/posts/saved/clips', async c => {
  try {
    const userId = await requireActiveMobile(c.get('auth'));
    const viewer = await clipViewerProfile(c, userId);
    const limit = Number(c.req.query('limit') ?? 20);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new ZodError([{ code: 'custom', path: ['limit'], message: 'Invalid limit' }]);
    return c.json(await savedClips(userId, limit, c.req.query('cursor'), viewer));
  } catch (error) { const { status, body } = errorResponse(error); return c.json(body, status); }
});
contentMobileRoutes.get('/posts/:id/save', async c => {
  try {
    const userId = await requireActiveMobile(c.get('auth'));
    const viewer = await clipViewerProfile(c, userId);
    const post = await getVisiblePost(userId, c.req.param('id'), viewer);
    if (!canSaveClip(post)) throw clipNotFoundError();
    return c.json({ saved: await clipSaved(userId, post.id) });
  } catch (error) { const { status, body } = errorResponse(error); return c.json(body, status); }
});
contentMobileRoutes.put('/posts/:id/save', async c => {
  try {
    const userId = await requireActiveMobile(c.get('auth'));
    const viewer = await clipViewerProfile(c, userId);
    const id = c.req.param('id');
    const body = await c.req.json();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id) || typeof body?.saved !== 'boolean') throw new ZodError([{ code: 'custom', path: ['saved'], message: 'Invalid save request' }]);
    return c.json(await setClipSaved(userId, id, body.saved, viewer));
  } catch (error) { const { status, body } = errorResponse(error); return c.json(body, status); }
});

/**
 * Server-managed music for the Clip editor. Returns only tracks an operator
 * has activated; an empty list is expected until licensed tracks are added.
 */
contentMobileRoutes.get("/music-tracks", async (c) => {
  try {
    await requireActiveMobile(c.get("auth"));
    return c.json({ tracks: await listActiveMusicTracks() });
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

contentMobileRoutes.get("/identities", async (c) => {
  try {
    await requireActiveMobile(c.get("auth"));
    return c.json({
      identities: await listPublishingIdentities(c.get("auth")),
    });
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

/** Mobile-owned upload sessions, separate from the admin Media Library. */
contentMobileRoutes.post("/uploads", async (c) => {
  try {
    const auth = c.get("auth");
    const mobileUserId = await requireActiveMobile(auth);
    const body = CreateContentUploadRequestSchema.parse(await c.req.json());
    const identity = await resolvePublishingContext(auth, requestContext(c));
    if (body.draftId) {
      // Only the draft owner can upload into it; it moves to `uploading`.
      await markDraftUploading(mobileUserId, body.draftId);
    }
    const upload = await mediaService.createMobileContentUploadSession(
      mobileUserId,
      body
    );
    return c.json({ upload, identity }, 201);
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

contentMobileRoutes.put("/uploads/:sessionId/content", async (c) => {
  try {
    const mobileUserId = await requireActiveMobile(c.get("auth"));
    await mediaService.putMobileContentLocalContent(
      mobileUserId,
      c.req.param("sessionId"),
      Buffer.from(await c.req.arrayBuffer())
    );
    return c.json({ ok: true });
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

contentMobileRoutes.post("/uploads/:sessionId/complete", async (c) => {
  try {
    const body = CompleteUploadRequestSchema.parse(
      await c.req.json().catch(() => ({}))
    );
    const mobileUserId = await requireActiveMobile(c.get("auth"));
    const result = await mediaService.completeMobileContentUpload(
      mobileUserId,
      c.req.param("sessionId"),
      body.checksumSha256
    );
    return c.json({
      asset: result.asset,
      duplicateOf: result.duplicateOf ?? null,
    });
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

contentMobileRoutes.post("/containers", async (c) => {
  try {
    const auth = c.get("auth");
    const mobileUserId = await requireActiveMobile(auth);
    const body = CreateContentContainerRequestSchema.parse(await c.req.json());
    // The body's publisherProfileId wins over the legacy context headers.
    const headerContext = requestContext(c);
    const owned = await resolveOwnedPublisher(mobileUserId, {
      id: body.publisherProfileId ?? headerContext.id ?? mobileUserId,
      type:
        body.publisherProfileType ??
        normalizePublisherType(headerContext.type) ??
        (body.publisherProfileId ? undefined : "personal"),
    });
    const actor = toPublishingContext(owned);
    const mediaIds = [...new Set(body.mediaIds)];
    const { assets } = await mediaService.requireMobileContentAssets(
      mobileUserId,
      mediaIds,
      body.thumbnailMediaId,
      body.visibility
    );
    if (
      body.format === "clip" &&
      (assets.length !== 1 || assets[0]?.kind !== "video")
    ) {
      throw Object.assign(new Error("A Clip needs exactly one ready video"), {
        code: "invalid_clip_media",
        status: 400,
      });
    }
    if (body.format === "clip" && exceedsClipDuration(assets[0]?.durationMs)) {
      throw Object.assign(new Error("Clips can be up to 3 minutes long"), {
        code: "clip_too_long",
        status: 400,
      });
    }
    const [container] = await db
      .insert(contentContainers)
      .values({
        createdByMobileUserId: mobileUserId,
        ...authorColumnsFor(owned.ref),
        format: body.format,
        mediaType: body.mediaType,
        headline: body.headline ?? null,
        caption: body.caption,
        mediaIds,
        thumbnailMediaId: body.thumbnailMediaId ?? null,
        hashtags: [...new Set(body.hashtags)],
        taggedMobileUserIds: [...new Set(body.taggedUserIds)],
        location: body.location ?? null,
        visibility: body.visibility,
        edit: body.format === "clip" ? body.edit ?? null : body.format === "story" && body.storyStyle ? { storyStyle: body.storyStyle } : null,
        clipSettings: body.clipSettings ?? null,
        status: "ready_to_publish",
      })
      .returning();
    return c.json(
      {
        container: {
          id: container!.id,
          status: container!.status,
          format: container!.format,
          author: actor,
          publisherProfileId: owned.ref.id,
          publisherProfileType: owned.ref.type,
          publisher: owned.publisher,
          createdAt: container!.createdAt.toISOString(),
        },
      },
      201
    );
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

contentMobileRoutes.post("/containers/:id/publish", async (c) => {
  try {
    const auth = c.get("auth");
    const mobileUserId = await requireActiveMobile(auth);
    const headerContext = requestContext(c);
    // Legacy clients send the identity they selected as headers. It must
    // match the container's publisher; the shared publish path re-validates
    // ownership, media readiness and visibility.
    const result = await publishContainer(mobileUserId, c.req.param("id"), {
      expectedPublisher: headerContext.type
        ? {
            id: headerContext.id ?? mobileUserId,
            type: normalizePublisherType(headerContext.type),
          }
        : undefined,
    });
    return c.json(
      {
        post: {
          id: result.post.id,
          format: result.post.format,
          expiresAt: result.post.expiresAt?.toISOString() ?? null,
          contentStatus: result.draft.contentStatus,
          publisherProfileId: result.draft.publisherProfileId,
          publisherProfileType: result.draft.publisherProfileType,
        },
      },
      201
    );
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

// ── Draft-first publishing (`/v1/content/drafts`) ───────────────────────────
// select profile → create draft (owner + publisher fixed) → upload media with
// `draftId` → attach media → publish. Only the owner can touch a draft.

contentMobileRoutes.post("/drafts", async (c) => {
  try {
    const mobileUserId = await requireActiveMobile(c.get("auth"));
    const body = CreateContentDraftRequestSchema.parse(await c.req.json());
    return c.json({ draft: await createDraft(mobileUserId, body) }, 201);
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

contentMobileRoutes.get("/drafts/:id", async (c) => {
  try {
    const mobileUserId = await requireActiveMobile(c.get("auth"));
    return c.json({ draft: await getDraft(mobileUserId, c.req.param("id")) });
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

contentMobileRoutes.patch("/drafts/:id", async (c) => {
  try {
    const mobileUserId = await requireActiveMobile(c.get("auth"));
    const body = UpdateContentDraftRequestSchema.parse(await c.req.json());
    return c.json({
      draft: await updateDraft(mobileUserId, c.req.param("id"), body),
    });
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

contentMobileRoutes.delete("/drafts/:id", async (c) => {
  try {
    const mobileUserId = await requireActiveMobile(c.get("auth"));
    return c.json({ draft: await discardDraft(mobileUserId, c.req.param("id")) });
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

contentMobileRoutes.post("/drafts/:id/publish", async (c) => {
  try {
    const mobileUserId = await requireActiveMobile(c.get("auth"));
    const body = PublishContentDraftRequestSchema.parse(
      await c.req.json().catch(() => ({}))
    );
    const result = await publishContainer(mobileUserId, c.req.param("id"), {
      expectedPublisher: body.publisherProfileId
        ? { id: body.publisherProfileId }
        : undefined,
    });
    return c.json(
      {
        draft: result.draft,
        post: {
          id: result.post.id,
          format: result.post.format,
          contentStatus: result.draft.contentStatus,
          expiresAt: result.post.expiresAt?.toISOString() ?? null,
        },
      },
      201
    );
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

/** Owner "My Content": every owned profile, every status. */
contentMobileRoutes.get("/mine", async (c) => {
  try {
    const mobileUserId = await requireActiveMobile(c.get("auth"));
    const publisherProfileId = c.req.query("publisherProfileId");
    return c.json(
      await listMine(mobileUserId, {
        publisherProfileId:
          publisherProfileId && /^[0-9a-f-]{36}$/i.test(publisherProfileId)
            ? publisherProfileId
            : undefined,
        limit: Number(c.req.query("limit") ?? 50) || 50,
      })
    );
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

/**
 * Viewer-aware feed for Flash, Stories and profile tabs. `data` is kept as
 * an alias of `items` for the current mobile client.
 */
contentMobileRoutes.get("/posts", async (c) => {
  try {
    const mobileUserId = await requireActiveMobile(c.get("auth"));
    const query = ContentPostsQuerySchema.parse({
      format: c.req.query("format"),
      publisherProfileId: c.req.query("publisherProfileId"),
      search: c.req.query("search"),
      limit: c.req.query("limit"),
      cursor: c.req.query("cursor"),
    });
    const publisherType = normalizePublisherType(
      c.req.query("publisherProfileType")
    );
    const viewerType = normalizePublisherType(c.req.query("viewerProfileType")) ?? "personal";
    const viewerId = c.req.query("viewerProfileId") ?? mobileUserId;
    const viewerProfile = (await resolveOwnedPublisher(mobileUserId, { id: viewerId, type: viewerType })).ref;
    const result = await listPosts(mobileUserId, {
      format: query.format,
      search: query.search,
      publisher: query.publisherProfileId
        ? { id: query.publisherProfileId, type: publisherType }
        : undefined,
      viewerProfile,
      limit: query.limit,
      cursor: query.cursor,
    });
    return c.json({ ...result, data: result.items });
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

function profileRef(type: string, id: string) {
  const profileType = normalizePublisherType(type);
  if (!profileType || !/^[0-9a-f-]{36}$/i.test(id)) {
    throw Object.assign(new Error("Profile not found"), {
      code: "not_found",
      status: 404,
    });
  }
  return { type: profileType, id };
}

/** Public profile header + counts for a personal or business profile. */
contentMobileRoutes.get("/profiles/:type/:id", async (c) => {
  try {
    const mobileUserId = await requireActiveMobile(c.get("auth"));
    const ref = profileRef(c.req.param("type"), c.req.param("id"));
    const viewerType = normalizePublisherType(c.req.query("viewerProfileType")) ?? "personal";
    const viewerId = c.req.query("viewerProfileId") ?? mobileUserId;
    const viewerProfile = (await resolveOwnedPublisher(mobileUserId, { id: viewerId, type: viewerType })).ref;
    return c.json({ profile: await getProfileSummary(mobileUserId, ref, viewerProfile) });
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

/** Content published AS this profile (never by login user id). */
contentMobileRoutes.get("/profiles/:type/:id/posts", async (c) => {
  try {
    const mobileUserId = await requireActiveMobile(c.get("auth"));
    const ref = profileRef(c.req.param("type"), c.req.param("id"));
    const query = ContentPostsQuerySchema.parse({
      format: c.req.query("format") ?? "clip",
      limit: c.req.query("limit"),
      cursor: c.req.query("cursor"),
    });
    const viewerType = normalizePublisherType(c.req.query("viewerProfileType")) ?? "personal";
    const viewerId = c.req.query("viewerProfileId") ?? mobileUserId;
    const viewerProfile = (await resolveOwnedPublisher(mobileUserId, { id: viewerId, type: viewerType })).ref;
    const result = await listPosts(mobileUserId, {
      format: query.format,
      publisher: ref,
      viewerProfile,
      limit: query.limit,
      cursor: query.cursor,
    });
    return c.json({ ...result, data: result.items });
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

contentMobileRoutes.on("GET", ["/posts/:id/likes", "/posts/:id/engagement-totals"], async (c) => {
  c.header("Cache-Control", "private, no-store");
  try {
    const userId = await requireActiveMobile(c.get('auth'));
    const postId = z.string().uuid().parse(c.req.param('id'));
    const surface = z.enum(['flash', 'clip']).default('flash').parse(c.req.query('surface'));
    const viewerProfile = await clipViewerProfile(c, userId);
    const { post, viewer } = await requireVisiblePostRow(userId, postId, viewerProfile);
    if (surface === 'clip' ? !isClipVideoPost(post) : post.format !== 'flash') {
      throw clipNotFoundError();
    }
    if (c.req.path.endsWith('/likes')) {
      const limit = z.coerce.number().int().min(1).max(50).default(25).parse(c.req.query('limit'));
      return c.json(await listVisiblePostLikers(userId, post, viewer, viewerProfile, limit, c.req.query('cursor')));
    }
    const totals = {
      likeCount: post.clipSettings?.hideLikeCount && !viewerCanManage(viewer, post) ? 0 : post.likeCount,
      viewCount: post.viewCount,
    };
    return c.json(totals);
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

contentMobileRoutes.get("/posts/:id/poll", async c => {
  c.header("Cache-Control", "private, no-store");
  try {
    const userId = await requireActiveMobile(c.get("auth"));
    const viewer = await clipViewerProfile(c, userId);
    return c.json(await clipPollResults(userId, c.req.param("id"), viewer));
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

contentMobileRoutes.put("/posts/:id/poll", async c => {
  c.header("Cache-Control", "private, no-store");
  try {
    const userId = await requireActiveMobile(c.get("auth"));
    const viewer = await clipViewerProfile(c, userId);
    const { choice } = SetClipPollVoteRequestSchema.parse(await c.req.json());
    return c.json(await clipPollResults(userId, c.req.param("id"), viewer, choice));
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

contentMobileRoutes.get("/posts/:id/comments", async (c) => {
  try {
    const mobileUserId = await requireActiveMobile(c.get("auth"));
    const viewerProfile = await clipViewerProfile(c, mobileUserId);
    return c.json(
      await listComments(mobileUserId, c.req.param("id"), viewerProfile)
    );
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

contentMobileRoutes.put("/posts/:id/comments/:commentId/like", async (c) => {
  try {
    const mobileUserId = await requireActiveMobile(c.get("auth"));
    const body = SetContentClipLikeRequestSchema.parse(await c.req.json());
    const viewerProfile = await clipViewerProfile(c, mobileUserId);
    return c.json({ data: await setCommentLike(
      mobileUserId, c.req.param("id"), c.req.param("commentId"), body.liked, viewerProfile,
    ) });
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

contentMobileRoutes.post("/posts/:id/comments", async (c) => {
  try {
    const mobileUserId = await requireActiveMobile(c.get("auth"));
    const body = CreateContentCommentRequestSchema.parse(await c.req.json());
    return c.json(
      { comment: await createComment(mobileUserId, c.req.param("id"), body) },
      201
    );
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

/**
 * Complete authenticated Clips feed. Published rows are ordered newest-first
 * by `listPosts`, cursor-paginated, profile-attributed, and privacy-filtered.
 * Watched state never removes a Reel from this canonical catalog.
 */
contentMobileRoutes.get("/feeds/clip", requireAuth, async (c) => {
  try {
    const mobileUserId = await requireActiveMobile(c.get("auth"));
    const query = ContentPostsQuerySchema.parse({
      format: "clip",
      limit: c.req.query("limit") ?? "20",
      cursor: c.req.query("cursor"),
    });
    const since = parseSince(c.req.query("since"));
    const viewerProfile = await clipViewerProfile(c, mobileUserId);
    const result = await listPosts(mobileUserId, {
      format: "clip",
      viewerProfile,
      limit: query.limit,
      // Catch-up reads start at the newest item and stop at `since`.
      cursor: since ? undefined : query.cursor,
    });
    let items = toClipFeedItems(result.items);
    if (since) {
      items = items.filter((item) => Date.parse(item.publishedAt) > since.getTime());
    }
    return c.json({ items, nextCursor: since ? null : result.nextCursor });
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

/**
 * Full-screen provider Clips: selected provider first, then only active
 * providers in the same service category. The service owns ordering/cursors;
 * this route only adds playable delivery URLs to the canonical content rows.
 */
contentMobileRoutes.get("/feeds/provider-clips", requireAuth, async (c) => {
  try {
    const mobileUserId = await requireActiveMobile(c.get("auth"));
    const providerId = c.req.query("providerId") ?? "";
    const serviceCategoryId = c.req.query("serviceCategoryId") ?? "";
    const query = ContentPostsQuerySchema.parse({
      format: "clip",
      limit: c.req.query("limit") ?? "20",
      cursor: c.req.query("cursor"),
    });
    const viewerProfile = await clipViewerProfile(c, mobileUserId);
    const result = await listProviderCategoryClips(mobileUserId, {
      providerId,
      serviceCategoryId,
      viewerProfile,
      limit: query.limit,
      cursor: query.cursor,
    });
    return c.json({
      items: toClipFeedItems(result.items),
      nextCursor: result.nextCursor,
    });
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

/** One Clip as the viewer's feed would show it (share links, live updates). */
contentMobileRoutes.get("/posts/:id", async (c) => {
  c.header('Cache-Control', 'private, no-store');
  try {
    const mobileUserId = await requireActiveMobile(c.get("auth"));
    const viewerProfile = await clipViewerProfile(c, mobileUserId);
    const post = await getVisiblePost(mobileUserId, c.req.param("id"), viewerProfile);
    const [clip] = toClipFeedItems([post]);
    return c.json({
      post: post.format === "flash" ? post : clip ?? post,
      ...(post.format === "flash" && clip ? { clip } : {}),
    });
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

const STREAM_HEARTBEAT_MS = Number(process.env.CONTENT_STREAM_HEARTBEAT_MS ?? 25_000);

/**
 * Live content events (Server-Sent Events). Every event is re-checked
 * against this viewer's visibility before it is written, so private,
 * blocked, removed or unpublished content never reaches other devices.
 * Removal events only carry ids. Clients reconnect with backoff and catch
 * up with `GET /feeds/clip?since=`.
 */
contentMobileRoutes.get("/stream", requireAuth, async (c) => {
  const auth = c.get('auth');
  let mobileUserId: string;
  let viewerProfile: Awaited<ReturnType<typeof clipViewerProfile>>;
  try {
    mobileUserId = await requireActiveMobile(auth);
    viewerProfile = await clipViewerProfile(c, mobileUserId);
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
  c.header("Cache-Control", "no-cache, no-transform");
  c.header("X-Accel-Buffering", "no");
  return streamSSE(c, async (stream) => {
    const queue: ContentEvent[] = [];
    let wake: (() => void) | null = null;
    const unsubscribe = subscribeContentEvents((event) => {
      queue.push(event);
      wake?.();
    });
    const heartbeat = setInterval(() => {
      stream.write(": ping\n\n").catch(() => undefined);
    }, STREAM_HEARTBEAT_MS);
    stream.onAbort(() => {
      wake?.();
    });
    try {
      await stream.writeSSE({
        event: "ready",
        data: JSON.stringify({ at: new Date().toISOString() }),
        retry: 3000,
      });
      while (!stream.aborted && !stream.closed) {
        const event = queue.shift();
        if (!event) {
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
          wake = null;
          continue;
        }
        const payload = await viewerEventPayload(mobileUserId, viewerProfile, event);
        if (!payload) continue;
        if ((event.type === 'group.changed' || event.type === 'social-inbox.changed') &&
          auth.sid && !await isMobileSessionActive(mobileUserId, auth.sid)) break;
        await stream.writeSSE({
          event: payload.type,
          id: !('at' in event) ? undefined : event.type === 'social.changed' ? `${event.at}|social` : `${event.at}|${event.postId}`,
          data: JSON.stringify(payload),
        });
      }
    } finally {
      clearInterval(heartbeat);
      unsubscribe();
    }
  });
});

/**
 * Legacy delivery-claim/ranking feed retained temporarily for rollback and
 * analytics comparison. The mobile app no longer calls this route.
 */
contentMobileRoutes.get("/feeds/clip-ranked-legacy", requireAuth, async (c) => {
  try {
    const mobileUserId = await requireActiveMobile(c.get("auth"));
    const limit = Math.min(
      Math.max(Number(c.req.query("limit") ?? 12) || 12, 1),
      30
    );
    const now = new Date();
    const expiresAt = new Date(now.getTime() + DELIVERY_CLAIM_TTL_MS);
    const selected = await db.transaction(async (tx) => {
      // The advisory lock serializes a user's refreshes across API instances.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${mobileUserId}))`
      );

      // Re-read blocks under the same transaction immediately before writes.
      // A blocked user or business is filtered before it can consume a claim.
      const blockRows = await tx
        .select({
          blockedMobileUserId: mobileUserBlocks.blockedMobileUserId,
          blockedProviderId: mobileUserBlocks.blockedProviderId,
        })
        .from(mobileUserBlocks)
        .where(eq(mobileUserBlocks.blockerMobileUserId, mobileUserId));
      const blockedMobileUserIds = new Set(
        blockRows
          .map((row) => row.blockedMobileUserId)
          .filter((id): id is string => Boolean(id))
      );
      const blockedProviderIds = new Set(
        blockRows
          .map((row) => row.blockedProviderId)
          .filter((id): id is string => Boolean(id))
      );

      await tx
        .delete(contentPostDeliveries)
        .where(
          and(
            eq(contentPostDeliveries.mobileUserId, mobileUserId),
            lte(contentPostDeliveries.expiresAt, now)
          )
        );
      await tx
        .delete(contentClusterDeliveries)
        .where(
          and(
            eq(contentClusterDeliveries.mobileUserId, mobileUserId),
            lte(contentClusterDeliveries.expiresAt, now)
          )
        );
      const [postClaims, clusterClaims] = await Promise.all([
        tx
          .select({ id: contentPostDeliveries.contentPostId })
          .from(contentPostDeliveries)
          .where(
            and(
              eq(contentPostDeliveries.mobileUserId, mobileUserId),
              gt(contentPostDeliveries.expiresAt, now)
            )
          ),
        tx
          .select({ id: contentClusterDeliveries.duplicateClusterId })
          .from(contentClusterDeliveries)
          .where(
            and(
              eq(contentClusterDeliveries.mobileUserId, mobileUserId),
              gt(contentClusterDeliveries.expiresAt, now)
            )
          ),
      ]);
      const deliveredPosts = new Set(postClaims.map((claim) => claim.id));
      const deliveredClusters = new Set(clusterClaims.map((claim) => claim.id));
      const claimed: PreparedClipCandidate[] = [];
      const scoreOrder = clipTrendingScoreOrder(now);
      let offset = 0;

      // Start with the highest-ranked rows from the entire eligible catalog,
      // then continue in small pages only when a row has already been seen,
      // blocked, or becomes unavailable during preparation. This avoids the
      // previous "newest 120" ceiling while keeping media URL work bounded in
      // the normal case.
      while (claimed.length < limit) {
        const batch = await tx
          .select()
          .from(contentPosts)
          .where(
            and(
              clipVideoPostCondition(),
              eq(contentPosts.status, "published"),
              or(
                isNull(contentPosts.expiresAt),
                gt(contentPosts.expiresAt, now)
              )
            )
          )
          .orderBy(
            desc(scoreOrder),
            desc(contentPosts.publishedAt),
            asc(contentPosts.id)
          )
          .limit(CLIP_FEED_CANDIDATE_BATCH_SIZE)
          .offset(offset);
        if (batch.length === 0) break;
        offset += batch.length;

        for (const post of batch) {
          const authorIsBlocked = post.authorProviderId
            ? blockedProviderIds.has(post.authorProviderId)
            : post.authorMobileUserId
            ? blockedMobileUserIds.has(post.authorMobileUserId)
            : !post.authorInfluencerProfileId || blockedMobileUserIds.has(post.createdByMobileUserId);
          if (
            authorIsBlocked ||
            deliveredPosts.has(post.id) ||
            deliveredClusters.has(post.duplicateClusterId)
          ) {
            continue;
          }
          const publisherRef = publisherRefFromAuthor(post);
          const viewerRef = { type: "personal" as const, id: mobileUserId };
          if (
            !publisherRef ||
            !(await canProfileViewContent(viewerRef, publisherRef)) ||
            (post.visibility === "followers" && !(await hasAcceptedFollow(viewerRef, publisherRef))) ||
            !["public", "followers"].includes(post.visibility)
          ) {
            continue;
          }

          // This is deliberately inside the serialized claim path. An invalid
          // or newly unavailable video/author never consumes a no-repeat row.
          const candidate = await prepareClipCandidate(post, now);
          if (!candidate) continue;

          const [postClaim] = await tx
            .insert(contentPostDeliveries)
            .values({
              mobileUserId,
              contentPostId: post.id,
              expiresAt,
            })
            .onConflictDoNothing()
            .returning({ id: contentPostDeliveries.contentPostId });
          if (!postClaim) continue;

          const [clusterClaim] = await tx
            .insert(contentClusterDeliveries)
            .values({
              mobileUserId,
              duplicateClusterId: post.duplicateClusterId,
              expiresAt,
            })
            .onConflictDoNothing()
            .returning({ id: contentClusterDeliveries.duplicateClusterId });
          if (!clusterClaim) {
            // Do not leave a phantom post claim after a cluster claim loses a
            // race with another request.
            await tx
              .delete(contentPostDeliveries)
              .where(
                and(
                  eq(contentPostDeliveries.mobileUserId, mobileUserId),
                  eq(contentPostDeliveries.contentPostId, post.id)
                )
              );
            continue;
          }
          deliveredPosts.add(post.id);
          deliveredClusters.add(post.duplicateClusterId);
          claimed.push(candidate);
          if (claimed.length >= limit) break;
        }

        if (batch.length < CLIP_FEED_CANDIDATE_BATCH_SIZE) break;
      }
      return claimed;
    });

    const viewerPromise = loadViewerContext(mobileUserId);
    const likedRows = selected.length
      ? await db
          .select({ contentPostId: contentPostLikes.contentPostId })
          .from(contentPostLikes)
          .where(
            and(
              eq(contentPostLikes.mobileUserId, mobileUserId),
              inArray(
                contentPostLikes.contentPostId,
                selected.map((candidate) => candidate.post.id)
              )
            )
          )
      : [];
    const likedPostIds = new Set(likedRows.map((row) => row.contentPostId));
    const publisherRefs = selected
      .map((candidate) => publisherRefFromAuthor(candidate.post))
      .filter((ref): ref is NonNullable<typeof ref> => ref !== null);
    const [publishers, viewer, promotions] = await Promise.all([
      loadPublishers(publisherRefs),
      viewerPromise,
      promotionCardsForClips(selected.filter(candidate => candidate.post.authorInfluencerProfileId).map(candidate => candidate.post.id)),
    ]);

    return c.json({
      items: selected.filter(candidate => !candidate.post.authorInfluencerProfileId || promotions.has(candidate.post.id)).map((candidate) => {
        const post = candidate.post;
        const ref = publisherRefFromAuthor(post);
        const publisher = ref ? publishers.get(publisherKey(ref)) ?? null : null;
        const canManage = viewerCanManage(viewer, post);
        const hideLikes = post.clipSettings?.hideLikeCount && !canManage;
        const hideShares = post.clipSettings?.hideShareCount && !canManage;
        return {
          publisherProfileId: ref?.id ?? candidate.author.id,
          publisherProfileType: ref?.type ?? (candidate.author.type === "provider" ? "business" : "personal"),
          publisher,
          id: post.id,
          format: "clip" as const,
          ...(post.format === "flash" ? { sourceFormat: "flash" as const } : {}),
          mediaType: "video" as const,
          status: post.status,
          caption: post.caption,
          clipSettings: post.clipSettings,
          mediaIds: post.mediaIds,
          thumbnailMediaId: post.thumbnailMediaId,
          hashtags: post.hashtags,
          // The public contract intentionally avoids persistence-specific
          // names such as `taggedMobileUserIds`.
          taggedUserIds: post.taggedMobileUserIds,
          location: post.location,
          visibility: post.visibility,
          author: publisher ? legacyAuthor(publisher) : { type: candidate.author.type, id: candidate.author.id, name: candidate.author.name, avatarUrl: candidate.author.avatarUrl },
          promotion: promotions.get(post.id) ?? null,
          createdAt: post.createdAt.toISOString(),
          publishedAt: post.publishedAt.toISOString(),
          expiresAt: post.expiresAt?.toISOString() ?? null,
          playbackUrl: candidate.playbackUrl,
          posterUrl: candidate.posterUrl,
          playback: {
            originalUrl: candidate.originalUrl,
            compatibleUrl: candidate.compatibleUrl,
            type: candidate.playbackType,
            hlsUrl:
              candidate.playbackType === "hls"
                ? candidate.playbackUrl
                : null,
            fallbackMp4Url:
              candidate.playbackType === "mp4"
                ? candidate.playbackUrl
                : null,
            expiresAt: null,
          },
          durationMs: candidate.durationMs,
          width: candidate.width,
          height: candidate.height,
          aspectRatio:
            candidate.width && candidate.height
              ? candidate.width / candidate.height
              : null,
          duplicateClusterId: post.duplicateClusterId,
          trendingScore: hideLikes || hideShares ? 0 : candidate.trendingScore,
          viewCount: post.viewCount,
          likeCount: hideLikes ? 0 : post.likeCount,
          commentCount: post.commentCount,
          shareCount: hideShares ? 0 : post.shareCount,
          viewerHasLiked: likedPostIds.has(post.id),
          viewerCanManage: canManage,
          music: musicAttributionFromEdit(post.edit),
        };
      }),
      nextCursor: null,
    });
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

/** Owner (or managing business member) removes a published post. */
contentMobileRoutes.delete("/posts/:id", async (c) => {
  try {
    const mobileUserId = await requireActiveMobile(c.get("auth"));
    return c.json({ post: await deletePost(mobileUserId, c.req.param("id")) });
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

/**
 * Records one meaningful view of a Clip, Flash post, or Story. One account can add
 * at most one count per post per 24 hours, even across both surfaces.
 */
contentMobileRoutes.post("/posts/:id/view-events", async (c) => {
  try {
    const mobileUserId = await requireActiveMobile(c.get("auth"));
    const body = RecordContentClipViewRequestSchema.parse(await c.req.json());
    const now = new Date();
    const requestedPostId = c.req.param("id").toLowerCase();
    const flashViewer = body.surface === "flash" || body.surface === "story"
      ? await clipViewerProfile(c, mobileUserId)
      : undefined;
    const clip = flashViewer
      ? undefined
      : await requireEligiblePublicClipForEngagement(mobileUserId, requestedPostId, now);
    const postId = clip?.post.id ?? requestedPostId;
    const data = await db.transaction(async (tx) => {
      // Keep the existing lock key so a Flash impression and a Clip play
      // cannot both win the same account/post window.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtext(${`content-clip-view:${mobileUserId}:${postId}`}))`
      );
      let updateCondition: ReturnType<typeof publishedPublicClipCondition>;
      if (clip) {
        const [block] = await tx
          .select({ id: mobileUserBlocks.id })
          .from(mobileUserBlocks)
          .where(blockConditionForAuthor(mobileUserId, clip.author))
          .limit(1);
        if (block) throw clipNotFoundError();
        updateCondition = publishedPublicClipCondition(postId, now);
      } else {
        const { post, viewer } = await requireVisiblePostRow(mobileUserId, postId, flashViewer, tx);
        if (post.format !== body.surface) throw clipNotFoundError();
        if (viewerCanManage(viewer, post)) return { recorded: false };
        updateCondition = and(
          eq(contentPosts.id, post.id),
          eq(contentPosts.format, post.format),
          eq(contentPosts.status, "published"),
          eq(contentPosts.visibility, post.visibility),
          or(isNull(contentPosts.expiresAt), gt(contentPosts.expiresAt, now))
        );
      }

      const [recentView] = await tx
        .select({ id: contentPostViewEvents.id })
        .from(contentPostViewEvents)
        .where(
          and(
            eq(contentPostViewEvents.contentPostId, postId),
            eq(contentPostViewEvents.mobileUserId, mobileUserId),
            gt(contentPostViewEvents.createdAt, contentClipViewWindowStart(now))
          )
        )
        .limit(1);
      if (recentView) return { recorded: false };

      const [event] = await tx
        .insert(contentPostViewEvents)
        .values({
          contentPostId: postId,
          mobileUserId,
          eventId: body.eventId,
          watchedMs: body.watchedMs,
        })
        .onConflictDoNothing()
        .returning({ id: contentPostViewEvents.id });
      if (!event) return { recorded: false };

      const [updated] = await tx
        .update(contentPosts)
        .set({ viewCount: sql`${contentPosts.viewCount} + 1` })
        .where(updateCondition)
        .returning({ viewCount: contentPosts.viewCount });
      if (!updated) throw clipNotFoundError();
      return { recorded: true, viewCount: updated.viewCount };
    });
    return c.json({ data });
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

/** Idempotent sampled startup/rebuffer telemetry; never changes engagement. */
contentMobileRoutes.post("/posts/:id/playback-events", async (c) => {
  try {
    const mobileUserId = await requireActiveMobile(c.get("auth"));
    const body = RecordContentClipPlaybackEventRequestSchema.parse(
      await c.req.json()
    );
    const { post } = await requireVisiblePost(
      mobileUserId,
      c.req.param("id")
    );
    if (!isClipVideoPost(post)) {
      throw clipNotFoundError();
    }
    const [event] = await db
      .insert(contentClipPlaybackEvents)
      .values({
        contentPostId: post.id,
        mobileUserId,
        eventId: body.eventId,
        eventType: body.eventType,
        valueMs: body.valueMs,
        sourceType: body.sourceType,
        networkType: body.networkType ?? null,
        preloaded: body.preloaded,
        sessionId: body.sessionId ?? null,
      })
      .onConflictDoNothing()
      .returning({ id: contentClipPlaybackEvents.id });
    return c.json({ data: { recorded: Boolean(event) } });
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

/**
 * A set-state like endpoint makes repeats and racing devices idempotent while
 * keeping the rank counter server-owned.
 */
/**
 * Public Clips keep their stricter feed-equivalent gate (playable public
 * video). Every other post (Flash, Stories, non-public content the viewer may
 * see) goes through the shared audience check, so likes work for personal
 * and business publishers alike.
 */
async function requireLikeablePost(
  mobileUserId: string,
  contentPostId: string,
  now: Date,
  viewerProfile: Awaited<ReturnType<typeof clipViewerProfile>>,
) {
  const [row] = await db
    .select({ format: contentPosts.format, visibility: contentPosts.visibility })
    .from(contentPosts)
    .where(eq(contentPosts.id, contentPostId))
    .limit(1);
  if (row?.format === "clip" && row.visibility === "public") {
    const { post, author } = await requireEligiblePublicClipForEngagement(
      mobileUserId,
      contentPostId,
      now
    );
    return {
      post,
      author,
      updateCondition: publishedPublicClipCondition(post.id, now),
    };
  }
  const { post, publisher } = await requireVisiblePost(
    mobileUserId,
    contentPostId,
    viewerProfile,
  );
  return {
    post,
    author: legacyAuthor(publisher) as ClipFeedAuthor,
    updateCondition: and(
      eq(contentPosts.id, post.id),
      eq(contentPosts.status, "published")
    ),
  };
}

contentMobileRoutes.put("/posts/:id/like", async (c) => {
  try {
    const mobileUserId = await requireActiveMobile(c.get("auth"));
    const body = SetContentClipLikeRequestSchema.parse(await c.req.json());
    const now = new Date();
    const viewerProfile = await clipViewerProfile(c, mobileUserId);
    const { post, author, updateCondition } = await requireLikeablePost(
      mobileUserId,
      c.req.param("id"),
      now,
      viewerProfile,
    );
    const data = await db.transaction(async (tx) => {
      const [block] = await tx
        .select({ id: mobileUserBlocks.id })
        .from(mobileUserBlocks)
        .where(blockConditionForAuthor(mobileUserId, author))
        .limit(1);
      if (block) throw clipNotFoundError();

      const unchanged = async (liked: boolean) => {
        const [current] = await tx.select({ likeCount: contentPosts.likeCount })
          .from(contentPosts).where(updateCondition).limit(1);
        if (!current) throw clipNotFoundError();
        return { liked, changed: false, likeCount: current.likeCount };
      };

      if (body.liked) {
        const [like] = await tx
          .insert(contentPostLikes)
          .values({ contentPostId: post.id, mobileUserId })
          .onConflictDoNothing()
          .returning({ contentPostId: contentPostLikes.contentPostId });
        if (!like) return unchanged(true);

        const [updated] = await tx
          .update(contentPosts)
          .set({ likeCount: sql`${contentPosts.likeCount} + 1` })
          .where(updateCondition)
          .returning({ likeCount: contentPosts.likeCount });
        if (!updated) throw clipNotFoundError();
        await updateContentPostLikeNotification(tx, post, mobileUserId, true);
        return { liked: true, changed: true, likeCount: updated.likeCount };
      }

      const [removed] = await tx
        .delete(contentPostLikes)
        .where(
          and(
            eq(contentPostLikes.contentPostId, post.id),
            eq(contentPostLikes.mobileUserId, mobileUserId)
          )
        )
        .returning({ contentPostId: contentPostLikes.contentPostId });
      if (!removed) return unchanged(false);

      const [updated] = await tx
        .update(contentPosts)
        .set({ likeCount: sql`GREATEST(${contentPosts.likeCount} - 1, 0)` })
        .where(updateCondition)
        .returning({ likeCount: contentPosts.likeCount });
      if (!updated) throw clipNotFoundError();
      await updateContentPostLikeNotification(tx, post, mobileUserId, false);
      return { liked: false, changed: true, likeCount: updated.likeCount };
    });
    const hideLikes = post.clipSettings?.hideLikeCount &&
      !viewerCanManage(await loadViewerContext(mobileUserId), post);
    return c.json({ data: hideLikes ? { ...data, likeCount: 0 } : data });
  } catch (error) {
    const { status, body } = errorResponse(error);
    return c.json(body, status);
  }
});

export const contentPublicRoutes = new Hono<AppEnv>();
contentPublicRoutes.get("/feeds/:format", async (c) => {
  const parsed = ContentFormatSchema.safeParse(c.req.param("format"));
  if (!parsed.success)
    return c.json(
      { error: { code: "validation_error", message: "Unknown feed format" } },
      400
    );
  const now = new Date();
  const rows = await db
    .select()
    .from(contentPosts)
    .where(
      and(
        eq(contentPosts.format, parsed.data),
        eq(contentPosts.status, "published"),
        // This endpoint has no viewer identity, so it must never reveal content
        // intended for followers, friends, or a community.
        eq(contentPosts.visibility, "public"),
        parsed.data === "story" ? gt(contentPosts.expiresAt, now) : undefined
      )
    )
    .orderBy(desc(contentPosts.publishedAt))
    .limit(50);
  const publicRows = (
    await Promise.all(
      rows.map(async post => {
        const ref = publisherRefFromAuthor(post);
        if (!ref) return null;
        try { return (await getProfilePrivacy(ref)).isPrivate ? null : post; }
        catch (error: any) { if (error.status === 404) return null; throw error; }
      }),
    )
  ).filter((post): post is ClipPost => post !== null);
  const publishers = await loadPublishers(
    publicRows
      .map((post) => publisherRefFromAuthor(post))
      .filter((ref): ref is NonNullable<typeof ref> => ref !== null)
  );
  const items = publicRows.flatMap((post) => {
    const ref = publisherRefFromAuthor(post);
    const publisher = ref ? publishers.get(publisherKey(ref)) : undefined;
    // Inactive users / non-active businesses are dropped, as in every feed.
    if (!ref || !publisher) return [];
    // Owner id and moderator notes are internal; never send them to the
    // unauthenticated feed.
    const {
      createdByMobileUserId: _owner,
      reviewNote: _reviewNote,
      reviewedAt: _reviewedAt,
      ...rest
    } = post;
    void _owner;
    void _reviewNote;
    void _reviewedAt;
    return [
      {
        ...rest,
        likeCount: post.clipSettings?.hideLikeCount ? 0 : post.likeCount,
        shareCount: post.clipSettings?.hideShareCount ? 0 : post.shareCount,
        publisherProfileId: ref.id,
        publisherProfileType: ref.type,
        publisher,
        author: legacyAuthor(publisher),
      },
    ];
  });
  return c.json({ items });
});
