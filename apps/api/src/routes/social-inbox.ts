import { randomUUID } from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { socialInboxProviders, socialReplyLanes } from '@anticlock/contracts/social-inbox';
import { ApiError } from '../lib/httpError.js';
import { requireAuth, type AppEnv } from '../middleware/auth.js';
import {
  listSocialThreads,
  readSocialThread,
  socialInboxSummary,
  socialThread,
} from '../social-studio/inbox/read.js';
import { approveReply, replyJobs, replyOptions, retryReply } from '../social-studio/replies/approval.js';
import { replyContext, replyEnabled, requireReplyStaff } from '../social-studio/replies/access.js';
import { createContactLink } from '../social-studio/replies/identity.js';

const uuid = z.string().uuid().toLowerCase();
const filters = z
  .object({
    accountId: uuid.optional(),
    provider: z.enum(socialInboxProviders).optional(),
    unread: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) => value === 'true'),
    before: uuid.optional(),
  })
  .strict();
const detailQuery = z.object({ repliesAfter: uuid.optional() }).strict();
const readBody = z.object({ cursor: z.string().regex(/^(0|[1-9][0-9]{0,18})$/) }).strict();
const replyBody = z
  .object({
    id: uuid,
    commentId: uuid,
    approvalToken: z.string().min(16).max(4096),
    confirmed: z.literal(true),
    publicText: z.string().trim().min(1).max(2000).optional(),
    privateText: z.string().trim().min(1).max(8000).optional(),
  })
  .strict()
  .refine((value) => value.publicText !== undefined || value.privateText !== undefined);
const replyThread = '/businesses/:business/threads/:thread';

export const socialInboxRoutes = new Hono<AppEnv>();

socialInboxRoutes.onError((error, c) => {
  if (error instanceof z.ZodError) {
    return c.json({ error: { code: 'invalid_request', message: 'Check the Social Inbox request.' } }, 400);
  }
  if (error instanceof ApiError) {
    return c.json({ error: { code: error.code, message: error.message } }, error.status);
  }
  if ('status' in error && error.status === 403) {
    return c.json({ error: { code: 'forbidden', message: 'Business access required.' } }, 403);
  }
  console.error(JSON.stringify({ metric: 'social_inbox_request_failed', requestId: c.get('requestId') }));
  return c.json(
    { error: { code: 'social_inbox_error', message: 'Social Inbox is temporarily unavailable.' } },
    500,
  );
});

socialInboxRoutes.use(
  '*',
  async (c, next) => {
    c.header('Cache-Control', 'private, no-store');
    const requestId = c.get('requestId') ?? randomUUID();
    c.set('requestId', requestId);
    c.header('X-Request-Id', requestId);
    await next();
  },
  requireAuth,
  async (c, next) => {
    const auth = c.get('auth');
    if (auth.kind !== 'mobile' || !auth.sid) {
      throw new ApiError(403, 'forbidden', 'Sign in with a Knock account.');
    }
    await next();
  },
);

socialInboxRoutes.get('/', async (c) => c.json(await socialInboxSummary(c.get('auth').sub)));
socialInboxRoutes.get('/businesses/:business/threads', async (c) =>
  c.json(
    await listSocialThreads(
      c.get('auth').sub,
      uuid.parse(c.req.param('business')),
      filters.parse(c.req.query()),
    ),
  ),
);
socialInboxRoutes.get('/businesses/:business/threads/:thread', async (c) =>
  c.json(
    await socialThread(
      c.get('auth').sub,
      uuid.parse(c.req.param('business')),
      uuid.parse(c.req.param('thread')),
      detailQuery.parse(c.req.query()).repliesAfter,
    ),
  ),
);
socialInboxRoutes.post(
  '/businesses/:business/threads/:thread/read',
  bodyLimit({
    maxSize: 1024,
    onError: (c) => c.json({ error: { code: 'too_large', message: 'Request too large.' } }, 413),
  }),
  async (c) => {
    const { cursor } = readBody.parse(await c.req.json().catch(() => null));
    return c.json(
      await readSocialThread(
        c.get('auth').sub,
        uuid.parse(c.req.param('business')),
        uuid.parse(c.req.param('thread')),
        cursor,
      ),
    );
  },
);

socialInboxRoutes.get(replyThread + '/reply-options', async (c) => {
  const auth = c.get('auth');
  return c.json(
    await replyOptions(
      { userId: auth.sub, sessionId: auth.sid! },
      uuid.parse(c.req.param('business')),
      uuid.parse(c.req.param('thread')),
      uuid.parse(c.req.query('commentId')),
    ),
  );
});

socialInboxRoutes.get(replyThread + '/reply-jobs', async (c) => {
  const auth = c.get('auth');
  return c.json(
    await replyJobs(
      { userId: auth.sub, sessionId: auth.sid! },
      uuid.parse(c.req.param('business')),
      uuid.parse(c.req.param('thread')),
      uuid.parse(c.req.query('commentId')),
    ),
  );
});

socialInboxRoutes.post(replyThread + '/replies', bodyLimit({ maxSize: 48 * 1024 }), async (c) => {
  const auth = c.get('auth');
  const input = replyBody.parse(await c.req.json().catch(() => null));
  return c.json(
    await approveReply(
      { userId: auth.sub, sessionId: auth.sid! },
      uuid.parse(c.req.param('business')),
      uuid.parse(c.req.param('thread')),
      input,
    ),
    202,
  );
});

socialInboxRoutes.post(
  replyThread + '/replies/:reply/:lane/retry',
  bodyLimit({ maxSize: 1024 }),
  async (c) => {
    const auth = c.get('auth');
    return c.json(
      await retryReply(
        { userId: auth.sub, sessionId: auth.sid! },
        uuid.parse(c.req.param('business')),
        uuid.parse(c.req.param('thread')),
        uuid.parse(c.req.param('reply')),
        z.enum(socialReplyLanes).parse(c.req.param('lane')),
      ),
      202,
    );
  },
);

socialInboxRoutes.post(replyThread + '/contact-link', bodyLimit({ maxSize: 1024 }), async (c) => {
  const auth = c.get('auth');
  const actor = { userId: auth.sub, sessionId: auth.sid! };
  const business = uuid.parse(c.req.param('business')),
    thread = uuid.parse(c.req.param('thread'));
  const { commentId } = z
    .object({ commentId: uuid })
    .strict()
    .parse(await c.req.json().catch(() => null));
  await requireReplyStaff(actor, business);
  const context = await replyContext(actor, business, thread, commentId);
  if (!replyEnabled(context.provider, 'private'))
    throw new ApiError(403, 'reply_paused', 'Private Social Inbox replies are off.');
  return c.json(await createContactLink(business, commentId, auth.sub), 201);
});
