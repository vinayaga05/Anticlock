import { and, asc, desc, eq, gte, isNull, lte, or, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import {
  CHAT_POLL_MAX_OPTIONS,
  chatPollChoicesSchema,
  chatPollOptionSchema,
  chatRichPayloadSchema,
  groupProfileRefSchema,
  type ChatPoll,
  type ChatPollResults,
  type GroupProfileRef,
} from '@anticlock/contracts';
import { db } from '../db/client.js';
import { chatPollAddedOptions, chatPollVotes } from '../db/chatPollSchema.js';
import { groupConversations, groupMemberships, groupMessages } from '../db/groupChatSchema.js';
import { ApiError, httpError } from '../lib/httpError.js';
import { visibleChatParticipants } from '../messages/chatContentShareAccess.js';
import { loadDirectChatShareForAudience } from '../messages/directChatShares.js';
import { requireAuth, type AppEnv } from '../middleware/auth.js';
import { loadPublishers, publisherKey, resolveOwnedPublisher } from '../publishing/publisher.js';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
const uuid = z.string().uuid();
const parameters = z.object({
  type: z.enum(['group', 'direct']),
  conversationId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  messageId: uuid,
}).refine(value => value.type === 'direct' || uuid.safeParse(value.conversationId).success, 'Invalid group ID.');
type PollAddress = z.infer<typeof parameters>;

const voteSchema = z.object({ viewerProfile: groupProfileRefSchema, choices: chatPollChoicesSchema });
const addOptionSchema = z.object({ viewerProfile: groupProfileRefSchema, option: chatPollOptionSchema });
type PollMutation = { kind: 'vote'; choices: number[] } | { kind: 'append'; option: string };
const unavailable = () => new ApiError(404, 'chat_poll_unavailable', 'This poll is no longer available.');

function pollFrom(input: unknown): ChatPoll {
  const payload = chatRichPayloadSchema.safeParse(input);
  if (!payload.success || payload.data.kind !== 'poll') throw unavailable();
  return payload.data;
}

async function groupPoll(tx: Transaction, address: PollAddress, viewer: GroupProfileRef) {
  const [group] = await tx.select({ id: groupConversations.id }).from(groupConversations)
    .where(and(eq(groupConversations.id, address.conversationId), eq(groupConversations.status, 'active'))).for('share');
  if (!group) throw unavailable();

  const [record] = await tx.select({
    payload: groupMessages.payload,
    sequence: groupMessages.sequence,
    joined: groupMemberships.joinSequence,
    author: { userId: groupMessages.senderUserId, id: groupMessages.senderProfileId, type: groupMessages.senderProfileType },
  })
    .from(groupMessages)
    .innerJoin(groupMemberships, eq(groupMemberships.groupId, group.id))
    .where(and(
      eq(groupMessages.groupId, group.id), eq(groupMessages.id, address.messageId),
      eq(groupMessages.kind, 'message'),
      eq(groupMemberships.profileId, viewer.id), eq(groupMemberships.profileType, viewer.type),
      isNull(groupMemberships.leftAt),
    ));
  if (!record || record.sequence < record.joined) throw unavailable();
  return { poll: pollFrom(record.payload), sequence: record.sequence, author: record.author };
}

async function groupPollAudience(tx: Transaction, groupId: string, sequence: number) {
  return tx.select({ profile: groupMemberships.profile, userId: groupMemberships.userId })
    .from(groupMemberships).where(and(
      eq(groupMemberships.groupId, groupId), lte(groupMemberships.joinSequence, sequence),
      or(isNull(groupMemberships.leaveSequence), gte(groupMemberships.leaveSequence, sequence)),
    ));
}

async function pollResults(userId: string, address: PollAddress, viewer: GroupProfileRef, mutation?: PollMutation): Promise<ChatPollResults> {
  if (address.type === 'group') await resolveOwnedPublisher(userId, viewer);
  const direct = address.type === 'direct'
    ? await loadDirectChatShareForAudience(userId, address.conversationId, viewer, address.messageId)
    : null;

  const result = await db.transaction(async tx => {
    const access = direct
      ? {
          poll: pollFrom(direct.share.payload), audience: direct.audience,
          author: { userId: direct.share.ownerUserId, id: direct.share.ownerProfileId, type: direct.share.ownerProfileType },
        }
      : await groupPoll(tx, address, viewer);
    const { poll, author } = access;
    const isAuthor = author.userId === userId && author.id === viewer.id && author.type === viewer.type;
    if (mutation?.kind === 'append' && !isAuthor) {
      throw new ApiError(403, 'chat_poll_author_required', 'Only the poll author can add an option.');
    }
    const key = `chat-polls:${address.type}:${address.conversationId}:${address.messageId}`;
    // Keep the choice list and vote snapshot consistent across concurrent appends and votes.
    await tx.execute(mutation
      ? sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`
      : sql`SELECT pg_advisory_xact_lock_shared(hashtextextended(${key}, 0))`);
    const added = await tx.select({ label: chatPollAddedOptions.label }).from(chatPollAddedOptions).where(and(
      eq(chatPollAddedOptions.conversationType, address.type),
      eq(chatPollAddedOptions.conversationId, address.conversationId),
      eq(chatPollAddedOptions.messageId, address.messageId),
    )).orderBy(asc(chatPollAddedOptions.optionIndex));
    const options = [...poll.options, ...added.map(row => row.label)];
    if (mutation?.kind === 'append') {
      const { option } = mutation;
      // Retrying an identical append returns the already updated poll.
      if (!added.some(row => row.label === option)) {
        if (options.some(label => label.toLowerCase() === option.toLowerCase())) {
          throw new ApiError(409, 'chat_poll_duplicate_option', 'Enter a different answer for this poll.');
        }
        if (options.length >= CHAT_POLL_MAX_OPTIONS) {
          throw new ApiError(409, 'chat_poll_option_limit', `A poll can have up to ${CHAT_POLL_MAX_OPTIONS} options.`);
        }
        await tx.insert(chatPollAddedOptions).values({
          conversationType: address.type, conversationId: address.conversationId, messageId: address.messageId,
          optionIndex: options.length, label: option,
        });
        options.push(option);
      }
    }

    const voteScope = and(
      eq(chatPollVotes.conversationType, address.type),
      eq(chatPollVotes.conversationId, address.conversationId),
      eq(chatPollVotes.messageId, address.messageId),
    );
    if (mutation?.kind === 'vote') {
      const { choices } = mutation;
      if ((!poll.multiple && choices.length > 1) || choices.some(choice => choice >= options.length)) {
        throw new ApiError(400, 'chat_poll_invalid_options', 'Choose valid options for this poll.');
      }
      if (choices.length === 0) {
        await tx.delete(chatPollVotes).where(and(voteScope,
          eq(chatPollVotes.voterProfileId, viewer.id), eq(chatPollVotes.voterProfileType, viewer.type),
        ));
      } else {
        const voteTime = sql`clock_timestamp()`;
        await tx.insert(chatPollVotes).values({
          conversationType: address.type, conversationId: address.conversationId, messageId: address.messageId,
          voterProfileType: viewer.type, voterProfileId: viewer.id, choices,
          updatedAt: voteTime,
        }).onConflictDoUpdate({
          target: [
            chatPollVotes.conversationType, chatPollVotes.conversationId, chatPollVotes.messageId,
            chatPollVotes.voterProfileType, chatPollVotes.voterProfileId,
          ],
          set: { choices, updatedAt: voteTime },
          // Retrying the same set, even in a different order, is not a new vote.
          setWhere: sql`NOT (${chatPollVotes.choices} @> excluded.choices AND ${chatPollVotes.choices} <@ excluded.choices)`,
        });
      }
    }
    const votes = await tx.select({
      profile: { id: chatPollVotes.voterProfileId, type: chatPollVotes.voterProfileType },
      choices: chatPollVotes.choices,
      updatedAt: chatPollVotes.updatedAt,
    }).from(chatPollVotes).where(voteScope)
      .orderBy(desc(chatPollVotes.updatedAt), asc(chatPollVotes.voterProfileType), asc(chatPollVotes.voterProfileId));
    const voteKeys = new Set(votes.map(vote => publisherKey(vote.profile)));
    const summary = {
      options,
      canAddOptions: isAuthor && options.length < CHAT_POLL_MAX_OPTIONS,
      counts: options.map((_, index) => votes.filter(vote => vote.choices.includes(index)).length),
      voterCount: votes.length,
      choices: votes.find(vote => publisherKey(vote.profile) === publisherKey(viewer))?.choices ?? [],
    };
    if (!votes.length) return { summary, visibleVotes: [] };

    const audience = 'audience' in access
      ? access.audience
      : await groupPollAudience(tx, address.conversationId, access.sequence);
    const voters = audience.filter(member => voteKeys.has(publisherKey(member.profile)));
    const visible = await visibleChatParticipants(tx, { profile: viewer, userId }, voters);
    const visibleKeys = new Set(visible.map(member => publisherKey(member.profile)));
    return { summary, visibleVotes: votes.filter(vote => visibleKeys.has(publisherKey(vote.profile))) };
  });
  const profiles = await loadPublishers(result.visibleVotes.map(vote => vote.profile));
  const voters = result.visibleVotes.flatMap(vote => {
    const publisher = profiles.get(publisherKey(vote.profile));
    if (!publisher) return [];
    const { displayName, avatarUrl } = publisher;
    return [{ profile: { ...vote.profile, displayName, avatarUrl }, choices: vote.choices, votedAt: vote.updatedAt.toISOString() }];
  });
  return { ...result.summary, voters };
}

export const chatPollRoutes = new Hono<AppEnv>();
chatPollRoutes.use('*', requireAuth, async (c, next) => {
  if (c.get('auth').kind !== 'mobile') throw new ApiError(403, 'forbidden', 'Mobile session required.');
  c.header('Cache-Control', 'private, no-store');
  await next();
});
chatPollRoutes.onError((error, c) => {
  const safe = 'query' in error ? new Error('Could not load poll data.') : error;
  const { status, body } = httpError(safe, 'chat-polls');
  return c.json(body, status);
});

const route = (c: Context<AppEnv>) => parameters.parse(c.req.param());
const path = '/:type/:conversationId/:messageId';
chatPollRoutes.get(path, async c => {
  const viewer = groupProfileRefSchema.parse({ id: c.req.query('profileId'), type: c.req.query('profileType') });
  return c.json(await pollResults(c.get('auth').sub, route(c), viewer));
});
chatPollRoutes.put(path, bodyLimit({ maxSize: 2048 }), async c => {
  const input = voteSchema.parse(await c.req.json().catch(() => ({})));
  return c.json(await pollResults(c.get('auth').sub, route(c), input.viewerProfile, { kind: 'vote', choices: input.choices }));
});
chatPollRoutes.post(`${path}/options`, bodyLimit({ maxSize: 2048 }), async c => {
  const input = addOptionSchema.parse(await c.req.json().catch(() => ({})));
  return c.json(await pollResults(c.get('auth').sub, route(c), input.viewerProfile, { kind: 'append', option: input.option }));
});
