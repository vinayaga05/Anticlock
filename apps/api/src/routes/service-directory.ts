import { googlePhotosEnabled } from "../discovery/googlePlaces.js";
import { serviceGoogleDetails } from "../shop/ShopGoogleDetails.js";
import { Hono } from "hono";
import { z } from "zod";
import {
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
import { httpError } from "../lib/httpError.js";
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
  routes.get("/", async (c) =>
    c.json({
      ...(await serviceList(run, serviceFilters.parse(c.req.query()), admin)),
      googleAvailable: googlePhotosEnabled(),
    })
  );
  routes.get("/options", async (c) => c.json(await serviceOptions(run, admin)));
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
    return c.json(await serviceGoogleDetails(id, run));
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
