import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { ApiError } from '../../lib/httpError.js';
import { requireAuth, type AppEnv } from '../../middleware/auth.js';
import {
  beginContactVerification,
  completeContactVerification,
  contactConsents,
  contactProofStatus,
  grantContactConsent,
  previewContactInvite,
  revokeContactConsent,
} from './identity.js';

function actor(c: Context<AppEnv>) {
  const auth = c.get('auth');
  if (auth.kind !== 'mobile' || !auth.sid || !z.string().uuid().safeParse(auth.sub).success)
    throw new ApiError(401, 'contact_session', 'Sign in to Knock with your mobile number.');
  return { customerId: auth.sub, sessionId: auth.sid };
}

const opaqueToken = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
const invitation = z.object({ token: opaqueToken }).strict();
const verification = z.object({ state: opaqueToken, code: z.string().min(1).max(4096) }).strict();
const confirmation = z.object({ token: opaqueToken, optedIn: z.literal(true) }).strict();
const withdrawal = z.object({ consentId: z.string().uuid() }).strict();

export const identityRoutes = new Hono<AppEnv>()
  .use('*', async (c, next) => {
    c.header('Cache-Control', 'private, no-store');
    c.header('Referrer-Policy', 'no-referrer');
    await next();
  })
  .use('*', bodyLimit({ maxSize: 6_144 }))
  .onError((error, c) => {
    if (error instanceof ApiError)
      return c.json({ error: { message: error.message, code: error.code } }, error.status);
    if (error instanceof z.ZodError || error instanceof SyntaxError) {
      return c.json({ error: { message: 'Invalid contact request.', code: 'contact_invalid' } }, 400);
    }
    // Provider responses, invite tokens and fingerprints must never appear here.
    console.error(JSON.stringify({ metric: 'studio_social_contact_error' }));
    return c.json({ error: { message: 'Contact is temporarily unavailable.', code: 'contact_error' } }, 500);
  })
  .post('/preview', async (c) =>
    c.json(await previewContactInvite(invitation.parse(await c.req.json()).token)),
  )
  .post('/authorize', requireAuth, async (c) =>
    c.json(await beginContactVerification(actor(c), invitation.parse(await c.req.json()).token)),
  )
  .post('/complete', requireAuth, async (c) => {
    const { state, code } = verification.parse(await c.req.json());
    return c.json(await completeContactVerification(actor(c), state, code));
  })
  .post('/proof', requireAuth, async (c) =>
    c.json(await contactProofStatus(actor(c), invitation.parse(await c.req.json()).token)),
  )
  .get('/consents', requireAuth, async (c) => c.json({ items: await contactConsents(actor(c).customerId) }))
  .post('/consent', requireAuth, async (c) =>
    c.json(await grantContactConsent(actor(c), confirmation.parse(await c.req.json()).token)),
  )
  .post('/revoke', requireAuth, async (c) =>
    c.json(await revokeContactConsent(actor(c), withdrawal.parse(await c.req.json()).consentId)),
  );
