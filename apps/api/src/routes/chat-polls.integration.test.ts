import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Hono } from 'hono';

const database = process.env.TEST_DATABASE_URL;
if (database) process.env.DATABASE_URL = database;

test('group polls synchronize votes and enforce active membership and history bounds', { skip: !database }, async t => {
  const [{ sql }, { signToken }, { groupChatRoutes }, { chatPollRoutes }] = await Promise.all([
    import('../db/client.js'), import('../lib/auth.js'), import('./group-chat.js'), import('./chat-polls.js'),
  ]);
  const [owner, member, other, outsider] = Array.from({ length: 4 }, () => randomUUID());
  const profiles = [owner, member, other, outsider];
  const allowlist = process.env.KNOCK_GROUP_CHAT_CREATE_ALLOWLIST;
  process.env.KNOCK_GROUP_CHAT_CREATE_ALLOWLIST = owner!;
  const tokens = new Map<string, string>();
  const groups = '/v1/messages/groups';
  const app = new Hono().route(groups, groupChatRoutes).route('/v1/messages/polls', chatPollRoutes);

  t.after(async () => {
    if (allowlist === undefined) delete process.env.KNOCK_GROUP_CHAT_CREATE_ALLOWLIST;
    else process.env.KNOCK_GROUP_CHAT_CREATE_ALLOWLIST = allowlist;
    await sql`DELETE FROM chat_poll_votes WHERE voter_profile_id IN ${sql(profiles as string[])}`;
    await sql`DELETE FROM group_conversations WHERE creator_profile_id = ${owner!}`;
    await sql`DELETE FROM profile_follows WHERE follower_profile_id IN ${sql(profiles as string[])}`;
    await sql`DELETE FROM mobile_users WHERE id IN ${sql(profiles as string[])}`;
    await sql.end();
  });
  for (const id of profiles as string[]) {
    const sessionId = randomUUID();
    await sql`INSERT INTO mobile_users (id, phone, display_name) VALUES (${id}, ${id}, 'Knock Poll QA')`;
    await sql`INSERT INTO mobile_auth_sessions (id, user_id, expires_at) VALUES (${sessionId}, ${id}, now() + interval '1 hour')`;
    tokens.set(id, await signToken({ sub: id, sid: sessionId, kind: 'mobile', name: 'Knock Poll QA', email: '', roles: [] }));
  }
  await sql`INSERT INTO profile_follows(follower_profile_id, follower_profile_type, followed_profile_id, followed_profile_type, status, accepted_at) VALUES
    (${owner!}, 'personal', ${member!}, 'personal', 'accepted', now()), (${owner!}, 'personal', ${other!}, 'personal', 'accepted', now())`;

  const ref = (id: string) => ({ id, type: 'personal' as const });
  const request = (id: string, method: string, path: string, body?: object, viewer = id) =>
    app.request(path + (method === 'GET' ? `?profileId=${viewer}&profileType=personal` : ''), {
      method,
      headers: { Authorization: `Bearer ${tokens.get(id)}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify({ viewerProfile: ref(viewer), ...body }) : undefined,
    });
  const read = async (response: Promise<Response>, status = 200) => {
    const result = await response;
    const data = await result.json() as any;
    assert.equal(result.status, status, JSON.stringify(data));
    return data;
  };
  const first = await read(request(owner!, 'POST', groups, {
    requestId: randomUUID(), participants: [ref(member!), ref(other!)], message: {
      clientMessageId: randomUUID(), payload: { kind: 'poll', question: 'Meet this weekend?', options: ['Saturday', 'Sunday'], multiple: false },
    },
  }));
  const group = `${groups}/${first.group.id}`;
  const poll = `/v1/messages/polls/group/${first.group.id}/${first.message.id}`;
  assert.equal(first.message.payload.kind, 'poll');
  assert.equal((await read(request(member!, 'GET', `${groups}/unread`))).unreadCount, 1);
  assert.deepEqual(await read(request(member!, 'GET', poll)), { counts: [0, 0], voterCount: 0, choices: [] });
  await read(request(outsider!, 'GET', poll), 404);
  await read(request(member!, 'GET', poll, undefined, owner!), 403);
  await read(request(member!, 'PUT', poll, { choices: [0, 1] }), 400);
  await read(request(member!, 'PUT', poll, { choices: [3] }), 400);
  assert.deepEqual(await read(request(member!, 'PUT', poll, { choices: [0] })), { counts: [1, 0], voterCount: 1, choices: [0] });
  assert.deepEqual(await read(request(owner!, 'GET', poll)), { counts: [1, 0], voterCount: 1, choices: [] });
  assert.deepEqual(await read(request(member!, 'PUT', poll, { choices: [1] })), { counts: [0, 1], voterCount: 1, choices: [1] });
  assert.deepEqual(await read(request(member!, 'PUT', poll, { choices: [] })), { counts: [0, 0], voterCount: 0, choices: [] });
  assert.equal((await read(request(member!, 'GET', `${groups}/unread`))).unreadCount, 1);

  await read(request(owner!, 'POST', `${group}/manage`, { action: 'remove', profile: ref(member!) }));
  await read(request(member!, 'PUT', poll, { choices: [0] }), 404);
  await read(request(owner!, 'POST', `${group}/manage`, { action: 'invite', participants: [ref(member!)] }));
  await read(request(member!, 'GET', poll), 404);
  const next = await read(request(owner!, 'POST', `${group}/messages`, {
    clientMessageId: randomUUID(), payload: { kind: 'poll', question: 'What food?', options: ['Pizza', 'Pasta'], multiple: true },
  }));
  const nextPoll = `/v1/messages/polls/group/${first.group.id}/${next.message.id}`;
  await Promise.all([
    read(request(owner!, 'PUT', nextPoll, { choices: [0, 1] })),
    read(request(member!, 'PUT', nextPoll, { choices: [1] })),
  ]);
  assert.deepEqual(await read(request(other!, 'GET', nextPoll)), { counts: [1, 2], voterCount: 2, choices: [] });
});
