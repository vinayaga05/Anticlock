import { Hono } from "hono";
import { z } from "zod";
import { requireAuth, type AppEnv } from "../middleware/auth.js";
import { ApiError, httpError } from "../lib/httpError.js";
import { resolveOwnedPublisher } from "../publishing/publisher.js";
import { searchProfiles } from "../profiles/ProfileSearchService.js";
import { followSuggestionsRoutes } from "./follow-suggestions.js";

const querySchema = z.object({
  q: z.string().trim().max(80).default(""),
  viewerProfileId: z.string().uuid().optional(),
  viewerProfileType: z.enum(["personal", "business"]).optional(),
  purpose: z.enum(["direct", "group"]).optional(),
  profileType: z.enum(["personal", "business"]).optional(),
});
const profileRefsSchema = z.array(z.string().transform(value => {
  const [type, id, ...extra] = value.split(":");
  return extra.length ? null : { type, id };
}).pipe(z.object({
  type: z.enum(["personal", "business"]),
  id: z.string().uuid(),
}))).max(20);

export const profilesRoutes = new Hono<AppEnv>();
profilesRoutes.use("*", requireAuth);
profilesRoutes.route("/follow-suggestions", followSuggestionsRoutes);
profilesRoutes.get("/search", async (c) => {
  try {
    const auth = c.get("auth");
    if (auth.kind !== "mobile")
      throw new ApiError(403, "forbidden", "Mobile session required");
    const query = querySchema.parse(c.req.query());
    const profiles = profileRefsSchema.parse(c.req.queries("profile") ?? []);
    const { ref } = await resolveOwnedPublisher(auth.sub, {
      id: query.viewerProfileId,
      type: query.viewerProfileType,
    });
    const items = await searchProfiles(auth.sub, ref, query.q, query.purpose
      ? { purpose: query.purpose, profiles }
      : undefined, query.profileType);
    if (query.purpose) c.header("Cache-Control", "private, no-store");
    return c.json({ items });
  } catch (error) {
    const result = httpError(error, "profile-search");
    return c.json(result.body, result.status);
  }
});
