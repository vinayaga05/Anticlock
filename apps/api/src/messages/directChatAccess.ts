import { z } from 'zod';
import { groupProfileRefSchema, type GroupProfileRef } from '@anticlock/contracts';
import { getStreamClient, isStreamConfigured } from '../lib/stream.js';
import { ApiError } from '../lib/httpError.js';
import { resolveOwnedPublisher } from '../publishing/publisher.js';
import { canProfilesMessage } from '../social/ProfileFollowService.js';
import { profileChannelId } from './StreamChatService.js';

const streamProfileMembers = z.array(z.object({
  user_id: z.string().uuid(),
  profile_id: z.string().uuid(),
  profile_type: groupProfileRefSchema.shape.type,
})).length(2);

export function directChatUnavailable() {
  return new ApiError(404, 'direct_chat_unavailable', 'This conversation is no longer available.');
}

export async function requireDirectChatAccess(userId: string, conversationId: string, ref: GroupProfileRef) {
  const owner = await resolveOwnedPublisher(userId, ref);
  if (!isStreamConfigured() || !/^[A-Za-z0-9_-]{1,128}$/.test(conversationId)) throw directChatUnavailable();
  const channels = await getStreamClient().queryChannels(
    { type: 'messaging', id: conversationId, members: { $in: [userId] } },
    [],
    { state: true, watch: false, message_limit: 0, member_limit: 3, limit: 1 },
  );
  const [channel] = channels;
  if (!channel || channel.data?.frozen) throw directChatUnavailable();
  const accounts = Object.keys(channel.state.members);
  if (accounts.length !== 2 || !accounts.includes(userId)) throw directChatUnavailable();
  const peerUserId = accounts.find(id => id !== userId)!;
  const metadata = (channel.data as { profile_members?: unknown } | undefined)?.profile_members;
  let peer: GroupProfileRef;
  if (metadata !== undefined || conversationId.startsWith('profile-')) {
    const parsed = streamProfileMembers.safeParse(metadata);
    if (!parsed.success) throw directChatUnavailable();
    const other = parsed.data.find(member => member.user_id === peerUserId);
    const own = parsed.data.find(member => member.user_id === userId && member.profile_id === ref.id && member.profile_type === ref.type);
    if (!own || !other) throw directChatUnavailable();
    peer = { id: other.profile_id, type: other.profile_type };
    if (conversationId !== profileChannelId(ref, peer)) throw directChatUnavailable();
  } else {
    if (ref.type !== 'personal' || !z.string().uuid().safeParse(peerUserId).success) throw directChatUnavailable();
    peer = { id: peerUserId, type: 'personal' };
  }
  if (!await canProfilesMessage(ref, peer)) throw directChatUnavailable();
  return { channel, viewer: { ...owner, ref, userId }, participants: [ref, peer] };
}
