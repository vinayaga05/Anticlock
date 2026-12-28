import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import {
  saveStudioDraftSchema,
  approvalSchema,
  studioVideoBytes,
  studioOAuthProviders,
} from '@anticlock/contracts/social-studio';
import { studioSuggestionRequestSchema } from '@anticlock/contracts/social-studio-suggestions';
import { ApiError } from '../lib/httpError.js';
import { requireAuth, type AppEnv } from '../middleware/auth.js';
import { resolveOwnedPublisher, listOwnedPublishers } from '../publishing/publisher.js';
import { readOriginal, uploadOriginal, squareCopy } from '../social-studio/assets.js';
import { approve, history, control } from '../social-studio/publishing/approval.js';
import { getDraft, listDrafts, saveDraft } from '../social-studio/drafts.js';
import { suggestStudioMetadata } from '../social-studio/suggestions/generate.js';
import { studioSuggestionProviderStatus } from '../social-studio/suggestions/provider.js';
import { listDevices, newPairing, unpairDevice } from '../social-studio/browser/devices.js';
import { browserJobInput, browserPermittedActions, cancelBrowserJob, enqueueBrowserJob, listBrowserJobs, resumeBrowserDraft } from '../social-studio/browser/jobs.js';
import { reconcileBrowserJob } from '../social-studio/browser/reconcile.js';

import {
  listAccounts,
  startAuthorization,
  completeAuthorization,
  selectAccounts,
  checkConnection,
  disconnect,
} from '../social-studio/oauth/accounts.js';

const uuid = z.string().uuid().toLowerCase();
export const socialStudioRoutes = new Hono<
  AppEnv & { Variables: { manager: boolean; actor: { sub: string; sid: string } } }
>();
const studio = socialStudioRoutes;

studio.onError((error, c) => {
  if (error instanceof z.ZodError) {
    return c.json(
      { error: { code: 'invalid_request', message: 'Check the Studio request and try again.' } },
      400,
    );
  }
  if (error instanceof ApiError || ('status' in error && error.status === 403)) {
    const denied =
      error instanceof ApiError ? error : new ApiError(403, 'forbidden', 'Business access required.');
    return c.json({ error: { code: denied.code, message: denied.message } }, denied.status);
  }
  // PostgreSQL, object storage and probe errors can include sensitive input.
  console.error(JSON.stringify({ metric: 'studio_request_failed', requestId: c.get('requestId') }));
  return c.json({ error: { code: 'studio_error', message: 'Studio is temporarily unavailable.' } }, 500);
});

studio.use(
  '*',
  async (c, next) => {
    c.header('Cache-Control', 'private, no-store');
    c.set('requestId', randomUUID());
    c.header('X-Request-Id', c.get('requestId'));
    if (process.env.SOCIAL_STUDIO_ENABLED !== 'true') {
      return c.json({ error: { code: 'studio_disabled', message: 'Social Studio is unavailable.' } }, 404);
    }
    await next();
  },
  requireAuth,
  async (c, next) => {
    const auth = c.get('auth');
    if (auth.kind !== 'mobile' || !auth.sid)
      throw new ApiError(403, 'forbidden', 'Sign in with a Knock account.');
    c.set('actor', { sub: auth.sub, sid: auth.sid });
    await next();
  },
);

studio.get('/businesses', async (c) => {
  const owned = await listOwnedPublishers(c.get('auth').sub);
  return c.json({
    businesses: owned
      .filter((item) => item.ref.type === 'business')
      .map((item) => ({
        id: item.ref.id,
        name: item.publisher.displayName,
        role: item.role,
      })),
  });
});

studio.use('/businesses/:business/*', async (c, next) => {
  const id = uuid.parse(c.req.param('business'));
  const { role } = await resolveOwnedPublisher(c.get('auth').sub, { type: 'business', id });
  c.set('manager', role === 'owner' || role === 'admin');
  await next();
});

studio.get('/businesses/:business/browser-devices', async (c) => {
  if (process.env.SOCIAL_STUDIO_BROWSER_AGENT_ENABLED !== 'true') throw new ApiError(404, 'unavailable', 'Browser agent is unavailable.');
  if (!c.get('manager')) throw new ApiError(403, 'forbidden', 'Business owner or admin access required.');
  return c.json({ devices: await listDevices(c.req.param('business')) });
});
studio.post('/businesses/:business/browser-pairing', async (c) => {
  if (process.env.SOCIAL_STUDIO_BROWSER_AGENT_ENABLED !== 'true') throw new ApiError(404, 'unavailable', 'Browser agent is unavailable.');
  if (!c.get('manager')) throw new ApiError(403, 'forbidden', 'Business owner or admin access required.');
  const actor = c.get('actor');
  return c.json(await newPairing(c.req.param('business'), actor.sub, actor.sid));
});
studio.post('/businesses/:business/browser-devices/:device/unpair', async (c) => {
  if (process.env.SOCIAL_STUDIO_BROWSER_AGENT_ENABLED !== 'true') throw new ApiError(404, 'unavailable', 'Browser agent is unavailable.');
  if (!c.get('manager')) throw new ApiError(403, 'forbidden', 'Business owner or admin access required.');
  await unpairDevice(c.req.param('business'), uuid.parse(c.req.param('device')));
  return c.json({ ok: true });
});
studio.get('/businesses/:business/browser-jobs', async (c) => {
  if (process.env.SOCIAL_STUDIO_BROWSER_JOBS_ENABLED !== 'true') throw new ApiError(404, 'unavailable', 'Browser jobs are unavailable.');
  return c.json({ jobs: await listBrowserJobs(c.req.param('business')) });
});
studio.post('/businesses/:business/browser-jobs', bodyLimit({ maxSize: 65536 }), async (c) => {
  const input = browserJobInput.parse(await c.req.json());
  if (!browserPermittedActions().includes(`${input.target.platform}:${input.target.format}`))
    throw new ApiError(403, 'browser_permission_unverified', 'Use manual publishing for this destination.');
  return c.json(await enqueueBrowserJob(c.req.param('business'), c.get('auth').sub, input));
});
studio.post('/businesses/:business/browser-jobs/:job/cancel', async (c) => {
  if (process.env.SOCIAL_STUDIO_BROWSER_JOBS_ENABLED !== 'true') throw new ApiError(404, 'unavailable', 'Browser jobs are unavailable.');
  return c.json(await cancelBrowserJob(c.req.param('business'), uuid.parse(c.req.param('job'))));
});
studio.post('/businesses/:business/browser-jobs/:job/resume', bodyLimit({maxSize:1024}), async (c) => {
  if (!c.get('manager')) throw new ApiError(403,'forbidden','Business owner or admin access required.');
  z.object({reviewed:z.literal(true)}).strict().parse(await c.req.json());
  return c.json(await resumeBrowserDraft(c.req.param('business'),uuid.parse(c.req.param('job')),browserPermittedActions()));
});

studio.post('/businesses/:business/browser-jobs/:job/reconcile', bodyLimit({ maxSize: 4096 }), async (c) => {
  if (process.env.SOCIAL_STUDIO_BROWSER_JOBS_ENABLED !== 'true')
    throw new ApiError(404, 'unavailable', 'Browser jobs are unavailable.');
  if (!c.get('manager')) throw new ApiError(403, 'forbidden', 'Business owner or admin access required.');
  const input = z.object({ url: z.string().trim().url().max(2048), reviewed: z.literal(true) }).strict()
    .parse(await c.req.json().catch(() => null));
  return c.json(await reconcileBrowserJob(c.req.param('business'), uuid.parse(c.req.param('job')), c.get('actor').sub, input.url));
});

studio.get('/businesses/:business/drafts', async (c) =>
  c.json(await listDrafts(c.req.param('business'), uuid.optional().parse(c.req.query('before')))),
);

studio.get('/businesses/:business/suggestions', (c) => c.json(studioSuggestionProviderStatus()));
studio.post(
  '/businesses/:business/suggestions',
  bodyLimit({
    maxSize: 64 * 1024,
    onError: (c) =>
      c.json({ error: { code: 'too_large', message: 'The suggestion request is too large.' } }, 413),
  }),
  async (c) => {
    const request = studioSuggestionRequestSchema.parse(await c.req.json().catch(() => null));
    return c.json(
      await suggestStudioMetadata(
        uuid.parse(c.req.param('business')),
        c.get('actor'),
        request,
        c.req.raw.signal,
      ),
    );
  },
);

studio.get('/businesses/:business/drafts/:id', async (c) =>
  c.json(await getDraft(c.req.param('business'), uuid.parse(c.req.param('id')))),
);

studio.put(
  '/businesses/:business/drafts/:id',
  bodyLimit({
    maxSize: 512 * 1024,
    onError: (c) => c.json({ error: { code: 'too_large', message: 'Draft too large.' } }, 413),
  }),
  async (c) => {
    const input = saveStudioDraftSchema.parse(await c.req.json().catch(() => null));
    return c.json(
      await saveDraft(
        uuid.parse(c.req.param('business')),
        uuid.parse(c.req.param('id')),
        c.get('auth').sub,
        input,
      ),
    );
  },
);

studio.post(
  '/businesses/:business/assets',
  bodyLimit({
    maxSize: studioVideoBytes,
    onError: (c) => c.json({ error: { code: 'too_large', message: 'Choose a file up to 32 MB.' } }, 413),
  }),
  async (c) => {
    const mime = c.req.header('content-type')?.split(';')[0]?.toLowerCase() ?? '';
    const bytes = Buffer.from(await c.req.arrayBuffer());
    const business = uuid.parse(c.req.param('business'));
    return c.json(await uploadOriginal(business, c.get('auth').sub, mime, bytes), 201);
  },
);

studio.get('/businesses/:business/assets/:id', async (c) =>
  readOriginal(c.req.param('business'), uuid.parse(c.req.param('id')), c.req.raw),
);

const providerSchema = z.enum(studioOAuthProviders);
studio.post('/businesses/:business/assets/:id/square', async (c) =>
  c.json(
    await squareCopy(uuid.parse(c.req.param('business')), c.get('auth').sub, uuid.parse(c.req.param('id'))),
    201,
  ),
);
studio.get('/businesses/:business/publications', async (c) =>
  c.json(await history(uuid.parse(c.req.param('business')), uuid.optional().parse(c.req.query('before')))),
);
studio.post('/businesses/:business/publications', bodyLimit({ maxSize: 64 * 1024 }), async (c) => {
  const input = approvalSchema.parse(await c.req.json().catch(() => null));
  return c.json(await approve(uuid.parse(c.req.param('business')), c.get('auth').sub, input), 202);
});
studio.post('/businesses/:business/publications/:id/:action', async (c) =>
  c.json(
    await control(
      uuid.parse(c.req.param('business')),
      c.get('auth').sub,
      uuid.parse(c.req.param('id')),
      z.enum(['retry', 'cancel']).parse(c.req.param('action')),
    ),
  ),
);
const oauthLimit = bodyLimit({
  maxSize: 16 * 1024,
  onError: (c) => c.json({ error: { code: 'too_large', message: 'Request too large.' } }, 413),
});
const accountPath = '/businesses/:business/accounts';

studio.get(accountPath, async (c) =>
  c.json(await listAccounts(uuid.parse(c.req.param('business')), c.get('actor'), c.get('manager'))),
);

studio.use('/businesses/:business/accounts/*', oauthLimit, async (c, next) => {
  if (!c.get('manager'))
    throw new ApiError(403, 'manage_forbidden', 'Only owners and admins can change connections.');
  await next();
});

studio.post('/businesses/:business/accounts/authorize', async (c) => {
  const input = z
    .object({ provider: providerSchema, reconnectId: uuid.optional() })
    .strict()
    .parse(await c.req.json().catch(() => null));
  return c.json(
    await startAuthorization(
      uuid.parse(c.req.param('business')),
      c.get('actor'),
      input.provider,
      input.reconnectId,
    ),
  );
});

studio.post('/oauth/:provider/complete', oauthLimit, async (c) => {
  const input = z
    .object({ state: z.string().regex(/^[a-zA-Z0-9_-]{43}$/), code: z.string().min(1).max(8192).optional() })
    .strict()
    .parse(await c.req.json().catch(() => null));
  return c.json(
    await completeAuthorization(
      c.get('actor'),
      providerSchema.parse(c.req.param('provider')),
      input.state,
      input.code,
    ),
  );
});

studio.post('/businesses/:business/accounts/select', async (c) => {
  const input = z
    .object({
      flowId: uuid,
      externalIds: z
        .array(z.string().min(1).max(255))
        .max(50)
        .refine((items) => items.length === new Set(items).size),
    })
    .strict()
    .parse(await c.req.json().catch(() => null));
  await selectAccounts(uuid.parse(c.req.param('business')), c.get('actor'), input.flowId, input.externalIds);
  return c.json({ ok: true });
});

studio.post('/businesses/:business/accounts/:id/check', async (c) => {
  await checkConnection(uuid.parse(c.req.param('business')), c.get('actor'), uuid.parse(c.req.param('id')));
  return c.json({ ok: true });
});

studio.post('/businesses/:business/accounts/:id/disconnect', async (c) => {
  const { revokeGrant } = z
    .object({ revokeGrant: z.boolean() })
    .strict()
    .parse(await c.req.json().catch(() => null));
  return c.json(
    await disconnect(
      uuid.parse(c.req.param('business')),
      c.get('actor'),
      uuid.parse(c.req.param('id')),
      revokeGrant,
    ),
  );
});
