import { Hono } from 'hono';
import { z } from 'zod';
import { FollowSuggestionsSurfaceSchema, ProfileRefSchema, PublisherProfileTypeSchema } from '@anticlock/contracts';
import { ApiError, httpError } from '../lib/httpError.js';
import type { AppEnv } from '../middleware/auth.js';
import { dismissFollowSuggestion, getFollowSuggestions, undoFollowSuggestionDismissal } from '../profiles/FollowSuggestionService.js';
import { resolveOwnedPublisher } from '../publishing/publisher.js';

const viewerQuery = z.object({
  viewerProfileId: z.string().uuid().optional(),
  viewerProfileType: PublisherProfileTypeSchema.optional(),
});
const listQuery = viewerQuery.extend({
  surface: FollowSuggestionsSurfaceSchema,
  cursor: z.string().regex(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.[1-9][0-9]{0,2}$/i).optional(),
  limit: z.coerce.number().int().min(1).max(60).default(20),
  seedProfileId: z.string().uuid().optional(),
  seedProfileType: PublisherProfileTypeSchema.optional(),
}).refine(query => query.surface === 'similar' ? Boolean(query.seedProfileId) : !query.seedProfileId && !query.seedProfileType, {
  message: 'Choose a profile for Similar accounts.',
});

export const followSuggestionsRoutes = new Hono<AppEnv>();

followSuggestionsRoutes.get('/', async c => {
  try {
    const auth = c.get('auth');
    if (auth.kind !== 'mobile') throw new ApiError(403, 'forbidden', 'Mobile session required');
    const query = listQuery.parse(c.req.query());
    const { ref } = await resolveOwnedPublisher(auth.sub, { id: query.viewerProfileId, type: query.viewerProfileType });
    const seed = query.seedProfileId ? { id: query.seedProfileId, type: query.seedProfileType ?? 'personal' } as const : undefined;
    return c.json(await getFollowSuggestions({ userId: auth.sub, viewer: ref, surface: query.surface, seed }, query.limit, query.cursor));
  } catch (error) {
    const result = httpError(error, 'follow-suggestions');
    return c.json(result.body, result.status);
  }
});

followSuggestionsRoutes.on(['PUT', 'DELETE'], '/:targetType/:targetId/dismissal', async c => {
  try {
    const auth = c.get('auth');
    if (auth.kind !== 'mobile') throw new ApiError(403, 'forbidden', 'Mobile session required');
    const query = viewerQuery.parse(c.req.query());
    const target = ProfileRefSchema.parse({ id: c.req.param('targetId'), type: c.req.param('targetType') });
    const { ref } = await resolveOwnedPublisher(auth.sub, { id: query.viewerProfileId, type: query.viewerProfileType });
    await (c.req.method === 'PUT' ? dismissFollowSuggestion(ref, target) : undoFollowSuggestionDismissal(ref, target));
    return c.json({ ok: true });
  } catch (error) {
    const result = httpError(error, 'follow-suggestions-dismissal');
    return c.json(result.body, result.status);
  }
});
