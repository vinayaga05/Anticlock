import { readFile } from 'node:fs/promises';
import { z } from "zod";
import { httpError } from "../lib/httpError.js";
import { Hono } from "hono";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import {
  AssignRolesRequestSchema,
  CreateInterestOptionSchema,
  ManageServiceCategorySchema,
  ManageServiceTreeSchema,
  UpdateInterestOptionSchema,
} from "@anticlock/contracts";
import { db } from "../db/client.js";
import {
  auditLogs,
  roles,
  serviceCategories,
  serviceTrees,
  stubBanners,
  userRoles,
  users,
  mobileUsers,
} from "../db/schema.js";
import { mediaService } from "../media/MediaService.js";
import { adminAppUserContentRoutes } from "./admin-app-user-content.js";
import { writeAudit } from "../lib/audit.js";
import { searchService } from "../assistant/SearchService.js";
import { interestService } from "../interests/InterestService.js";
import { categoryAllowsProviderKind } from "../provider/FormSchemaService.js";
import {
  requireAuth,
  requirePermission,
  type AppEnv,
} from "../middleware/auth.js";

export const catalogRoutes = new Hono<AppEnv>();

catalogRoutes.get("/images/:filename", async c => {
  const filename = c.req.param('filename');
  if (!/^[a-z0-9-]+-[a-f0-9]{10}\.webp$/.test(filename)) return c.notFound();
  try {
    const bytes = await readFile(new URL(`../../assets/catalog/${filename}`, import.meta.url));
    c.header('Content-Type', 'image/webp');
    c.header('Cache-Control', 'public, max-age=31536000, immutable');
    c.header('X-Content-Type-Options', 'nosniff');
    return c.body(new Uint8Array(bytes));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return c.notFound();
    throw error;
  }
});

catalogRoutes.get("/trees", async (c) => {
  const rows = await db
    .select()
    .from(serviceTrees)
    .where(eq(serviceTrees.status, "published"))
    .orderBy(asc(serviceTrees.sortOrder), sql`${serviceTrees.id} COLLATE "C"`);

  return c.json({
    data: rows.map((r) => ({
      id: r.id,
      slug: r.slug,
      name: r.name,
      description: r.description ?? undefined,
      icon: r.icon ?? undefined,
      imageUrl: r.imageUrl ?? undefined,
      accentColor: r.accentColor ?? undefined,
      sortOrder: r.sortOrder,
      status: r.status,
    })),
    meta: { nextCursor: null },
  });
});

catalogRoutes.get("/categories", async (c) => {
  const treeId = c.req.query("treeId");
  const providerKind = c.req.query("providerKind");
  const enabledTrees = new Set((await db.select().from(serviceTrees).where(eq(serviceTrees.status, "published"))).map(t => t.id));
  const rows = treeId
    ? await db
        .select()
        .from(serviceCategories)
        .where(eq(serviceCategories.treeId, treeId))
        .orderBy(asc(serviceCategories.sortOrder), sql`${serviceCategories.id} COLLATE "C"`)
    : await db
        .select()
        .from(serviceCategories)
        .orderBy(asc(serviceCategories.sortOrder), sql`${serviceCategories.id} COLLATE "C"`);

  return c.json({
    data: rows
      .filter((r) => r.status === "published" && enabledTrees.has(r.treeId) && (!r.parentId || rows.some(p => p.id === r.parentId && p.status === "published")))
      .filter((r) =>
        providerKind === "business" || providerKind === "individual"
          ? categoryAllowsProviderKind(r.id, providerKind)
          : true,
      )
      .map((r) => ({
        id: r.id,
        treeId: r.treeId,
        parentId: r.parentId ?? undefined,
        name: r.name,
        description: r.description ?? undefined,
        icon: r.icon ?? undefined,
        imageUrl: r.imageUrl ?? undefined,
        actionType: r.actionType ?? undefined,
        sortOrder: r.sortOrder,
        status: r.status,
      })),
    meta: { nextCursor: null },
  });
});

catalogRoutes.get("/categories/:id", async c => {
  c.header("Cache-Control", "no-store");
  try {
    const [service] = await db
      .select({ id: serviceCategories.id, adsEnabled: serviceCategories.adsEnabled, adBannerId: serviceCategories.adBannerId })
      .from(serviceCategories)
      .innerJoin(serviceTrees, eq(serviceTrees.id, serviceCategories.treeId))
      .where(and(
        eq(serviceCategories.id, c.req.param("id")),
        eq(serviceCategories.status, "published"),
        eq(serviceTrees.status, "published"),
        sql`(${serviceCategories.parentId} IS NULL OR EXISTS (
          SELECT 1 FROM service_categories parent
          WHERE parent.id = ${serviceCategories.parentId} AND parent.status = 'published'
        ))`,
      ));
    if (!service) return c.json({ error: { code: "not_found", message: "Service not found" } }, 404);
    const ad = service.adsEnabled && service.adBannerId
      ? await mediaService.getPublicBanner(service.adBannerId)
      : null;
    return c.json({ data: { id: service.id, ad } });
  } catch (error) {
    const { status, body } = httpError(error, "service-detail");
    return c.json(body, status);
  }
});

catalogRoutes.get("/snapshot", async c => {
  const [snapshot] = await db.execute(sql`SELECT
    (SELECT coalesce(json_agg(t ORDER BY t.sort_order, t.id COLLATE "C"), '[]') FROM service_trees t WHERE status='published') AS trees,
    (SELECT coalesce(json_agg(to_jsonb(c) - 'ads_enabled' - 'ad_banner_id' ORDER BY c.sort_order, c.id COLLATE "C"), '[]') FROM service_categories c
      JOIN service_trees t ON t.id=c.tree_id WHERE c.status='published' AND t.status='published'
      AND (c.parent_id IS NULL OR EXISTS (SELECT 1 FROM service_categories p WHERE p.id=c.parent_id AND p.status='published'))) AS categories,
    (SELECT coalesce(json_object_agg(id,parent_id), '{}') FROM service_categories WHERE parent_id IS NOT NULL) AS aliases`);
  return c.json({ data: snapshot });
});

catalogRoutes.get("/search", async (c) => {
  const q = c.req.query("q")?.trim() ?? "";
  if (!q) {
    return c.json({ data: [], meta: { query: q } });
  }
  const data = await searchService.searchCatalog(q, 20);
  return c.json({ data, meta: { query: q } });
});

export const adminRoutes = new Hono<AppEnv>();

adminRoutes.use("*", requireAuth);
adminRoutes.route('/app-users', adminAppUserContentRoutes);

const appUserQuery = z.object({
  q: z.string().trim().max(100).default(''),
  status: z.enum(['all', 'active', 'inactive']).default('all'),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

// Limit directory responses to profile fields. Authentication, session and fitness data stay private.
const appUserFields = {
  id: mobileUsers.id,
  displayName: mobileUsers.displayName,
  phone: mobileUsers.phone,
  avatarUrl: mobileUsers.avatarUrl,
  bio: mobileUsers.bio,
  location: mobileUsers.location,
  website: mobileUsers.website,
  isActive: mobileUsers.isActive,
  isPrivate: mobileUsers.isPrivate,
  allowMessages: mobileUsers.allowMessages,
  allowFollowRequests: mobileUsers.allowFollowRequests,
  showFollowerLists: mobileUsers.showFollowerLists,
  interestsCompletedAt: mobileUsers.interestsCompletedAt,
  createdAt: mobileUsers.createdAt,
  updatedAt: mobileUsers.updatedAt,
};

adminRoutes.get('/app-users', requirePermission('users.read'), async c => {
  if (c.get('auth').kind !== 'admin') return c.json({ error: { code: 'forbidden', message: 'Admin session required' } }, 403);
  try {
    const query = appUserQuery.parse(c.req.query());
    const { and, or, ilike, sql, count } = await import('drizzle-orm');
    const conditions = [];
    if (query.status !== 'all') conditions.push(eq(mobileUsers.isActive, query.status === 'active'));
    if (query.q) {
      const pattern = `%${query.q.replace(/[\\%_]/g, '\\$&')}%`;
      conditions.push(or(ilike(mobileUsers.displayName, pattern), ilike(mobileUsers.phone, pattern), sql`${mobileUsers.id}::text ilike ${pattern}`)!);
    }
    const where = and(...conditions);
    const [rows, totals] = await Promise.all([
      db.select(appUserFields).from(mobileUsers).where(where)
        .orderBy(desc(mobileUsers.createdAt), desc(mobileUsers.id))
        .limit(query.limit).offset((query.page - 1) * query.limit),
      db.select({ total: count() }).from(mobileUsers).where(where),
    ]);
    const total = totals[0]?.total ?? 0;
    return c.json({ data: rows, meta: { total, page: query.page, limit: query.limit,
      totalPages: Math.ceil(total / query.limit) } });
  } catch (error) {
    const { status, body } = httpError(error, 'admin-app-users');
    return c.json(body, status);
  }
});

adminRoutes.get('/app-users/:id', requirePermission('users.read'), async c => {
  if (c.get('auth').kind !== 'admin') {
    return c.json({ error: { code: 'forbidden', message: 'Admin session required' } }, 403);
  }

  try {
    const id = z.string().uuid().parse(c.req.param('id'));
    const [user] = await db.select(appUserFields)
      .from(mobileUsers)
      .where(eq(mobileUsers.id, id))
      .limit(1);

    c.header('Cache-Control', 'private, no-store');
    if (!user) return c.json({ error: { code: 'not_found', message: 'App user not found' } }, 404);

    return c.json({ data: user });
  } catch (error) {
    const { status, body } = httpError(error, 'admin-app-user-detail');
    return c.json(body, status);
  }
});

adminRoutes.get("/users", requirePermission("users.read"), async (c) => {
  const allUsers = await db.select().from(users).orderBy(asc(users.createdAt));
  const allUserRoles = await db.select().from(userRoles);
  const data = allUsers.map((u) => ({
    id: u.id,
    email: u.email,
    name: u.name,
    roles: allUserRoles.filter((r) => r.userId === u.id).map((r) => r.roleId),
    createdAt: u.createdAt.toISOString(),
  }));
  return c.json({ data, meta: { nextCursor: null } });
});

adminRoutes.get("/users/mobile", requirePermission("catalog.read"), async (c) => {
  const q = c.req.query("q")?.trim() ?? "";
  const limit = Math.min(Number(c.req.query("limit")) || 20, 100);

  const { ilike, or, and, sql: sqlOp } = await import("drizzle-orm");

  const conditions = [eq(mobileUsers.isActive, true)];

  if (q) {
    conditions.push(
      or(
        ilike(mobileUsers.phone, `%${q}%`),
        ilike(mobileUsers.displayName, `%${q}%`)
      )!
    );
  }

  const rows = await db
    .select()
    .from(mobileUsers)
    .where(and(...conditions))
    .orderBy(desc(mobileUsers.createdAt))
    .limit(limit);

  return c.json({
    data: rows.map((u) => ({
      id: u.id,
      phone: u.phone,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl ?? undefined,
      createdAt: u.createdAt.toISOString(),
    })),
  });
});

adminRoutes.get("/roles", requirePermission("roles.manage"), async (c) => {
  const rows = await db.select().from(roles);
  return c.json({ data: rows });
});

adminRoutes.put(
  "/users/:id/roles",
  requirePermission("roles.manage"),
  async (c) => {
    const userId = c.req.param("id");
    const body = AssignRolesRequestSchema.parse(await c.req.json());
    const auth = c.get("auth");

    await db.delete(userRoles).where(eq(userRoles.userId, userId));
    for (const roleId of body.roles) {
      await db.insert(userRoles).values({ userId, roleId });
    }

    await writeAudit({
      actorId: auth.sub,
      actorEmail: auth.email,
      action: "roles.assign",
      entityType: "user",
      entityId: userId,
      metadata: { roles: body.roles },
    });

    return c.json({ ok: true });
  }
);

adminRoutes.post("/catalog/trees", requirePermission("catalog.write"), async c => {
  const tree = ManageServiceTreeSchema.parse(await c.req.json());
  await db.insert(serviceTrees).values(tree);
  return c.json({ ok: true }, 201);
});
adminRoutes.put("/catalog/trees/:id", requirePermission("catalog.write"), async c => {
  const tree = ManageServiceTreeSchema.parse(await c.req.json());
  if (tree.id !== c.req.param("id")) return c.json({ error: { message: "Group ID cannot change" } }, 400);
  const rows = await db.update(serviceTrees).set({ ...tree, updatedAt: new Date() })
    .where(eq(serviceTrees.id, tree.id)).returning({ id: serviceTrees.id });
  if (!rows.length) return c.json({ error: { message: "Group not found" } }, 404);
  return c.json({ ok: true });
});

adminRoutes.get("/catalog/banners", requirePermission("catalog.read"), async c => {
  const data = await db.select({ id: stubBanners.id, title: stubBanners.title, status: stubBanners.status })
    .from(stubBanners).orderBy(asc(stubBanners.title), asc(stubBanners.id));
  return c.json({ data });
});

adminRoutes.post(
  "/catalog/categories",
  requirePermission("catalog.write"),
  async (c) => {
    const category = ManageServiceCategorySchema.parse(await c.req.json());
    return db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('knock-service-catalog'))`);
      const [tree] = await tx.select().from(serviceTrees).where(eq(serviceTrees.id, category.treeId));
      if (!tree) return c.json({ error: { message: "Choose an existing group" } }, 400);
      if (category.parentId) {
        const [parent] = await tx.select().from(serviceCategories).where(eq(serviceCategories.id, category.parentId));
        if (!parent || parent.treeId !== category.treeId || parent.parentId || parent.id === category.id)
          return c.json({ error: { message: "Parent must be a top-level service in the same group" } }, 400);
      }
      if (category.adBannerId) {
        const [banner] = await tx.select({ id: stubBanners.id }).from(stubBanners).where(eq(stubBanners.id, category.adBannerId));
        if (!banner) return c.json({ error: { message: "Choose an existing banner" } }, 400);
      }
      await tx.insert(serviceCategories).values({
        id: category.id,
        treeId: category.treeId,
        parentId: category.parentId ?? null,
        name: category.name,
        description: category.description ?? null,
        icon: category.icon ?? null,
        imageUrl: category.imageUrl ?? null,
        actionType: category.actionType ?? null,
        adsEnabled: category.adsEnabled ?? false,
        adBannerId: category.adBannerId ?? null,
        sortOrder: category.sortOrder,
        status: category.status ?? "published",
      });
      return c.json({ ok: true }, 201);
    });
  }
);

adminRoutes.put(
  "/catalog/categories/:id",
  requirePermission("catalog.write"),
  async (c) => {
    const category = ManageServiceCategorySchema.parse(await c.req.json());
    if (category.id !== c.req.param("id")) return c.json({ error: { message: "Service ID cannot change" } }, 400);
    return db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('knock-service-catalog'))`);
      const [existing] = await tx.select().from(serviceCategories).where(eq(serviceCategories.id, category.id));
      if (!existing) return c.json({ error: { message: "Service not found" } }, 404);
      const children = await tx.select().from(serviceCategories).where(eq(serviceCategories.parentId, category.id));
      if (children.length && (category.parentId || category.treeId !== existing.treeId))
        return c.json({ error: { message: "Move or detach child services before changing this service's group or parent" } }, 400);
      const [tree] = await tx.select().from(serviceTrees).where(eq(serviceTrees.id, category.treeId));
      if (!tree) return c.json({ error: { message: "Choose an existing group" } }, 400);
      if (category.parentId) {
        const [parent] = await tx.select().from(serviceCategories).where(eq(serviceCategories.id, category.parentId));
        if (!parent || parent.treeId !== category.treeId || parent.parentId || parent.id === category.id)
          return c.json({ error: { message: "Parent must be a top-level service in the same group" } }, 400);
      }
      if (category.adBannerId) {
        const [banner] = await tx.select({ id: stubBanners.id }).from(stubBanners).where(eq(stubBanners.id, category.adBannerId));
        if (!banner) return c.json({ error: { message: "Choose an existing banner" } }, 400);
      }
      await tx
        .update(serviceCategories)
        .set({
          treeId: category.treeId,
          parentId: category.parentId ?? null,
          name: category.name,
          description: category.description ?? null,
          icon: category.icon ?? null,
          imageUrl: category.imageUrl ?? null,
          actionType: category.actionType ?? null,
          adsEnabled: category.adsEnabled ?? existing.adsEnabled,
          ...(category.adBannerId !== undefined ? { adBannerId: category.adBannerId } : {}),
          sortOrder: category.sortOrder,
          status: category.status ?? "published",
          updatedAt: new Date(),
        })
        .where(eq(serviceCategories.id, c.req.param("id")));
      return c.json({ ok: true });
    });
  }
);

adminRoutes.delete(
  "/catalog/categories/:id",
  requirePermission("catalog.write"),
  async (c) => {
    await db
      .update(serviceCategories).set({ status: "draft", updatedAt: new Date() })
      .where(eq(serviceCategories.id, c.req.param("id")));
    return c.body(null, 204);
  }
);

adminRoutes.get(
  "/interests",
  requirePermission("catalog.read"),
  async c => c.json({ data: await interestService.listForAdmin() }),
);

adminRoutes.post(
  "/interests",
  requirePermission("catalog.write"),
  async c => {
    const option = CreateInterestOptionSchema.parse(await c.req.json());
    const created = await interestService.createOption(option);
    const auth = c.get("auth");
    await writeAudit({
      actorId: auth.sub,
      actorEmail: auth.email,
      action: "interest_option.created",
      entityType: "interest_option",
      entityId: created.id,
    });
    return c.json({ data: created }, 201);
  },
);

adminRoutes.put(
  "/interests/:id",
  requirePermission("catalog.write"),
  async c => {
    const option = UpdateInterestOptionSchema.parse(await c.req.json());
    const updated = await interestService.updateOption(c.req.param("id"), option);
    const auth = c.get("auth");
    await writeAudit({
      actorId: auth.sub,
      actorEmail: auth.email,
      action: "interest_option.updated",
      entityType: "interest_option",
      entityId: updated.id,
    });
    return c.json({ data: updated });
  },
);

adminRoutes.delete(
  "/interests/:id",
  requirePermission("catalog.write"),
  async c => {
    const id = c.req.param("id");
    await interestService.deleteOption(id);
    const auth = c.get("auth");
    await writeAudit({
      actorId: auth.sub,
      actorEmail: auth.email,
      action: "interest_option.deleted",
      entityType: "interest_option",
      entityId: id,
    });
    return c.body(null, 204);
  },
);

adminRoutes.get("/audit-logs", requirePermission("audit.read"), async (c) => {
  const rows = await db
    .select()
    .from(auditLogs)
    .orderBy(desc(auditLogs.createdAt))
    .limit(100);
  const data = rows.map((r) => ({
    id: r.id,
    actorId: r.actorId,
    actorEmail: r.actorEmail,
    action: r.action,
    entityType: r.entityType,
    entityId: r.entityId,
    metadata: r.metadata ?? undefined,
    createdAt: r.createdAt.toISOString(),
  }));
  return c.json({ data, meta: { nextCursor: null } });
});

adminRoutes.get(
  "/catalog/trees",
  requirePermission("catalog.read"),
  async (c) => {
    const rows = await db
      .select()
      .from(serviceTrees)
      .orderBy(asc(serviceTrees.sortOrder), sql`${serviceTrees.id} COLLATE "C"`);
    return c.json({
      data: rows.map((r) => ({
        id: r.id,
        slug: r.slug,
        name: r.name,
        description: r.description ?? undefined,
        icon: r.icon ?? undefined,
        imageUrl: r.imageUrl ?? undefined,
        accentColor: r.accentColor ?? undefined,
        sortOrder: r.sortOrder,
        status: r.status,
      })),
      meta: { nextCursor: null },
    });
  }
);

adminRoutes.get(
  "/catalog/categories",
  requirePermission("catalog.read"),
  async (c) => {
    const treeId = c.req.query("treeId");
    const rows = treeId
      ? await db
          .select()
          .from(serviceCategories)
          .where(eq(serviceCategories.treeId, treeId))
          .orderBy(asc(serviceCategories.sortOrder), sql`${serviceCategories.id} COLLATE "C"`)
      : await db
          .select()
          .from(serviceCategories)
          .orderBy(asc(serviceCategories.sortOrder), sql`${serviceCategories.id} COLLATE "C"`);

    return c.json({
      data: rows.map((r) => ({
        id: r.id,
        treeId: r.treeId,
        parentId: r.parentId ?? undefined,
        name: r.name,
        description: r.description ?? undefined,
        icon: r.icon ?? undefined,
        imageUrl: r.imageUrl ?? undefined,
        actionType: r.actionType ?? undefined,
        adsEnabled: r.adsEnabled,
        adBannerId: r.adBannerId,
        sortOrder: r.sortOrder,
        status: r.status,
      })),
      meta: { nextCursor: null },
    });
  }
);
