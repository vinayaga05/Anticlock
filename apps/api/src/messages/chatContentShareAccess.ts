import { and, eq, inArray, or } from 'drizzle-orm';
import { chatSharePreview, type ChatContentShareItem, type ChatMessageInput, type ChatSharePayload, type GroupProfileRef } from '@anticlock/contracts';
import { requireShareablePost } from '../content/ContentPublishingService.js';
import { db } from '../db/client.js';
import { mobileUserBlocks, profileBlocks } from '../db/schema.js';
import { ApiError } from '../lib/httpError.js';
import { publisherKey } from '../publishing/publisher.js';
import { getProfilePrivacy } from '../social/ProfileFollowService.js';

type Reader = Pick<typeof db, 'select'>;
export type ChatParticipant = { profile: GroupProfileRef; userId: string };

function contentItem(payload?: ChatSharePayload | null): ChatContentShareItem | undefined {
  if (payload?.kind !== 'knock') return undefined;
  if (payload.item.kind === 'clip' || payload.item.kind === 'flash' || payload.item.kind === 'live') return payload.item;
  return undefined;
}

export async function participantsAreBlocked(executor: Reader, left: ChatParticipant, right: ChatParticipant) {
  return (await visibleChatParticipants(executor, left, [right])).length === 0;
}

/** Filter a chat audience with the same profile and account blocks in both directions. */
export async function visibleChatParticipants<T extends ChatParticipant>(executor: Reader, viewer: ChatParticipant, candidates: readonly T[]): Promise<T[]> {
  if (!candidates.length) return [];
  const profiles = candidates.map(candidate => candidate.profile.id);
  const accounts = candidates.map(candidate => candidate.userId);
  const businesses = candidates.filter(candidate => candidate.profile.type === 'business').map(candidate => candidate.profile.id);
  const [profileRows, accountRows] = await Promise.all([
    executor.select().from(profileBlocks).where(or(
      and(eq(profileBlocks.blockerProfileId, viewer.profile.id), eq(profileBlocks.blockerProfileType, viewer.profile.type),
        inArray(profileBlocks.blockedProfileId, profiles)),
      and(eq(profileBlocks.blockedProfileId, viewer.profile.id), eq(profileBlocks.blockedProfileType, viewer.profile.type),
        inArray(profileBlocks.blockerProfileId, profiles)),
    )),
    executor.select().from(mobileUserBlocks).where(or(
      and(eq(mobileUserBlocks.blockerMobileUserId, viewer.userId),
        or(inArray(mobileUserBlocks.blockedMobileUserId, accounts), inArray(mobileUserBlocks.blockedProviderId, businesses))),
      and(inArray(mobileUserBlocks.blockerMobileUserId, accounts),
        or(eq(mobileUserBlocks.blockedMobileUserId, viewer.userId),
          viewer.profile.type === 'business' ? eq(mobileUserBlocks.blockedProviderId, viewer.profile.id) : undefined)),
    )),
  ]);
  const hiddenProfiles = new Set(profileRows.map(row =>
    row.blockerProfileId === viewer.profile.id && row.blockerProfileType === viewer.profile.type
      ? `${row.blockedProfileType}:${row.blockedProfileId}`
      : `${row.blockerProfileType}:${row.blockerProfileId}`,
  ));
  const hiddenAccounts = new Set<string>();
  for (const row of accountRows) {
    if (row.blockerMobileUserId === viewer.userId) {
      if (row.blockedMobileUserId) hiddenAccounts.add(row.blockedMobileUserId);
      if (row.blockedProviderId) hiddenProfiles.add(publisherKey({ type: 'business', id: row.blockedProviderId }));
    }
    if (row.blockedMobileUserId === viewer.userId || (viewer.profile.type === 'business' && row.blockedProviderId === viewer.profile.id)) {
      hiddenAccounts.add(row.blockerMobileUserId);
    }
  }
  return candidates.filter(({ profile, userId }) => !hiddenProfiles.has(publisherKey(profile)) && !hiddenAccounts.has(userId));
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
