import { Hono, type Context } from 'hono';
import { z } from 'zod';
import {
  CreateShopOfferSchema,
  ShopBranchInputSchema,
  ShopOfferCodeSchema,
  ShopOfferLocationSchema,
  ShopOfferStatusSchema,
} from '@anticlock/contracts';
import { ApiError, httpError } from '../lib/httpError.js';
import { optionalAuth, requireAdminSession, requireAuth, requirePermission, type AppEnv } from '../middleware/auth.js';
import { shopOfferService } from '../shop/ShopOfferService.js';
import { businessProfileService } from '../provider/BusinessProfileService.js';

const id = z.string().uuid();
const querySchema = z.object({
  area: z.string().trim().min(1).max(100).optional(),
  city: z.string().trim().min(1).max(100).optional(),
  latitude: z.coerce.number().min(-90).max(90).optional(),
  longitude: z.coerce.number().min(-180).max(180).optional(),
  providerId: id.optional(),
  search: z.string().trim().min(1).max(160).optional(),
}).refine(input => (input.latitude == null) === (input.longitude == null), 'Supply both coordinates.');
const reviewSchema = z.object({
  status: z.enum(['active', 'rejected', 'disabled']),
  note: z.string().trim().min(1).max(1000).optional(),
}).strict().refine(input => input.status === 'active' || Boolean(input.note), {
  path: ['note'],
  message: 'Enter a reason for rejecting or disabling this offer.',
});

function route<T>(handler: (c: Context<AppEnv>) => Promise<T>, admin = false) {
  return async (c: Context<AppEnv>) => {
    try {
      const auth = c.get('auth');
      if (!admin && auth) {
        if (auth.kind !== 'mobile') throw new ApiError(403, 'forbidden', 'Mobile session required.');
        await businessProfileService.assertActiveUser(auth.sub);
      }
      return c.json(await handler(c));
    } catch (error) {
      const mapped = httpError(error, 'shop-offers');
      return c.json(mapped.body, mapped.status);
    }
  };
}

async function json(c: Context<AppEnv>) {
  try { return await c.req.json(); }
  catch { throw new ApiError(400, 'validation_error', 'A valid JSON request is required.'); }
}

export const shopOfferRoutes = new Hono<AppEnv>();

shopOfferRoutes.get('/', optionalAuth, route(async c => ({
  offers: await shopOfferService.list(querySchema.parse(c.req.query()), c.get('auth')?.sub),
})));
shopOfferRoutes.post('/storefront/:providerId/view', requireAuth, route(async c => {
  const { source } = z.object({ source: z.literal('search').optional() }).strict().parse(await json(c));
  await shopOfferService.recordStorefrontView(id.parse(c.req.param('providerId')), c.get('auth').sub, source === 'search');
  return { recorded: true };
}));
shopOfferRoutes.get('/merchant/:providerId/metrics', requireAuth, route(async c => ({
  metrics: await shopOfferService.metrics(id.parse(c.req.param('providerId')), c.get('auth').sub),
})));
shopOfferRoutes.get('/merchant/:providerId', requireAuth, route(c =>
  shopOfferService.listManaged(id.parse(c.req.param('providerId')), c.get('auth').sub),
));
shopOfferRoutes.post('/merchant/:providerId/branches', requireAuth, route(async c => ({
  branch: await shopOfferService.createBranch(
    id.parse(c.req.param('providerId')), c.get('auth').sub, ShopBranchInputSchema.parse(await json(c)),
  ),
})));
shopOfferRoutes.put('/merchant/:providerId/branches/:branchId/archive', requireAuth, route(async c => {
  await shopOfferService.archiveBranch(
    id.parse(c.req.param('providerId')), c.get('auth').sub, id.parse(c.req.param('branchId')),
  );
  return { archived: true };
}));
shopOfferRoutes.post('/merchant/:providerId', requireAuth, route(async c => ({
  id: await shopOfferService.create(
    id.parse(c.req.param('providerId')), c.get('auth').sub, CreateShopOfferSchema.parse(await json(c)),
  ),
})));
shopOfferRoutes.post('/merchant/:providerId/redeem', requireAuth, route(async c => {
  const { branchId, code } = z.object({ branchId: id, code: ShopOfferCodeSchema }).strict().parse(await json(c));
  return shopOfferService.redeem(id.parse(c.req.param('providerId')), c.get('auth').sub, branchId, code);
}));
shopOfferRoutes.put('/merchant/:providerId/:offerId/disable', requireAuth, route(async c => {
  await shopOfferService.disable(id.parse(c.req.param('providerId')), c.get('auth').sub, id.parse(c.req.param('offerId')));
  return { disabled: true };
}));
shopOfferRoutes.get('/:offerId', optionalAuth, route(async c => ({
  offer: await shopOfferService.get(id.parse(c.req.param('offerId')), c.get('auth')?.sub),
})));
shopOfferRoutes.post('/:offerId/claim', requireAuth, route(async c =>
  shopOfferService.claim(id.parse(c.req.param('offerId')), c.get('auth').sub, ShopOfferLocationSchema.parse(await json(c))),
));
shopOfferRoutes.post('/:offerId/report', requireAuth, route(async c => {
  const { details } = z.object({ details: z.string().trim().min(3).max(1000) }).strict().parse(await json(c));
  await shopOfferService.report(id.parse(c.req.param('offerId')), c.get('auth').sub, details);
  return { reported: true };
}));

export const shopOfferAdminRoutes = new Hono<AppEnv>();
shopOfferAdminRoutes.use('*', requireAuth, requireAdminSession, requirePermission('catalog.read'));
shopOfferAdminRoutes.get('/', route(async c => ({
  offers: await shopOfferService.adminList(ShopOfferStatusSchema.optional().parse(c.req.query('status'))),
}), true));
shopOfferAdminRoutes.get('/:offerId/reports', route(async c => ({
  reports: await shopOfferService.adminReports(id.parse(c.req.param('offerId'))),
}), true));
shopOfferAdminRoutes.put('/:offerId', requirePermission('catalog.write'), route(async c => {
  const { status, note } = reviewSchema.parse(await json(c));
  await shopOfferService.review(id.parse(c.req.param('offerId')), c.get('auth').sub, status, note);
  return { status };
}, true));
