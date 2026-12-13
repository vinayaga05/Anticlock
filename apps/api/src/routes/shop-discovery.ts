import { Hono } from 'hono';
import { z } from 'zod';
import { ShopProductConditionSchema } from '@anticlock/contracts';
import { ApiError, httpError } from '../lib/httpError.js';
import type { AuthClaims } from '../lib/auth.js';
import { requireAuth, type AppEnv } from '../middleware/auth.js';
import { businessProfileService } from '../provider/BusinessProfileService.js';
import { discoverShops, getPublicStorefront, listShopLocalities } from '../shop/ShopDiscoveryService.js';

import { listShopDirectory } from '../shop/ShopDirectoryService.js';

const viewerFields = {
  viewerProfileId: z.string().uuid().optional(),
  viewerProfileType: z.enum(['personal', 'business']).optional(),
};
const term = z.string().trim().max(120).optional();
const coordinate = (limit: number) => z.string().trim().min(1).pipe(z.coerce.number().finite().min(-limit).max(limit)).optional();
const discoveryQuery = z.object({
  ...viewerFields,
  search: term,
  city: term,
  area: term,
  latitude: coordinate(90),
  longitude: coordinate(180),
  providerId: z.string().uuid().optional(),
  categoryId: z.string().uuid().optional(),
  condition: ShopProductConditionSchema.optional(),
  maxPrice: z.coerce.number().int().nonnegative().max(2_147_483_647).optional(),
  productSort: z.enum(['low', 'high']).optional(),
  productCursor: z.string().min(1).max(512).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
}).refine(query => (query.latitude == null) === (query.longitude == null), {
  message: 'Latitude and longitude are required together.',
  path: ['latitude'],
});
const localitiesQuery = z.object({ ...viewerFields, search: term });

async function resolveViewer(auth: AuthClaims, input: z.infer<typeof localitiesQuery>) {
  if (auth.kind !== 'mobile') throw new ApiError(403, 'forbidden', 'Mobile session required.');
  const { viewerProfileId: id, viewerProfileType: type } = input;
  if (id && type) {
    return { userId: auth.sub, profile: await businessProfileService.resolveViewer(auth.sub, { id, type }) };
  }
  if (id || type) throw new ApiError(400, 'validation_error', 'Choose a complete viewer profile.');
  await businessProfileService.assertActiveUser(auth.sub);
  return { userId: auth.sub, profile: { id: auth.sub, type: 'personal' as const } };
}

export const shopDiscoveryRoutes = new Hono<AppEnv>();

shopDiscoveryRoutes.get('/public/storefront/:providerId', async c => {
  try {
    return c.json({ shop: await getPublicStorefront(z.string().uuid().parse(c.req.param('providerId'))) });
  } catch (error) {
    const { body, status } = httpError(error, 'shop-public-storefront');
    return c.json(body, status);
  }
});

shopDiscoveryRoutes.get('/discovery', requireAuth, async c => {
  try {
    const query = discoveryQuery.parse(c.req.query());
    return c.json(await discoverShops(query, await resolveViewer(c.get('auth'), query)));
  } catch (error) {
    const { body, status } = httpError(error, 'shop-discovery');
    return c.json(body, status);
  }
});

shopDiscoveryRoutes.get('/localities', requireAuth, async c => {
  try {
    const query = localitiesQuery.parse(c.req.query());
    return c.json(await listShopLocalities(query.search, await resolveViewer(c.get('auth'), query)));
  } catch (error) {
    const { body, status } = httpError(error, 'shop-localities');
    return c.json(body, status);
  }
});

shopDiscoveryRoutes.get('/directory', async c => {
  try {
    const query = discoveryQuery.parse(c.req.query());
    return c.json({ entries: await listShopDirectory(query) });
  } catch (error) {
    const { body, status } = httpError(error, 'shop-directory');
    return c.json(body, status);
  }
});
