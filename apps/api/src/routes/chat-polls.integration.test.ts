import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Hono } from 'hono';

const database = process.env.TEST_DATABASE_URL;
if (database) process.env.DATABASE_URL = database;

test('chat polls preserve votes and access when authors append choices', { skip: !database }, async t => {
  const [{ sql }, { signToken }, { groupChatRoutes }, { chatPollRoutes }] = await Promise.all([
    import('../db/client.js'), import('../lib/auth.js'), import('./group-chat.js'), import('./chat-polls.js'),
  ]);
  const [owner, member, other, outsider] = Array.from({ length: 4 }, () => randomUUID());
  const profiles = [owner, member, other, outsider];
  const memberAvatar = 'https://example.test/knock-poll-member.png';
  const allowlist = process.env.KNOCK_GROUP_CHAT_CREATE_ALLOWLIST;
  process.env.KNOCK_GROUP_CHAT_CREATE_ALLOWLIST = owner!;
  const tokens = new Map<string, string>();
  const groups = '/v1/messages/groups';
  const directId = `knock-poll-direct-${randomUUID()}`;
  const app = new Hono().route(groups, groupChatRoutes).route('/v1/messages/polls', chatPollRoutes);

  t.after(async () => {
    if (allowlist === undefined) delete process.env.KNOCK_GROUP_CHAT_CREATE_ALLOWLIST;
    else process.env.KNOCK_GROUP_CHAT_CREATE_ALLOWLIST = allowlist;
    await sql`DELETE FROM chat_poll_votes WHERE voter_profile_id IN ${sql(profiles as string[])}`;
    await sql`DELETE FROM chat_poll_added_options WHERE (conversation_type = 'direct' AND conversation_id = ${directId})
      OR (conversation_type = 'group' AND conversation_id IN (SELECT id::text FROM group_conversations WHERE creator_profile_id = ${owner!}))`;
    await sql`DELETE FROM direct_chat_shares WHERE channel_id = ${directId}`;
    await sql`DELETE FROM group_conversations WHERE creator_profile_id = ${owner!}`;
    await sql`DELETE FROM profile_follows WHERE follower_profile_id IN ${sql(profiles as string[])}`;
    await sql`DELETE FROM profile_blocks WHERE blocker_profile_id IN ${sql(profiles as string[])}`;
    await sql`DELETE FROM mobile_user_blocks WHERE blocker_mobile_user_id IN ${sql(profiles as string[])}`;
    await sql`DELETE FROM mobile_users WHERE id IN ${sql(profiles as string[])}`;
    await sql.end();
  });
  for (const id of profiles as string[]) {
    const sessionId = randomUUID();
    await sql`INSERT INTO mobile_users (id, phone, display_name, avatar_url)
      VALUES (${id}, ${id}, 'Knock Poll QA', ${id === member ? memberAvatar : null})`;
    await sql`INSERT INTO mobile_auth_sessions (id, user_id, expires_at) VALUES (${sessionId}, ${id}, now() + interval '1 hour')`;
    tokens.set(id, await signToken({ sub: id, sid: sessionId, kind: 'mobile', name: 'Knock Poll QA', email: '', roles: [] }));
  }
  await sql`INSERT INTO profile_follows(follower_profile_id, follower_profile_type, followed_profile_id, followed_profile_type, status, accepted_at) VALUES
    (${owner!}, 'personal', ${member!}, 'personal', 'accepted', now()), (${owner!}, 'personal', ${other!}, 'personal', 'accepted', now())`;

  const ref = (id: string) => ({ id, type: 'personal' as const });
  const voter = (id: string, choices: number[], votedAt: string) => ({
    profile: { ...ref(id), displayName: 'Knock Poll QA', avatarUrl: id === member ? memberAvatar : null },
    choices,
    votedAt,
  });
  const voteTime = (data: { voters: Array<ReturnType<typeof voter>> }, id: string) => {
    const vote = data.voters.find(entry => entry.profile.id === id);
    assert.ok(vote);
    assert.ok(Number.isFinite(Date.parse(vote.votedAt)));
    assert.equal(vote.votedAt, new Date(vote.votedAt).toISOString());
    return vote.votedAt;
  };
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
  const pollOptions = ['Saturday', 'Sunday'];
  const first = await read(request(owner!, 'POST', groups, {
    requestId: randomUUID(), participants: [ref(member!), ref(other!)], message: {
      clientMessageId: randomUUID(), payload: { kind: 'poll', question: 'Meet this weekend?', options: pollOptions, multiple: false },
    },
  }));
  const group = `${groups}/${first.group.id}`;
  const poll = `/v1/messages/polls/group/${first.group.id}/${first.message.id}`;
  const append = (id: string, path: string, option: string, viewer = id) => request(id, 'POST', `${path}/options`, { option }, viewer);
  assert.equal(first.message.payload.kind, 'poll');
  assert.equal((await read(request(member!, 'GET', `${groups}/unread`))).unreadCount, 1);
  assert.deepEqual(await read(request(member!, 'GET', poll)), { options: pollOptions, canAddOptions: false, counts: [0, 0], voterCount: 0, choices: [], voters: [] });
  await read(request(outsider!, 'GET', poll), 404);
  await read(request(member!, 'GET', poll, undefined, owner!), 403);
  assert.equal((await read(append(member!, poll, 'Friday'), 403)).error.code, 'chat_poll_author_required');
  await read(append(member!, poll, 'Friday', owner!), 403);
  await read(append(outsider!, poll, 'Friday'), 404);
  await read(append(owner!, poll, ' '), 400);
  await read(append(owner!, poll, 'x'.repeat(81)), 400);
  assert.equal((await read(append(owner!, poll, ' saturday '), 409)).error.code, 'chat_poll_duplicate_option');
  await read(request(member!, 'PUT', poll, { choices: [0, 1] }), 400);
  await read(request(member!, 'PUT', poll, { choices: [3] }), 400);
  const firstVote = await read(request(member!, 'PUT', poll, { choices: [0] }));
  const firstVoteTime = voteTime(firstVote, member!);
  assert.deepEqual(firstVote, {
    options: pollOptions, canAddOptions: false, counts: [1, 0], voterCount: 1, choices: [0], voters: [voter(member!, [0], firstVoteTime)],
  });
  assert.deepEqual(await read(request(owner!, 'GET', poll)), {
    options: pollOptions, canAddOptions: true, counts: [1, 0], voterCount: 1, choices: [], voters: [voter(member!, [0], firstVoteTime)],
  });
  await sql`INSERT INTO profile_blocks (blocker_profile_id, blocker_profile_type, blocked_profile_id, blocked_profile_type)
    VALUES (${member!}, 'personal', ${owner!}, 'personal')`;
  assert.deepEqual(await read(request(owner!, 'GET', poll)), { options: pollOptions, canAddOptions: true, counts: [1, 0], voterCount: 1, choices: [], voters: [] });
  await sql`DELETE FROM profile_blocks WHERE blocker_profile_id = ${member!} AND blocked_profile_id = ${owner!}`;
  await sql`INSERT INTO mobile_user_blocks (blocker_mobile_user_id, blocked_mobile_user_id) VALUES (${owner!}, ${member!})`;
  assert.deepEqual(await read(request(owner!, 'GET', poll)), { options: pollOptions, canAddOptions: true, counts: [1, 0], voterCount: 1, choices: [], voters: [] });
  await sql`DELETE FROM mobile_user_blocks WHERE blocker_mobile_user_id = ${owner!} AND blocked_mobile_user_id = ${member!}`;
  const changedVote = await read(request(member!, 'PUT', poll, { choices: [1] }));
  assert.deepEqual(changedVote, {
    options: pollOptions, canAddOptions: false, counts: [0, 1], voterCount: 1, choices: [1], voters: [voter(member!, [1], voteTime(changedVote, member!))],
  });
  assert.deepEqual(await read(request(member!, 'PUT', poll, { choices: [] })), { options: pollOptions, canAddOptions: false, counts: [0, 0], voterCount: 0, choices: [], voters: [] });
  assert.equal((await read(request(member!, 'GET', `${groups}/unread`))).unreadCount, 1);

  const historicalVote = await read(request(member!, 'PUT', poll, { choices: [0] }));
  await read(request(owner!, 'POST', `${group}/manage`, { action: 'remove', profile: ref(member!) }));
  await read(request(member!, 'PUT', poll, { choices: [0] }), 404);
  await read(append(member!, poll, 'Friday'), 404);
  assert.deepEqual(await read(request(other!, 'GET', poll)), {
    options: pollOptions, canAddOptions: false, counts: [1, 0], voterCount: 1, choices: [], voters: [voter(member!, [0], voteTime(historicalVote, member!))],
  });
  await read(request(owner!, 'POST', `${group}/manage`, { action: 'invite', participants: [ref(member!)] }));
  await read(request(member!, 'GET', poll), 404);
  await read(append(member!, poll, 'Friday'), 404);
  const foodOptions = ['Pizza', 'Pasta'];
  const next = await read(request(owner!, 'POST', `${group}/messages`, {
    clientMessageId: randomUUID(), payload: { kind: 'poll', question: 'What food?', options: foodOptions, multiple: true },
  }));
  const nextPoll = `/v1/messages/polls/group/${first.group.id}/${next.message.id}`;
  const [ownerVote, memberVote] = await Promise.all([
    read(request(owner!, 'PUT', nextPoll, { choices: [0, 1] })),
    read(request(member!, 'PUT', nextPoll, { choices: [1] })),
  ]);
  const multi = await read(request(other!, 'GET', nextPoll));
  multi.voters.sort((a: ReturnType<typeof voter>, b: ReturnType<typeof voter>) => a.profile.id.localeCompare(b.profile.id));
  assert.deepEqual(multi, {
    options: foodOptions, canAddOptions: false, counts: [1, 2], voterCount: 2, choices: [],
    voters: [voter(owner!, [0, 1], voteTime(ownerVote, owner!)), voter(member!, [1], voteTime(memberVote, member!))]
      .sort((a, b) => a.profile.id.localeCompare(b.profile.id)),
  });
  const earlierVoteTime = '2025-01-02T03:04:05.000Z';
  await sql`UPDATE chat_poll_votes SET updated_at = ${earlierVoteTime}::timestamptz WHERE message_id = ${next.message.id}
    AND voter_profile_id = ${owner!}`;
  const retried = await read(request(owner!, 'PUT', nextPoll, { choices: [1, 0] }));
  assert.equal(voteTime(retried, owner!), earlierVoteTime);
  const revised = await read(request(owner!, 'PUT', nextPoll, { choices: [0] }));
  const revisedTime = voteTime(revised, owner!);
  assert.ok(revisedTime > earlierVoteTime);

  const [concurrentA, concurrentB, concurrentVote] = await Promise.all([
    read(append(owner!, nextPoll, '  Salad  ')),
    read(append(owner!, nextPoll, 'Tacos')),
    read(request(other!, 'PUT', nextPoll, { choices: [0] })),
  ]);
  const extended = await read(request(member!, 'GET', nextPoll));
  assert.deepEqual(extended.options.slice(0, 2), foodOptions);
  assert.deepEqual(extended.options.slice(2).sort(), ['Salad', 'Tacos']);
  assert.deepEqual(extended.counts, [2, 1, 0, 0]);
  assert.equal(voteTime(extended, owner!), revisedTime);
  assert.equal(voteTime(extended, member!), voteTime(memberVote, member!));
  assert.equal(voteTime(extended, other!), voteTime(concurrentVote, other!));
  for (const result of [concurrentA, concurrentB, concurrentVote]) {
    assert.deepEqual(result.options, extended.options.slice(0, result.options.length));
    assert.equal(result.options.length, result.counts.length);
  }
  assert.deepEqual((await read(append(owner!, nextPoll, 'Salad'))).options, extended.options);
  assert.equal((await read(append(owner!, nextPoll, 'salad'), 409)).error.code, 'chat_poll_duplicate_option');
  const salad = extended.options.indexOf('Salad');
  const appendVote = await read(request(member!, 'PUT', nextPoll, { choices: [1, salad] }));
  assert.deepEqual(appendVote.choices, [1, salad]);
  assert.equal(appendVote.counts[salad], 1);
  await Promise.all(Array.from({ length: 5 }, (_, index) => read(append(owner!, nextPoll, `Choice ${index}`))));
  const raceForLastChoice = await Promise.all(['Last choice A', 'Last choice B'].map(option => append(owner!, nextPoll, option)));
  assert.deepEqual(raceForLastChoice.map(response => response.status).sort(), [200, 409]);
  const full = await read(request(owner!, 'GET', nextPoll));
  assert.equal(full.options.length, 10);
  assert.equal(full.canAddOptions, false);
  assert.equal((await read(append(owner!, nextPoll, 'Too many'), 409)).error.code, 'chat_poll_option_limit');
  assert.deepEqual((await read(append(owner!, nextPoll, 'Salad'))).options, full.options);

  await t.test('direct poll identities are limited to the authorized conversation', async direct => {
    const messageId = randomUUID();
    const payload = { kind: 'poll', question: 'Pick a day?', options: ['Saturday', 'Sunday'], multiple: false };
    await sql`INSERT INTO direct_chat_shares
      (id, channel_id, owner_user_id, owner_profile_type, owner_profile_id, client_message_id, text, preview, payload)
      VALUES (${messageId}, ${directId}, ${owner!}, 'personal', ${owner!}, ${randomUUID()}, '', 'Poll', ${JSON.stringify(payload)}::jsonb)`;
    const { getStreamClient } = await import('../lib/stream.js');
    const settings = ['STREAM_API_KEY', 'STREAM_API_SECRET'] as const;
    const savedSettings = settings.map(key => process.env[key]);
    for (const key of settings) process.env[key] = 'knock_poll_test';
    direct.after(() => settings.forEach((key, index) => {
      const value = savedSettings[index];
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }));
    const stream = getStreamClient();
    const channel = { id: directId, state: { members: { [owner!]: {}, [member!]: {} } } };
    direct.mock.method(stream, 'queryChannels', async (filters: { id: string; members: { $in: string[] } }) =>
      filters.id === directId && filters.members.$in.some(id => id in channel.state.members) ? [channel] : []);
    direct.mock.method(stream, 'getMessage', async (id: string) => {
      if (id !== messageId) throw Object.assign(new Error('Unknown test message'), { status: 404 });
      return { message: { id, cid: `messaging:${directId}`, user: { id: owner }, type: 'regular', knock_share_id: id } };
    });
    const directPoll = `/v1/messages/polls/direct/${directId}/${messageId}`;
    const directVote = await read(request(member!, 'PUT', directPoll, { choices: [1] }));
    const directVoteTime = voteTime(directVote, member!);
    assert.deepEqual(directVote, {
      options: pollOptions, canAddOptions: false, counts: [0, 1], voterCount: 1, choices: [1], voters: [voter(member!, [1], directVoteTime)],
    });
    assert.deepEqual(await read(request(owner!, 'GET', directPoll)), {
      options: pollOptions, canAddOptions: true, counts: [0, 1], voterCount: 1, choices: [], voters: [voter(member!, [1], directVoteTime)],
    });
    await read(append(member!, directPoll, 'Friday'), 403);
    await read(append(outsider!, directPoll, 'Friday'), 404);
    await read(append(outsider!, directPoll, 'Friday', owner!), 403);
    const appended = await read(append(owner!, directPoll, 'Friday'));
    assert.deepEqual(appended, {
      options: [...pollOptions, 'Friday'], canAddOptions: true,
      counts: [0, 1, 0], voterCount: 1, choices: [], voters: [voter(member!, [1], directVoteTime)],
    });
    await read(request(member!, 'PUT', directPoll, { choices: [1, 2] }), 400);
    assert.deepEqual((await read(request(member!, 'PUT', directPoll, { choices: [2] }))).counts, [0, 0, 1]);
    await read(request(outsider!, 'GET', directPoll), 404);
    await read(request(outsider!, 'GET', directPoll, undefined, owner!), 403);
  });
});
