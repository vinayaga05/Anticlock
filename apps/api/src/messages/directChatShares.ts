import { randomUUID } from 'node:crypto';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { chatSharePreview, type ChatMessageInput, type DirectChatShare, type GroupProfileRef } from '@anticlock/contracts';
import type { MessageResponseBase } from 'stream-chat';
import { db } from '../db/client.js';
import { recordClipShare } from '../content/recordClipShare.js';
import { directChatShares, groupAttachments } from '../db/groupChatSchema.js';
import { getStreamClient } from '../lib/stream.js';
import { directChatUnavailable, requireDirectChatAccess } from './directChatAccess.js';
import { bindChatAttachments, chatAttachmentFields } from './chatAttachments.js';
import { bindChatLocation } from './ChatLocationService.js';
import { confirmChatContentAudience, confirmChatContentRetry } from './chatContentShareAccess.js';

type Share = typeof directChatShares.$inferSelect;
type DirectAccess = Awaited<ReturnType<typeof requireDirectChatAccess>>;
type KnockShareMarker = { knock_share_id?: string; restricted_visibility?: string[] };
const shareOf = (message: MessageResponseBase) => (message as MessageResponseBase & KnockShareMarker).knock_share_id;

function messageBelongsToChannel(message: MessageResponseBase, id: string) {
  return message.cid === `messaging:${id}` || message.channel?.cid === `messaging:${id}`;
}

function publishedShareMatches(message: MessageResponseBase, share: Share) {
  return messageBelongsToChannel(message, share.channelId) && message.user?.id === share.ownerUserId
    && shareOf(message) === share.id && !message.deleted_at && message.type === 'regular' && !message.shadowed
    && !(message as MessageResponseBase & KnockShareMarker).restricted_visibility?.length;
}

async function streamMessage(id: string) {
  try { return (await getStreamClient().getMessage(id)).message; }
  catch (error) {
    if ((error as { status?: number }).status === 404 || (error as { response?: { status?: number } }).response?.status === 404) return null;
    throw error;
  }
}

export async function isPublishedDirectChatShare(conversationId: string, shareId: string) {
  const [share] = await db.select().from(directChatShares).where(and(
    eq(directChatShares.id, shareId), eq(directChatShares.channelId, conversationId),
  ));
  if (!share) return false;
  const message = await streamMessage(share.id);
  return message ? publishedShareMatches(message, share) : false;
}

async function requireShare(access: DirectAccess, shareId: string) {
  const [share] = await db.select().from(directChatShares).where(and(
    eq(directChatShares.id, shareId), eq(directChatShares.channelId, access.channel.id!),
  ));
  if (!share) throw directChatUnavailable();
  const message = await streamMessage(share.id);
  if (!message || !publishedShareMatches(message, share)) throw directChatUnavailable();
  return share;
}

export async function loadDirectChatShareForAudience(userId: string, conversationId: string, ref: GroupProfileRef, shareId: string) {
  const access = await requireDirectChatAccess(userId, conversationId, ref);
  return { share: await requireShare(access, shareId), audience: access.audience };
}

export async function loadDirectChatShare(userId: string, conversationId: string, ref: GroupProfileRef, shareId: string): Promise<DirectChatShare> {
  const { share } = await loadDirectChatShareForAudience(userId, conversationId, ref, shareId);
  const attachments = await db.select(chatAttachmentFields).from(groupAttachments)
    .where(eq(groupAttachments.directShareId, share.id)).orderBy(asc(groupAttachments.position));
  return { id: share.id, payload: share.payload, attachments, createdAt: share.createdAt.toISOString() };
}

export async function loadDirectChatAttachment(userId: string, conversationId: string, ref: GroupProfileRef, shareId: string, attachmentId: string) {
  const access = await requireDirectChatAccess(userId, conversationId, ref);
  await requireShare(access, shareId);
  const [row] = await db.select().from(groupAttachments).where(and(
    eq(groupAttachments.directShareId, shareId), eq(groupAttachments.id, attachmentId),
  ));
  if (!row) throw directChatUnavailable();
  return row;
}

function markPublished(share: Share) {
  return db.transaction(async tx => {
    const [firstDelivery] = await tx.update(directChatShares)
      .set({ publishedAt: new Date() })
      .where(and(eq(directChatShares.id, share.id), isNull(directChatShares.publishedAt)))
      .returning({ id: directChatShares.id });
    if (firstDelivery) await recordClipShare(tx, share.payload);
  });
}

export async function sendDirectChatShare(userId: string, conversationId: string, ref: GroupProfileRef, input: ChatMessageInput & { replyToId?: string }) {
  const access = await requireDirectChatAccess(userId, conversationId, ref);
  const { share, replayed } = await db.transaction(async tx => {
    const requestKey = `knock-direct:${conversationId}:${userId}:${input.clientMessageId}`;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${requestKey}, 0))`);
    const [existing] = await tx.select().from(directChatShares).where(and(
      eq(directChatShares.channelId, conversationId), eq(directChatShares.ownerUserId, userId),
      eq(directChatShares.clientMessageId, input.clientMessageId),
    ));
    if (existing) {
      confirmChatContentRetry(input, existing);
      return { share: existing, replayed: true };
    }
    await confirmChatContentAudience(input.payload, { profile: ref, userId }, access.audience, tx);
    const id = randomUUID();
    if (input.replyToId && !access.channel.state.messages.some(message => message.id === input.replyToId)) {
      const reply = await streamMessage(input.replyToId);
      if (!reply || !messageBelongsToChannel(reply, conversationId) || reply.deleted_at) throw directChatUnavailable();
    }
    await tx.insert(directChatShares).values({
      id, channelId: conversationId, ownerUserId: userId, ownerProfileId: ref.id, ownerProfileType: ref.type,
      clientMessageId: input.clientMessageId, text: input.text ?? '', preview: 'Message', replyToId: input.replyToId, payload: input.payload,
    });
    const attachments = await bindChatAttachments(tx, access.viewer, input.attachmentIds ?? [], input.attachmentCaptions, { directShareId: id });
    await bindChatLocation(tx, {
      userId, viewerProfile: ref, scope: { type: 'direct', conversationId }, conversationId,
      messageId: id, payload: input.payload, audience: access.participants,
    });
    const [row] = await tx.update(directChatShares).set({ preview: chatSharePreview(input.payload, attachments) })
      .where(eq(directChatShares.id, id)).returning();
    return { share: row!, replayed: false };
  });
  if (share.publishedAt) return { messageId: share.id };
  // Stream owns DM ordering, read state and push hooks. Retrying uses the same
  // Stream message ID and recovers an already-published share.
  const fresh = await requireDirectChatAccess(userId, conversationId, ref);
  if (share.payload?.kind === 'knock' && ['clip', 'flash', 'live'].includes(share.payload.item.kind)) {
    // A timeout can leave the durable message in Stream but not yet marked published in our database.
    const published = replayed ? await streamMessage(share.id) : null;
    if (published && publishedShareMatches(published, share)) {
      await markPublished(share);
      return { messageId: share.id };
    }
    await confirmChatContentAudience(share.payload, { profile: ref, userId }, fresh.audience);
  }
  try {
    const message = {
      id: share.id, user_id: userId, text: share.text ? `${share.text}\n${share.preview}` : share.preview,
      quoted_message_id: share.replyToId ?? undefined, knock_share_id: share.id, knock_share_preview: share.preview,
    };
    await fresh.channel.sendMessage(message);
  } catch (error) {
    const existing = await streamMessage(share.id);
    if (!existing || !publishedShareMatches(existing, share)) throw error;
  }
  await markPublished(share);
  return { messageId: share.id };
}

export async function listDirectChatSharedItems(userId: string, conversationId: string, ref: GroupProfileRef, before?: string) {
  const { channel } = await requireDirectChatAccess(userId, conversationId, ref);
  const { messages } = await channel.query({ state: true, watch: false, messages: { limit: 45, ...(before ? { id_lt: before } : {}) } });
  const page = messages.filter(message => {
    const restricted = (message as MessageResponseBase & KnockShareMarker).restricted_visibility;
    return !message.deleted_at && message.type === 'regular'
      && (!message.shadowed || message.user?.id === userId)
      && (!restricted?.length || restricted.includes(userId));
  });
  const shareIds = page.flatMap(message => shareOf(message) === message.id ? [message.id] : []);
  const attachments = shareIds.length ? await db.select({ ...chatAttachmentFields, shareId: groupAttachments.directShareId })
    .from(groupAttachments).innerJoin(directChatShares, eq(directChatShares.id, groupAttachments.directShareId))
    .where(and(eq(directChatShares.channelId, conversationId), inArray(groupAttachments.directShareId, shareIds)))
    .orderBy(asc(groupAttachments.position)) : [];
  return {
    items: [...page].reverse().map(message => ({
      id: message.id, text: message.text ?? '', createdAt: message.created_at ?? '',
      attachments: attachments.filter(item => item.shareId === message.id).map(({ shareId: _shareId, ...item }) => item),
      legacyAttachments: shareOf(message) ? [] : (message.attachments ?? []).flatMap(item => {
        const url = item.asset_url ?? item.image_url;
        if (!url?.startsWith('https://') || !['image', 'video', 'audio', 'voiceRecording', 'file'].includes(item.type ?? '')) return [];
        const kind = item.type === 'voiceRecording' ? 'voice_note' : item.type;
        return [{ name: item.title ?? item.fallback ?? 'Attachment', kind, url, size: item.file_size, mimeType: item.mime_type }];
      }),
    })).filter(item => item.attachments.length || item.legacyAttachments.length || /https?:\/\//i.test(item.text)),
    nextCursor: messages.length === 45 ? messages[0]?.id ?? null : null,
  };
}
