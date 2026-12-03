import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import {
  chatContentShareRequestSchema, chatMessageInputSchema, chatUploadSessionSchema, groupProfileRefSchema, hasChatMessageContent,
  hasValidChatAttachments, MAX_CHAT_ATTACHMENT_BYTES, type GroupProfileRef,
} from '@anticlock/contracts';
import { ApiError, httpError } from '../lib/httpError.js';
import { requireAuth, type AppEnv } from '../middleware/auth.js';
import { chatAttachmentResponse, completeChatUpload, createChatUpload } from '../messages/chatAttachments.js';
import { listDirectChatSharedItems, loadDirectChatAttachment, loadDirectChatShare, sendDirectChatShare } from '../messages/directChatShares.js';
import { resolveOwnedPublisher } from '../publishing/publisher.js';
import { sendChatContentShares } from '../messages/chatContentShares.js';

const uuid = z.string().uuid();
const streamId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const directInput = chatMessageInputSchema.extend({
  viewerProfile: groupProfileRefSchema,
  replyToId: streamId.optional(),
}).refine(hasChatMessageContent, 'Enter a message or choose an attachment.')
  .refine(hasValidChatAttachments, 'Choose each attachment once.');

export const chatSharingRoutes = new Hono<AppEnv>();
chatSharingRoutes.use('*', requireAuth, async (c, next) => {
  if (c.get('auth').kind !== 'mobile') throw new ApiError(403, 'forbidden', 'Mobile session required');
  c.header('Cache-Control', 'private, no-store');
  await next();
});
chatSharingRoutes.onError((error, c) => {
  const { status, body } = httpError(error, 'chat-sharing');
  return c.json(body, status);
});

function profileQuery(c: Context<AppEnv>) {
  return groupProfileRefSchema.parse({ id: c.req.query('profileId'), type: c.req.query('profileType') });
}

async function json(c: Context<AppEnv>) {
  try { return await c.req.json(); }
  catch { throw new ApiError(400, 'invalid_request', 'Send a valid JSON request.'); }
}

async function confirmOwner(c: Context<AppEnv>, ref: GroupProfileRef) {
  const userId = c.get('auth').sub;
  await resolveOwnedPublisher(userId, ref);
  return { ref, userId };
}

chatSharingRoutes.post('/uploads', async c => {
  const input = chatUploadSessionSchema.parse(await json(c));
  return c.json(await createChatUpload(await confirmOwner(c, input.viewerProfile), input));
});

chatSharingRoutes.put('/uploads/:id/content', bodyLimit({
  maxSize: MAX_CHAT_ATTACHMENT_BYTES + 128 * 1024,
  onError: c => c.json({ error: { code: 'chat_attachment_size', message: 'Choose a file up to 40 MB.' } }, 413),
}), async c => {
  const owner = await confirmOwner(c, profileQuery(c));
  let form;
  try { form = await c.req.formData(); }
  catch { throw new ApiError(400, 'invalid_request', 'Choose a file to upload.'); }
  const file = form.get('file');
  if (!(file instanceof File)) throw new ApiError(400, 'chat_attachment_unavailable', 'Choose a file to upload.');
  return c.json({ attachment: await completeChatUpload(owner, uuid.parse(c.req.param('id')), file) });
});

chatSharingRoutes.post('/direct/:id', async c => {
  const input = directInput.parse(await json(c));
  return c.json(await sendDirectChatShare(c.get('auth').sub, streamId.parse(c.req.param('id')), input.viewerProfile, input));
});

chatSharingRoutes.post('/content', bodyLimit({ maxSize: 64 * 1024 }), async c => {
  const input = chatContentShareRequestSchema.parse(await json(c));
  return c.json(await sendChatContentShares(c.get('auth').sub, input));
});

chatSharingRoutes.get('/direct/:id/shared', async c => c.json(await listDirectChatSharedItems(
  c.get('auth').sub, streamId.parse(c.req.param('id')), profileQuery(c), streamId.optional().parse(c.req.query('before')),
)));

chatSharingRoutes.get('/direct/:id/:shareId', async c => c.json(await loadDirectChatShare(
  c.get('auth').sub, streamId.parse(c.req.param('id')), profileQuery(c), uuid.parse(c.req.param('shareId')),
)));

chatSharingRoutes.on(['GET', 'HEAD'], '/direct/:id/:shareId/media/:attachmentId', async c => {
  const file = await loadDirectChatAttachment(
    c.get('auth').sub, streamId.parse(c.req.param('id')), profileQuery(c),
    uuid.parse(c.req.param('shareId')), uuid.parse(c.req.param('attachmentId')),
  );
  return chatAttachmentResponse(file, c.req.raw, c.req.query('thumbnail') === '1');
});
