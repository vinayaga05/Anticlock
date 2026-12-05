import { createHash } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import { ApiError, httpError } from '../lib/httpError.js';
import { requireAuth, type AppEnv } from '../middleware/auth.js';
import { isMobileSessionActive } from '../lib/mobileSessions.js';
import { publishLiveRoomChange, subscribeLiveRoom } from '../realtime/contentEvents.js';
import { liveProvider } from '../live/liveProvider.js';
import { nudgeLiveRecording } from '../live/liveRecordings.js';
import {
  createLive, discoverLive, endLive, heartbeatLive, joinLive, leaveLive, liveRow, readLive, readLiveConfig,
  recordLiveRecordingWebhook, recordLiveWebhook, requireLiveInteraction, resolveLiveViewer, startLive,
} from '../live/liveService.js';
import { listLiveComments, listLiveViewers, moderateLive, reportLive, sendLiveComment, sendLiveReaction } from '../live/liveParticipation.js';

const uuid = z.string().uuid().transform(id => id.toLowerCase());
const profile = z.object({ type: z.enum(['personal', 'business']), id: uuid });
const profileInput = z.object({ viewerProfile: profile.optional() });
const createInput = z.object({
  title: z.string().trim().min(1).max(120),
  hostProfile: profile,
  audience: z.enum(['public', 'followers']),
  practice: z.boolean().default(false),
  clientRequestId: uuid,
});
const moderationInput = z.discriminatedUnion('action', [
  profileInput.extend({ action: z.literal('enable_comments') }),
  profileInput.extend({ action: z.literal('disable_comments') }),
  profileInput.extend({ action: z.literal('pin_comment'), commentId: uuid }),
  profileInput.extend({ action: z.literal('delete_comment'), commentId: uuid }),
  profileInput.extend({ action: z.literal('restrict_viewer'), userId: uuid }),
  profileInput.extend({ action: z.literal('remove_viewer'), userId: uuid }),
]);

const liveReactions = z.enum(['heart', 'like', 'fire', 'clap', 'wow']);

function userId(c: Context<AppEnv>) {
  return c.get('auth').sub;
}

function connectionId(c: Context<AppEnv>) {
  return c.get('auth').sid ?? 'legacy';
}

function sessionId(c: Context<AppEnv>) {
  return uuid.parse(c.req.param('id'));
}

function viewerQuery(c: Context<AppEnv>) {
  const id = c.req.query('profileId');
  const type = c.req.query('profileType');
  return !id && !type ? undefined : profile.parse({ id, type });
}

async function body(c: Context<AppEnv>) {
  try {
    return await c.req.json();
  } catch {
    throw new ApiError(400, 'invalid_request', 'Send a valid JSON request.');
  }
}

export const liveMobileRoutes = new Hono<AppEnv>();
liveMobileRoutes.use('*', requireAuth, async (c, next) => {
  c.header('Cache-Control', 'private, no-store');
  if (c.get('auth').kind !== 'mobile') throw new ApiError(403, 'forbidden', 'A mobile session is required.');
  await next();
});
liveMobileRoutes.use('*', bodyLimit({ maxSize: 16 * 1024 }));
liveMobileRoutes.onError((err, c) => {
  const { status, body: error } = httpError(err, 'knock-live');
  return c.json(error, status);
});

liveMobileRoutes.get('/config', async c => c.json(await readLiveConfig(userId(c))));
liveMobileRoutes.get('/discovery', async c => {
  const id = c.req.query('hostProfileId');
  const type = c.req.query('hostProfileType');
  const host = id || type ? profile.parse({ id, type }) : undefined;
  return c.json({ items: await discoverLive(userId(c), viewerQuery(c), host) });
});
liveMobileRoutes.get('/:id', async c => c.json({ session: await readLive(userId(c), sessionId(c), viewerQuery(c)) }));
liveMobileRoutes.post('/', async c => c.json(await createLive(userId(c), createInput.parse(await body(c)))));
liveMobileRoutes.post('/:id/start', async c => {
  const session = await startLive(userId(c), sessionId(c));
  publishLiveRoomChange(session.id);
  return c.json({ session });
});
liveMobileRoutes.post('/:id/join', async c => {
  const { viewerProfile } = profileInput.parse(await body(c));
  return c.json(await joinLive(userId(c), sessionId(c), viewerProfile, connectionId(c)));
});
liveMobileRoutes.post('/:id/heartbeat', async c => {
  const { viewerProfile } = profileInput.parse(await body(c));
  return c.json({ session: await heartbeatLive(userId(c), sessionId(c), viewerProfile, connectionId(c)) });
});
liveMobileRoutes.post('/:id/leave', async c => {
  const { viewerProfile } = profileInput.parse(await body(c));
  await leaveLive(userId(c), sessionId(c), viewerProfile, connectionId(c));
  return c.json({ ok: true });
});
liveMobileRoutes.post('/:id/end', async c => c.json({ session: await endLive(sessionId(c), { kind: 'mobile', userId: userId(c) }) }));
liveMobileRoutes.get('/:id/comments', async c => c.json(await listLiveComments(userId(c), sessionId(c), viewerQuery(c))));
liveMobileRoutes.get('/:id/viewers', async c => c.json({ items: await listLiveViewers(userId(c), sessionId(c), viewerQuery(c)) }));
liveMobileRoutes.get('/:id/events', async c => {
  const id = sessionId(c);
  const auth = c.get('auth');
  const ref = viewerQuery(c);
  async function checkAccess() {
    if (auth.sid && !await isMobileSessionActive(auth.sub, auth.sid)) return false;
    const [viewer, session] = await Promise.all([resolveLiveViewer(auth.sub, ref), liveRow(id)]);
    await requireLiveInteraction(session, auth.sub, viewer);
    return true;
  }
  if (!await checkAccess()) throw new ApiError(401, 'unauthorized', 'Sign in to continue.');
  c.header('Cache-Control', 'private, no-store, no-transform');
  c.header('X-Accel-Buffering', 'no');
  return streamSSE(c, async stream => {
    let wake: (() => void) | undefined;
    let dirty = false;
    let pulse = false;
    const unsubscribe = subscribeLiveRoom(id, () => { dirty = true; wake?.(); });
    const heartbeat = setInterval(() => { pulse = true; wake?.(); }, 15_000);
    stream.onAbort(() => wake?.());
    try {
      await stream.writeSSE({ event: 'changed', data: '{}', retry: 3000 });
      while (!stream.closed && !stream.aborted) {
        if (!dirty && !pulse) await new Promise<void>(done => { wake = done; });
        if (stream.closed || stream.aborted) break;
        wake = undefined;
        const changed = dirty;
        dirty = pulse = false;
        if (!await checkAccess().catch(() => false)) {
          await stream.writeSSE({ event: 'unavailable', data: '{}' });
          break;
        }
        if (changed) await stream.writeSSE({ event: 'changed', data: '{}' });
        else await stream.write(': ping\n\n');
      }
    } finally {
      clearInterval(heartbeat);
      unsubscribe();
    }
  });
});
liveMobileRoutes.post('/:id/comments', async c => {
  const input = profileInput.extend({ body: z.string().trim().min(1).max(500), clientRequestId: uuid }).parse(await body(c));
  const comment = await sendLiveComment(userId(c), sessionId(c), input);
  publishLiveRoomChange(sessionId(c));
  return c.json({ comment });
});
liveMobileRoutes.post('/:id/reactions', async c => {
  const input = profileInput.extend({ reaction: liveReactions, clientRequestId: uuid }).parse(await body(c));
  await sendLiveReaction(userId(c), sessionId(c), input);
  publishLiveRoomChange(sessionId(c));
  return c.json({ ok: true });
});
liveMobileRoutes.post('/:id/reports', async c => {
  const input = profileInput.extend({ reason: z.string().trim().min(1).max(500), commentId: uuid.optional() }).parse(await body(c));
  await reportLive(userId(c), sessionId(c), input);
  return c.json({ ok: true });
});
liveMobileRoutes.post('/:id/moderation', async c => {
  const input = moderationInput.parse(await body(c));
  await moderateLive(userId(c), sessionId(c), input);
  publishLiveRoomChange(sessionId(c));
  return c.json({ ok: true });
});

const providerEventInput = z.object({
  id: z.string().max(256).optional(),
  event_id: z.string().max(256).optional(),
  type: z.string(),
  created_at: z.string().datetime({ offset: true }).optional(),
  recording_type: z.string().optional(),
  call_cid: z.string().optional(),
  call: z.object({ cid: z.string().optional() }).optional(),
});
const lifecycleTypes = new Set([
  'call.live_started', 'call.ended', 'call.session_started', 'call.session_ended',
]);
const recordingTypes = new Set(['call.recording_ready', 'call.recording_failed']);

export const liveWebhookRoutes = new Hono();
liveWebhookRoutes.onError((err, c) => {
  const { status, body: error } = httpError(err, 'knock-live-webhook');
  return c.json(error, status);
});
liveWebhookRoutes.post('/', bodyLimit({ maxSize: 512 * 1024 }), async c => {
  const signature = c.req.header('x-signature');
  const raw = await c.req.text();
  if (!signature || !liveProvider.verifyWebhook(raw, signature)) {
    return c.json({ error: { code: 'invalid_webhook_signature', message: 'Unauthorized webhook.' } }, 401);
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new ApiError(400, 'invalid_webhook_json', 'Invalid webhook body.');
  }
  const event = providerEventInput.safeParse(json);
  if (!event.success || (!lifecycleTypes.has(event.data.type) && !recordingTypes.has(event.data.type))) return c.json({ ok: true });
  const cid = event.data.call_cid ?? event.data.call?.cid;
  const prefix = liveProvider.callType + ':';
  if (!cid?.startsWith(prefix)) return c.json({ ok: true });
  const id = uuid.safeParse(cid.slice(prefix.length));
  if (!id.success) return c.json({ ok: true });
  const delivery = event.data.event_id ?? event.data.id;
  const eventId = delivery ? id.data + ':' + event.data.type + ':' + delivery.slice(0, 256)
    : createHash('sha256').update(raw).digest('hex');
  if (recordingTypes.has(event.data.type)) {
    const { created_at, recording_type, type } = event.data;
    if (created_at && (!recording_type || recording_type === 'composite')) {
      await recordLiveRecordingWebhook(eventId, id.data,
        tx => nudgeLiveRecording(id.data, type === 'call.recording_failed', new Date(created_at), tx));
    }
  } else {
    await recordLiveWebhook(eventId, id.data);
  }
  return c.json({ ok: true });
});
