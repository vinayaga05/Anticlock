import { googlePhotosEnabled } from "../discovery/googlePlaces.js";
import { serviceGoogleDetails } from "../shop/ShopGoogleDetails.js";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import {
  optionalAuth,
  requireAuth,
  requireAdminSession,
  requirePermission,
  type AppEnv,
} from "../middleware/auth.js";
import { query, type Query } from "../discovery/coverage.js";
import {
  serviceList,
  serviceAreas,
  serviceDetail,
  serviceOptions,
  serviceFilters,
} from "../directory/serviceDirectory.js";
import { ApiError, httpError } from "../lib/httpError.js";
import {
  disableHealthcareOffer,
  findHealthcareOffers,
  healthcareOfferInput,
  healthcareOfferSearch,
  listManagedHealthcareOffers,
  publishHealthcareOffer,
} from "../directory/healthcareOffers.js";
import { googleCategories, googleServicePhoto, searchGoogleServices, serviceSearchOffer } from "../directory/googleServices.js";
export function createServiceDirectoryRoutes(
  run: Query = query,
  admin = false
) {
  const routes = new Hono<AppEnv>();
  if (admin)
    routes.use(
      "*",
      requireAuth,
      requireAdminSession,
      requirePermission("provider.read")
    );
  routes.use("*", async (c, next) => {
    c.header("Cache-Control", admin ? "private, no-store" : "no-store");
    await next();
  });
  routes.onError((e, c) => {
    const r = httpError(e, "service-directory");
    return c.json(r.body, r.status);
  });
  routes.get("/", async (c) => {
    const filters = serviceFilters.parse(c.req.query());
    const page = await serviceList(run, filters, admin);
    return c.json({
      ...page,
      googleSearch: page.total === 0 ? serviceSearchOffer(filters) : undefined,
      googleAvailable: googlePhotosEnabled(),
    });
  });
  routes.get("/options", async (c) => c.json({
    ...(await serviceOptions(run, admin)),
    googleCategories: admin ? await googleCategories(run) : undefined,
  }));
  if (admin) {
    const verify = requirePermission("provider.verify");
    routes.get("/offers", async (c) => c.json({ offers: await listManagedHealthcareOffers(run) }));
    routes.post("/offers", verify, bodyLimit({ maxSize: 8192 }), async (c) => {
      const input = healthcareOfferInput.parse(await c.req.json().catch(() => null));
      return c.json(await publishHealthcareOffer(run, c.get("auth").sub, input), 201);
    });
    routes.put("/offers/:id/disable", verify, async (c) => {
      const id = z.string().uuid().parse(c.req.param("id"));
      await disableHealthcareOffer(run, c.get("auth").sub, id);
      return c.json({ ok: true });
    });
  } else {
    // A POST keeps location and search phrases out of URLs and request logs.
    routes.post("/offers/search", optionalAuth, bodyLimit({ maxSize: 4096 }), async (c) => {
      c.header("Cache-Control", "private, no-store");
      const input = healthcareOfferSearch.parse(await c.req.json().catch(() => null));
      const viewer = c.get("auth");
      try {
        return c.json({ offers: await findHealthcareOffers(run, input, viewer?.kind === "mobile" ? viewer.sub : undefined) });
      } catch {
        throw new ApiError(503, "offers_unavailable", "Nearby offers are temporarily unavailable.");
      }
    });
  }
  routes.get("/google-search", requireAuth, async (c) => {
    c.header("Cache-Control", "private, no-store");
    const viewer = c.get("auth");
    if (!admin && viewer.kind !== "mobile") {
      return c.json({ error: { code: "forbidden", message: "Mobile session required" } }, 403);
    }
    return c.json(await searchGoogleServices(run, viewer.sub, c.req.query()));
  });
    routes.get("/google-search/photo", requireAuth, async (c) => {
      c.header("Cache-Control", "private, no-store");
      const viewer = c.get("auth");
      if (!admin && viewer.kind !== "mobile") {
        return c.json({ error: { code: "forbidden", message: "Mobile session required" } }, 403);
      }
      const id = z.string().min(1).max(255).parse(c.req.query("placeId"));
      return c.json(await googleServicePhoto(viewer.sub, id));
    });
  routes.get("/areas", async (c) =>
    c.json(
      await serviceAreas(
        run,
        z.string().trim().min(1).max(100).parse(c.req.query("district"))
      )
    )
  );
  routes.get("/:id/google", async (c) => {
    c.header("Cache-Control", "private, no-store");
    const id = z.string().uuid().parse(c.req.param("id")).toLowerCase();
    const failedPhoto = z.string().regex(/^[a-f0-9]{24}$/).optional().parse(c.req.query("failedPhoto"));
    return c.json(await serviceGoogleDetails(id, run, failedPhoto));
  });
  routes.get("/:id", async (c) => {
    const row = await serviceDetail(
      run,
      z.string().uuid().parse(c.req.param("id")),
      admin
    );
    return c.json({ ...row, googleAvailable: googlePhotosEnabled() });
  });
  return routes;
}
export const publicServiceDirectoryRoutes = createServiceDirectoryRoutes();
export const adminServiceDirectoryRoutes = createServiceDirectoryRoutes(
  query,
  true
);
