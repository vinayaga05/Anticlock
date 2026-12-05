import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { ApiError, httpError } from '../lib/httpError.js';
import { requireAuth, type AppEnv } from '../middleware/auth.js';
import { chooseLiveRecording, startLiveRecording, viewLiveRecording } from '../live/liveRecordings.js';
import { changeLiveGuest, listLiveGuests } from '../live/liveGuests.js';
import {
  changeLiveSchedule, createLiveSchedule, listLiveSchedules, prepareLiveSchedule, scheduleDetailsSchema,
  scheduleProfileSchema, setLiveScheduleReminder, viewLiveSchedule,
} from '../live/liveSchedules.js';

const uid = z.string().uuid();
const newSchedule = scheduleDetailsSchema.extend({ id: uid, hostProfile: scheduleProfileSchema });
const reminder = z.object({ viewerProfile: scheduleProfileSchema, enabled: z.boolean() });

export const liveProgrammingRoutes = new Hono<AppEnv>();
liveProgrammingRoutes.use('*', requireAuth, bodyLimit({ maxSize: 8192 }), async (c, next) => {
  if (c.get('auth').kind !== 'mobile') throw new ApiError(403, 'forbidden', 'Sign in to Knock.');
  c.header('Cache-Control', 'private, no-store');
  await next();
});

liveProgrammingRoutes.onError((error, c) => {
  const { status, body } = httpError(error, 'live-programming');
  return c.json(body, status);
});

function profile(c: Context<AppEnv>) {
  return scheduleProfileSchema.parse({ id: c.req.query('profileId'), type: c.req.query('profileType') });
}

async function json(c: Context<AppEnv>) {
  try { return await c.req.json(); }
  catch { throw new ApiError(400, 'invalid_request', 'Send a valid JSON request.'); }
}

liveProgrammingRoutes.get('/scheduled', async c => c.json({
  sessions: await listLiveSchedules(c.get('auth').sub, profile(c)),
}));
liveProgrammingRoutes.get('/scheduled/:id', async c => c.json({
  schedule: await viewLiveSchedule(uid.parse(c.req.param('id')), c.get('auth').sub, profile(c)),
}));
liveProgrammingRoutes.post('/scheduled', async c => c.json({
  schedule: await createLiveSchedule(c.get('auth').sub, newSchedule.parse(await json(c))),
}));
liveProgrammingRoutes.patch('/scheduled/:id', async c => c.json({
  schedule: await changeLiveSchedule(uid.parse(c.req.param('id')), c.get('auth').sub, scheduleDetailsSchema.parse(await json(c))),
}));
liveProgrammingRoutes.delete('/scheduled/:id', async c => c.json({
  schedule: await changeLiveSchedule(uid.parse(c.req.param('id')), c.get('auth').sub),
}));
liveProgrammingRoutes.put('/scheduled/:id/reminder', async c => {
  const input = reminder.parse(await json(c));
  return c.json({
    schedule: await setLiveScheduleReminder(uid.parse(c.req.param('id')), c.get('auth').sub, input.viewerProfile, input.enabled),
  });
});
liveProgrammingRoutes.post('/scheduled/:id/prepare', async c => c.json(
  await prepareLiveSchedule(uid.parse(c.req.param('id')), c.get('auth').sub),
));

liveProgrammingRoutes.get('/recording/:id', async c => c.json({
  recording: await viewLiveRecording(uid.parse(c.req.param('id')), c.get('auth').sub, c.req.query('profileId') ? profile(c) : undefined),
}));
liveProgrammingRoutes.post('/recording/:id/start', async c => {
  const id = uid.parse(c.req.param('id'));
  await startLiveRecording(id, c.get('auth').sub);
  return c.json({ recording: await viewLiveRecording(id, c.get('auth').sub) });
});
liveProgrammingRoutes.put('/recording/:id', async c => {
  const id = uid.parse(c.req.param('id'));
  const { disposition } = z.object({ disposition: z.enum(['private', 'published', 'discarded']) }).parse(await json(c));
  await chooseLiveRecording(id, c.get('auth').sub, disposition);
  return c.json({ recording: await viewLiveRecording(id, c.get('auth').sub) });
});

liveProgrammingRoutes.get('/guests/:id', async c => c.json(await listLiveGuests(
  uid.parse(c.req.param('id')), c.get('auth').sub, c.req.query('profileId') ? profile(c) : undefined,
)));
liveProgrammingRoutes.post('/guests/:id', async c => {
  const input = z.object({
    action: z.enum(['request', 'invite', 'approve', 'activate', 'remove']),
    userId: uid.optional(), viewerProfile: scheduleProfileSchema.optional(),
  }).parse(await json(c));
  await changeLiveGuest(uid.parse(c.req.param('id')), c.get('auth').sub, input);
  return c.json({ ok: true });
});
