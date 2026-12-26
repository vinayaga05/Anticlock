import { ApiError } from '../../lib/httpError.js';
import { getStreamClient, isStreamConfigured } from '../../lib/stream.js';
import { openDirectProfileChannel, requireDirectChatAccess } from '../../messages/directChatAccess.js';
import { profileChannelId } from '../../messages/StreamChatService.js';
import { resolveOwnedPublisher } from '../../publishing/publisher.js';
import { canProfilesMessage } from '../../social/ProfileFollowService.js';

export const privateReplyLimit = 4000;
const businessProfile = (id: string) => ({ type: 'business' as const, id });
const personalProfile = (id: string) => ({ type: 'personal' as const, id });

export async function privateChatAvailable(business: string, customerId: string) {
  return (
    isStreamConfigured() && (await canProfilesMessage(businessProfile(business), personalProfile(customerId)))
  );
}

export function streamReplyMessageId(deliveryId: string) {
  return 'social-reply-' + deliveryId;
}

async function existingChannel(channelId: string) {
  const existing = await getStreamClient().queryChannels({ type: 'messaging', id: channelId }, [], {
    state: false,
    watch: false,
    limit: 1,
  });
  return existing.length > 0;
}

async function requireRecipient(actor: string, business: string, customerId: string, channelId: string) {
  const access = await requireDirectChatAccess(actor, channelId, businessProfile(business));
  if (
    !access.audience.some(
      (member) =>
        member.userId === customerId &&
        member.profile.type === 'personal' &&
        member.profile.id === customerId,
    )
  )
    throw new ApiError(
      403,
      'private_chat_unavailable',
      'This Knock conversation is unavailable to the sending account.',
    );
  return { channelId, channel: access.channel };
}

export async function privateReplyAvailable(actor: string, business: string, customerId: string) {
  if (!(await privateChatAvailable(business, customerId))) return false;
  const channelId = profileChannelId(businessProfile(business), personalProfile(customerId));
  try {
    if (await existingChannel(channelId)) await requireRecipient(actor, business, customerId, channelId);
    return true;
  } catch {
    return false;
  }
}

export async function preparePrivateReply(actor: string, business: string, customerId: string) {
  if (!(await privateChatAvailable(business, customerId)))
    throw new ApiError(
      403,
      'private_chat_unavailable',
      'The customer’s Knock messaging permissions changed.',
    );
  const target = personalProfile(customerId);
  const sender = await resolveOwnedPublisher(actor, businessProfile(business));
  const channelId = profileChannelId(sender.ref, target);
  if (!(await existingChannel(channelId))) {
    await openDirectProfileChannel(actor, sender, target, { preserveExisting: true });
  }
  return requireRecipient(actor, business, customerId, channelId);
}

export async function findSentPrivateReply(deliveryId: string, channelId: string, actor: string) {
  try {
    const { message } = await getStreamClient().getMessage(streamReplyMessageId(deliveryId));
    if (message?.id !== streamReplyMessageId(deliveryId)) return null;
    if (message.cid !== 'messaging:' + channelId || (message.user?.id ?? message.user_id) !== actor)
      throw new ApiError(409, 'reply_receipt_mismatch', 'Check the Knock conversation before sending again.');
    return message.id;
  } catch (error) {
    if (error instanceof Error && 'status' in error && Number(error.status) === 404) return null;
    throw error;
  }
}
