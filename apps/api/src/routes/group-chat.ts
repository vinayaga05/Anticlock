import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import {
  createGroupSchema, groupManagementSchema, groupMessageQuerySchema, groupProfileRefSchema,
  groupMessageReactionQuerySchema, groupMessageReactionSchema,
  readGroupSchema, respondGroupInvitationSchema, sendGroupMessageSchema,
  type GroupProfileRef,
} from '@anticlock/contracts';
import { ApiError, httpError } from '../lib/httpError.js';
import { chatAttachmentResponse } from '../messages/chatAttachments.js';
import { requireAuth, type AppEnv } from '../middleware/auth.js';
import {
  createGroup, getGroup, getGroupInbox, getGroupMessages, getGroupSharedItems, getGroupUnread, loadGroupAttachment, manageGroup,
  getGroupMessageReactions, getGroupMessageReaders, markGroupRead, postGroupMessage, respondToGroupInvite, setGroupMessageReaction,
} from '../messages/GroupChatService.js';
import { MAX_GROUP_UPLOAD_BYTES, stageGroupUpload } from '../messages/groupChatMedia.js';
import { resolveOwnedPublisher } from '../publishing/publisher.js';

const uuid = z.string().uuid();
const jsonLimit = bodyLimit({ maxSize: 64 * 1024 });
const groupChatRoutes = new Hono<AppEnv>();
groupChatRoutes.use('*', requireAuth, async (c, next) => {
  if (c.get('auth').kind !== 'mobile') throw new ApiError(403, 'forbidden', 'Mobile session required');
  c.header('Cache-Control', 'private, no-store');
  await next();
});
groupChatRoutes.onError((error, c) => {
  // Drizzle query errors can include bound message text and attachment bytes.
  const safeError = 'query' in error
    ? Object.assign(new Error('Group chat storage failed'), { cause: { code: (error.cause as { code?: string } | undefined)?.code } })
    : error;
  const { status, body } = httpError(safeError, 'group-chat');
  return c.json(body, status);
});

async function json(c: Context<AppEnv>) {
  try { return await c.req.json(); }
  catch { throw new ApiError(400, 'invalid_request', 'Send a valid JSON request.'); }
}

function viewer(c: Context<AppEnv>, ref?: GroupProfileRef) {
  const userId = c.get('auth').sub;
  const profile = ref ?? groupProfileRefSchema.parse({ id: c.req.query('profileId'), type: c.req.query('profileType') });
  return resolveOwnedPublisher(userId, profile).then(result => ({ ...result, userId }));
}

groupChatRoutes.get('/', async c => c.json(await getGroupInbox(await viewer(c))));
groupChatRoutes.get('/unread', async c => c.json(await getGroupUnread((await viewer(c)).ref)));

groupChatRoutes.post('/', jsonLimit, async c => {
  const input = createGroupSchema.parse(await json(c));
  return c.json(await createGroup(await viewer(c, input.viewerProfile), input));
});

groupChatRoutes.post('/requests/:id', jsonLimit, async c => {
  const input = respondGroupInvitationSchema.parse(await json(c));
  return c.json(await respondToGroupInvite(uuid.parse(c.req.param('id')), await viewer(c, input.viewerProfile), input.action));
});

groupChatRoutes.post('/uploads', bodyLimit({
  maxSize: MAX_GROUP_UPLOAD_BYTES + 64 * 1024,
  onError: c => c.json({ error: { code: 'group_attachment_size', message: 'Choose a file that is 12 MB or smaller.' } }, 413),
}), async c => {
  let form;
  try { form = await c.req.formData(); }
  catch { throw new ApiError(400, 'invalid_request', 'Choose a file to upload.'); }
  const file = form.get('file');
  if (!(file instanceof File)) throw new ApiError(400, 'group_attachment_unavailable', 'Choose a file to upload.');
  const ref = groupProfileRefSchema.parse({ id: form.get('profileId'), type: form.get('profileType') });
  return c.json({ attachment: await stageGroupUpload(await viewer(c, ref), file) }, 201);
});

groupChatRoutes.get('/:id', async c => c.json({ group: await getGroup(uuid.parse(c.req.param('id')), (await viewer(c)).ref) }));

groupChatRoutes.get('/:id/messages', async c => {
  const query = groupMessageQuerySchema.parse(c.req.query());
  return c.json(await getGroupMessages(uuid.parse(c.req.param('id')), (await viewer(c)).ref, query));
});

groupChatRoutes.get('/:id/messages/:messageId/readers', async c =>
  c.json(await getGroupMessageReaders(uuid.parse(c.req.param('id')), uuid.parse(c.req.param('messageId')), (await viewer(c)).ref)));
groupChatRoutes.get('/:id/reactions', async c => {
  const ids = groupMessageReactionQuerySchema.parse(c.req.queries('messageId') ?? []);
  return c.json(await getGroupMessageReactions(uuid.parse(c.req.param('id')), (await viewer(c)).ref, ids));
});

groupChatRoutes.put('/:id/messages/:messageId/reaction', jsonLimit, async c => {
  const input = groupMessageReactionSchema.parse(await json(c));
  const { ref } = await viewer(c, input.viewerProfile);
  return c.json(await setGroupMessageReaction(uuid.parse(c.req.param('id')), uuid.parse(c.req.param('messageId')), ref, input.reaction));
});

groupChatRoutes.get('/:id/shared', async c => {
  const { before } = groupMessageQuerySchema.parse({ before: c.req.query('before') });
  return c.json(await getGroupSharedItems(uuid.parse(c.req.param('id')), (await viewer(c)).ref, before));
});

groupChatRoutes.post('/:id/messages', jsonLimit, async c => {
  const input = sendGroupMessageSchema.parse(await json(c));
  return c.json(await postGroupMessage(uuid.parse(c.req.param('id')), await viewer(c, input.viewerProfile), input));
});

groupChatRoutes.post('/:id/read', jsonLimit, async c => {
  const input = readGroupSchema.parse(await json(c));
  return c.json(await markGroupRead(uuid.parse(c.req.param('id')), await viewer(c, input.viewerProfile), input.sequence));
});

groupChatRoutes.post('/:id/manage', jsonLimit, async c => {
  const input = groupManagementSchema.parse(await json(c));
  return c.json(await manageGroup(uuid.parse(c.req.param('id')), await viewer(c, input.viewerProfile), input));
});

groupChatRoutes.on(['GET', 'HEAD'], '/:id/media/:attachmentId', async c => {
  const file = await loadGroupAttachment(uuid.parse(c.req.param('id')), uuid.parse(c.req.param('attachmentId')), (await viewer(c)).ref);
  return chatAttachmentResponse(file, c.req.raw, c.req.query('thumbnail') === '1');
});

export { groupChatRoutes };
