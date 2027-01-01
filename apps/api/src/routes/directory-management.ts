import type { Permission } from '@anticlock/contracts';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { query } from '../discovery/coverage.js';
import { adminDirectoryGoogleInput, manageDirectoryGoogle } from '../directory/adminDirectoryGoogle.js';
import {
  createDirectoryListing,
  directoryListingCreateSchema,
  directoryListingFilters,
  directoryListingPatchSchema,
  directoryManagementOptions,
  listDirectoryListings,
  readDirectoryListing,
  updateDirectoryListing,
} from '../directory/adminDirectoryListings.js';
import {
  directoryImportBodyLimit,
  directoryImportRequest,
  importDirectoryListings,
} from '../directory/adminDirectoryImport.js';
import { adminDirectoryOsmInput, directoryOsmOptions, previewDirectoryOsm } from '../directory/adminDirectoryOsm.js';
import { ApiError, httpError } from '../lib/httpError.js';
import { requireAdminSession, requireAuth, type AppEnv } from '../middleware/auth.js';

const kindSchema = z.enum(['shop', 'service']);
const idSchema = z.string().uuid().transform(id => id.toLowerCase());
const directoryPermissions = {
  shop: ['catalog.read', 'catalog.write'],
  service: ['provider.read', 'provider.verify'],
} as const satisfies Record<z.infer<typeof kindSchema>, readonly Permission[]>;

function authorize(c: Context<AppEnv>, kind: z.infer<typeof kindSchema>, write = false) {
  const actor = c.get('auth');
  const [readPermission, writePermission] = directoryPermissions[kind];
  if (!actor.permissions.includes(readPermission) || (write && !actor.permissions.includes(writePermission))) {
    throw new ApiError(403, 'forbidden', 'Insufficient directory permissions.');
  }
  return { userId: actor.sub, email: actor.email };
}

const jsonLimit = (maxSize: number) => bodyLimit({
  maxSize,
  onError: c => c.json({ error: { code: 'request_too_large', message: 'Directory request is too large.' } }, 413),
});

export const directoryManagementRoutes = new Hono<AppEnv>();
directoryManagementRoutes.use('*', async (c, next) => {
  c.header('Cache-Control', 'private, no-store');
  await next();
}, requireAuth, requireAdminSession);
directoryManagementRoutes.onError((error, c) => {
  const failure = httpError(error, 'directory-management');
  return c.json(failure.body, failure.status);
});

directoryManagementRoutes.post('/google', jsonLimit(16384), async c => {
  const input = adminDirectoryGoogleInput.parse(await c.req.json().catch(() => null));
  const actor = authorize(c, input.kind, true);
  return c.json(await manageDirectoryGoogle(query, input, actor.userId));
});

directoryManagementRoutes.post('/osm', jsonLimit(4096), async c => {
  const input = adminDirectoryOsmInput.parse(await c.req.json().catch(() => null));
  authorize(c, input.kind, true);
  return c.json(await previewDirectoryOsm(query, input));
});

directoryManagementRoutes.get('/:kind/osm-options', c => {
  const kind = kindSchema.parse(c.req.param('kind'));
  authorize(c, kind, true);
  return c.json(directoryOsmOptions());
});

directoryManagementRoutes.get('/:kind/options', async c => {
  const kind = kindSchema.parse(c.req.param('kind'));
  authorize(c, kind);
  return c.json(await directoryManagementOptions(kind));
});

directoryManagementRoutes.post('/:kind/import', jsonLimit(directoryImportBodyLimit), async c => {
  const kind = kindSchema.parse(c.req.param('kind'));
  const actor = authorize(c, kind, true);
  const request = directoryImportRequest.parse(await c.req.json().catch(() => null));
  return c.json(await importDirectoryListings(kind, actor, request));
});

directoryManagementRoutes.get('/:kind', async c => {
  const kind = kindSchema.parse(c.req.param('kind'));
  authorize(c, kind);
  return c.json(await listDirectoryListings(kind, directoryListingFilters.parse(c.req.query())));
});

directoryManagementRoutes.post('/:kind', jsonLimit(65536), async c => {
  const kind = kindSchema.parse(c.req.param('kind'));
  const actor = authorize(c, kind, true);
  const input = directoryListingCreateSchema.parse(await c.req.json().catch(() => null));
  return c.json(await createDirectoryListing(kind, actor, input), 201);
});

directoryManagementRoutes.get('/:kind/:id', async c => {
  const kind = kindSchema.parse(c.req.param('kind'));
  authorize(c, kind);
  return c.json(await readDirectoryListing(kind, idSchema.parse(c.req.param('id'))));
});

directoryManagementRoutes.patch('/:kind/:id', jsonLimit(65536), async c => {
  const kind = kindSchema.parse(c.req.param('kind'));
  const actor = authorize(c, kind, true);
  const id = idSchema.parse(c.req.param('id'));
  const input = directoryListingPatchSchema.parse(await c.req.json().catch(() => null));
  return c.json(await updateDirectoryListing(kind, id, actor, input));
});
