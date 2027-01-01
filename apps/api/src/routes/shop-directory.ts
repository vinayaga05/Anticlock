import { Hono } from 'hono';
import { z } from 'zod';
import { googlePhotosEnabled } from '../discovery/googlePlaces.js';
import { shopGoogleDetails } from '../shop/ShopGoogleDetails.js';
import {
  requireAuth,
  requireAdminSession,
  requirePermission,
  type AppEnv,
} from '../middleware/auth.js';
import { httpError } from '../lib/httpError.js';
import {
  directoryFilters,
  listShopDirectory,
  shopDirectoryOptions,
} from '../shop/ShopDirectoryService.js';

function directoryRoutes(admin: boolean) {
  const routes = new Hono<AppEnv>();
  if (admin)
    routes.use(
      '*',
      requireAuth,
      requireAdminSession,
      requirePermission('catalog.read')
    );
  routes.use('*', async (c, next) => {
    c.header('Cache-Control', admin ? 'private, no-store' : 'no-store');
    await next();
  });
  routes.onError((error, c) => {
    const { body, status } = httpError(error, 'shop-directory');
    return c.json(body, status);
  });
  routes.get('/', async (c) => {
    const page = await listShopDirectory(directoryFilters.parse(c.req.query()));
    page.googleAvailable = googlePhotosEnabled();
    return c.json(page);
  });
  routes.get('/:id/google', async (c) => {
    c.header('Cache-Control', 'private, no-store');
    const id = z.string().uuid().parse(c.req.param('id')).toLowerCase();
    const failedPhoto = z.string().regex(/^[a-f0-9]{24}$/).optional().parse(c.req.query('failedPhoto'));
    return c.json(await shopGoogleDetails(id, undefined, failedPhoto));
  });
  routes.get('/options', async (c) => c.json(await shopDirectoryOptions()));
  return routes;
}

export const publicShopDirectoryRoutes = directoryRoutes(false);
export const adminShopDirectoryRoutes = directoryRoutes(true);
