import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { ApiError } from '../lib/httpError.js';
import { pairDevice, reportResumeCapability, verifyDevice } from '../social-studio/browser/devices.js';
import { browserJobMedia, browserPermittedActions, checkpointBrowserJob, claimBrowserJob, finishBrowserJob, renewBrowserJob } from '../social-studio/browser/jobs.js';

export const studioBrowserAgentRoutes = new Hono();
studioBrowserAgentRoutes.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  if (process.env.SOCIAL_STUDIO_BROWSER_AGENT_ENABLED !== 'true') return c.json({ error: { code: 'unavailable', message: 'Browser agent is unavailable.' } }, 404);
  await next();
}, bodyLimit({ maxSize: 2048 }));
studioBrowserAgentRoutes.onError((error, c) => {
  if (error instanceof z.ZodError) return c.json({ error: { code: 'invalid_request', message: 'Invalid browser agent request.' } }, 400);
  if (error instanceof ApiError) return c.json({ error: { code: error.code, message: error.message } }, error.status);
  console.error(JSON.stringify({ metric: 'studio_browser_request_failed' }));
  return c.json({ error: { code: 'unavailable', message: 'Browser agent is unavailable.' } }, 500);
});
studioBrowserAgentRoutes.post('/pair', async (c) => {
  const input = z.object({ code: z.string().regex(/^[A-Za-z0-9_-]{43}$/), name: z.string().trim().min(1).max(80) }).strict().parse(await c.req.json());
  return c.json(await pairDevice(input.code, input.name));
});
studioBrowserAgentRoutes.post('/heartbeat', async (c) => {
  const header = c.req.header('authorization') ?? '';
  if (!/^Bearer [A-Za-z0-9_-]{43}$/.test(header)) throw new ApiError(401, 'unauthorized', 'Invalid device credential.');
  const device=await verifyDevice(header.slice(7));
  const body=await c.req.text();
  let payload:unknown={};
  if (body) {try {payload=JSON.parse(body);} catch {throw new ApiError(400,'invalid_request','Invalid browser agent request.');}}
  const capabilities=z.object({resumeExisting:z.boolean().optional()}).strict().parse(payload);
  await reportResumeCapability(device.businessId,device.id,capabilities.resumeExisting===true);
  return c.json(device);
});
const credentials = async (header: string | undefined) => {
  if (!header || !/^Bearer [A-Za-z0-9_-]{43}$/.test(header)) throw new ApiError(401, 'unauthorized', 'Invalid device credential.');
  return verifyDevice(header.slice(7));
};
const jobRequest = z.object({ id: z.string().uuid(), lease: z.string().uuid() }).strict();
studioBrowserAgentRoutes.post('/jobs/claim', async (c) => {
  const device = await credentials(c.req.header('authorization'));
  const input = z.object({ supported: z.array(z.enum(['facebook:photo','facebook:video','facebook:reel','instagram:photo','instagram:reel','youtube:video','youtube:community'])).max(7),resumeExisting:z.boolean().optional() }).strict().parse(await c.req.json());
  const enabled = browserPermittedActions().filter((action) => (input.supported as string[]).includes(action));
  return c.json({ job: await claimBrowserJob(device.businessId, device.id, enabled,input.resumeExisting===true) });
});
studioBrowserAgentRoutes.post('/jobs/renew', async (c) => {
  const device = await credentials(c.req.header('authorization'));
  const data = jobRequest.parse(await c.req.json());
  return c.json(await renewBrowserJob(device.businessId, device.id, data.id, data.lease, browserPermittedActions()));
});
studioBrowserAgentRoutes.post('/jobs/media', async (c) => {
  const device = await credentials(c.req.header('authorization'));
  const data = jobRequest.parse(await c.req.json());
  return c.json(await browserJobMedia(device.businessId, device.id, data.id, data.lease, browserPermittedActions()));
});
studioBrowserAgentRoutes.post('/jobs/checkpoint', async (c) => {
  const device = await credentials(c.req.header('authorization'));
  const data = jobRequest.extend({ checkpoint: z.enum(['upload_started','submit_started']) }).strict().parse(await c.req.json());
  return c.json(await checkpointBrowserJob(device.businessId, device.id, data.id, data.lease, data.checkpoint, browserPermittedActions()));
});
studioBrowserAgentRoutes.post('/jobs/finish', async (c) => {
  const device = await credentials(c.req.header('authorization'));
  const data = jobRequest.extend({
    state: z.enum(['published','scheduled','processing','needs_attention','needs_verification']),
    url: z.string().url().max(2048).optional(),
    videoId: z.string().regex(/^[A-Za-z0-9_-]{11}$/).optional(),
  }).strict().parse(await c.req.json());
  return c.json(await finishBrowserJob(device.businessId, device.id, data.id, data.lease, data, browserPermittedActions()));
});
