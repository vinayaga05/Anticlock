/**
 * DB-backed integration tests for publishing AS a profile (personal or
 * business) and for who can see the result. They run against a real
 * Postgres when TEST_DATABASE_URL is set (CI provides one; locally:
 * `docker run -p 55432:5432 -e POSTGRES_USER=anticlock -e POSTGRES_PASSWORD=anticlock postgres:16-alpine`,
 * `DATABASE_URL=… pnpm db:migrate`, then
 * `TEST_DATABASE_URL=… pnpm test`). Without it the suite is skipped.
 *
 * Two main accounts are used throughout: A owns a personal profile and
 * two businesses, B is an unrelated viewer; C owns another business.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL?.trim();
if (TEST_DATABASE_URL) {
  // Must be set before the db client module is first imported.
  process.env.DATABASE_URL = TEST_DATABASE_URL;
  process.env.MEDIA_STORAGE = "local";
  process.env.MEDIA_LOCAL_DIR = mkdtempSync(path.join(tmpdir(), "anticlock-media-"));
  process.env.API_PUBLIC_URL = "http://localhost:4000";
  delete process.env.R2_ACCOUNT_ID;
  delete process.env.CONTENT_REQUIRE_REVIEW;
}

// 1x1 transparent PNG.
const PNG_BYTES = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64"
);

type Json = Record<string, any>;

describe("content publisher profiles (integration)", { skip: !TEST_DATABASE_URL }, () => {
  let app: { request: (path: string, init?: RequestInit) => Promise<Response> };
  let db: any;
  let sqlClient: any;
  let schema: any;
  let signToken: any;

  const runId = randomUUID().slice(0, 8);
  const A = randomUUID();
  const B = randomUUID();
  const C = randomUUID();
  // BIZ2 is created by another account (D) and A is granted an owner
  // provider_memberships row — how a user gets access to a business they
  // did not create. (Owners can also create several businesses directly.)
  const D = randomUUID();
  const BIZ1 = randomUUID();
  const BIZ2 = randomUUID();
  const BIZ_C = randomUUID();
  const treeId = `test-tree-${runId}`;
  const categoryId = `test-cat-${runId}`;
  const otherCategoryId = `test-other-cat-${runId}`;
  const tokens: Record<string, string> = {};
  let adminToken = "";

  async function call(
    who: string,
    method: string,
    url: string,
    body?: unknown,
    headers: Record<string, string> = {}
  ): Promise<{ status: number; json: Json }> {
    const res = await app.request(url, {
      method,
      headers: {
        authorization: `Bearer ${who === "admin" ? adminToken : tokens[who]}`,
        ...(body !== undefined ? { "content-type": "application/json" } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, json: text ? JSON.parse(text) : {} };
  }

  /** A ready, owner-tagged asset (as if uploaded via an R2 upload session). */
  async function readyAsset(
    owner: string,
    kind: "video" | "image",
    access: "public" | "private" = "public"
  ) {
    const id = randomUUID();
    const bucket = access === "public" ? "public-media" : "private-documents";
    await db.insert(schema.mediaAssets).values({
      id,
      kind,
      storageProvider: "local",
      storageKey: `${access}/content-${owner}/${id}/final.${kind === "video" ? "mp4" : "png"}`,
      bucket,
      mimeType: kind === "video" ? "video/mp4" : "image/png",
      byteSize: 1000,
      durationMs: kind === "video" ? 10_000 : null,
      accessLevel: access,
      processingStatus: "ready",
      moderationStatus: "approved",
      checksumSha256: `${runId}-${id}`,
    });
    return id;
  }

  /** Full draft flow: create draft → attach media → publish. */
  async function publish(
    who: string,
    input: {
      contentType: "clip" | "reel" | "flash" | "story" | "news";
      headline?: string;
      publisherProfileId: string;
      publisherProfileType?: "personal" | "business";
      visibility?: string;
      mediaType?: "text" | "image" | "video" | "hybrid";
      caption?: string;
      storyStyle?: { backgroundColor?: string; textColor?: string; textX?: number; textY?: number; textScale?: number; sticker?: string };
      media?: ("video" | "image")[];
    }
  ) {
    const created = await call(who, "POST", "/v1/content/drafts", {
      contentType: input.contentType,
      publisherProfileId: input.publisherProfileId,
      ...(input.publisherProfileType
        ? { publisherProfileType: input.publisherProfileType }
        : {}),
      visibility: input.visibility ?? "public",
      metadata: {
        mediaType: input.mediaType ?? (input.media?.length ? input.media[0] : "text"),
        ...(input.headline ? { headline: input.headline } : {}),
        caption: input.caption ?? `post ${randomUUID().slice(0, 6)}`,
        ...(input.storyStyle ? { storyStyle: input.storyStyle } : {}),
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const draftId = created.json.draft.id as string;
    assert.equal(created.json.draft.contentStatus, "draft");
    if (input.media?.length) {
      const access = (input.visibility ?? "public") === "public" ? "public" : "private";
      const mediaIds: string[] = [];
      for (const kind of input.media) mediaIds.push(await readyAsset(who === "A" ? A : who === "B" ? B : C, kind, access));
      const patched = await call(who, "PATCH", `/v1/content/drafts/${draftId}`, { mediaIds });
      assert.equal(patched.status, 200, JSON.stringify(patched.json));
      // Media READY does not make content public; it waits for publish.
      assert.equal(patched.json.draft.contentStatus, "draft");
    }
    const published = await call(who, "POST", `/v1/content/drafts/${draftId}/publish`, {});
    assert.equal(published.status, 201, JSON.stringify(published.json));
    return { draftId, postId: published.json.post.id as string, response: published.json };
  }

  function ids(items: Json[]) {
    return items.map((item) => item.id);
  }

  before(async () => {
    const { Hono } = await import("hono");
    const content = await import("./content.js");
    const { profileFollowRoutes } = await import("./profile-follows.js");
    const { moderationAdminRoutes } = await import("./moderation.js");
    const { contentSafetyRoutes } = await import("./contentSafety.js");
    const { marketplaceRoutes } = await import("./provider.js");
    const { notificationsMobileRoutes } = await import("./notifications.js");
    ({ signToken } = await import("../lib/auth.js"));
    const client = await import("../db/client.js");
    db = client.db;
    sqlClient = client.sql;
    schema = await import("../db/schema.js");

    const hono = new Hono();
    hono.route("/v1/content", content.contentMobileRoutes);
    hono.route("/v1/content", content.contentPublicRoutes);
    hono.route("/v1/content", contentSafetyRoutes);
    hono.route("/v1/profile-follows", profileFollowRoutes);
    hono.route("/v1/notifications", notificationsMobileRoutes);
    hono.route("/v1/marketplace", marketplaceRoutes);
    hono.route("/admin/moderation", moderationAdminRoutes);
    app = hono as unknown as typeof app;

    await db.insert(schema.mobileUsers).values([
      { id: A, phone: `+91a${runId}`, displayName: "Asha Personal", avatarUrl: "https://cdn.example.com/asha.png" },
      { id: B, phone: `+91b${runId}`, displayName: "Bala Viewer", handle: `balav_${runId}` },
      { id: C, phone: `+91c${runId}`, displayName: "Chitra Other" },
      { id: D, phone: `+91d${runId}`, displayName: "Bakery Holding" },
    ]);
    await db.insert(schema.serviceTrees).values({ id: treeId, slug: treeId, name: "Test tree" }).onConflictDoNothing();
    await db
      .insert(schema.serviceCategories)
      .values([
        { id: categoryId, treeId, name: "Yoga Studio" },
        { id: otherCategoryId, treeId, name: "Bakery" },
      ])
      .onConflictDoNothing();
    await db.insert(schema.providers).values([
      {
        id: BIZ1,
        mobileUserId: A,
        providerKind: "business",
        name: "Asha Yoga Studio",
        publicProfile: { common: { basic: { handle: "ashayoga", logoUrl: "https://cdn.example.com/yoga.png" } } },
      },
      { id: BIZ2, mobileUserId: D, providerKind: "business", name: "Asha Bakery" },
      { id: BIZ_C, mobileUserId: C, providerKind: "business", name: "Chitra Clinic" },
    ]);
    await db.insert(schema.providerMemberships).values([
      { providerId: BIZ1, mobileUserId: A, role: "owner" },
      { providerId: BIZ2, mobileUserId: A, role: "owner" },
      { providerId: BIZ_C, mobileUserId: C, role: "owner" },
    ]);
    await db.insert(schema.providerServiceOfferings).values([
      { providerId: BIZ1, categoryId },
      { providerId: BIZ_C, categoryId },
      { providerId: BIZ2, categoryId: otherCategoryId },
    ]);

    for (const [name, id] of Object.entries({ A, B, C, D })) {
      tokens[name] = await signToken({ sub: id, email: "", name, roles: [], kind: "mobile" });
    }
    adminToken = await signToken({
      sub: randomUUID(),
      email: "admin@example.com",
      name: "Admin",
      roles: [],
      permissions: ["moderation.act"],
      kind: "admin",
    });
  });

  after(async () => {
    if (!db) return;
    const { like, inArray } = await import("drizzle-orm");
    await db.delete(schema.mobileUsers).where(inArray(schema.mobileUsers.id, [A, B, C, D]));
    await db.delete(schema.mediaAssets).where(like(schema.mediaAssets.checksumSha256, `${runId}-%`));
    await db
      .delete(schema.serviceCategories)
      .where(inArray(schema.serviceCategories.id, [categoryId, otherCategoryId]));
    await db.delete(schema.serviceTrees).where(inArray(schema.serviceTrees.id, [treeId]));
    await sqlClient.end({ timeout: 5 });
  });

  it("lists the personal profile and every owned business as publishing identities", async () => {
    const res = await call("A", "GET", "/v1/content/identities");
    assert.equal(res.status, 200);
    const identities = res.json.identities as Json[];
    assert.deepEqual([identities[0]!.profileType, identities[0]!.id], ["personal", A]);
    assert.deepEqual(
      identities
        .slice(1)
        .map((i) => `${i.profileType}:${i.id}`)
        .sort(),
      [`business:${BIZ1}`, `business:${BIZ2}`].sort()
    );
    const yoga = identities.find((i) => i.id === BIZ1)!;
    assert.equal(yoga.publisher.businessCategory, "Yoga Studio");
    assert.equal(yoga.type, "provider", "legacy field kept for old clients");
  });

  it("1) a public Reel published as Personal shows in B's Clips feed and on A's personal profile", async () => {
    const { postId, response } = await publish("A", {
      contentType: "reel",
      publisherProfileId: A,
      media: ["video"],
      mediaType: "video",
    });
    assert.equal(response.post.contentStatus, "published");
    assert.equal(response.draft.publisherProfileType, "personal");

    const feed = await call("B", "GET", "/v1/content/feeds/clip");
    assert.equal(feed.status, 200, JSON.stringify(feed.json));
    const item = (feed.json.items as Json[]).find((i) => i.id === postId);
    assert.ok(item, "B sees A's reel in the Clips feed");
    assert.equal(item.publisher.type, "personal");
    assert.equal(item.publisher.displayName, "Asha Personal");
    assert.equal(item.author.type, "user");

    const profile = await call("B", "GET", `/v1/content/profiles/personal/${A}/posts?format=clip`);
    assert.equal(profile.status, 200);
    assert.ok(ids(profile.json.items).includes(postId));
    const summary = await call("B", "GET", `/v1/content/profiles/personal/${A}`);
    assert.equal(summary.json.profile.counts.clips, 1);
    assert.equal(summary.json.profile.viewerCanManage, false);
  });

  it("2) a Reel published as Business 1 shows under Business 1, not under A's personal profile", async () => {
    const { postId } = await publish("A", {
      contentType: "clip",
      publisherProfileId: BIZ1,
      publisherProfileType: "business",
      media: ["video"],
      mediaType: "video",
    });
    const feed = await call("B", "GET", "/v1/content/feeds/clip");
    const item = (feed.json.items as Json[]).find((i) => i.id === postId);
    assert.ok(item, "B sees the business reel in Clips");
    assert.equal(item.publisher.type, "business");
    assert.equal(item.publisher.id, BIZ1);
    assert.equal(item.publisher.displayName, "Asha Yoga Studio");
    assert.equal(item.publisherProfileType, "business");
    assert.equal(item.providerId, BIZ1);
    assert.equal(item.businessId, BIZ1);
    assert.equal(item.serviceCategoryId, categoryId);

    const biz = await call("B", "GET", `/v1/content/profiles/business/${BIZ1}/posts?format=clip`);
    assert.deepEqual(ids(biz.json.items), [postId]);
    const personal = await call("B", "GET", `/v1/content/profiles/personal/${A}/posts?format=clip`);
    assert.ok(!ids(personal.json.items).includes(postId), "never mixed into personal");
    const summary = await call("B", "GET", `/v1/content/profiles/business/${BIZ1}`);
    assert.equal(summary.json.profile.counts.clips, 1);
    assert.equal(summary.json.profile.serviceCategoryId, categoryId);
    assert.deepEqual(summary.json.profile.serviceCategoryIds, [categoryId]);
  });

  it("3) Business 1 and Business 2 content never mix", async () => {
    const { postId: biz2Post } = await publish("A", {
      contentType: "flash",
      publisherProfileId: BIZ2,
      caption: "fresh bread",
    });
    const biz1 = await call("B", "GET", `/v1/content/profiles/business/${BIZ1}/posts?format=flash`);
    const biz2 = await call("B", "GET", `/v1/content/profiles/business/${BIZ2}/posts?format=flash`);
    assert.ok(!ids(biz1.json.items).includes(biz2Post));
    assert.deepEqual(ids(biz2.json.items), [biz2Post]);
    assert.equal(biz2.json.items[0].publisher.displayName, "Asha Bakery");
  });

  it("4) Flash text, image and video posts from a business are visible to B in Flash and on the business profile", async () => {
    const text = await publish("A", { contentType: "flash", publisherProfileId: BIZ1, caption: "Open today" });
    const image = await publish("A", { contentType: "flash", publisherProfileId: BIZ1, media: ["image"], mediaType: "image" });
    const video = await publish("A", { contentType: "flash", publisherProfileId: BIZ1, media: ["video"], mediaType: "video" });
    const mixed = await publish("A", {
      contentType: "flash",
      publisherProfileId: BIZ1,
      media: ["image", "video"],
      mediaType: "hybrid",
    });
    const feed = await call("B", "GET", "/v1/content/posts?format=flash");
    assert.equal(feed.status, 200);
    const feedIds = ids(feed.json.items);
    for (const p of [text, image, video, mixed]) assert.ok(feedIds.includes(p.postId));
    // `data` stays as a compatibility alias for the shipped mobile client.
    assert.deepEqual(ids(feed.json.data), feedIds);
    const mixedItem = (feed.json.items as Json[]).find((i) => i.id === mixed.postId)!;
    assert.deepEqual(mixedItem.media.map((m: Json) => m.kind), ["image", "video"]);
    assert.ok(mixedItem.media.every((m: Json) => /^https?:\/\//.test(m.url)));

    const profile = await call("B", "GET", `/v1/content/profiles/business/${BIZ1}/posts?format=flash`);
    for (const p of [text, image, video, mixed]) assert.ok(ids(profile.json.items).includes(p.postId));
    const personal = await call("B", "GET", `/v1/content/profiles/personal/${A}/posts?format=flash`);
    assert.equal(personal.json.items.length, 0);

    // Engagement works on business-published Flash posts.
    const like = await call("B", "PUT", `/v1/content/posts/${image.postId}/like`, { liked: true });
    assert.equal(like.status, 200, JSON.stringify(like.json));
    assert.equal(like.json.data.likeCount, 1);
    const repeatedLike = await call("B", "PUT", `/v1/content/posts/${image.postId}/like`, { liked: true });
    assert.equal(repeatedLike.status, 200);
    assert.deepEqual(repeatedLike.json.data, { liked: true, changed: false, likeCount: 1 });
    const report = await call("B", "POST", `/v1/content/posts/${text.postId}/reports`, { reason: "spam" });
    assert.equal(report.status, 201, JSON.stringify(report.json));
  });

  it("5) a Story from a business shows the business in B's tray until it expires", async () => {
    const { postId } = await publish("A", {
      contentType: "story",
      publisherProfileId: BIZ1,
      media: ["image"],
      mediaType: "image",
    });
    const tray = await call("B", "GET", "/v1/content/posts?format=story");
    const story = (tray.json.items as Json[]).find((i) => i.id === postId);
    assert.ok(story, "B sees the story");
    assert.equal(story.publisher.displayName, "Asha Yoga Studio");
    assert.equal(story.publisher.avatarUrl, "https://cdn.example.com/yoga.png");
    assert.ok(new Date(story.expiresAt).getTime() > Date.now() + 23 * 60 * 60 * 1000);

    const { eq } = await import("drizzle-orm");
    await db
      .update(schema.contentPosts)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.contentPosts.id, postId));
    const after = await call("B", "GET", "/v1/content/posts?format=story");
    assert.ok(!ids(after.json.items).includes(postId), "expired story is gone");
  });

  it("preserves the Story canvas presentation through draft, publish and viewer feed", async () => {
    const storyStyle = { backgroundColor: "#112244", textColor: "#ffffff", textX: 0.4, textY: 0.2, textScale: 1.5, sticker: "✨" };
    const { postId } = await publish("A", { contentType: "story", publisherProfileId: A, mediaType: "text", caption: "Little moments", storyStyle });
    const tray = await call("B", "GET", "/v1/content/posts?format=story");
    const story = (tray.json.items as Json[]).find(item => item.id === postId);
    assert.ok(story, "published Story appears in an eligible viewer's tray");
    assert.equal(story.caption, "Little moments");
    assert.deepEqual(story.storyStyle, storyStyle);
  });

  it("6) draft/uploading/processing/pending_review/rejected content is only visible in A's management view", async () => {
    // draft
    const draft = await call("A", "POST", "/v1/content/drafts", {
      contentType: "flash",
      publisherProfileId: BIZ1,
      metadata: { caption: "still a draft" },
    });
    // uploading: a real upload session tied to the draft (local storage)
    const uploading = await call("A", "POST", "/v1/content/drafts", {
      contentType: "flash",
      publisherProfileId: A,
      metadata: { mediaType: "image", caption: "uploading" },
    });
    const session = await call(
      "A",
      "POST",
      "/v1/content/uploads",
      { kind: "image", filename: "a.png", contentType: "image/png", byteSize: PNG_BYTES.length, draftId: uploading.json.draft.id },
      { "x-anticlock-context-type": "user", "x-anticlock-context-id": A }
    );
    assert.equal(session.status, 201, JSON.stringify(session.json));
    // processing: media attached but not ready yet
    const processing = await call("A", "POST", "/v1/content/drafts", {
      contentType: "flash",
      publisherProfileId: A,
      metadata: { mediaType: "image", caption: "processing" },
    });
    const patched = await call("A", "PATCH", `/v1/content/drafts/${processing.json.draft.id}`, {
      mediaIds: [session.json.upload.mediaId],
    });
    assert.equal(patched.json.draft.contentStatus, "processing");
    const early = await call("A", "POST", `/v1/content/drafts/${processing.json.draft.id}/publish`, {});
    assert.equal(early.status, 409);
    assert.equal(early.json.error.code, "media_processing");

    // pending_review + rejected (review mode)
    process.env.CONTENT_REQUIRE_REVIEW = "true";
    let pending: Awaited<ReturnType<typeof publish>>;
    let rejected: Awaited<ReturnType<typeof publish>>;
    try {
      pending = await publish("A", { contentType: "flash", publisherProfileId: BIZ1, caption: "awaiting review" });
      rejected = await publish("A", { contentType: "flash", publisherProfileId: BIZ1, caption: "will be rejected" });
    } finally {
      delete process.env.CONTENT_REQUIRE_REVIEW;
    }
    assert.equal(pending.response.post.contentStatus, "pending_review");
    const reject = await call("admin", "POST", `/admin/moderation/content/${rejected.postId}/review`, { decision: "reject" });
    assert.equal(reject.status, 200, JSON.stringify(reject.json));

    const mine = await call("A", "GET", "/v1/content/mine");
    assert.equal(mine.status, 200);
    const statusById = new Map((mine.json.items as Json[]).map((i) => [i.draftId, i.contentStatus]));
    assert.equal(statusById.get(draft.json.draft.id), "draft");
    assert.equal(statusById.get(uploading.json.draft.id), "uploading");
    assert.equal(statusById.get(processing.json.draft.id), "processing");
    assert.equal(statusById.get(pending.draftId), "pending_review");
    assert.equal(statusById.get(rejected.draftId), "rejected");
    // Management view spans profiles and carries the owner id.
    assert.ok((mine.json.items as Json[]).every((i) => i.ownerUserId === A));

    const hiddenPosts = [pending.postId, rejected.postId];
    const feed = await call("B", "GET", "/v1/content/posts?format=flash&limit=50");
    const profile = await call("B", "GET", `/v1/content/profiles/business/${BIZ1}/posts?format=flash&limit=50`);
    for (const id of hiddenPosts) {
      assert.ok(!ids(feed.json.items).includes(id));
      assert.ok(!ids(profile.json.items).includes(id));
    }
    const peek = await call("B", "GET", `/v1/content/drafts/${draft.json.draft.id}`);
    assert.equal(peek.status, 404, "B cannot read A's draft");
    const hijack = await call("B", "PATCH", `/v1/content/drafts/${draft.json.draft.id}`, { metadata: { caption: "x" } });
    assert.equal(hijack.status, 404);
    const bMine = await call("B", "GET", "/v1/content/mine");
    assert.equal(bMine.json.items.length, 0);

    // Approval publishes without changing the publisher.
    const approve = await call("admin", "POST", `/admin/moderation/content/${pending.postId}/review`, { decision: "approve" });
    assert.equal(approve.status, 200);
    const afterApproval = await call("B", "GET", `/v1/content/profiles/business/${BIZ1}/posts?format=flash&limit=50`);
    const approved = (afterApproval.json.items as Json[]).find((i) => i.id === pending.postId);
    assert.ok(approved);
    assert.equal(approved.publisher.id, BIZ1);
  });

  it("7) followers / friends / private audiences are enforced", async () => {
    const followers = await publish("A", { contentType: "flash", publisherProfileId: A, visibility: "followers", caption: "followers only" });
    const friends = await publish("A", { contentType: "flash", publisherProfileId: A, visibility: "friends", caption: "friends only" });
    const priv = await publish("A", { contentType: "flash", publisherProfileId: A, visibility: "private", caption: "only me" });
    const restricted = [followers.postId, friends.postId, priv.postId];

    // There is no follower/friend graph in the API yet, so B is not eligible.
    const bFeed = await call("B", "GET", "/v1/content/posts?format=flash&limit=50");
    const bProfile = await call("B", "GET", `/v1/content/profiles/personal/${A}/posts?format=flash&limit=50`);
    for (const id of restricted) {
      assert.ok(!ids(bFeed.json.items).includes(id));
      assert.ok(!ids(bProfile.json.items).includes(id));
    }
    const bLike = await call("B", "PUT", `/v1/content/posts/${priv.postId}/like`, { liked: true });
    assert.equal(bLike.status, 404);

    const aProfile = await call("A", "GET", `/v1/content/profiles/personal/${A}/posts?format=flash&limit=50`);
    for (const id of restricted) assert.ok(ids(aProfile.json.items).includes(id), "owner sees own restricted posts");
    const privItem = (aProfile.json.items as Json[]).find((i) => i.id === priv.postId)!;
    assert.equal(privItem.visibility, "only_me");
    assert.equal(privItem.viewerCanManage, true);
  });

  it("8) publishing with another user's profile is rejected with 403", async () => {
    const otherBusiness = await call("A", "POST", "/v1/content/drafts", {
      contentType: "clip",
      publisherProfileId: BIZ_C,
      publisherProfileType: "business",
    });
    assert.equal(otherBusiness.status, 403);
    const otherPersonal = await call("A", "POST", "/v1/content/drafts", {
      contentType: "flash",
      publisherProfileId: B,
      publisherProfileType: "personal",
      metadata: { caption: "impersonation" },
    });
    assert.equal(otherPersonal.status, 403);
    const legacyHeader = await call(
      "A",
      "POST",
      "/v1/content/containers",
      { format: "flash", mediaType: "text", caption: "legacy", visibility: "public" },
      { "x-anticlock-context-type": "provider", "x-anticlock-context-id": BIZ_C }
    );
    assert.equal(legacyHeader.status, 403);
    const comment = await call("B", "GET", "/v1/content/posts?format=flash");
    const target = (comment.json.items as Json[])[0]!;
    const commentAsOther = await call("B", "POST", `/v1/content/posts/${target.id}/comments`, {
      body: "hi",
      publisherProfileId: BIZ1,
    });
    assert.equal(commentAsOther.status, 403);
  });

  it('returns visible Flash likers and refreshes after like and unlike', async () => {
    const { eq } = await import("drizzle-orm");
    const { postId } = await publish('A', { contentType: 'flash', publisherProfileId: A });
    const path = `/v1/content/posts/${postId}`;
    assert.equal((await call('B', 'PUT', `${path}/like`, { liked: true })).status, 200);
    for (const viewer of ['A', 'B', 'C'] as const) {
      const result = await call(viewer, 'GET', `${path}/likes?limit=1&q=Bala`);
      assert.equal(result.status, 200);
      assert.deepEqual(result.json.items.map((item: Json) => item.id), [B]);
      assert.equal(result.json.likeCount, 1);
      const totals = await call(viewer, 'GET', `${path}/engagement-totals`);
      assert.equal(totals.status, 200);
      assert.deepEqual(totals.json, { likeCount: 1, viewCount: 0 });
    }
    assert.equal((await call('B', 'PUT', `${path}/like`, { liked: false })).status, 200);
    assert.deepEqual((await call('C', 'GET', `${path}/likes`)).json.items, []);
    await db.update(schema.contentPosts).set({ visibility: 'only_me' }).where(eq(schema.contentPosts.id, postId));
    assert.equal((await call('B', 'GET', `${path}/likes`)).status, 404);
  });

  it('records a Story view for another account and deduplicates repeated views', async () => {
    const { postId } = await publish('A', { contentType: 'story', publisherProfileId: A, media: ['image'] });
    const path = `/v1/content/posts/${postId}/view-events`;
    const view = { surface: 'story', eventId: randomUUID(), watchedMs: 2000 };
    assert.deepEqual((await call('A', 'POST', path, view)).json.data, { recorded: false });
    assert.deepEqual((await call('B', 'POST', path, view)).json.data, { recorded: true, viewCount: 1 });
    assert.deepEqual((await call('B', 'POST', path, view)).json.data, { recorded: false });
  });

  it('lets the owner save a private Flash video without exposing it to other accounts', async () => {
    const { postId } = await publish('A', {
      contentType: 'flash', publisherProfileId: A, media: ['video'], visibility: 'only_me',
    });
    const path = `/v1/content/posts/${postId}/save`;
    assert.equal((await call('A', 'PUT', path, { saved: true })).status, 200);
    assert.deepEqual((await call('A', 'GET', path)).json, { saved: true });
    assert.equal((await call('B', 'PUT', path, { saved: true })).status, 404);
    const saved = await call('A', 'GET', '/v1/content/posts/saved/clips');
    assert.ok(saved.json.items.some((item: Json) => item.id === postId));
  });

  it("counts visible Flash impressions once per account and returns the new total to the owner", async () => {
    const { postId } = await publish("A", {
      contentType: "flash",
      publisherProfileId: A,
      caption: "Flash view totals",
    });
    const postPath = `/v1/content/posts/${postId}`;
    const viewPath = `${postPath}/view-events`;
    const impression = () => ({ surface: "flash", eventId: randomUUID(), watchedMs: 2_000 });
    const first = impression();
    assert.equal((await call("A", "GET", `${postPath}/likes`)).json.viewCount, 0);
    assert.deepEqual((await call("A", "POST", viewPath, impression())).json.data, { recorded: false });
    assert.equal((await call("B", "POST", viewPath, { ...first, watchedMs: 500 })).status, 400);

    const concurrent = await Promise.all([
      call("B", "POST", viewPath, first),
      call("B", "POST", viewPath, first),
      call("B", "POST", viewPath, impression()),
    ]);
    assert.ok(concurrent.every(response => response.status === 200));
    assert.equal(concurrent.filter(response => response.json.data.recorded).length, 1);
    const reopened = await call("A", "GET", `${postPath}/likes`);
    assert.equal(reopened.status, 200);
    assert.deepEqual(reopened.json, { items: [], nextCursor: null, likeCount: 0, viewCount: 1 });
    assert.deepEqual((await call("B", "GET", `${postPath}/likes`)).json, reopened.json);
    assert.equal((await call("C", "POST", viewPath, impression())).json.data.viewCount, 2);
    assert.equal((await call("A", "GET", `${postPath}/likes?q=unmatched`)).json.viewCount, 2);

    const imagePost = await publish("A", {
      contentType: "flash",
      publisherProfileId: BIZ1,
      publisherProfileType: "business",
      media: ["image"],
    });
    const imageView = await call("B", "POST", `/v1/content/posts/${imagePost.postId}/view-events`, impression());
    assert.equal(imageView.status, 200, JSON.stringify(imageView.json));
    assert.deepEqual(imageView.json.data, { recorded: true, viewCount: 1 });
  });

  it("records Flash views only for a viewer allowed to see the post", async () => {
    const { eq } = await import("drizzle-orm");
    const { postId } = await publish("C", {
      contentType: "flash",
      publisherProfileId: BIZ_C,
      publisherProfileType: "business",
      visibility: "followers",
    });
    const postPath = `/v1/content/posts/${postId}`;
    const viewPath = `${postPath}/view-events`;
    const asBusiness = `${viewPath}?viewerProfileType=business&viewerProfileId=${BIZ1}`;
    const impression = () => ({ surface: "flash", eventId: randomUUID(), watchedMs: 2_000 });
    assert.equal((await call("B", "POST", viewPath, impression())).status, 404);
    assert.equal((await call("B", "POST", asBusiness, impression())).status, 403);
    assert.deepEqual((await call("C", "POST", viewPath, impression())).json.data, { recorded: false });
    const followId = randomUUID();
    await db.insert(schema.profileFollows).values({
      id: followId, followerProfileId: BIZ1, followerProfileType: "business",
      followedProfileId: BIZ_C, followedProfileType: "business", status: "accepted",
    });
    try {
      assert.equal((await call("A", "POST", viewPath, impression())).status, 404);
      const view = await call("A", "POST", asBusiness, impression());
      assert.equal(view.status, 200, JSON.stringify(view.json));
      assert.deepEqual(view.json.data, { recorded: true, viewCount: 1 });
      const blockId = randomUUID();
      await db.insert(schema.profileBlocks).values({
        id: blockId, blockerProfileId: BIZ_C, blockerProfileType: "business",
        blockedProfileId: BIZ1, blockedProfileType: "business",
      });
      try {
        assert.equal((await call("A", "POST", asBusiness, impression())).status, 404);
      } finally {
        await db.delete(schema.profileBlocks).where(eq(schema.profileBlocks.id, blockId));
      }
    } finally {
      await db.delete(schema.profileFollows).where(eq(schema.profileFollows.id, followId));
    }
    assert.equal((await call("C", "GET", `${postPath}/likes`)).json.viewCount, 1);
    assert.equal((await call("C", "DELETE", postPath)).status, 200);
    assert.equal((await call("C", "POST", viewPath, impression())).status, 404);
  });

  it("persists comment likes across reloads, deduplicates retries, and scopes them to the viewer", async () => {
    const { postId } = await publish("A", { contentType: "flash", publisherProfileId: A, caption: "Comment likes" });
    const created = await call("A", "POST", `/v1/content/posts/${postId}/comments`, { body: "Like this" });
    assert.equal(created.status, 201);
    const commentId = created.json.comment.id;
    const likeUrl = `/v1/content/posts/${postId}/comments/${commentId}/like`;
    for (let i = 0; i < 2; i++) {
      const liked = await call("B", "PUT", likeUrl, { liked: true });
      assert.equal(liked.status, 200, JSON.stringify(liked.json));
      assert.deepEqual(liked.json.data, { liked: true, likeCount: 1 });
    }
    const reload = await call("B", "GET", `/v1/content/posts/${postId}/comments`);
    assert.equal(reload.json.items[0].viewerHasLiked, true);
    assert.equal(reload.json.items[0].likeCount, 1);
    const otherViewer = await call("A", "GET", `/v1/content/posts/${postId}/comments`);
    assert.equal(otherViewer.json.items[0].viewerHasLiked, false);
    assert.equal(otherViewer.json.items[0].likeCount, 1);
    const businessLike = await call("B", "PUT", `${likeUrl}?viewerProfileType=business&viewerProfileId=${BIZ1}`, { liked: true });
    assert.equal(businessLike.status, 403);
    const wrongPost = await publish("A", { contentType: "flash", publisherProfileId: A, caption: "Wrong post" });
    const mismatch = await call("B", "PUT", `/v1/content/posts/${wrongPost.postId}/comments/${commentId}/like`, { liked: true });
    assert.equal(mismatch.status, 404);
    for (let i = 0; i < 2; i++) {
      const unliked = await call("B", "PUT", likeUrl, { liked: false });
      assert.deepEqual(unliked.json.data, { liked: false, likeCount: 0 });
    }
    const afterUnlike = await call("B", "GET", `/v1/content/posts/${postId}/comments`);
    assert.equal(afterUnlike.json.items[0].viewerHasLiked, false);
    assert.equal(afterUnlike.json.items[0].likeCount, 0);
  });

  it("10) publisher name/avatar/handle/businessCategory are server-derived everywhere, including comments", async () => {
    const { postId } = await publish("A", { contentType: "flash", publisherProfileId: BIZ1, caption: "Comment on me" });
    const asBusiness = await call("A", "POST", `/v1/content/posts/${postId}/comments`, {
      body: "Thanks for visiting!",
      publisherProfileId: BIZ1,
    });
    assert.equal(asBusiness.status, 201, JSON.stringify(asBusiness.json));
    const asB = await call("B", "POST", `/v1/content/posts/${postId}/comments`, { body: "Love it" });
    assert.equal(asB.status, 201);

    const expectedBusiness = {
      id: BIZ1,
      type: "business",
      displayName: "Asha Yoga Studio",
      handle: "ashayoga",
      avatarUrl: "https://cdn.example.com/yoga.png",
      verified: true,
      businessCategory: "Yoga Studio",
    };
    const comments = await call("B", "GET", `/v1/content/posts/${postId}/comments`);
    assert.deepEqual(comments.json.items[0].publisher, expectedBusiness);
    assert.equal(comments.json.items[1].publisher.displayName, "Bala Viewer");
    assert.equal(comments.json.items[1].publisher.type, "personal");

    const feed = await call("B", "GET", "/v1/content/posts?format=flash&limit=50");
    const item = (feed.json.items as Json[]).find((i) => i.id === postId)!;
    assert.deepEqual(item.publisher, expectedBusiness);
    assert.equal(item.commentCount, 2);
    assert.equal(item.ownerUserId, undefined, "owner is never exposed to viewers");
    const summary = await call("B", "GET", `/v1/content/profiles/business/${BIZ1}`);
    assert.deepEqual(summary.json.profile.publisher, expectedBusiness);

    const personal = await call("B", "GET", `/v1/content/profiles/personal/${A}`);
    assert.deepEqual(personal.json.profile.publisher, {
      id: A,
      type: "personal",
      displayName: "Asha Personal",
      handle: null,
      avatarUrl: "https://cdn.example.com/asha.png",
      verified: false,
      businessCategory: null,
    });
  });

  it("uses the current business logo media for old content and honors logo removal", async () => {
    const { eq } = await import("drizzle-orm");
    const [{ publicProfile }] = await db.select({ publicProfile: schema.providers.publicProfile }).from(schema.providers).where(eq(schema.providers.id, BIZ1));
    const firstLogo = await readyAsset(A, "image");
    const secondLogo = await readyAsset(A, "image");
    const { mediaService } = await import("../media/MediaService.js");
    const { postId } = await publish("A", { contentType: "flash", publisherProfileId: BIZ1, caption: "Existing content follows current logo" });
    try {
      for (const logoMediaId of [firstLogo, secondLogo, null]) {
        await db.update(schema.providers).set({ publicProfile: {
          ...publicProfile, common: { ...publicProfile.common, profile: { ...publicProfile.common?.profile, logoMediaId } },
        } }).where(eq(schema.providers.id, BIZ1));
        const expected = logoMediaId ? await mediaService.getPublicContentDeliveryUrl(logoMediaId, "image") : null;
        const feed = await call("B", "GET", "/v1/content/posts?format=flash&limit=50");
        assert.equal(feed.json.items.find((item: Json) => item.id === postId).publisher.avatarUrl, expected);
        const profile = await call("B", "GET", `/v1/content/profiles/business/${BIZ1}`);
        assert.equal(profile.json.profile.publisher.avatarUrl, expected);
      }
    } finally {
      await db.update(schema.providers).set({ publicProfile }).where(eq(schema.providers.id, BIZ1));
    }
  });

  it("supports the real upload-session flow into a draft and keeps the selected business through publish", async () => {
    const draft = await call("A", "POST", "/v1/content/drafts", {
      contentType: "story",
      publisherProfileId: BIZ2,
      metadata: { mediaType: "image" },
    });
    const draftId = draft.json.draft.id;
    const session = await call(
      "A",
      "POST",
      "/v1/content/uploads",
      { kind: "image", filename: "s.png", contentType: "image/png", byteSize: PNG_BYTES.length, draftId },
      { "x-anticlock-context-type": "provider", "x-anticlock-context-id": BIZ2 }
    );
    assert.equal(session.status, 201, JSON.stringify(session.json));
    const put = await app.request(`/v1/content/uploads/${session.json.upload.sessionId}/content`, {
      method: "PUT",
      headers: { authorization: `Bearer ${tokens.A}`, "content-type": "image/png" },
      body: PNG_BYTES,
    });
    assert.equal(put.status, 200, await put.text());
    const complete = await call("A", "POST", `/v1/content/uploads/${session.json.upload.sessionId}/complete`, {});
    assert.equal(complete.status, 200, JSON.stringify(complete.json));
    const { eq } = await import("drizzle-orm");
    await db
      .update(schema.mediaAssets)
      .set({ checksumSha256: `${runId}-${session.json.upload.mediaId}` })
      .where(eq(schema.mediaAssets.id, session.json.upload.mediaId));
    const attach = await call("A", "PATCH", `/v1/content/drafts/${draftId}`, { mediaIds: [session.json.upload.mediaId] });
    assert.equal(attach.json.draft.contentStatus, "draft");
    // A mismatching publisher at publish time is refused.
    const wrong = await call("A", "POST", `/v1/content/drafts/${draftId}/publish`, { publisherProfileId: BIZ1 });
    assert.equal(wrong.status, 403);
    const ok = await call("A", "POST", `/v1/content/drafts/${draftId}/publish`, { publisherProfileId: BIZ2 });
    assert.equal(ok.status, 201, JSON.stringify(ok.json));
    assert.equal(ok.json.draft.publisherProfileId, BIZ2);
    // Publishing twice is idempotent.
    const again = await call("A", "POST", `/v1/content/drafts/${draftId}/publish`, {});
    assert.equal(again.json.post.id, ok.json.post.id);

    const tray = await call("B", "GET", "/v1/content/posts?format=story");
    const story = (tray.json.items as Json[]).find((i) => i.id === ok.json.post.id);
    assert.ok(story);
    assert.equal(story.publisher.displayName, "Asha Bakery");
  });

  it("publishes Clip options, protects hidden counts and stores one current poll vote per account", async () => {
    const { eq } = await import("drizzle-orm");
    const clipSettings = {
      hideLikeCount: true,
      hideShareCount: true,
      commentsDisabled: true,
      aiLabel: true,
      linkUrl: "https://example.com/clip",
      prompt: "What should I film next?",
      poll: { question: "Where next?", options: ["Beach", "City"] },
    };
    const invalid = await call("A", "POST", "/v1/content/drafts", {
      contentType: "flash",
      publisherProfileId: A,
      metadata: { clipSettings },
    });
    assert.equal(invalid.status, 400);
    const created = await call("A", "POST", "/v1/content/drafts", {
      contentType: "clip",
      publisherProfileId: A,
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const draftId = created.json.draft.id;
    const video = await readyAsset(A, "video");
    const updated = await call("A", "PATCH", `/v1/content/drafts/${draftId}`, {
      mediaIds: [video],
      metadata: { clipSettings },
    });
    assert.equal(updated.status, 200, JSON.stringify(updated.json));
    assert.deepEqual(updated.json.draft.clipSettings, clipSettings);
    const published = await call("A", "POST", `/v1/content/drafts/${draftId}/publish`, {});
    assert.equal(published.status, 201, JSON.stringify(published.json));
    const postId: string = published.json.post.id;
    const postPath = `/v1/content/posts/${postId}`;
    const pollPath = `${postPath}/poll`;
    await db.update(schema.contentPosts).set({ shareCount: 4 }).where(eq(schema.contentPosts.id, postId));
    const like = await call("B", "PUT", `${postPath}/like`, { liked: true });
    assert.equal(like.status, 200, JSON.stringify(like.json));
    assert.equal(like.json.data.likeCount, 0);
    const likersPath = `${postPath}/likes?surface=clip`;
    assert.equal((await call("B", "GET", likersPath)).json.likeCount, 0);
    const ownerLikers = await call("A", "GET", likersPath);
    assert.equal(ownerLikers.status, 200);
    assert.equal(ownerLikers.json.likeCount, 1);
    assert.deepEqual(ownerLikers.json.items.map((item: Json) => item.id), [B]);
    const feed = await call("B", "GET", "/v1/content/feeds/clip?limit=30");
    const item = (feed.json.items as Json[]).find(row => row.id === postId);
    assert.deepEqual(item?.clipSettings, clipSettings);
    assert.equal(item?.likeCount, 0);
    assert.equal(item?.shareCount, 0);
    const owner = await call("A", "GET", postPath);
    assert.equal(owner.status, 200, JSON.stringify(owner.json));
    assert.equal(owner.json.post.likeCount, 1);
    assert.equal(owner.json.post.shareCount, 4);
    const comments = await call("B", "GET", `${postPath}/comments`);
    assert.deepEqual(comments.json.items, []);
    const newComment = await call("B", "POST", `${postPath}/comments`, { body: "Hello" });
    assert.equal(newComment.status, 403);
    assert.equal(newComment.json.error.code, "comments_disabled");
    assert.deepEqual((await call("B", "GET", pollPath)).json, { counts: [0, 0], viewerChoice: null });
    assert.equal((await call("B", "PUT", pollPath, { choice: 2 })).status, 400);
    for (const choice of [0, 0, 1]) {
      const vote = await call("B", "PUT", pollPath, { choice });
      assert.equal(vote.status, 200, JSON.stringify(vote.json));
      assert.deepEqual(vote.json, { counts: choice === 0 ? [1, 0] : [0, 1], viewerChoice: choice });
    }
    assert.deepEqual((await call("A", "GET", pollPath)).json, { counts: [0, 1], viewerChoice: null });
    assert.deepEqual((await call("B", "PUT", pollPath, { choice: null })).json, { counts: [0, 0], viewerChoice: null });
    await db.update(schema.contentPosts).set({ visibility: "only_me" }).where(eq(schema.contentPosts.id, postId));
    assert.equal((await call("B", "GET", pollPath)).status, 404);
    assert.equal((await call("B", "PUT", pollPath, { choice: 0 })).status, 404);
  });

  it("returns Clip likers to a viewer who can see the Clip", async () => {
    const { eq } = await import("drizzle-orm");
    const { postId } = await publish("A", {
      contentType: "clip",
      publisherProfileId: A,
      media: ["video"],
    });
    const postPath = `/v1/content/posts/${postId}`;
    const likersPath = `${postPath}/likes?surface=clip`;
    assert.equal((await call("B", "PUT", `${postPath}/like`, { liked: true })).status, 200);
    const response = await call("C", "GET", likersPath);
    assert.equal(response.status, 200);
    assert.equal(response.json.likeCount, 1);
    assert.deepEqual(response.json.items.map((item: Json) => item.id), [B]);
    assert.equal((await call("C", "GET", `${postPath}/likes`)).status, 404);

    assert.equal((await call("B", "PUT", `${postPath}/like`, { liked: false })).status, 200);
    assert.deepEqual((await call("C", "GET", likersPath)).json.items, []);
    await db.update(schema.contentPosts).set({ visibility: "only_me" }).where(eq(schema.contentPosts.id, postId));
    assert.equal((await call("C", "GET", likersPath)).status, 404);
  });

  it("keeps the legacy container API working with a business identity", async () => {
    const headers = { "x-anticlock-context-type": "provider", "x-anticlock-context-id": BIZ1 };
    const created = await call(
      "A",
      "POST",
      "/v1/content/containers",
      { format: "flash", mediaType: "text", caption: "legacy business post", visibility: "public" },
      headers
    );
    assert.equal(created.status, 201, JSON.stringify(created.json));
    assert.equal(created.json.container.publisher.id, BIZ1);
    const mismatch = await call("A", "POST", `/v1/content/containers/${created.json.container.id}/publish`, undefined, {
      "x-anticlock-context-type": "user",
      "x-anticlock-context-id": A,
    });
    assert.equal(mismatch.status, 403);
    const published = await call("A", "POST", `/v1/content/containers/${created.json.container.id}/publish`, undefined, headers);
    assert.equal(published.status, 201, JSON.stringify(published.json));
    const profile = await call("B", "GET", `/v1/content/profiles/business/${BIZ1}/posts?format=flash&limit=50`);
    assert.ok(ids(profile.json.items).includes(published.json.post.id));
  });

  it("returns every eligible Clip newest-first through cursor pagination without watched suppression", async () => {
    const created = [
      await publish("A", { contentType: "clip", publisherProfileId: A, publisherProfileType: "personal", media: ["video"], mediaType: "video" }),
      await publish("A", { contentType: "clip", publisherProfileId: BIZ1, publisherProfileType: "business", media: ["video"], mediaType: "video" }),
      await publish("B", { contentType: "clip", publisherProfileId: B, publisherProfileType: "personal", media: ["video"], mediaType: "video" }),
      await publish("C", { contentType: "clip", publisherProfileId: BIZ_C, publisherProfileType: "business", media: ["video"], mediaType: "video" }),
    ];
    const { eq } = await import("drizzle-orm");
    for (let index = 0; index < created.length; index += 1) {
      await db.update(schema.contentPosts).set({
        publishedAt: new Date(Date.UTC(2030, 0, index + 1)),
      }).where(eq(schema.contentPosts.id, created[index]!.postId));
    }
    const expected = created.map(item => item.postId).reverse();
    const page1 = await call("C", "GET", "/v1/content/feeds/clip?limit=2");
    assert.equal(page1.status, 200, JSON.stringify(page1.json));
    assert.deepEqual(ids(page1.json.items), expected.slice(0, 2));
    assert.ok(page1.json.nextCursor);
    const page2 = await call(
      "C",
      "GET",
      `/v1/content/feeds/clip?limit=2&cursor=${encodeURIComponent(page1.json.nextCursor)}`,
    );
    assert.deepEqual(ids(page2.json.items), expected.slice(2));
    const allIds = [...ids(page1.json.items), ...ids(page2.json.items)];
    let cursor = page2.json.nextCursor as string | null;
    while (cursor) {
      const page = await call("C", "GET", `/v1/content/feeds/clip?limit=2&cursor=${encodeURIComponent(cursor)}`);
      allIds.push(...ids(page.json.items));
      cursor = page.json.nextCursor;
    }
    assert.equal(new Set(allIds).size, allIds.length, "pages never duplicate Reel IDs");
    for (const id of expected) assert.ok(allIds.includes(id));
    const refreshed = await call("C", "GET", "/v1/content/feeds/clip?limit=2");
    assert.deepEqual(ids(refreshed.json.items), expected.slice(0, 2), "watched Clips remain in canonical feed");
    const newlyPublished = await publish("A", {
      contentType: "clip",
      publisherProfileId: BIZ1,
      publisherProfileType: "business",
      media: ["video"],
      mediaType: "video",
    });
    await db.update(schema.contentPosts).set({
      publishedAt: new Date(Date.UTC(2031, 0, 1)),
    }).where(eq(schema.contentPosts.id, newlyPublished.postId));
    const refreshedWithNew = await call("C", "GET", "/v1/content/feeds/clip?limit=2");
    assert.equal(refreshedWithNew.json.items[0].id, newlyPublished.postId);
    assert.equal(refreshedWithNew.json.items[0].publisherProfileId, BIZ1);
    assert.equal(refreshedWithNew.json.items[0].publisher.displayName, "Asha Yoga Studio");
    assert.deepEqual(
      page1.json.items.map((item: Json) => [item.publisherProfileType, item.publisher.displayName]),
      [["business", "Chitra Clinic"], ["personal", "Bala Viewer"]],
    );
  });

  it("returns provider Clips first, then only approved peers in the same service category", async () => {
    const selectedOlder = await publish("A", {
      contentType: "clip",
      publisherProfileId: BIZ1,
      publisherProfileType: "business",
      media: ["video"],
      mediaType: "video",
    });
    const selectedNewer = await publish("A", {
      contentType: "clip",
      publisherProfileId: BIZ1,
      publisherProfileType: "business",
      media: ["video"],
      mediaType: "video",
    });
    const categoryPeer = await publish("C", {
      contentType: "clip",
      publisherProfileId: BIZ_C,
      publisherProfileType: "business",
      media: ["video"],
      mediaType: "video",
    });
    const unrelated = await publish("A", {
      contentType: "clip",
      publisherProfileId: BIZ2,
      publisherProfileType: "business",
      media: ["video"],
      mediaType: "video",
    });
    const privateClip = await publish("A", {
      contentType: "clip",
      publisherProfileId: BIZ1,
      publisherProfileType: "business",
      visibility: "private",
      media: ["video"],
      mediaType: "video",
    });

    process.env.CONTENT_REQUIRE_REVIEW = "true";
    let pending: Awaited<ReturnType<typeof publish>>;
    try {
      pending = await publish("A", {
        contentType: "clip",
        publisherProfileId: BIZ1,
        publisherProfileType: "business",
        media: ["video"],
        mediaType: "video",
      });
    } finally {
      delete process.env.CONTENT_REQUIRE_REVIEW;
    }
    assert.equal(pending.response.post.contentStatus, "pending_review");

    const all: Json[] = [];
    let cursor: string | null = null;
    do {
      const qs = new URLSearchParams({
        providerId: BIZ1,
        serviceCategoryId: categoryId,
        limit: "2",
      });
      if (cursor) qs.set("cursor", cursor);
      const page = await call(
        "B",
        "GET",
        `/v1/content/feeds/provider-clips?${qs.toString()}`,
      );
      assert.equal(page.status, 200, JSON.stringify(page.json));
      all.push(...page.json.items);
      cursor = page.json.nextCursor;
    } while (cursor);

    assert.equal(new Set(ids(all)).size, all.length, "cursor pages never duplicate Clips");
    assert.ok(ids(all).includes(selectedOlder.postId));
    assert.ok(ids(all).includes(selectedNewer.postId));
    assert.ok(ids(all).includes(categoryPeer.postId));
    assert.ok(!ids(all).includes(unrelated.postId), "another category never leaks in");
    assert.ok(!ids(all).includes(privateClip.postId), "private Clips stay out");
    assert.ok(!ids(all).includes(pending.postId), "unapproved Clips stay out");
    assert.ok(all.every((item) => item.serviceCategoryId === categoryId));
    const firstPeer = all.findIndex((item) => item.providerId !== BIZ1);
    assert.ok(firstPeer > 0, "same-category peers follow the selected provider");
    assert.ok(
      all.slice(0, firstPeer).every((item) => item.providerId === BIZ1) &&
        all.slice(firstPeer).every((item) => item.providerId === BIZ_C),
      "provider-priority ordering survives cursor boundaries",
    );

    const approved = await call(
      "admin",
      "POST",
      `/admin/moderation/content/${pending.postId}/review`,
      { decision: "approve" },
    );
    assert.equal(approved.status, 200, JSON.stringify(approved.json));
    const afterApproval = await call(
      "B",
      "GET",
      `/v1/content/feeds/provider-clips?providerId=${BIZ1}&serviceCategoryId=${categoryId}&limit=50`,
    );
    assert.ok(ids(afterApproval.json.items).includes(pending.postId));
  });

  it("surfaces a business introduction video in Clips for any provider category", async () => {
    const { and, eq } = await import("drizzle-orm");
    const { subscribeContentEvents } = await import("../realtime/contentEvents.js");
    const introId = randomUUID();
    await db.insert(schema.mediaAssets).values({
      id: introId,
      kind: "video",
      storageProvider: "local",
      storageKey: `public/provider-app-${randomUUID()}/${introId}/final.mp4`,
      bucket: "public-media",
      mimeType: "video/mp4",
      byteSize: 1000,
      durationMs: 12_000,
      accessLevel: "public",
      processingStatus: "ready",
      moderationStatus: "approved",
      checksumSha256: `${runId}-intro-${introId}`,
    });
    await db
      .update(schema.providers)
      .set({
        publicProfile: {
          common: {
            basic: { handle: "ashayoga", logoUrl: "https://cdn.example.com/yoga.png" },
            profile: { introVideoMediaId: introId },
          },
        },
      })
      .where(eq(schema.providers.id, BIZ1));

    async function assertMarketplaceIntro(visible: boolean) {
      const [list, detail] = await Promise.all([
        call("B", "GET", `/v1/marketplace/providers?categoryId=${categoryId}`),
        call("B", "GET", `/v1/marketplace/providers/${BIZ1}`),
      ]);
      assert.equal(list.status, 200, JSON.stringify(list.json));
      assert.equal(detail.status, 200, JSON.stringify(detail.json));
      const card = (list.json.data as Json[]).find((item) => item.id === BIZ1);
      assert.ok(card, "provider remains discoverable with or without an intro");
      for (const provider of [card, detail.json.provider]) {
        assert.equal(provider.avatarUrl, "https://cdn.example.com/yoga.png");
        if (visible) assert.ok(provider.introVideoUrl?.includes(introId));
        else assert.equal(provider.introVideoUrl, null);
      }
    }

    await assertMarketplaceIntro(true); // Legacy upload before a Clip exists.

    const savedRedisUrl = process.env.REDIS_URL;
    delete process.env.REDIS_URL;
    const publishedIds: string[] = [];
    const unsubscribe = subscribeContentEvents((event) => {
      if (event.type === "post.published" && event.publisherProfileId === BIZ1) {
        publishedIds.push(event.postId);
      }
    });
    let reads: Awaited<ReturnType<typeof call>>[];
    try {
      const urls = [
        `/v1/content/profiles/business/${BIZ1}`,
        `/v1/content/profiles/business/${BIZ1}/posts?format=clip`,
        `/v1/content/feeds/provider-clips?providerId=${BIZ1}&serviceCategoryId=${categoryId}&limit=50`,
      ];
      // Details loads header and clips together; another viewer may open
      // the same provider at the same time. All reads must reuse one intro.
      reads = await Promise.all(
        [...urls, ...urls].map((url) => call("B", "GET", url)),
      );
    } finally {
      unsubscribe();
      if (savedRedisUrl === undefined) delete process.env.REDIS_URL;
      else process.env.REDIS_URL = savedRedisUrl;
    }
    for (const read of reads) assert.equal(read.status, 200, JSON.stringify(read.json));
    const introPosts = await db
      .select({ id: schema.contentPosts.id })
      .from(schema.contentPosts)
      .where(and(
        eq(schema.contentPosts.authorProviderId, BIZ1),
        eq(schema.contentPosts.duplicateClusterId, introId),
      ));
    assert.equal(introPosts.length, 1, "concurrent first reads create exactly one intro Clip");
    assert.deepEqual(publishedIds, [introPosts[0].id], "only insertion emits a publish event");

    const before = reads[0]!;
    assert.equal(before.status, 200, JSON.stringify(before.json));
    assert.ok(
      before.json.profile.counts.clips >= 1,
      "introduction video counts as a Clip on the business profile",
    );

    const feed = await call(
      "B",
      "GET",
      `/v1/content/feeds/provider-clips?providerId=${BIZ1}&serviceCategoryId=${categoryId}&limit=50`,
    );
    assert.equal(feed.status, 200, JSON.stringify(feed.json));
    const intro = (feed.json.items as Json[]).find(
      (item) =>
        item.duplicateClusterId === introId ||
        (Array.isArray(item.mediaIds) && item.mediaIds.includes(introId)),
    );
    assert.ok(intro, "introduction video plays in provider Clips");
    assert.equal(intro.caption, "Introduction");
    assert.equal(intro.providerId, BIZ1);
    assert.equal(intro.serviceCategoryId, categoryId);
    assert.equal(intro.publisherProfileId, BIZ1);

    await assertMarketplaceIntro(true);
    try {
      await db.update(schema.providers).set({ isPrivate: true }).where(eq(schema.providers.id, BIZ1));
      await assertMarketplaceIntro(false);
    } finally {
      await db.update(schema.providers).set({ isPrivate: false }).where(eq(schema.providers.id, BIZ1));
    }
    try {
      await db.update(schema.contentPosts).set({ visibility: "followers" }).where(eq(schema.contentPosts.id, intro.id));
      await assertMarketplaceIntro(false);
    } finally {
      await db.update(schema.contentPosts).set({ visibility: "public" }).where(eq(schema.contentPosts.id, intro.id));
    }

    const profilePosts = await call(
      "B",
      "GET",
      `/v1/content/profiles/business/${BIZ1}/posts?format=clip`,
    );
    assert.ok(ids(profilePosts.json.items).includes(intro.id));

    const again = await call("B", "GET", `/v1/content/profiles/business/${BIZ1}`);
    assert.equal(
      again.json.profile.counts.clips,
      before.json.profile.counts.clips,
      "ensure is idempotent and does not duplicate the intro Clip",
    );

    async function assertIntroStaysHidden(status: "removed" | "rejected") {
      const savedRedisUrl = process.env.REDIS_URL;
      delete process.env.REDIS_URL;
      const publishedIds: string[] = [];
      const unsubscribe = subscribeContentEvents((event) => {
        if (event.type === "post.published" && event.publisherProfileId === BIZ1) {
          publishedIds.push(event.postId);
        }
      });
      let hiddenReads: Awaited<ReturnType<typeof call>>[];
      try {
        hiddenReads = await Promise.all([
          call("B", "GET", `/v1/content/profiles/business/${BIZ1}`),
          call("B", "GET", `/v1/content/profiles/business/${BIZ1}/posts?format=clip`),
          call("B", "GET", `/v1/content/feeds/provider-clips?providerId=${BIZ1}&serviceCategoryId=${categoryId}&limit=50`),
        ]);
      } finally {
        unsubscribe();
        if (savedRedisUrl === undefined) delete process.env.REDIS_URL;
        else process.env.REDIS_URL = savedRedisUrl;
      }
      for (const read of hiddenReads) assert.equal(read.status, 200, JSON.stringify(read.json));
      assert.equal(hiddenReads[0]!.json.profile.counts.clips, before.json.profile.counts.clips - 1);
      for (const read of hiddenReads.slice(1)) {
        assert.ok(!(read.json.items as Json[]).some((item) =>
          item.duplicateClusterId === introId || item.mediaIds?.includes(introId),
        ), `${status} intro stays out of profiles and provider feeds`);
      }
      const rows = await db
        .select({ status: schema.contentPosts.status })
        .from(schema.contentPosts)
        .where(and(
          eq(schema.contentPosts.authorProviderId, BIZ1),
          eq(schema.contentPosts.duplicateClusterId, introId),
        ));
      assert.deepEqual(rows, [{ status }], "reads preserve the existing decision without creating another intro");
      assert.deepEqual(publishedIds, [], "hidden intro reads emit no publication event");
      await assertMarketplaceIntro(false);
    }

    const removed = await call("A", "DELETE", `/v1/content/posts/${intro.id}`);
    assert.equal(removed.status, 200, JSON.stringify(removed.json));
    await assertIntroStaysHidden("removed");

    // Put this fixture into review, then use the actual admin decision route.
    await db.update(schema.contentPosts).set({ status: "pending_review" })
      .where(eq(schema.contentPosts.id, intro.id));
    const rejected = await call("admin", "POST", `/admin/moderation/content/${intro.id}/review`, {
      decision: "reject", note: "Intro declined",
    });
    assert.equal(rejected.status, 200, JSON.stringify(rejected.json));
    await assertIntroStaysHidden("rejected");
  });

  it("enforces profile-scoped follows, private requests, rejection, blocking, and business privacy", async () => {
    const follow = (who: string, followerId: string, followerType: "personal" | "business", followedId: string, followedType: "personal" | "business") =>
      call(who, "POST", "/v1/profile-follows", {
        followerProfileId: followerId,
        followerProfileType: followerType,
        followedProfileId: followedId,
        followedProfileType: followedType,
      });

    // Public personal relationship persists across independent profile reads.
    const publicPersonalFollow = await follow("A", A, "personal", B, "personal");
    assert.equal(publicPersonalFollow.status, 201, JSON.stringify(publicPersonalFollow.json));
    assert.equal(publicPersonalFollow.json.data.relationship.followStatus, "following");
    const followedAuthorPost = await publish("B", {
      contentType: "flash",
      publisherProfileId: B,
      visibility: "public",
      mediaType: "text",
      caption: "follow-state post",
    });
    const followingFeed = await call("A", "GET", "/v1/content/posts?format=flash&limit=50");
    const followedFeedItem = (followingFeed.json.items as Json[]).find(item => item.id === followedAuthorPost.postId);
    assert.ok(followedFeedItem);
    assert.equal(followedFeedItem.relationship.followStatus, "following");
    const persisted = await call("A", "GET", `/v1/content/profiles/personal/${B}`);
    assert.equal(persisted.json.profile.followStatus, "following");
    assert.equal(persisted.json.profile.socialCounts.followers, 1);
    const publicPersonalUnfollow = await call("A", "DELETE", "/v1/profile-follows", {
      followerProfileId: A, followerProfileType: "personal", followedProfileId: B, followedProfileType: "personal",
    });
    assert.equal(publicPersonalUnfollow.status, 200);
    assert.equal(publicPersonalUnfollow.json.data.relationship.followStatus, "not_following");
    const afterUnfollow = await call("A", "GET", `/v1/content/profiles/personal/${B}`);
    assert.equal(afterUnfollow.json.profile.followStatus, "not_following");
    assert.equal(afterUnfollow.json.profile.socialCounts.followers, 0);
    const unfollowedFeed = await call("A", "GET", "/v1/content/posts?format=flash&limit=50");
    const unfollowedFeedItem = (unfollowedFeed.json.items as Json[]).find(item => item.id === followedAuthorPost.postId);
    assert.ok(unfollowedFeedItem);
    assert.equal(unfollowedFeedItem.relationship.followStatus, "not_following");

    // One account's personal and business profiles follow independently.
    const personalBusinessFollow = await follow("A", A, "personal", BIZ_C, "business");
    assert.equal(personalBusinessFollow.status, 201, JSON.stringify(personalBusinessFollow.json));
    const ownerPersonalStillSeparate = await call("A", "GET", `/v1/content/profiles/personal/${C}`);
    assert.equal(ownerPersonalStillSeparate.json.profile.followStatus, "not_following");
    const businessBusinessFollow = await follow("A", BIZ1, "business", BIZ_C, "business");
    assert.equal(businessBusinessFollow.status, 201, JSON.stringify(businessBusinessFollow.json));
    await call("A", "DELETE", "/v1/profile-follows", {
      followerProfileId: A, followerProfileType: "personal", followedProfileId: BIZ_C, followedProfileType: "business",
    });
    const personalIdentityState = await call("A", "GET", `/v1/content/profiles/business/${BIZ_C}`);
    assert.equal(personalIdentityState.json.profile.followStatus, "not_following");
    const businessIdentityState = await call(
      "A",
      "GET",
      `/v1/content/profiles/business/${BIZ_C}?viewerProfileType=business&viewerProfileId=${BIZ1}`,
    );
    assert.equal(businessIdentityState.json.profile.followStatus, "following");
    await follow("A", A, "personal", BIZ_C, "business");

    // Private personal profile: request has no followers-only access until accepted.
    const privacy = await call("A", "PATCH", `/v1/profile-follows/privacy/personal/${A}`, {
      isPrivate: true,
      allowFollowRequests: true,
      showFollowerLists: true,
    });
    assert.equal(privacy.status, 200, JSON.stringify(privacy.json));
    const pending = await follow("C", C, "personal", A, "personal");
    assert.equal(pending.status, 202, JSON.stringify(pending.json));
    assert.equal(pending.json.data.relationship.followStatus, "requested");
    const { and: sqlAnd, eq: sqlEq } = await import("drizzle-orm");
    const requestNotifications = await db.select().from(schema.notifications).where(sqlAnd(
      sqlEq(schema.notifications.mobileUserId, A),
      sqlEq(schema.notifications.type, "follow_request"),
    ));
    assert.ok(requestNotifications.some((item: Json) =>
      item.data?.followerProfile?.id === C && item.data?.followedProfile?.id === A
    ));
    const unauthorizedCreate = await follow("B", C, "personal", BIZ_C, "business");
    assert.equal(unauthorizedCreate.status, 403);
    const unauthorizedCancel = await call("B", "DELETE", "/v1/profile-follows", {
      followerProfileId: C, followerProfileType: "personal", followedProfileId: A, followedProfileType: "personal",
    });
    assert.equal(unauthorizedCancel.status, 403);
    const unauthorizedAccept = await call("B", "POST", `/v1/profile-follows/requests/personal/${A}/accept`, {
      id: C,
      type: "personal",
    });
    assert.equal(unauthorizedAccept.status, 403);
    const followersOnly = await publish("A", {
      contentType: "flash",
      publisherProfileId: A,
      visibility: "followers",
      mediaType: "text",
      caption: "private follower post",
    });
    const before = await call("C", "GET", `/v1/content/profiles/personal/${A}/posts?format=flash`);
    assert.ok(!ids(before.json.items).includes(followersOnly.postId));
    const accepted = await call("A", "POST", `/v1/profile-follows/requests/personal/${A}/accept`, {
      id: C,
      type: "personal",
    });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.json));
    const acceptedNotifications = await db.select().from(schema.notifications).where(sqlAnd(
      sqlEq(schema.notifications.mobileUserId, C),
      sqlEq(schema.notifications.type, "follow_accepted"),
    ));
    assert.ok(acceptedNotifications.some((item: Json) =>
      item.data?.followerProfile?.id === C && item.data?.followedProfile?.id === A
    ));
    const afterAccept = await call("C", "GET", `/v1/content/profiles/personal/${A}/posts?format=flash`);
    assert.ok(ids(afterAccept.json.items).includes(followersOnly.postId));

    // Rejection deletes the pending row and exposes no permanent rejected state.
    await call("C", "DELETE", "/v1/profile-follows", {
      followerProfileId: C, followerProfileType: "personal", followedProfileId: A, followedProfileType: "personal",
    });
    await follow("C", C, "personal", A, "personal");
    const rejected = await call("A", "POST", `/v1/profile-follows/requests/personal/${A}/reject`, {
      id: C,
      type: "personal",
    });
    assert.equal(rejected.status, 200);
    const relationship = await call("C", "GET", `/v1/profile-follows/relationship/personal/${A}`);
    assert.equal(relationship.json.data.followStatus, "not_following");

    // Block removes both-direction requests/follows and prevents future requests.
    const blocked = await call("A", "POST", "/v1/profile-follows/blocks", {
      followerProfileId: A, followerProfileType: "personal", followedProfileId: C, followedProfileType: "personal",
    });
    assert.equal(blocked.status, 201);
    const blockedAttempt = await follow("C", C, "personal", A, "personal");
    assert.equal(blockedAttempt.status, 403);

    // A private business keeps the two profile-specific existing followers.
    await call("C", "PATCH", `/v1/profile-follows/privacy/business/${BIZ_C}`, {
      isPrivate: true,
      allowFollowRequests: true,
      showFollowerLists: true,
    });
    const businessPost = await publish("C", {
      contentType: "clip",
      publisherProfileId: BIZ_C,
      publisherProfileType: "business",
      visibility: "followers",
      media: ["video"],
      mediaType: "video",
    });
    const asBusinessFollower = await call(
      "A",
      "GET",
      `/v1/content/profiles/business/${BIZ_C}/posts?format=clip&viewerProfileType=business&viewerProfileId=${BIZ1}`,
    );
    assert.ok(ids(asBusinessFollower.json.items).includes(businessPost.postId));
    const outsider = await call("B", "GET", `/v1/content/profiles/business/${BIZ_C}/posts?format=clip`);
    assert.ok(!ids(outsider.json.items).includes(businessPost.postId));
    const outsiderFeed = await call("B", "GET", "/v1/content/feeds/clip?limit=50");
    assert.ok(!ids(outsiderFeed.json.items).includes(businessPost.postId));
    const acceptedBusinessFeed = await call(
      "A",
      "GET",
      `/v1/content/feeds/clip?limit=50&viewerProfileType=business&viewerProfileId=${BIZ1}`,
    );
    assert.ok(ids(acceptedBusinessFeed.json.items).includes(businessPost.postId));

    // Engagement must use the same active business identity as the feed.
    // Otherwise this followers-only post is returned by the feed but its
    // like/comment controls fail the visibility gate.
    const businessLike = await call(
      "A",
      "PUT",
      `/v1/content/posts/${businessPost.postId}/like?viewerProfileType=business&viewerProfileId=${BIZ1}`,
      { liked: true },
    );
    assert.equal(businessLike.status, 200, JSON.stringify(businessLike.json));
    assert.equal(businessLike.json.data.liked, true);
    const businessComment = await call(
      "A",
      "POST",
      `/v1/content/posts/${businessPost.postId}/comments`,
      {
        body: "Commenting as Asha Yoga Studio",
        publisherProfileId: BIZ1,
        publisherProfileType: "business",
      },
    );
    assert.equal(
      businessComment.status,
      201,
      JSON.stringify(businessComment.json),
    );
    assert.equal(businessComment.json.comment.publisher.id, BIZ1);
    const businessComments = await call(
      "A",
      "GET",
      `/v1/content/posts/${businessPost.postId}/comments?viewerProfileType=business&viewerProfileId=${BIZ1}`,
    );
    assert.equal(
      businessComments.status,
      200,
      JSON.stringify(businessComments.json),
    );
    assert.ok(
      businessComments.json.items.some(
        (comment: Json) => comment.id === businessComment.json.comment.id,
      ),
    );
  });
  it("persists account-owned saved Clips once, orders by saved time, and hides inaccessible items", async () => {
    const first = await publish("A", { contentType: "clip", publisherProfileId: BIZ1, publisherProfileType: "business", mediaType: "video", media: ["video"] });
    const second = await publish("A", { contentType: "clip", publisherProfileId: BIZ1, publisherProfileType: "business", mediaType: "video", media: ["video"] });
    const third = await publish("A", { contentType: "clip", publisherProfileId: BIZ1, publisherProfileType: "business", mediaType: "video", media: ["video"] });
    const save = (id: string, saved: boolean) => call("B", "PUT", `/v1/content/posts/${id}/save`, { saved });
    const concurrent = await Promise.all([save(first.postId, true), save(first.postId, true)]);
    assert.ok(concurrent.every(result => result.status === 200), JSON.stringify(concurrent));
    await save(second.postId, true);
    await save(third.postId, true);
    const { and, eq, sql } = await import("drizzle-orm");
    const records = await db.select().from(schema.exploreSaves).where(and(eq(schema.exploreSaves.mobileUserId, B), eq(schema.exploreSaves.entityType, "clip"), eq(schema.exploreSaves.entityId, first.postId)));
    assert.equal(records.length, 1);
    for (const [index, id] of [first.postId, second.postId, third.postId].entries()) {
      // Different saves in the same millisecond must survive keyset pagination.
      await db.update(schema.exploreSaves).set({ createdAt: sql`${`2026-11-01T10:00:00.00000${index + 1}Z`}::timestamptz` }).where(and(eq(schema.exploreSaves.mobileUserId, B), eq(schema.exploreSaves.entityId, id)));
    }
    const newest = await call("B", "GET", "/v1/content/posts/saved/clips?limit=1");
    assert.equal(newest.status, 200, JSON.stringify(newest.json));
    assert.deepEqual(ids(newest.json.items), [third.postId]);
    assert.equal(newest.json.items[0].viewerHasSaved, true);
    assert.ok(newest.json.nextCursor);
    const next = await call("B", "GET", `/v1/content/posts/saved/clips?limit=1&cursor=${encodeURIComponent(newest.json.nextCursor)}`);
    assert.deepEqual(ids(next.json.items), [second.postId]);
    const anotherSession = await call("B", "GET", "/v1/content/posts/saved/clips?limit=100");
    assert.deepEqual(ids(anotherSession.json.items).slice(0, 3), [third.postId, second.postId, first.postId]);
    const notSavedByOtherAccount = await call("C", "GET", "/v1/content/posts/saved/clips");
    assert.ok(!ids(notSavedByOtherAccount.json.items).includes(first.postId));
    const status = await call("B", "GET", `/v1/content/posts/${first.postId}/save`);
    assert.equal(status.json.saved, true);
    const profile = await call("B", "GET", `/v1/content/profiles/business/${BIZ1}/posts?format=clip&limit=50`);
    assert.equal(profile.status, 200, JSON.stringify(profile.json));
    assert.equal(profile.json.items.find((item: Json) => item.id === first.postId)?.viewerHasSaved, true);
    // A later privacy change must apply to saved content too.
    await db.update(schema.contentPosts).set({ visibility: "only_me" }).where(eq(schema.contentPosts.id, second.postId));
    const hidden = await call("B", "GET", "/v1/content/posts/saved/clips?limit=100");
    assert.ok(!ids(hidden.json.items).includes(second.postId));
    assert.equal((await save(second.postId, true)).status, 404);
    assert.equal((await save(second.postId, false)).status, 200);
    await call("A", "DELETE", `/v1/content/posts/${third.postId}`);
    const afterDelete = await call("B", "GET", "/v1/content/posts/saved/clips?limit=1");
    assert.equal(afterDelete.status, 200);
    assert.equal(afterDelete.json.items.length, 0);
    assert.ok(afterDelete.json.nextCursor, "an unavailable row must not prevent loading the next page");
    assert.equal((await save(third.postId, false)).status, 200);
    await save(first.postId, false);
    await save(first.postId, false);
    const cleared = await call("B", "GET", "/v1/content/posts/saved/clips?limit=100");
    assert.ok(!ids(cleared.json.items).includes(first.postId));
    assert.equal((await call("B", "GET", "/v1/content/posts/saved/clips?cursor=invalid")).status, 400);
  });

  it("projects a published Flash video in Clips under its canonical post and audience", async () => {
    const profilePath = `/v1/content/profiles/business/${BIZ1}`;
    const before = await call("B", "GET", profilePath);
    const videoPost = await publish("A", {
      contentType: "flash", publisherProfileId: BIZ1, publisherProfileType: "business",
      mediaType: "hybrid", media: ["image", "video", "video"],
    });
    const imagePost = await publish("A", {
      contentType: "flash", publisherProfileId: BIZ1, publisherProfileType: "business",
      mediaType: "image", media: ["image"],
    });
    const followerPost = await publish("C", {
      contentType: "flash", publisherProfileId: BIZ_C, publisherProfileType: "business",
      visibility: "followers", mediaType: "video", media: ["video"],
    });
    const ownerOnly = await publish("A", {
      contentType: "flash", publisherProfileId: BIZ1, publisherProfileType: "business",
      visibility: "only_me", mediaType: "video", media: ["video"],
    });
    const after = await call("B", "GET", profilePath);
    assert.equal(after.json.profile.counts.clips, before.json.profile.counts.clips + 1);
    assert.equal(after.json.profile.counts.posts, before.json.profile.counts.posts + 3);
    const getFeed = () => call("B", "GET", "/v1/content/feeds/clip?limit=50");
    const clips = await getFeed();
    assert.equal(clips.status, 200, JSON.stringify(clips.json));
    const matching = clips.json.items.filter((post: Json) => post.id === videoPost.postId);
    assert.equal(matching.length, 1);
    const [item] = matching;
    assert.equal(item.format, "clip");
    assert.equal(item.sourceFormat, "flash");
    assert.equal(item.mediaType, "video");
    assert.equal(item.publisherProfileId, BIZ1);
    assert.deepEqual(item.media.map((asset: Json) => asset.kind), ["image", "video", "video"]);
    assert.equal(item.playbackUrl, item.media[1].url);
    for (const hidden of [imagePost, followerPost, ownerOnly]) {
      assert.ok(!ids(clips.json.items).includes(hidden.postId));
    }

    const detailPath = `/v1/content/posts/${videoPost.postId}`;
    const detail = await call("B", "GET", detailPath);
    assert.equal(detail.json.post.format, "flash");
    assert.equal(detail.json.post.mediaType, "hybrid");
    assert.equal(detail.json.clip.id, videoPost.postId);
    assert.equal(detail.json.clip.sourceFormat, "flash");
    const privatePath = `/v1/content/posts/${ownerOnly.postId}`;
    assert.equal((await call("B", "GET", privatePath)).status, 404);
    const ownerDetail = await call("A", "GET", privatePath);
    assert.equal(ownerDetail.status, 200, JSON.stringify(ownerDetail.json));
    assert.equal(ownerDetail.json.post.format, "flash");
    assert.equal(ownerDetail.json.post.media[0].kind, "video");
    assert.ok(ownerDetail.json.post.media[0].url);
    assert.equal(ownerDetail.json.clip, undefined);
    const ownerFeed = await call("A", "GET", "/v1/content/feeds/clip?limit=50");
    assert.ok(!ids(ownerFeed.json.items).includes(ownerOnly.postId));
    assert.equal((await call("B", "GET", `/v1/content/posts/${followerPost.postId}`)).status, 404);
    const followed = await call("A", "GET", `/v1/content/posts/${followerPost.postId}?viewerProfileType=business&viewerProfileId=${BIZ1}`);
    assert.equal(followed.status, 200, JSON.stringify(followed.json));
    assert.equal(followed.json.clip.sourceFormat, "flash");

    const profile = await call("B", "GET", `/v1/content/profiles/business/${BIZ1}/posts?format=clip&limit=50`);
    assert.equal(profile.status, 200, JSON.stringify(profile.json));
    assert.equal(profile.json.items.find((post: Json) => post.id === videoPost.postId)?.format, "flash");
    const provider = await call("B", "GET", `/v1/content/feeds/provider-clips?providerId=${BIZ1}&serviceCategoryId=${categoryId}&limit=50`);
    assert.equal(provider.status, 200, JSON.stringify(provider.json));
    assert.ok(ids(provider.json.items).includes(videoPost.postId));

    assert.equal((await call("B", "PUT", `${detailPath}/save`, { saved: true })).status, 200);
    const saved = await call("B", "GET", "/v1/content/posts/saved/clips");
    assert.equal(saved.json.items.find((post: Json) => post.id === videoPost.postId)?.format, "flash");
    const view = await call("B", "POST", `${detailPath}/view-events`, { eventId: randomUUID(), watchedMs: 2000 });
    assert.equal(view.status, 200, JSON.stringify(view.json));
    assert.equal(view.json.data.recorded, true);
    const flashView = await call("B", "POST", `${detailPath}/view-events`, {
      surface: "flash", eventId: randomUUID(), watchedMs: 2_000,
    });
    assert.equal(flashView.status, 200, JSON.stringify(flashView.json));
    assert.deepEqual(flashView.json.data, { recorded: false });
    assert.equal((await call("A", "GET", `${detailPath}/likes`)).json.viewCount, 1);
    assert.equal((await call("A", "GET", `${detailPath}/likes?surface=clip`)).json.viewCount, 1);
    assert.deepEqual((await call("B", "GET", `${detailPath}/likes?surface=clip`)).json.items, []);
    assert.equal((await call("B", "POST", `${detailPath}/playback-events`, {
      eventId: randomUUID(), eventType: "first_frame", sourceType: "mp4", valueMs: 100,
    })).status, 200);
    const { viewerEventPayload } = await import("./content.js");
    const event = await viewerEventPayload(B, undefined, {
      type: "post.published", postId: videoPost.postId, format: "flash",
      publisherProfileType: "business", publisherProfileId: BIZ1, at: new Date().toISOString(),
    });
    assert.equal(event?.type, "post.published");
    if (event?.type === "post.published") {
      assert.equal(event.item.format, "flash");
      assert.equal(event.clip?.id, videoPost.postId);
    }
    assert.equal((await call("A", "DELETE", detailPath)).status, 200);
    assert.ok(!ids((await getFeed()).json.items).includes(videoPost.postId));
    assert.equal((await call("B", "GET", detailPath)).status, 404);
  });

  it("records one in-app like for the business owner and clears it on unlike", async () => {
    const { and, eq, sql } = await import("drizzle-orm");
    const { postId } = await publish("A", {
      contentType: "flash",
      publisherProfileId: BIZ2,
      publisherProfileType: "business",
      mediaType: "text",
    });
    const path = `/v1/content/posts/${postId}`;
    const readNotices = async () => db.select().from(schema.notifications).where(and(
      eq(schema.notifications.type, "content_post_like"),
      sql`${schema.notifications.data}->>'postId' = ${postId}`,
    ));

    const likeAsBusiness = `${path}/like?viewerProfileType=business&viewerProfileId=${BIZ_C}`;
    const result = await Promise.all([
      call("C", "PUT", `${path}/like`, { liked: true }),
      call("C", "PUT", likeAsBusiness, { liked: true }),
    ]);
    assert.ok(result.every(({ status, json }) => status === 200 && json.data.likeCount === 1));
    assert.equal(result.filter(({ json }) => json.data.changed).length, 1);
    const rows = await readNotices();
    assert.equal(rows.length, 1);
    const [notice] = rows;
    assert.equal(notice.mobileUserId, D);
    assert.equal(notice.pushDelivery, null);
    assert.deepEqual(notice.data, {
      kind: "content_post_like",
      postId,
      format: "flash",
      actorProfile: { id: C, type: "personal" },
      recipientProfile: { id: BIZ2, type: "business" },
      viewerProfile: { id: D, type: "personal" },
    });
    const inboxPath = `/v1/notifications/${notice.id}`;
    assert.equal((await call("D", "GET", path)).status, 200);
    const visibleNotice = await call("D", "GET", inboxPath);
    assert.equal(visibleNotice.status, 200);
    assert.equal(visibleNotice.json.actor.id, C);
    assert.deepEqual(visibleNotice.json.data, {
      kind: "content_post_like",
      postId,
      format: "flash",
      viewerProfile: { id: D, type: "personal" },
    });
    assert.equal((await call("A", "GET", inboxPath)).status, 404);
    assert.equal((await call("C", "GET", inboxPath)).status, 404);

    const unlike = await call("C", "PUT", likeAsBusiness, { liked: false });
    assert.deepEqual(unlike.json.data, { liked: false, changed: true, likeCount: 0 });
    assert.equal((await readNotices()).length, 0);
    assert.equal((await call("D", "GET", inboxPath)).status, 404);
    assert.equal((await call("C", "PUT", `${path}/like`, { liked: true })).status, 200);
    assert.equal((await readNotices()).length, 1);
  });

  it("notifies new Clip likes and excludes own likes and Stories", async () => {
    const { and, eq, sql } = await import("drizzle-orm");
    const clip = await publish("A", {
      contentType: "reel", publisherProfileId: BIZ1, publisherProfileType: "business",
      media: ["video"],
    });
    const story = await publish("A", {
      contentType: "story", publisherProfileId: BIZ1, publisherProfileType: "business",
      mediaType: "text",
    });
    const likePath = (id: string) => `/v1/content/posts/${id}/like`;
    const readNotices = async (id: string) => db.select().from(schema.notifications).where(and(
      eq(schema.notifications.type, "content_post_like"),
      sql`${schema.notifications.data}->>'postId' = ${id}`,
    ));
    assert.equal((await call("A", "PUT", likePath(clip.postId), { liked: true })).status, 200);
    assert.equal((await readNotices(clip.postId)).length, 0);
    assert.equal((await call("B", "PUT", likePath(clip.postId), { liked: true })).status, 200);
    const rows = await readNotices(clip.postId);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].mobileUserId, A);
    assert.equal(rows[0].data.format, "clip");
    assert.deepEqual(rows[0].data.viewerProfile, { id: BIZ1, type: "business" });
    const ownedClip = await call("A", "GET", `/v1/content/posts/${clip.postId}?viewerProfileType=business&viewerProfileId=${BIZ1}`);
    assert.equal(ownedClip.status, 200);
    assert.equal(ownedClip.json.post.id, clip.postId);
    assert.equal(ownedClip.json.post.format, "clip");
    assert.equal((await call("B", "PUT", likePath(story.postId), { liked: true })).status, 200);
    assert.equal((await readNotices(story.postId)).length, 0);
  });
  it("News publishes headline and content once, including concurrent retries", async () => {
    const post = await publish("D", { contentType: "news", headline: "Park opens", caption: "The park is open.", publisherProfileId: D });
    assert.equal(post.response.post.contentStatus, "published");
    const retry = await call("D", "POST", `/v1/content/drafts/${post.draftId}/publish`, {});
    assert.equal(retry.json.post.id, post.postId);
    const feed = await call("B", "GET", "/v1/content/posts?format=news");
    const item = feed.json.items.find((item: Json) => item.id === post.postId);
    assert.equal(item.headline, "Park opens");
    assert.equal(item.caption, "The park is open.");
    assert.equal(feed.json.items.filter((item: Json) => item.id === post.postId).length, 1);
    const created = await call("D", "POST", "/v1/content/drafts", { contentType: "news", publisherProfileId: D,
      metadata: { headline: "Concurrent news", caption: "Only one post" } });
    const id = created.json.draft.id;
    const replies = await Promise.all([call("D", "POST", `/v1/content/drafts/${id}/publish`, {}), call("D", "POST", `/v1/content/drafts/${id}/publish`, {})]);
    assert.ok(replies.some(reply => reply.status === 201));
    const { eq } = await import("drizzle-orm");
    const rows = await db.select().from(schema.contentPosts).where(eq(schema.contentPosts.containerId, id));
    assert.equal(rows.length, 1);
  });

  it("News requires headline and content, keeps failed drafts and supports an image", async () => {
    const created = await call("A", "POST", "/v1/content/drafts", { contentType: "news", publisherProfileId: A, metadata: { caption: "Body survives" } });
    const id = created.json.draft.id;
    assert.equal((await call("A", "POST", `/v1/content/drafts/${id}/publish`, {})).status, 400);
    const saved = await call("A", "GET", `/v1/content/drafts/${id}`);
    assert.equal(saved.json.draft.caption, "Body survives");
    const image = await readyAsset(A, "image");
    assert.equal((await call("A", "PATCH", `/v1/content/drafts/${id}`, { mediaIds: [image], metadata: { headline: "Headline", mediaType: "image", caption: " " } })).status, 200);
    assert.equal((await call("A", "POST", `/v1/content/drafts/${id}/publish`, {})).status, 400);
    await call("A", "PATCH", `/v1/content/drafts/${id}`, { metadata: { caption: "Body survives" } });
    assert.equal((await call("A", "POST", `/v1/content/drafts/${id}/publish`, {})).status, 201);
  });

  it("News respects review mode and appears to viewers only after approval", async () => {
    process.env.CONTENT_REQUIRE_REVIEW = "true";
    let pending: Awaited<ReturnType<typeof publish>>;
    try { pending = await publish("D", { contentType: "news", publisherProfileId: D, headline: "Review me" }); }
    finally { delete process.env.CONTENT_REQUIRE_REVIEW; }
    assert.equal(pending.response.post.contentStatus, "pending_review");
    assert.ok(!(await call("B", "GET", "/v1/content/posts?format=news")).json.items.some((item: Json) => item.id === pending.postId));
    assert.equal((await call("admin", "POST", `/admin/moderation/content/${pending.postId}/review`, { decision: "approve" })).status, 200);
    assert.ok((await call("B", "GET", "/v1/content/posts?format=news")).json.items.some((item: Json) => item.id === pending.postId));
  });

  it("News rejects impersonation, foreign drafts, inactive accounts and revoked business publishing", async () => {
    const payload = { contentType: "news", publisherProfileId: A, metadata: { headline: "Headline", caption: "Content" } };
    assert.equal((await app.request("/v1/content/drafts", { method: "POST", body: JSON.stringify(payload) })).status, 401);
    assert.equal((await call("B", "POST", "/v1/content/drafts", payload)).status, 403);
    assert.equal((await call("B", "POST", "/v1/content/drafts", { ...payload, publisherProfileId: BIZ1, publisherProfileType: "business" })).status, 403);
    const created = await call("A", "POST", "/v1/content/drafts", payload);
    assert.equal((await call("B", "PATCH", `/v1/content/drafts/${created.json.draft.id}`, { metadata: { caption: "Hijack" } })).status, 404);
    assert.equal((await call("B", "POST", `/v1/content/drafts/${created.json.draft.id}/publish`, {})).status, 404);
    const { eq } = await import("drizzle-orm");
    await db.update(schema.mobileUsers).set({ isActive: false }).where(eq(schema.mobileUsers.id, B));
    try { assert.equal((await call("B", "POST", "/v1/content/drafts", { ...payload, publisherProfileId: B })).status, 403); }
    finally { await db.update(schema.mobileUsers).set({ isActive: true }).where(eq(schema.mobileUsers.id, B)); }
    const business = await call("A", "POST", "/v1/content/drafts", { ...payload, publisherProfileId: BIZ1, publisherProfileType: "business" });
    await db.update(schema.providerMemberships).set({ role: "analyst" }).where(eq(schema.providerMemberships.providerId, BIZ1));
    try {
      assert.equal((await call("A", "POST", `/v1/content/drafts/${business.json.draft.id}/publish`, {})).status, 403);
      assert.equal((await call("A", "POST", "/v1/content/drafts", { ...payload, publisherProfileId: BIZ1, publisherProfileType: "business" })).status, 403);
    } finally { await db.update(schema.providerMemberships).set({ role: "owner" }).where(eq(schema.providerMemberships.providerId, BIZ1)); }
  });

});
