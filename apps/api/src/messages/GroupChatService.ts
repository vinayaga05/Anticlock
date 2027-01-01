import { and, asc, desc, eq, gt, gte, inArray, isNull, lt, lte, ne, or, sql } from 'drizzle-orm';
import type {
  ChatShareScope, CreateGroupRequest, GroupInbox, GroupManagementRequest, GroupMessage,
  GroupMessagePage, GroupMessageQuery, GroupMessageReactionSummary, GroupMessageReactionType, GroupMessageReaders,
  GroupProfile, GroupProfileRef, GroupSummary, SendGroupMessageRequest,
} from '@anticlock/contracts';
import { chatSharePreview } from '@anticlock/contracts';
import { db } from '../db/client.js';
import { recordClipShare } from '../content/recordClipShare.js';
import { directMessageReports, groupAttachments, groupConversations, groupInvitations, groupMemberships, groupMessages, groupMessageReactions, groupReadAdvances, notifications } from '../db/schema.js';
import { ApiError } from '../lib/httpError.js';
import { enqueueGroupMessagePush } from '../notifications/groupMessagePush.js';
import { loadPublishers, publisherKey, type OwnedPublisher } from '../publishing/publisher.js';
import { publishGroupChange } from '../realtime/groupEvents.js';
import { getProfilePrivacy, hasAcceptedFollowEitherDirection, lockProfiles } from '../social/ProfileFollowService.js';
import { bindChatAttachments, chatAttachmentFields } from './chatAttachments.js';
import { bindChatLocation, revokeGroupLocationMembership } from './ChatLocationService.js';
import { confirmChatContentAudience, confirmChatContentRetry, participantsAreBlocked, visibleChatParticipants, type ChatParticipant } from './chatContentShareAccess.js';

export type GroupTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type GroupViewer = OwnedPublisher & { userId: string };
type Reader = Pick<typeof db, 'select' | 'execute'>;
type Conversation = typeof groupConversations.$inferSelect;
type Membership = typeof groupMemberships.$inferSelect;
type Invitation = typeof groupInvitations.$inferSelect;
type Message = typeof groupMessages.$inferSelect;
type Attachment = typeof groupAttachments.$inferSelect;
type EventTarget = Pick<Membership, 'userId' | 'profileId' | 'profileType'>;
type MessageInput = Omit<SendGroupMessageRequest, 'viewerProfile'>;

const unavailable = () => new ApiError(404, 'group_unavailable', 'This group is no longer available');
const inviteUnavailable = () => new ApiError(409, 'group_invite_unavailable', 'This invitation is no longer available.');
const memberUnavailable = () => new ApiError(409, 'group_member_unavailable', 'This person is no longer a member.');
const present = (groupId: string) => and(eq(groupMemberships.groupId, groupId), isNull(groupMemberships.leftAt));
const pending = (groupId: string) => and(eq(groupInvitations.groupId, groupId), eq(groupInvitations.status, 'pending'));
const sameProfile = (row: Pick<Membership, 'profileId' | 'profileType'>, ref: GroupProfileRef) =>
  row.profileId === ref.id && row.profileType === ref.type;

export const groupMemberLimit = () => {
  const value = Number(process.env.KNOCK_GROUP_CHAT_MEMBER_LIMIT);
  return Number.isInteger(value) && value >= 3 && value <= 50 ? value : 50;
};

export function groupCreationAllowed(userId: string) {
  const enabled = process.env.KNOCK_GROUP_CHAT_CREATE_ENABLED?.trim().toLowerCase();
  const allowlist = (process.env.KNOCK_GROUP_CHAT_CREATE_ALLOWLIST ?? '').split(',').map(id => id.trim()).filter(Boolean);
  if (enabled === 'true') return true;
  if (allowlist.length) return allowlist.includes(userId);
  return !enabled;
}

export function groupProfile(viewer: GroupViewer): GroupProfile {
  const { displayName, handle, avatarUrl } = viewer.publisher;
  return { ...viewer.ref, displayName, handle, avatarUrl };
}

function eventTarget(row: EventTarget): EventTarget {
  const { userId, profileId, profileType } = row;
  return { userId, profileId, profileType };
}

async function presentMembers(executor: Reader, groupId: string) {
  return executor.select().from(groupMemberships).where(present(groupId))
    .orderBy(asc(groupMemberships.joinSequence), asc(groupMemberships.id));
}

async function pendingInvites(executor: Reader, groupId: string) {
  return executor.select().from(groupInvitations).where(pending(groupId))
    .orderBy(asc(groupInvitations.createdAt), asc(groupInvitations.id));
}

async function findMembership(executor: Reader, groupId: string, ref: GroupProfileRef) {
  const [member] = await executor.select().from(groupMemberships)
    .where(and(present(groupId), eq(groupMemberships.profileId, ref.id), eq(groupMemberships.profileType, ref.type)));
  if (!member) throw unavailable();
  return member;
}

async function lockGroup(tx: GroupTransaction, groupId: string, mode: 'share' | 'update') {
  const [group] = await tx.select().from(groupConversations)
    .where(and(eq(groupConversations.id, groupId), eq(groupConversations.status, 'active'))).for(mode);
  if (!group) throw unavailable();
  return group;
}

async function groupAccess(tx: GroupTransaction, groupId: string, ref: GroupProfileRef, mode: 'share' | 'update') {
  await findMembership(tx, groupId, ref);
  const group = await lockGroup(tx, groupId, mode);
  const member = await findMembership(tx, groupId, ref);
  return { group, member };
}

async function notifyGroup(executor: Reader, groupId: string, extras: EventTarget[] = []) {
  const [members, invites] = await Promise.all([presentMembers(executor, groupId), pendingInvites(executor, groupId)]);
  return [...members, ...invites, ...extras].map(eventTarget);
}

function emit(accounts: EventTarget[], revoked?: Array<EventTarget & { groupId: string }>) {
  const unique = new Map(accounts.map(target => [`${target.userId}:${target.profileType}:${target.profileId}`, target]));
  void publishGroupChange({ accounts: [...unique.values()], revoked })
    .catch(() => console.error('[Group chat] Could not publish member updates'));
}

async function ensureCapacity(groupId: string, tx: GroupTransaction, extra: number) {
  const [row] = await tx.execute<{ total: number }>(sql`
    SELECT ((SELECT count(*) FROM group_memberships WHERE group_id = ${groupId} AND left_at IS NULL)
      + (SELECT count(*) FROM group_invitations WHERE group_id = ${groupId} AND status = 'pending'))::int AS total
  `);
  if (row!.total + extra > groupMemberLimit()) throw new ApiError(409, 'group_member_limit', 'There are no spots left in this group.');
}

async function loadParticipantCards(participants: GroupProfileRef[]) {
  if (new Set(participants.map(publisherKey)).size !== participants.length) {
    throw new ApiError(400, 'group_duplicate_participants', 'Choose each person only once.');
  }
  const publishers = await loadPublishers(participants);
  return participants.map(ref => {
    const card = publishers.get(publisherKey(ref));
    if (!card) throw new ApiError(409, 'group_participant_unavailable', 'A selected profile is no longer available.');
    return { ...ref, displayName: card.displayName, avatarUrl: card.avatarUrl, handle: card.handle };
  });
}

async function addParticipants(tx: GroupTransaction, group: Conversation, actor: Membership, actorUserId: string, candidates: GroupProfile[]) {
  const [members, invitations] = await Promise.all([presentMembers(tx, group.id), pendingInvites(tx, group.id)]);
  await ensureCapacity(group.id, tx, candidates.length);
  await lockProfiles(tx, ...members.map(row => row.profile), ...invitations.map(row => row.profile), ...candidates);
  const actorPrivacy = await getProfilePrivacy(actor.profile, tx);
  if (!actorPrivacy.allowMessages) throw new ApiError(403, 'group_messaging_disabled', 'Turn on messaging to add people.');
  const affected = new Set([actorUserId, ...[...members, ...invitations].map(row => row.userId)]);
  const active: ChatParticipant[] = [...members];
  if (actorUserId !== actor.userId) active.push({ profile: actor.profile, userId: actorUserId });
  const added: GroupProfile[] = [];
  for (const candidate of candidates) {
    const privacy = await getProfilePrivacy(candidate, tx);
    if (affected.has(privacy.ownerUserId)) throw new ApiError(409, 'group_duplicate_participants', 'This account already has a member or invitation.');
    const participant = { profile: candidate, userId: privacy.ownerUserId };
    const blocked = await Promise.all(active.map(member => participantsAreBlocked(tx, member, participant)));
    if (!privacy.allowMessages || blocked.some(Boolean)) throw new ApiError(403, 'group_participant_unavailable', 'A selected profile cannot be added.');
    const attributes = { groupId: group.id, userId: privacy.ownerUserId, profileId: candidate.id, profileType: candidate.type, profile: candidate };
    if (await hasAcceptedFollowEitherDirection(actor.profile, candidate, tx)) {
      await tx.insert(groupMemberships).values({ ...attributes, joinSequence: group.lastSequence + 1, readSequence: group.lastSequence });
      added.push(candidate);
      active.push(participant);
    } else {
      if (!privacy.allowFollowRequests) throw new ApiError(403, 'group_requests_disabled', 'A selected profile does not accept requests.');
      await tx.insert(groupInvitations).values({ ...attributes, inviter: actor.profile });
    }
    affected.add(privacy.ownerUserId);
  }
  return added;
}

async function appendMessage(
  tx: GroupTransaction,
  group: Conversation,
  viewer: GroupViewer,
  values: { kind: 'message' | 'system'; text: string; clientMessageId?: string; replyToId?: string; payload?: MessageInput['payload'] },
) {
  const [message] = await tx.insert(groupMessages).values({
    ...values,
    groupId: group.id,
    sequence: group.lastSequence + 1,
    senderUserId: viewer.userId,
    senderProfileId: viewer.ref.id,
    senderProfileType: viewer.ref.type,
    senderProfile: groupProfile(viewer),
    createdAt: sql`greatest(clock_timestamp(), ${group.updatedAt.toISOString()}::timestamptz)`,
  }).returning();
  await tx.update(groupConversations)
    .set({ lastSequence: message!.sequence, latestMessageId: message!.id, updatedAt: message!.createdAt })
    .where(eq(groupConversations.id, group.id));
  return message!;
}

async function sendMessage(
  tx: GroupTransaction, group: Conversation, member: Membership, viewer: GroupViewer, input: MessageInput,
  scope: ChatShareScope = { type: 'group', conversationId: group.id },
) {
  if (input.payload?.kind === 'knock') {
    await confirmChatContentAudience(input.payload, { userId: viewer.userId, profile: viewer.ref }, await presentMembers(tx, group.id), tx);
  }
  if (input.replyToId) {
    const [reply] = await tx.select({ id: groupMessages.id }).from(groupMessages).where(and(
      eq(groupMessages.id, input.replyToId), eq(groupMessages.groupId, group.id),
      eq(groupMessages.kind, 'message'), gte(groupMessages.sequence, member.joinSequence),
    ));
    if (!reply) throw new ApiError(400, 'group_reply_unavailable', 'The original message is no longer available.');
  }
  const message = await appendMessage(tx, group, viewer, {
    kind: 'message', text: input.text ?? (input.payload ? chatSharePreview(input.payload) : ''), clientMessageId: input.clientMessageId,
    replyToId: input.replyToId, payload: input.payload,
  });
  await recordClipShare(tx, input.payload);
  const attachments = await bindChatAttachments(tx, viewer, input.attachmentIds ?? [], input.attachmentCaptions, { groupId: group.id, messageId: message.id });
  if (input.payload?.kind === 'live_location') {
    await bindChatLocation(tx, {
      userId: viewer.userId, viewerProfile: viewer.ref, scope, conversationId: group.id, messageId: message.id, payload: input.payload,
      audience: (await presentMembers(tx, group.id)).map(member => member.profile),
    });
  }
  await enqueueGroupMessagePush(tx, {
    groupId: group.id, messageId: message.id, sequence: message.sequence, senderUserId: viewer.userId,
    senderProfileId: viewer.ref.id, senderProfileType: viewer.ref.type,
    preview: input.payload || attachments.length ? chatSharePreview(input.payload, attachments) : undefined,
  });
  return message;
}

async function hydrateMessages(executor: Reader, groupId: string, joinSequence: number, messages: Message[], viewer?: GroupProfileRef): Promise<GroupMessage[]> {
  if (!messages.length) return [];
  const ids = messages.map(row => row.id);
  const replyIds = messages.flatMap(row => row.replyToId ? [row.replyToId] : []);
  const [attachments, replies, reactions] = await Promise.all([
    executor.select({ ...chatAttachmentFields, messageId: groupAttachments.messageId }).from(groupAttachments)
      .where(inArray(groupAttachments.messageId, ids)).orderBy(asc(groupAttachments.position)),
    replyIds.length ? executor.select({ id: groupMessages.id, text: groupMessages.text, sender: groupMessages.senderProfile })
      .from(groupMessages).where(and(eq(groupMessages.groupId, groupId), inArray(groupMessages.id, replyIds), gte(groupMessages.sequence, joinSequence))) : [],
    viewer ? loadGroupReactionSummaries(executor, messages.filter(row => row.kind === 'message').map(row => row.id), viewer) : undefined,
  ]);
  return messages.map(row => ({
    id: row.id, sequence: row.sequence, clientMessageId: row.clientMessageId, kind: row.kind,
    text: row.text, sender: row.senderProfile, payload: row.payload,
    attachments: attachments.filter(item => item.messageId === row.id).map(({ messageId: _, ...item }) => item),
    replyTo: replies.find(reply => reply.id === row.replyToId) ?? null, createdAt: row.createdAt.toISOString(),
    ...(reactions?.[row.id] ? { reactions: reactions[row.id] } : {}),
  }));
}

async function loadGroupReactionSummaries(executor: Reader, messageIds: string[], viewer: GroupProfileRef) {
  const summaries: Record<string, GroupMessageReactionSummary> = Object.fromEntries(
    messageIds.map(id => [id, { counts: {}, viewerReaction: null }]),
  );
  if (!messageIds.length) return summaries;

  const rows = await executor.select({
    messageId: groupMessageReactions.messageId,
    reaction: groupMessageReactions.reaction,
    count: sql<number>`count(*)::int`,
    viewer: sql<boolean>`bool_or(${groupMessageReactions.profileType} = ${viewer.type} AND ${groupMessageReactions.profileId} = ${viewer.id})`,
  }).from(groupMessageReactions)
    .where(inArray(groupMessageReactions.messageId, messageIds))
    .groupBy(groupMessageReactions.messageId, groupMessageReactions.reaction);

  for (const { messageId, reaction, count, viewer: isViewer } of rows) {
    const summary = summaries[messageId]!;
    summary.counts[reaction] = count;
    if (isViewer) summary.viewerReaction = reaction;
  }
  return summaries;
}

function reactableGroupMessages(groupId: string, joinSequence: number) {
  return and(
    eq(groupMessages.groupId, groupId),
    eq(groupMessages.kind, 'message'),
    gte(groupMessages.sequence, joinSequence),
  );
}

export function getGroupMessageReactions(groupId: string, viewer: GroupProfileRef, messageIds: string[]) {
  return db.transaction(async tx => {
    const { member } = await groupAccess(tx, groupId, viewer, 'share');
    const rows = await tx.select({ id: groupMessages.id }).from(groupMessages).where(and(
      reactableGroupMessages(groupId, member.joinSequence), inArray(groupMessages.id, messageIds),
    ));
    return { reactions: await loadGroupReactionSummaries(tx, rows.map(row => row.id), viewer) };
  });
}

export async function setGroupMessageReaction(
  groupId: string, messageId: string, viewer: GroupProfileRef, reaction: GroupMessageReactionType | null,
) {
  const outcome = await db.transaction(async tx => {
    const { member } = await groupAccess(tx, groupId, viewer, 'share');
    // Serialize writes on this message while keeping other messages available.
    const [message] = await tx.select({ id: groupMessages.id }).from(groupMessages).where(and(
      reactableGroupMessages(groupId, member.joinSequence), eq(groupMessages.id, messageId),
    )).for('update');
    if (!message) throw new ApiError(404, 'group_message_unavailable', 'This message is no longer available.');
    const profile = {
      messageId: message.id,
      profileType: viewer.type,
      profileId: viewer.id,
    };
    const changed = reaction === null
      ? await tx.delete(groupMessageReactions).where(and(
          eq(groupMessageReactions.messageId, profile.messageId),
          eq(groupMessageReactions.profileType, profile.profileType),
          eq(groupMessageReactions.profileId, profile.profileId),
        )).returning({ messageId: groupMessageReactions.messageId })
      : await tx.insert(groupMessageReactions).values({ ...profile, reaction }).onConflictDoUpdate({
          target: [groupMessageReactions.messageId, groupMessageReactions.profileType, groupMessageReactions.profileId],
          set: { reaction },
          setWhere: ne(groupMessageReactions.reaction, reaction),
        }).returning({ messageId: groupMessageReactions.messageId });
    const summaries = await loadGroupReactionSummaries(tx, [message.id], viewer);
    return {
      reaction: summaries[message.id]!,
      accounts: changed.length ? (await presentMembers(tx, groupId)).map(eventTarget) : [],
    };
  });
  if (outcome.accounts.length) emit(outcome.accounts);
  return { reaction: outcome.reaction };
}

/** The same predicate drives per-group and aggregate unread counts. */
function unreadMessages(executor: Reader, ref: GroupProfileRef, groupId?: string) {
  return executor.select({ groupId: groupMemberships.groupId, count: sql<number>`count(*)::int` })
    .from(groupMemberships)
    .innerJoin(groupConversations, and(eq(groupConversations.id, groupMemberships.groupId), eq(groupConversations.status, 'active')))
    .innerJoin(groupMessages, and(
      eq(groupMessages.groupId, groupMemberships.groupId),
      gt(groupMessages.sequence, groupMemberships.readSequence),
      eq(groupMessages.kind, 'message'),
      or(ne(groupMessages.senderProfileId, ref.id), ne(groupMessages.senderProfileType, ref.type)),
    )).where(and(
      eq(groupMemberships.profileId, ref.id), eq(groupMemberships.profileType, ref.type),
      isNull(groupMemberships.leftAt), groupId ? eq(groupMemberships.groupId, groupId) : undefined,
    )).groupBy(groupMemberships.groupId);
}

async function summary(
  executor: Reader,
  group: Conversation,
  member: Membership,
  unreadCount: number,
): Promise<GroupSummary> {
  const [members, invites, latest, photos] = await Promise.all([
    presentMembers(executor, group.id),
    member.role === 'admin' ? pendingInvites(executor, group.id) : [],
    group.latestMessageId ? executor.select().from(groupMessages)
      .where(and(eq(groupMessages.id, group.latestMessageId), gte(groupMessages.sequence, member.joinSequence))) : [],
    group.photoId ? executor.select(chatAttachmentFields).from(groupAttachments)
      .where(and(eq(groupAttachments.id, group.photoId), eq(groupAttachments.groupId, group.id))) : [],
  ]);
  const [latestMessage] = await hydrateMessages(executor, group.id, member.joinSequence, latest);
  return {
    id: group.id, type: 'group', name: group.name, photo: photos[0] ?? null, joinedSequence: member.joinSequence,
    members: members.map(row => ({ profile: row.profile, role: row.role })), role: member.role,
    muted: member.muted, unreadCount, latestMessage: latestMessage ?? null, updatedAt: group.updatedAt.toISOString(),
    pendingInvites: invites.map(invite => ({ id: invite.id, profile: invite.profile, createdAt: invite.createdAt.toISOString() })),
  };
}

async function groupSummary(executor: Reader, group: Conversation, member: Membership) {
  const [unread] = await unreadMessages(executor, member.profile, group.id);
  return summary(executor, group, member, unread?.count ?? 0);
}

export async function getGroupUnread(ref: GroupProfileRef) {
  const rows = await unreadMessages(db, ref);
  return { unreadCount: rows.reduce((total, row) => total + row.count, 0) };
}

export function getGroupInbox(viewer: GroupViewer): Promise<GroupInbox> {
  return db.transaction(async tx => {
    const [groups, requests, unread] = await Promise.all([
      tx.select({ group: groupConversations, member: groupMemberships }).from(groupMemberships)
        .innerJoin(groupConversations, eq(groupConversations.id, groupMemberships.groupId))
        .where(and(eq(groupMemberships.profileId, viewer.ref.id), eq(groupMemberships.profileType, viewer.ref.type), isNull(groupMemberships.leftAt), eq(groupConversations.status, 'active')))
        .orderBy(desc(groupConversations.updatedAt), asc(groupConversations.id)),
      tx.select({ group: groupConversations, request: groupInvitations }).from(groupInvitations)
        .innerJoin(groupConversations, eq(groupConversations.id, groupInvitations.groupId))
        .where(and(eq(groupInvitations.profileId, viewer.ref.id), eq(groupInvitations.profileType, viewer.ref.type), eq(groupInvitations.status, 'pending'), eq(groupConversations.status, 'active')))
        .orderBy(desc(groupInvitations.createdAt), asc(groupInvitations.id)),
      unreadMessages(tx, viewer.ref),
    ]);
    const counts = new Map(unread.map(row => [row.groupId, row.count]));
    return {
      groups: await Promise.all(groups.map(({ group, member }) => summary(tx, group, member, counts.get(group.id) ?? 0))),
      requests: requests.map(({ group, request }) => ({
        id: request.id, groupId: group.id, name: group.name, inviter: request.inviter,
        members: [request.inviter], createdAt: request.createdAt.toISOString(),
      })),
      unreadCount: unread.reduce((total, row) => total + row.count, 0),
      memberLimit: groupMemberLimit(),
      canCreate: groupCreationAllowed(viewer.userId),
    };
  }, { isolationLevel: 'repeatable read', accessMode: 'read only' });
}

export function getGroup(groupId: string, ref: GroupProfileRef) {
  return db.transaction(async tx => {
    const { group, member } = await groupAccess(tx, groupId, ref, 'share');
    return groupSummary(tx, group, member);
  });
}

export function getGroupMessages(groupId: string, ref: GroupProfileRef, input: GroupMessageQuery): Promise<GroupMessagePage> {
  return db.transaction(async tx => {
    const { member } = await groupAccess(tx, groupId, ref, 'share');
    const forward = input.after !== undefined;
    const rows = await tx.select().from(groupMessages).where(and(
      eq(groupMessages.groupId, groupId), gte(groupMessages.sequence, member.joinSequence),
      input.before === undefined ? undefined : lt(groupMessages.sequence, input.before),
      input.after === undefined ? undefined : gt(groupMessages.sequence, input.after),
    )).orderBy(forward ? asc(groupMessages.sequence) : desc(groupMessages.sequence)).limit(input.limit + 1);
    const page = rows.slice(0, input.limit);
    const messages = await hydrateMessages(tx, groupId, member.joinSequence, forward ? page : page.reverse(), ref);
    return { messages, hasMore: rows.length > input.limit, joinedSequence: member.joinSequence };
  });
}

export async function getGroupMessageReaders(groupId: string, messageId: string, viewer: GroupProfileRef): Promise<GroupMessageReaders> {
  const readers = await db.transaction(async tx => {
    const { member } = await groupAccess(tx, groupId, viewer, 'share');
    const [message] = await tx.select({ sequence: groupMessages.sequence }).from(groupMessages).where(and(
      eq(groupMessages.groupId, groupId),
      eq(groupMessages.id, messageId),
      eq(groupMessages.kind, 'message'),
      gte(groupMessages.sequence, member.joinSequence),
      eq(groupMessages.senderProfileId, viewer.id),
      eq(groupMessages.senderProfileType, viewer.type),
    ));
    if (!message) throw new ApiError(404, 'group_message_unavailable', 'This message is no longer available.');

    // Keep receipts from the membership interval that could see the message.
    const confirmedRead = tx.select({ readAt: groupReadAdvances.readAt, afterSequence: groupReadAdvances.afterSequence })
      .from(groupReadAdvances)
      .where(and(
        eq(groupReadAdvances.membershipId, groupMemberships.id),
        gte(groupReadAdvances.throughSequence, message.sequence),
      ))
      .orderBy(asc(groupReadAdvances.throughSequence))
      .limit(1)
      .as('confirmed_read');
    const recipients = await tx.select({
      profile: groupMemberships.profile,
      userId: groupMemberships.userId,
      readAt: confirmedRead.readAt,
    }).from(groupMemberships).leftJoinLateral(confirmedRead, lt(confirmedRead.afterSequence, message.sequence)).where(and(
      eq(groupMemberships.groupId, groupId),
      ne(groupMemberships.userId, member.userId),
      lte(groupMemberships.joinSequence, message.sequence),
      or(isNull(groupMemberships.leaveSequence), gte(groupMemberships.leaveSequence, message.sequence)),
      gte(groupMemberships.readSequence, message.sequence),
    )).orderBy(asc(groupMemberships.joinSequence), asc(groupMemberships.id));
    return visibleChatParticipants(tx, member, recipients);
  });
  const publishers = await loadPublishers(readers.map(reader => reader.profile));
  return { readers: readers.flatMap(({ profile, readAt }) => {
    const current = publishers.get(publisherKey(profile));
    if (!current) return [];
    const { displayName, handle, avatarUrl } = current;
    return [{
      id: profile.id, type: profile.type, displayName, handle, avatarUrl,
      ...(readAt ? { readAt: readAt.toISOString() } : {}),
    }];
  }) };
}

export function getGroupSharedItems(groupId: string, ref: GroupProfileRef, before?: number) {
  return db.transaction(async tx => {
    const { member } = await groupAccess(tx, groupId, ref, 'share');
    const rows = await tx.select().from(groupMessages).where(and(
      eq(groupMessages.groupId, groupId), gte(groupMessages.sequence, member.joinSequence),
      before === undefined ? undefined : lt(groupMessages.sequence, before),
      sql`(${groupMessages.text} ~* 'https?://' OR EXISTS (
        SELECT 1 FROM group_attachments WHERE message_id = ${groupMessages.id}
      ))`,
    )).orderBy(desc(groupMessages.sequence)).limit(46);
    const page = rows.slice(0, 45);
    return {
      items: await hydrateMessages(tx, groupId, member.joinSequence, page),
      nextCursor: rows.length > 45 ? String(page.at(-1)!.sequence) : null,
    };
  });
}

export async function createGroup(viewer: GroupViewer, input: CreateGroupRequest) {
  // Fetch display cards before starting a transaction. Profile eligibility is
  // checked again under the same profile locks used by follows and blocks.
  const selection = await loadParticipantCards(input.participants).then(
    cards => ({ cards }), error => ({ error }),
  );
  const outcome = await db.transaction(async tx => {
    const requestKey = `group-create:${publisherKey(viewer.ref)}:${input.requestId}`;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${requestKey}, 0))`);
    const [existing] = await tx.select({ id: groupConversations.id }).from(groupConversations).where(and(
      eq(groupConversations.creatorProfileId, viewer.ref.id),
      eq(groupConversations.creatorProfileType, viewer.ref.type),
      eq(groupConversations.requestId, input.requestId),
    ));
    if (existing) {
      const { group, member } = await groupAccess(tx, existing.id, viewer.ref, 'share');
      let message: GroupMessage | null = null;
      if (group.firstMessageId) {
        const [first] = await tx.select().from(groupMessages).where(and(
          eq(groupMessages.groupId, group.id), eq(groupMessages.id, group.firstMessageId),
          gte(groupMessages.sequence, member.joinSequence),
        ));
        if (!first) throw unavailable();
        [message = null] = await hydrateMessages(tx, group.id, member.joinSequence, [first]);
      }
      return { data: { group: await groupSummary(tx, group, member), message }, accounts: [] };
    }

    if (!groupCreationAllowed(viewer.userId)) throw new ApiError(403, 'group_creation_disabled', 'Group creation is unavailable for this account.');
    if ('error' in selection) throw selection.error;
    const actorPrivacy = await getProfilePrivacy(viewer.ref, tx);
    const [created] = await tx.insert(groupConversations).values({
      creatorProfileId: viewer.ref.id, creatorProfileType: viewer.ref.type, requestId: input.requestId,
      name: input.name ?? null, photoId: input.photoId ?? null,
    }).returning();
    const group = created!;
    const [member] = await tx.insert(groupMemberships).values({
      groupId: group.id, userId: actorPrivacy.ownerUserId, profileId: viewer.ref.id, profileType: viewer.ref.type,
      profile: groupProfile(viewer), role: 'admin', joinSequence: 1, readSequence: 0,
    }).returning();
    await addParticipants(tx, group, member!, viewer.userId, selection.cards);
    if (input.photoId) await bindChatAttachments(tx, viewer, [input.photoId], undefined, { groupId: group.id, messageId: null });
    let message: GroupMessage | null = null;
    if (input.message) {
      const first = await sendMessage(tx, group, member!, viewer, input.message, { type: 'group-draft', requestId: input.requestId });
      await tx.update(groupConversations).set({ firstMessageId: first.id }).where(eq(groupConversations.id, group.id));
      [message = null] = await hydrateMessages(tx, group.id, member!.joinSequence, [first]);
    }
    const finalGroup = await lockGroup(tx, group.id, 'share');
    return {
      data: { group: await groupSummary(tx, finalGroup, member!), message },
      accounts: await notifyGroup(tx, group.id),
    };
  });
  if (outcome.accounts.length) emit(outcome.accounts);
  return outcome.data;
}

export async function postGroupMessage(groupId: string, viewer: GroupViewer, input: SendGroupMessageRequest) {
  const result = await db.transaction(async tx => {
    const { group, member } = await groupAccess(tx, groupId, viewer.ref, 'update');
    const [existing] = await tx.select().from(groupMessages).where(and(
      eq(groupMessages.groupId, groupId), eq(groupMessages.senderProfileId, viewer.ref.id),
      eq(groupMessages.senderProfileType, viewer.ref.type), eq(groupMessages.clientMessageId, input.clientMessageId),
    ));
    if (existing && existing.sequence < member.joinSequence) {
      throw new ApiError(409, 'group_message_unavailable', 'Send the message again from this conversation.');
    }
    if (existing) confirmChatContentRetry(input, existing);
    const row = existing ?? await sendMessage(tx, group, member, viewer, input);
    const [message] = await hydrateMessages(tx, groupId, member.joinSequence, [row]);
    return {
      message: message!,
      joinedSequence: member.joinSequence,
      accounts: existing ? [] : (await presentMembers(tx, groupId)).map(eventTarget),
    };
  });
  if (result.accounts.length) emit(result.accounts);
  return { message: result.message, joinedSequence: result.joinedSequence };
}

async function clearNotificationReads(tx: GroupTransaction, member: Membership, sequence?: number) {
  await tx.update(notifications).set({ readAt: new Date() }).where(and(
    eq(notifications.mobileUserId, member.userId), isNull(notifications.readAt),
    sql`${notifications.data}->>'kind' = 'group_message'`,
    sql`${notifications.data}->>'membershipId' = ${member.id}`,
    sequence === undefined ? undefined : sql`${notifications.data}->'sequence' <= to_jsonb(${sequence}::integer)`,
  ));
}

export async function markGroupRead(groupId: string, viewer: GroupViewer, sequence: number) {
  const result = await db.transaction(async tx => {
    const { group, member } = await groupAccess(tx, groupId, viewer.ref, 'update');
    if (sequence < member.joinSequence || sequence > group.lastSequence) {
      throw new ApiError(409, 'group_read_unavailable', 'Refresh the group before marking it as read.');
    }
    if (sequence > member.readSequence) {
      await tx.insert(groupReadAdvances).values({
        membershipId: member.id,
        afterSequence: member.readSequence,
        throughSequence: sequence,
        readAt: new Date(),
      });
      await tx.update(groupMemberships).set({ readSequence: sequence }).where(eq(groupMemberships.id, member.id));
      await clearNotificationReads(tx, member, sequence);
    }
    const [unread] = await unreadMessages(tx, viewer.ref, groupId);
    return { unreadCount: unread?.count ?? 0, member, changed: sequence > member.readSequence };
  });
  if (result.changed) emit([eventTarget(result.member)]);
  return { unreadCount: result.unreadCount };
}

export async function respondToGroupInvite(inviteId: string, viewer: GroupViewer, action: 'accept' | 'decline') {
  const result = await db.transaction(async tx => {
    const findInvite = () => tx.select().from(groupInvitations).where(and(
      eq(groupInvitations.id, inviteId), eq(groupInvitations.profileId, viewer.ref.id), eq(groupInvitations.profileType, viewer.ref.type),
    ));
    const [initial] = await findInvite();
    if (!initial) throw inviteUnavailable();
    const group = await lockGroup(tx, initial.groupId, 'update');
    const [invite] = await findInvite();
    if (invite?.status === 'accepted' && action === 'accept') {
      const member = await findMembership(tx, group.id, viewer.ref);
      return { group: await groupSummary(tx, group, member), accounts: [] };
    }
    if (invite?.status === 'declined' && action === 'decline') return { group: null, accounts: [] };
    if (invite?.status !== 'pending') throw inviteUnavailable();

    if (action === 'decline') {
      await tx.update(groupInvitations).set({ status: 'declined', resolvedAt: new Date() }).where(eq(groupInvitations.id, invite.id));
      return { group: null, accounts: await notifyGroup(tx, group.id, [invite]) };
    }

    const members = await presentMembers(tx, group.id);
    await lockProfiles(tx, viewer.ref, invite.inviter, ...members.map(row => row.profile));
    const [privacy, inviterPrivacy] = await Promise.all([getProfilePrivacy(viewer.ref, tx), getProfilePrivacy(invite.inviter, tx)]);
    const participant = { profile: viewer.ref, userId: privacy.ownerUserId };
    const inviter = { profile: invite.inviter, userId: inviterPrivacy.ownerUserId };
    const blocked = await Promise.all([inviter, ...members].map(member => participantsAreBlocked(tx, member, participant)));
    if (!privacy.allowMessages || blocked.some(Boolean) || members.some(row => row.userId === privacy.ownerUserId)) throw inviteUnavailable();

    await tx.update(groupInvitations).set({ status: 'accepted', resolvedAt: new Date() }).where(eq(groupInvitations.id, invite.id));
    const [member] = await tx.insert(groupMemberships).values({
      groupId: group.id, userId: privacy.ownerUserId, profileId: viewer.ref.id, profileType: viewer.ref.type,
      profile: groupProfile(viewer), joinSequence: group.lastSequence + 1, readSequence: group.lastSequence,
    }).returning();

    await appendMessage(tx, group, viewer, { kind: 'system', text: `${viewer.publisher.displayName} joined the group.` });
    const updated = await lockGroup(tx, group.id, 'share');
    return { group: await groupSummary(tx, updated, member!), accounts: await notifyGroup(tx, group.id) };
  });
  if (result.accounts.length) emit(result.accounts);
  return { group: result.group };
}

async function endMembership(tx: GroupTransaction, group: Conversation, member: Membership) {
  const now = new Date();
  await tx.update(groupMemberships).set({ leftAt: now, leaveSequence: group.lastSequence }).where(eq(groupMemberships.id, member.id));
  await revokeGroupLocationMembership(tx, group.id, member.profile);
  await clearNotificationReads(tx, member);
  const remaining = await presentMembers(tx, group.id);
  if (!remaining.length) {
    await tx.update(groupConversations).set({ status: 'archived', updatedAt: now }).where(eq(groupConversations.id, group.id));
    const closed = await tx.update(groupInvitations).set({ status: 'canceled', resolvedAt: now }).where(pending(group.id)).returning();
    return { archived: true, closed };
  }
  if (member.role === 'admin' && !remaining.some(row => row.role === 'admin')) {
    await tx.update(groupMemberships).set({ role: 'admin' }).where(eq(groupMemberships.id, remaining[0]!.id));
  }
  return { archived: false, closed: [] };
}

function adminRequired(member: Membership) {
  if (member.role !== 'admin') throw new ApiError(403, 'group_admin_required', 'Only admins can make this change.');
}

export async function manageGroup(groupId: string, viewer: GroupViewer, input: GroupManagementRequest) {
  const selection = input.action === 'invite' ? await loadParticipantCards(input.participants).then(
    cards => ({ cards }), error => ({ error }),
  ) : { cards: [] };
  const outcome = await db.transaction(async tx => {
    const { group, member } = await groupAccess(tx, groupId, viewer.ref, 'update');
    const actor = viewer.publisher.displayName;
    const extras: EventTarget[] = [];
    const revoked: Array<EventTarget & { groupId: string }> = [];
    let text: string | undefined;
    let updatedMember = member;
    let left = false;

    switch (input.action) {
      case 'invite': {
        adminRequired(member);
        if ('error' in selection) throw selection.error;
        const added = await addParticipants(tx, group, member, viewer.userId, selection.cards);
        if (added.length) text = `${actor} added ${added.map(profile => profile.displayName).join(', ')}.`;
        break;
      }
      case 'remove':
      case 'leave': {
        if (input.action === 'remove') adminRequired(member);
        const target = input.action === 'leave' ? member : (await presentMembers(tx, groupId)).find(row => sameProfile(row, input.profile));
        if (!target) throw memberUnavailable();
        const result = await endMembership(tx, group, target);
        extras.push(target, ...result.closed);
        revoked.push({ ...eventTarget(target), groupId });
        left = target.id === member.id;
        if (!result.archived) {
          text = left ? `${actor} left the group.` : `${actor} removed ${target.profile.displayName}.`;
        }
        break;
      }
      case 'promote': {
        adminRequired(member);
        const target = (await presentMembers(tx, groupId)).find(row => sameProfile(row, input.profile));
        if (!target) throw memberUnavailable();
        if (target.role === 'member') {
          await tx.update(groupMemberships).set({ role: 'admin' }).where(eq(groupMemberships.id, target.id));
          text = `${actor} made ${target.profile.displayName} an admin.`;
        }
        break;
      }
      case 'cancel': {
        adminRequired(member);
        const [invite] = await tx.update(groupInvitations).set({ status: 'canceled', resolvedAt: new Date() }).where(and(
          pending(groupId), eq(groupInvitations.id, input.inviteId),
        )).returning();
        if (!invite) throw inviteUnavailable();
        extras.push(invite);
        break;
      }
      case 'edit': {
        adminRequired(member);
        const changes: { name?: string | null; photoId?: string | null } = {};
        if (input.name !== undefined && input.name !== group.name) changes.name = input.name;
        if (input.photoId !== undefined && input.photoId !== group.photoId) {
          if (input.photoId) await bindChatAttachments(tx, viewer, [input.photoId], undefined, { groupId, messageId: null });
          if (group.photoId) {
            await tx.update(groupAttachments).set({ groupId: null, createdAt: new Date(0) })
              .where(and(eq(groupAttachments.id, group.photoId), eq(groupAttachments.groupId, groupId)));
          }
          changes.photoId = input.photoId;
        }
        if (Object.keys(changes).length) {
          await tx.update(groupConversations).set(changes).where(eq(groupConversations.id, groupId));
          text = changes.name !== undefined
            ? changes.name ? `${actor} named the group ${changes.name}.` : `${actor} removed the group name.`
            : `${actor} updated the group photo.`;
        }
        break;
      }
      case 'mute': {
        if (input.muted !== member.muted) {
          await tx.update(groupMemberships).set({ muted: input.muted }).where(eq(groupMemberships.id, member.id));
          updatedMember = { ...member, muted: input.muted };
        }
        return {
          group: await groupSummary(tx, group, updatedMember),
          accounts: [eventTarget(member)], revoked,
        };
      }
      case 'report': {
        const report = { reason: input.reason, details: input.details ?? null, status: 'open', updatedAt: new Date() };
        await tx.insert(directMessageReports).values({
          ...report, channelId: groupId, conversationType: 'group', reporterUserId: viewer.userId,
          reporterProfileId: viewer.ref.id, reporterProfileType: viewer.ref.type,
        }).onConflictDoUpdate({
          target: [directMessageReports.reporterProfileId, directMessageReports.reporterProfileType, directMessageReports.channelId],
          set: report,
        });
        return { group: await groupSummary(tx, group, member), accounts: [], revoked };
      }
    }
    if (text) await appendMessage(tx, group, viewer, { kind: 'system', text });
    const details = left ? null : await groupSummary(tx, await lockGroup(tx, groupId, 'share'), updatedMember);
    return { group: details, accounts: await notifyGroup(tx, groupId, extras), revoked };
  });
  if (outcome.accounts.length) emit(outcome.accounts, outcome.revoked);
  return { group: outcome.group };
}

export function loadGroupAttachment(groupId: string, id: string, ref: GroupProfileRef): Promise<Attachment> {
  return db.transaction(async tx => {
    const { group, member } = await groupAccess(tx, groupId, ref, 'share');
    const [record] = await tx.select({ attachment: groupAttachments }).from(groupAttachments)
      .leftJoin(groupMessages, and(eq(groupMessages.id, groupAttachments.messageId), eq(groupMessages.groupId, group.id)))
      .where(and(eq(groupAttachments.id, id), eq(groupAttachments.groupId, group.id),
        or(group.photoId === id ? eq(groupAttachments.id, id) : undefined, gte(groupMessages.sequence, member.joinSequence)),
      ));
    if (!record) throw new ApiError(404, 'group_attachment_unavailable', 'This attachment is no longer available.');
    return record.attachment;
  });
}
