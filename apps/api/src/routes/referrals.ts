import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { ApiError, httpError } from '../lib/httpError.js';
import { requireAdminSession, requireAuth, requirePermission, type AppEnv } from '../middleware/auth.js';
import {
  myReferralOffer, myReferralRewards, publicCampaign, publicReferral, recordOpen, recordShare,
} from '../referrals/ReferralService.js';
import {
  createReferralCampaign, findReferralClaims, listReferralCampaigns, referralClaimDetails, referralMetrics,
  updateReferralCampaign,
} from '../referrals/ReferralAdminService.js';
import { campaignInputSchema, shareChannelSchema } from '../referrals/referralPolicy.js';

const uuid = z.string().uuid();

function mobileUser(c: Context<AppEnv>) {
  const auth = c.get('auth');
  if (auth?.kind !== 'mobile') throw new ApiError(403, 'forbidden', 'Mobile session required');
  return auth.sub;
}

function referralError(error: Error, c: Context<AppEnv>) {
  const { status, body } = httpError(error, 'referrals');
  return c.json(body, status);
}

export const referralRoutes = new Hono<AppEnv>();
referralRoutes.onError(referralError);
referralRoutes.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  await next();
});
referralRoutes.get('/campaign', async c => c.json(await publicCampaign()));
referralRoutes.get('/public/:code', async c => c.json(await publicReferral(c.req.param('code'))));
referralRoutes.get('/validate/:code', async c => c.json(await publicReferral(c.req.param('code'))));
referralRoutes.post('/public/:code/open', bodyLimit({ maxSize: 512 }), async c => {
  await recordOpen(c.req.param('code'));
  return c.body(null, 204);
});
referralRoutes.get('/offer', requireAuth, async c => c.json(await myReferralOffer(mobileUser(c))));
referralRoutes.get('/rewards', requireAuth, async c => c.json(await myReferralRewards(mobileUser(c))));
referralRoutes.post('/share', requireAuth, bodyLimit({ maxSize: 512 }), async c => {
  const user = mobileUser(c);
  const { channel } = z.object({ channel: shareChannelSchema }).strict().parse(await c.req.json().catch(() => null));
  await recordShare(user, channel);
  return c.body(null, 204);
});

export const referralAdminRoutes = new Hono<AppEnv>();
referralAdminRoutes.onError(referralError);
referralAdminRoutes.use('*', requireAuth, requireAdminSession, requirePermission('orders.manage'));
referralAdminRoutes.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  await next();
});
referralAdminRoutes.get('/campaigns', async c => c.json(await listReferralCampaigns()));
referralAdminRoutes.post('/campaigns', bodyLimit({ maxSize: 64 * 1024 }), async c => {
  const input = campaignInputSchema.parse(await c.req.json().catch(() => null));
  return c.json(await createReferralCampaign(c.get('auth').sub, input), 201);
});
referralAdminRoutes.patch('/campaigns/:id', bodyLimit({ maxSize: 64 * 1024 }), async c => {
  const id = uuid.parse(c.req.param('id'));
  const patch = campaignInputSchema.partial().parse(await c.req.json().catch(() => null));
  return c.json(await updateReferralCampaign(c.get('auth').sub, id, patch));
});
referralAdminRoutes.get('/claims', async c => {
  const input = z.string().max(36).optional().parse(c.req.query('query'));
  return c.json(await findReferralClaims(input));
});
referralAdminRoutes.get('/claims/:id', async c => c.json(await referralClaimDetails(uuid.parse(c.req.param('id')))));
referralAdminRoutes.get('/metrics', async c => c.json(await referralMetrics(uuid.optional().parse(c.req.query('campaignId')))));
