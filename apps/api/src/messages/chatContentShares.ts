import { createHash } from 'node:crypto';
import type { ChatContentShareRecipient, ChatContentShareRequest, ChatContentShareResponse, SendGroupMessageRequest } from '@anticlock/contracts';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { mobileUsers } from '../db/schema.js';
import { ApiError } from '../lib/httpError.js';
import { isStreamConfigured } from '../lib/stream.js';
import { resolveOwnedPublisher } from '../publishing/publisher.js';
import { getProfilePrivacy } from '../social/ProfileFollowService.js';
import { confirmChatContentAudience } from './chatContentShareAccess.js';
import { openDirectProfileChannel } from './directChatAccess.js';
import { sendDirectChatShare } from './directChatShares.js';
import { postGroupMessage, type GroupViewer } from './GroupChatService.js';
import { profileChannelId } from './StreamChatService.js';

function shareMessageId({ viewerProfile, requestId }: ChatContentShareRequest) {
  const hex = createHash('sha256')
    .update(`knock-content-share:${viewerProfile.type}:${viewerProfile.id}:${requestId}`)
    .digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

async function deliverShare(viewer: GroupViewer, message: SendGroupMessageRequest, recipient: ChatContentShareRecipient) {
  if (recipient.kind === 'group') {
    const { message: delivered } = await postGroupMessage(recipient.conversationId, viewer, message);
    return delivered.id;
  }
  if (!isStreamConfigured()) throw new Error('Direct messaging service unavailable');
  const { userId, ref } = viewer;
  const conversationId = recipient.kind === 'direct' ? recipient.conversationId : profileChannelId(ref, recipient.profile);
  try {
    return (await sendDirectChatShare(userId, conversationId, ref, message)).messageId;
  } catch (error) {
    if (recipient.kind !== 'profile' || (error as { code?: string } | null)?.code !== 'direct_chat_unavailable') throw error;
    // Avoid creating a new chat when the recipient could not open the content.
    const target = await getProfilePrivacy(recipient.profile);
    const sender = { userId, profile: ref };
    await confirmChatContentAudience(message.payload, sender, [sender, { userId: target.ownerUserId, profile: recipient.profile }]);
    const channel = await openDirectProfileChannel(userId, viewer, recipient.profile);
    return (await sendDirectChatShare(userId, channel.channelId, ref, message)).messageId;
  }
}

async function shareResult(viewer: GroupViewer, message: SendGroupMessageRequest, recipient: ChatContentShareRecipient): Promise<ChatContentShareResponse['results'][number]> {
  try {
    return { recipient, status: 'sent', messageId: await deliverShare(viewer, message, recipient) };
  } catch (error) {
    const failure = error as { status?: number; code?: string } | null;
    const known = error instanceof ApiError || failure?.code === 'chat_content_unavailable' || failure?.code === 'not_found';
    const serverFailed = (failure?.status ?? 0) >= 500;
    return {
      recipient,
      status: 'failed',
      message: known && !serverFailed && error instanceof Error ? error.message : 'Could not send this share. Try again.',
      retryable: !known || serverFailed || failure?.status === 408 || failure?.status === 429,
    };
  }
}

export async function sendChatContentShares(userId: string, input: ChatContentShareRequest): Promise<ChatContentShareResponse> {
  const [active] = await db.select({ id: mobileUsers.id }).from(mobileUsers)
    .where(and(eq(mobileUsers.id, userId), eq(mobileUsers.isActive, true))).limit(1);
  if (!active) throw new ApiError(403, 'mobile_account_required', 'Sign in to send content.');
  const viewer = { ...await resolveOwnedPublisher(userId, input.viewerProfile), userId };
  const message: SendGroupMessageRequest = {
    viewerProfile: viewer.ref,
    clientMessageId: shareMessageId(input),
    text: input.caption || undefined,
    payload: { kind: 'knock', item: input.item },
  };
  const results: ChatContentShareResponse['results'] = [];
  const concurrency = 3;
  for (let start = 0; start < input.recipients.length; start += concurrency) {
    const batch = input.recipients.slice(start, start + concurrency);
    results.push(...await Promise.all(batch.map(recipient => shareResult(viewer, message, recipient))));
  }
  return { results };
}
