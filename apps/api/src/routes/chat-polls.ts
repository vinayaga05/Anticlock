import { and, eq, isNull, sql } from 'drizzle-orm';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import {
  chatPollChoicesSchema,
  chatRichPayloadSchema,
  groupProfileRefSchema,
  type ChatPoll,
  type ChatPollResults,
  type GroupProfileRef,
} from '@anticlock/contracts';
import { db } from '../db/client.js';
import { chatPollVotes } from '../db/chatPollSchema.js';
import { groupConversations, groupMemberships, groupMessages } from '../db/groupChatSchema.js';
import { ApiError, httpError } from '../lib/httpError.js';
import { loadDirectChatShare } from '../messages/directChatShares.js';
import { requireAuth, type AppEnv } from '../middleware/auth.js';
import { resolveOwnedPublisher } from '../publishing/publisher.js';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
const uuid = z.string().uuid();
const parameters = z.object({
  type: z.enum(['group', 'direct']),
  conversationId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
  messageId: uuid,
}).refine(value => value.type === 'direct' || uuid.safeParse(value.conversationId).success, 'Invalid group ID.');
type PollAddress = z.infer<typeof parameters>;

const voteSchema = z.object({ viewerProfile: groupProfileRefSchema, choices: chatPollChoicesSchema });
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

  const [record] = await tx.select({ payload: groupMessages.payload, sequence: groupMessages.sequence, joined: groupMemberships.joinSequence })
    .from(groupMessages)
    .innerJoin(groupMemberships, eq(groupMemberships.groupId, group.id))
    .where(and(
      eq(groupMessages.groupId, group.id), eq(groupMessages.id, address.messageId),
      eq(groupMemberships.profileId, viewer.id), eq(groupMemberships.profileType, viewer.type),
      isNull(groupMemberships.leftAt),
    ));
  if (!record || record.sequence < record.joined) throw unavailable();
  return pollFrom(record.payload);
}

async function pollResults(userId: string, address: PollAddress, viewer: GroupProfileRef, choices?: number[]): Promise<ChatPollResults> {
  if (address.type === 'group') await resolveOwnedPublisher(userId, viewer);
  const direct = address.type === 'direct'
    ? pollFrom((await loadDirectChatShare(userId, address.conversationId, viewer, address.messageId))?.payload)
    : null;

  return db.transaction(async tx => {
    const poll = direct ?? await groupPoll(tx, address, viewer);
    const scope = and(
      eq(chatPollVotes.conversationType, address.type),
      eq(chatPollVotes.conversationId, address.conversationId),
      eq(chatPollVotes.messageId, address.messageId),
    );
    if (choices) {
      if ((!poll.multiple && choices.length > 1) || choices.some(choice => choice >= poll.options.length)) {
        throw new ApiError(400, 'chat_poll_invalid_options', 'Choose valid options for this poll.');
      }
      const key = `chat-polls:${address.type}:${address.conversationId}:${address.messageId}`;
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
      if (choices.length === 0) {
        await tx.delete(chatPollVotes).where(and(scope,
          eq(chatPollVotes.voterProfileId, viewer.id), eq(chatPollVotes.voterProfileType, viewer.type),
        ));
      } else {
        await tx.insert(chatPollVotes).values({
          conversationType: address.type, conversationId: address.conversationId, messageId: address.messageId,
          voterProfileType: viewer.type, voterProfileId: viewer.id, choices,
        }).onConflictDoUpdate({
          target: [
            chatPollVotes.conversationType, chatPollVotes.conversationId, chatPollVotes.messageId,
            chatPollVotes.voterProfileType, chatPollVotes.voterProfileId,
          ],
          set: { choices, updatedAt: new Date() },
        });
      }
    }
    const votes = await tx.select({
      profileId: chatPollVotes.voterProfileId,
      profileType: chatPollVotes.voterProfileType,
      choices: chatPollVotes.choices,
    }).from(chatPollVotes).where(scope);
    return {
      counts: poll.options.map((_, index) => votes.filter(vote => vote.choices.includes(index)).length),
      voterCount: votes.length,
      choices: votes.find(vote => vote.profileId === viewer.id && vote.profileType === viewer.type)?.choices ?? [],
    };
  });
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
  return c.json(await pollResults(c.get('auth').sub, route(c), input.viewerProfile, input.choices));
});
