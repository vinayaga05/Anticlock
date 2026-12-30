import { Hono } from 'hono';
import { z } from 'zod';
import { requireAuth, requireAdminSession, requirePermission, type AppEnv } from '../middleware/auth.js';
import { query, type Query } from '../discovery/coverage.js';
import { adminDoctorOptions, doctorFilters, getAdminDoctor, listAdminDoctors } from '../directory/adminDoctors.js';
import { httpError } from '../lib/httpError.js';

export function createAdminDoctorRoutes(run: Query = query) {
  const routes = new Hono<AppEnv>();
  routes.use('*', requireAuth, requireAdminSession, requirePermission('provider.read'));
  routes.use('*', async (c, next) => { c.header('Cache-Control', 'private, no-store'); await next(); });
  routes.onError((error, c) => {
    const response = httpError(error, 'admin-doctors');
    return c.json(response.body, response.status);
  });
  routes.get('/', async c => c.json(await listAdminDoctors(run, doctorFilters.parse(c.req.query()))));
  routes.get('/options', async c => c.json(await adminDoctorOptions(run)));
  routes.get('/:id', async c => c.json(await getAdminDoctor(run, z.string().uuid().parse(c.req.param('id')))));
  return routes;
}
export const adminDoctorRoutes = createAdminDoctorRoutes();
