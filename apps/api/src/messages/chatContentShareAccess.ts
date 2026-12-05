import { and, eq, or } from 'drizzle-orm';
import { chatSharePreview, type ChatContentShareItem, type ChatMessageInput, type ChatSharePayload, type GroupProfileRef } from '@anticlock/contracts';
import { requireShareablePost } from '../content/ContentPublishingService.js';
import { db } from '../db/client.js';
import { mobileUserBlocks } from '../db/schema.js';
import { ApiError } from '../lib/httpError.js';
import { getProfilePrivacy, profilesAreBlocked } from '../social/ProfileFollowService.js';

type Reader = Pick<typeof db, 'select'>;
export type ChatParticipant = { profile: GroupProfileRef; userId: string };

function contentItem(payload?: ChatSharePayload | null): ChatContentShareItem | undefined {
  if (payload?.kind !== 'knock') return undefined;
  if (payload.item.kind === 'clip' || payload.item.kind === 'flash' || payload.item.kind === 'live') return payload.item;
  return undefined;
}

export async function participantsAreBlocked(executor: Reader, left: ChatParticipant, right: ChatParticipant) {
  if (await profilesAreBlocked(left.profile, right.profile, executor)) return true;
  const blocksTarget = (blocker: ChatParticipant, target: ChatParticipant) => and(
    eq(mobileUserBlocks.blockerMobileUserId, blocker.userId),
    or(
      eq(mobileUserBlocks.blockedMobileUserId, target.userId),
      target.profile.type === 'business' ? eq(mobileUserBlocks.blockedProviderId, target.profile.id) : undefined,
    ),
  );
  const [block] = await executor.select({ id: mobileUserBlocks.id }).from(mobileUserBlocks)
    .where(or(blocksTarget(left, right), blocksTarget(right, left))).limit(1);
  return Boolean(block);
}

export async function confirmChatContentAudience(
  payload: ChatSharePayload | null | undefined,
  sender: ChatParticipant,
  audience: readonly ChatParticipant[],
  executor: Reader = db,
) {
  const item = contentItem(payload);
  if (!item) return;
  const messagingUnavailable = () => new ApiError(403, 'messaging_not_allowed', 'Messaging is unavailable for this conversation.');
  if (!(await getProfilePrivacy(sender.profile, executor)).allowMessages) throw messagingUnavailable();
  const recipients = audience.filter(({ profile }) => profile.id !== sender.profile.id || profile.type !== sender.profile.type);
  for (const recipient of recipients) {
    const privacy = await getProfilePrivacy(recipient.profile, executor);
    if (!privacy.allowMessages || privacy.ownerUserId !== recipient.userId || await participantsAreBlocked(executor, sender, recipient)) {
      throw messagingUnavailable();
    }
  }
  if (item.kind === 'live') {
    const { requireShareableLive } = await import('../live/liveService.js');
    await requireShareableLive(item.id, sender.userId, sender.profile, executor);
    // Only the sender needs Live access. The card contains an opaque ID and the
    // recipient independently resolves their access when they open it.
    return;
  }
  await requireShareablePost({ ...item, kind: item.kind }, [sender, ...recipients], executor);
}

export function confirmChatContentRetry(input: ChatMessageInput, existing: { text: string; payload: ChatSharePayload | null }) {
  const requested = contentItem(input.payload);
  const saved = contentItem(existing.payload);
  if (!requested && !saved) return;
  if (requested?.kind !== saved?.kind || requested?.id !== saved?.id) {
    throw new ApiError(409, 'chat_share_conflict', 'Start a new share to send different content.');
  }
  const caption = input.text ?? '';
  if (caption !== existing.text && (caption || existing.text !== chatSharePreview(existing.payload))) {
    throw new ApiError(409, 'chat_share_conflict', 'Start a new share to send a different message.');
  }
}
