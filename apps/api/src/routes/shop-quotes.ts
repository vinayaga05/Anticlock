import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { Context, Handler } from 'hono';
import { Hono } from 'hono';
import { z } from 'zod';
import { CreateShopQuoteEnquirySchema, ShopQuoteMerchantQuerySchema, ShopQuoteReplyRequestSchema, ShopQuoteSelectionSchema, createChannelResponseSchema } from '@anticlock/contracts';
import { ApiError, httpError } from '../lib/httpError.js';
import { isStreamConfigured } from '../lib/stream.js';
import { mediaService } from '../media/MediaService.js';
import { openDirectProfileChannel } from '../messages/directChatAccess.js';
import { requireAuth, requirePermission, type AppEnv } from '../middleware/auth.js';
import { resolveOwnedPublisher } from '../publishing/publisher.js';
import { shopQuoteService } from '../shop/ShopQuoteService.js';

const id = z.string().uuid();
const businessRequest = z.object({ businessId: id }).strict();
const merchantAccessSchema = z.object({ enabled: z.boolean() }).strict();
const ffmpeg = promisify(execFile);

function handle(handler: Handler<AppEnv>): Handler<AppEnv> {
  return async (c, next) => {
    try {
      return await handler(c, next);
    } catch (error) {
      const { status, body } = httpError(error, 'shop-quotes');
      return c.json(body, status);
    }
  };
}

async function json(c: Context<AppEnv>) {
  try {
    return await c.req.json();
  } catch {
    throw new ApiError(400, 'validation_error', 'A valid JSON request is required.');
  }
}

function param(c: Context<AppEnv>, name: string) {
  return id.parse(c.req.param(name));
}

async function servePhoto(c: Context<AppEnv>, businessId?: string) {
  const asset = await shopQuoteService.photo(c.get('auth').sub, id.parse(c.req.param('id')), businessId);
  const directory = await mkdtemp(join(tmpdir(), 'knock-quote-photo-'));
  try {
    const input = join(directory, 'photo');
    await writeFile(input, await mediaService.getFileBuffer('private-documents', asset.key), { mode: 0o600 });
    // Share a bounded preview with EXIF and other source metadata removed.
    const { stdout } = await ffmpeg('ffmpeg', [
      '-nostdin', '-v', 'error', '-protocol_whitelist', 'file,pipe', '-threads', '1',
      '-max_pixels', '40000000', '-i', input, '-frames:v', '1',
      '-vf', 'scale=1500:1500:force_original_aspect_ratio=decrease',
      '-map_metadata', '-1', '-an', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1',
    ], { timeout: 10_000, maxBuffer: 2 * 1024 * 1024, encoding: 'buffer' });
    return new Response(new Uint8Array(stdout), { headers: {
      'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    } });
  } catch {
    throw new ApiError(404, 'quote_photo_unavailable', 'This photo is unavailable.');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export const shopQuoteRoutes = new Hono<AppEnv>();
shopQuoteRoutes.use('*', requireAuth, async (c, next) => {
  if (c.get('auth').kind !== 'mobile') return c.json({ error: { code: 'forbidden', message: 'Mobile session required.' } }, 403);
  await next();
});

shopQuoteRoutes.get('/merchants', handle(async c => c.json({
  merchants: await shopQuoteService.merchants(c.get('auth').sub, ShopQuoteMerchantQuerySchema.parse(c.req.query())),
})));
shopQuoteRoutes.get('/', handle(async c => c.json({ enquiries: await shopQuoteService.list(c.get('auth').sub) })));
shopQuoteRoutes.post('/', handle(async c => c.json({
  enquiry: await shopQuoteService.create(c.get('auth').sub, CreateShopQuoteEnquirySchema.parse(await json(c))),
}, 201)));

shopQuoteRoutes.get('/merchant/:businessId', handle(async c => c.json({
  enquiries: await shopQuoteService.merchantList(c.get('auth').sub, param(c, 'businessId')),
})));
shopQuoteRoutes.get('/merchant/:businessId/:id', handle(async c => {
  const [enquiry] = await shopQuoteService.merchantList(c.get('auth').sub, param(c, 'businessId'), param(c, 'id'));
  if (!enquiry) throw new ApiError(404, 'quote_enquiry_unavailable', 'This enquiry is unavailable.');
  return c.json({ enquiry });
}));
shopQuoteRoutes.put('/merchant/:businessId/:id/reply', handle(async c => c.json({
  enquiry: await shopQuoteService.reply(
    c.get('auth').sub, param(c, 'businessId'), param(c, 'id'), ShopQuoteReplyRequestSchema.parse(await json(c)),
  ),
})));
shopQuoteRoutes.get('/merchant/:businessId/:id/photo', handle(c => servePhoto(c, param(c, 'businessId'))));

shopQuoteRoutes.get('/:id', handle(async c => {
  const [enquiry] = await shopQuoteService.list(c.get('auth').sub, param(c, 'id'));
  return c.json({ enquiry });
}));
shopQuoteRoutes.get('/:id/photo', handle(c => servePhoto(c)));
shopQuoteRoutes.put('/:id/selection', handle(async c => c.json({
  enquiry: await shopQuoteService.select(c.get('auth').sub, param(c, 'id'), ShopQuoteSelectionSchema.parse(await json(c))),
})));
shopQuoteRoutes.post('/:id/chat', handle(async c => {
  const buyerId = c.get('auth').sub;
  const { businessId } = businessRequest.parse(await json(c));
  await shopQuoteService.selectedBuyer(buyerId, param(c, 'id'), businessId);
  if (!isStreamConfigured()) throw new ApiError(503, 'chat_unavailable', 'Knock chat is temporarily unavailable.');
  const buyer = await resolveOwnedPublisher(buyerId, { id: buyerId, type: 'personal' });
  return c.json(createChannelResponseSchema.parse(await openDirectProfileChannel(buyerId, buyer, { id: businessId, type: 'business' })));
}));

export const shopQuoteAdminRoutes = new Hono<AppEnv>();
shopQuoteAdminRoutes.use('*', requireAuth, requirePermission('catalog.read'), async (c, next) => {
  if (c.get('auth').kind !== 'admin') return c.json({ error: { code: 'forbidden', message: 'Admin session required.' } }, 403);
  await next();
});
shopQuoteAdminRoutes.get('/', handle(async c => c.json({ enquiries: await shopQuoteService.adminList() })));
shopQuoteAdminRoutes.put('/merchants/:businessId', requirePermission('moderation.act'), handle(async c => {
  const { enabled } = merchantAccessSchema.parse(await json(c));
  return c.json(await shopQuoteService.setMerchantEnabled(c.get('auth').sub, param(c, 'businessId'), enabled));
}));
