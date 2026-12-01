import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z, ZodError } from 'zod';
import {
  chatLiveLocationPointSchema, groupProfileRefSchema, prepareChatLiveLocationSchema,
} from '@anticlock/contracts';
import { ApiError, httpError } from '../lib/httpError.js';
import { requireAuth, type AppEnv } from '../middleware/auth.js';
import {
  activateChatLiveLocation, prepareChatLiveLocation, readChatLiveLocation, stopChatLiveLocation,
  writeChatLiveLocationPoint,
} from '../messages/ChatLocationService.js';

export const chatLocationRoutes = new Hono<AppEnv>();
const uuid = z.string().uuid();
const profileBody = z.object({ viewerProfile: groupProfileRefSchema });

chatLocationRoutes.use('*', async (c, next) => {
  c.header('Cache-Control', 'private, no-store');
  await next();
});
chatLocationRoutes.use('*', bodyLimit({
  maxSize: 4096,
  onError: c => c.json({ error: { code: 'request_too_large', message: 'The location request is too large.' } }, 413),
}));
chatLocationRoutes.onError((error, c) => {
  const code = Number((error as { status?: number }).status);
  // Database errors can include the point in SQL parameters.
  const safeError = error instanceof ZodError || (code >= 400 && code < 500)
    ? error : new Error('Location request failed');
  const { status, body } = httpError(safeError, 'chat-location');
  return c.json(body, status);
});

function user(c: Context<AppEnv>) {
  const auth = c.get('auth');
  if (auth.kind !== 'mobile') throw new ApiError(403, 'forbidden', 'Mobile session required.');
  return auth;
}

async function json(c: Context<AppEnv>) {
  try { return await c.req.json(); }
  catch { throw new ApiError(400, 'invalid_request', 'Send a valid location request.'); }
}

chatLocationRoutes.post('/prepare', requireAuth, async c => {
  const { viewerProfile, durationMinutes, scope } = prepareChatLiveLocationSchema.parse(await json(c));
  return c.json(await prepareChatLiveLocation(user(c).sub, viewerProfile, scope, durationMinutes), 201);
});

chatLocationRoutes.get('/:id', requireAuth, async c => {
  const profile = groupProfileRefSchema.parse({ id: c.req.query('profileId'), type: c.req.query('profileType') });
  return c.json(await readChatLiveLocation(uuid.parse(c.req.param('id')), user(c).sub, profile));
});

chatLocationRoutes.post('/:id/activate', requireAuth, async c => {
  const { viewerProfile } = profileBody.parse(await json(c));
  const auth = user(c);
  if (!auth.sid) throw new ApiError(403, 'forbidden', 'Sign in again before sharing live location.');
  return c.json(await activateChatLiveLocation(uuid.parse(c.req.param('id')), auth.sub, viewerProfile, auth.sid));
});

chatLocationRoutes.post('/:id/stop', requireAuth, async c => {
  const { viewerProfile } = profileBody.parse(await json(c));
  await stopChatLiveLocation(uuid.parse(c.req.param('id')), user(c).sub, viewerProfile);
  return c.json({ stopped: true });
});

chatLocationRoutes.post('/:id/point', async c => {
  const token = c.req.header('x-live-location-writer');
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new ApiError(401, 'unauthorized', 'Location writer required.');
  await writeChatLiveLocationPoint(uuid.parse(c.req.param('id')), token, chatLiveLocationPointSchema.parse(await json(c)));
  return c.body(null, 204);
});
