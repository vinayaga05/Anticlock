import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { ApiError, httpError } from '../lib/httpError.js';
import { requireAdminSession, requireAuth, requirePermission, type AppEnv } from '../middleware/auth.js';
import {
  adminBusinessEarnings, confirmBusinessRevision, getBusinessReview, influencerBusinessEarnings,
  selectBusinessOwner, listBusinessReview, listInfluencerBusinesses, listOwnerInvitations,
  recordBusinessEarningEvent, respondToOwnerInvitation, revokeOwnerInvitation,
} from '../provider/BusinessReferralService.js';
import { providerApplicationService } from '../provider/ProviderApplicationService.js';

const noCache = async (c: Context<AppEnv>, next: () => Promise<void>) => {
  c.header('Cache-Control', 'private, no-store');
  await next();
};

const id = z.string().uuid();
const version = z.number().int().positive().safe();
const offset = z.coerce.number().int().min(0).max(10_000).default(0);
const reason = z.string().trim().min(1).max(2000);
const transferReference = z.string().trim().min(3).max(120);

function user(c: Context<AppEnv>) {
  const auth = c.get('auth');
  if (auth.kind !== 'mobile') throw new ApiError(403, 'forbidden', 'Mobile session required.');
  return auth.sub;
}

function finance(c: Context<AppEnv>) {
  const auth = c.get('auth');
  if (!auth.roles.some(role => role === 'finance' || role === 'super_admin')) {
    throw new ApiError(403, 'forbidden', 'Finance access required.');
  }
  return auth;
}

function handleError(error: Error, c: Context<AppEnv>) {
  const mapped = httpError(error, 'business-referrals');
  return c.json(mapped.body, mapped.status);
}

function mobileRoutes() {
  return new Hono<AppEnv>().use('*', requireAuth, noCache, bodyLimit({ maxSize: 4096 })).onError(handleError);
}

export const influencerBusinessRoutes = mobileRoutes();
influencerBusinessRoutes.get('/businesses', async c => c.json({ businesses: await listInfluencerBusinesses(user(c)) }));
influencerBusinessRoutes.get('/business-earnings', async c => c.json(await influencerBusinessEarnings(user(c))));
influencerBusinessRoutes.post('/businesses/:id/select-owner', async c => {
  const { ownerId } = z.object({ ownerId: id }).strict().parse(await c.req.json().catch(() => null));
  return c.json({ business: await selectBusinessOwner(user(c), id.parse(c.req.param('id')), ownerId) });
});
influencerBusinessRoutes.post('/businesses/:id/revoke', async c =>
  c.json({ business: await revokeOwnerInvitation(user(c), id.parse(c.req.param('id'))) }));
influencerBusinessRoutes.post('/businesses/:id/confirm', async c => {
  const body = z.object({ version }).strict().parse(await c.req.json().catch(() => null));
  return c.json({ business: await confirmBusinessRevision(user(c), id.parse(c.req.param('id')), body.version) });
});

export const businessOwnerInvitationRoutes = mobileRoutes();
businessOwnerInvitationRoutes.get('/', async c => c.json({ invitations: await listOwnerInvitations(user(c)) }));
businessOwnerInvitationRoutes.post('/:id/respond', async c => {
  const body = z.object({ action: z.enum(['accept', 'decline']), version }).strict()
    .parse(await c.req.json().catch(() => null));
  return c.json({ business: await respondToOwnerInvitation(user(c), id.parse(c.req.param('id')), body.action, body.version) });
});

function adminRoutes() {
  return new Hono<AppEnv>().use('*', requireAuth, requireAdminSession, noCache, bodyLimit({ maxSize: 4096 })).onError(handleError);
}

export const businessReviewAdminRoutes = adminRoutes();
businessReviewAdminRoutes.get('/', requirePermission('provider.read'), async c => {
  const status = z.enum(['all', 'pending_review', 'changes_requested', 'approved', 'rejected', 'unpublished'])
    .default('pending_review').parse(c.req.query('status'));
  return c.json(await listBusinessReview(status, offset.parse(c.req.query('offset'))));
});
businessReviewAdminRoutes.get('/:id', requirePermission('provider.read'), async c =>
  c.json({ data: await getBusinessReview(id.parse(c.req.param('id'))) }));
businessReviewAdminRoutes.post('/:id/review', requirePermission('provider.verify'), async c => {
  const applicationId = id.parse(c.req.param('id'));
  const input = z.object({
    action: z.enum(['approve', 'request_changes', 'reject', 'unpublish']),
    reason: reason.optional(), version, allowDuplicate: z.boolean().optional(),
  }).strict().parse(await c.req.json().catch(() => null));
  await providerApplicationService.reviewApplication(c.get('auth'), applicationId, {
    action: input.action, notes: input.reason, version: input.version, allowDuplicate: input.allowDuplicate,
  });
  return c.json({ data: await getBusinessReview(applicationId) });
});

export const businessEarningAdminRoutes = adminRoutes();
businessEarningAdminRoutes.use('*', requirePermission('orders.manage'));
businessEarningAdminRoutes.get('/', async c => c.json(await adminBusinessEarnings(offset.parse(c.req.query('offset')))));
businessEarningAdminRoutes.post('/:id/payout', async c => {
  const actor = finance(c);
  const input = z.object({ transferReference, reason: reason.optional(), amountPaise: z.number().int().positive() })
    .strict().parse(await c.req.json().catch(() => null));
  await recordBusinessEarningEvent(actor, id.parse(c.req.param('id')), {
    kind: 'payout', amountPaise: input.amountPaise, reference: input.transferReference, reason: input.reason,
  });
  return c.json({ ok: true });
});
businessEarningAdminRoutes.post('/:id/reverse', async c => {
  const actor = finance(c);
  const input = z.object({ reason }).strict().parse(await c.req.json().catch(() => null));
  await recordBusinessEarningEvent(actor, id.parse(c.req.param('id')), { kind: 'reversal', ...input });
  return c.json({ ok: true });
});
