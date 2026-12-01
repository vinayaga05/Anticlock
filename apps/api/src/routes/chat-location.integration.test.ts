import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Hono } from 'hono';
import type { GroupProfileRef } from '@anticlock/contracts';

const enabled = Boolean(process.env.TEST_DATABASE_URL);
if (enabled) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

test('live group locations have an explicit start, bounded audience, and terminal stop and expiry', { skip: !enabled }, async t => {
  const [
    { sql }, { signToken }, { groupChatRoutes }, { chatLocationRoutes },
  ] = await Promise.all([
    import('../db/client.js'), import('../lib/auth.js'), import('./group-chat.js'), import('./chat-location.js'),
  ]);
  const ids = Array.from({ length: 4 }, () => randomUUID());
  const [owner, peer, invitee, outsider] = ids as [string, string, string, string];
  const prior = process.env.KNOCK_GROUP_CHAT_CREATE_ALLOWLIST;
  process.env.KNOCK_GROUP_CHAT_CREATE_ALLOWLIST = owner;
  const tokens = new Map<string, string>();
  const app = new Hono().route('/groups', groupChatRoutes).route('/locations', chatLocationRoutes);
  const profile = (id: string): GroupProfileRef => ({ id, type: 'personal' });
  t.after(async () => {
    if (prior === undefined) delete process.env.KNOCK_GROUP_CHAT_CREATE_ALLOWLIST;
    else process.env.KNOCK_GROUP_CHAT_CREATE_ALLOWLIST = prior;
    await sql`DELETE FROM group_conversations WHERE creator_profile_id IN ${sql(ids)}`;
    await sql`DELETE FROM profile_follows WHERE follower_profile_id IN ${sql(ids)} OR followed_profile_id IN ${sql(ids)}`;
    await sql`DELETE FROM mobile_users WHERE id IN ${sql(ids)}`;
    await sql.end();
  });
  for (const id of ids) {
    const session = randomUUID();
    await sql`INSERT INTO mobile_users(id, phone, display_name) VALUES (${id}, ${id}, 'Location QA')`;
    await sql`INSERT INTO mobile_auth_sessions(id, user_id, expires_at) VALUES (${session}, ${id}, now() + interval '1 hour')`;
    tokens.set(id, await signToken({ sub: id, sid: session, name: 'Location QA', email: '', roles: [], kind: 'mobile' }));
  }
  await sql`INSERT INTO profile_follows(follower_profile_id, follower_profile_type, followed_profile_id, followed_profile_type, status, accepted_at)
    VALUES (${owner}, 'personal', ${peer}, 'personal', 'accepted', now())`;

  const get = (id: string, path: string) => app.request(`${path}?profileId=${id}&profileType=personal`, {
    headers: { Authorization: `Bearer ${tokens.get(id)}` },
  });
  const post = (id: string, path: string, value: object) => app.request(path, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokens.get(id)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ viewerProfile: profile(id), ...value }),
  });
  const json = async (request: Promise<Response>, status = 200) => {
    const response = await request;
    const data = await response.json();
    assert.equal(response.status, status, JSON.stringify(data));
    return data;
  };
  const update = (id: string, token: string, value: object) => app.request(`/locations/${id}/point`, {
    method: 'POST',
    headers: { 'x-live-location-writer': token, 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  });
  const sharePrepare = (scope: { type: 'group-draft'; requestId: string } | { type: 'group'; conversationId: string }) =>
    json(post(owner, '/locations/prepare', { scope, durationMinutes: 15 }), 201);
  const point = (latitude: number, recordedAt = new Date().toISOString()) => ({ latitude, longitude: 80, accuracy: 10, recordedAt });

  const requestId = randomUUID();
  const payload = await sharePrepare({ type: 'group-draft', requestId });
  const live = `/locations/${payload.sessionId}`;
  assert.equal((await get(owner, live)).status, 404, 'a staged share has no audience');
  const draft = {
    requestId, participants: [profile(peer), profile(invitee)],
    message: { clientMessageId: randomUUID(), payload },
  };
  const created = await json(post(owner, '/groups', draft));
  const group = `/groups/${created.group.id}`;
  const retried = await json(post(owner, '/groups', draft));
  assert.equal(created.message.id, retried.message.id, 'first share is idempotent');
  assert.deepEqual(created.message.payload, payload);
  assert.equal((await json(get(peer, live))).point, null, 'location collection starts only after confirmation');
  assert.equal((await get(invitee, live)).status, 404);
  assert.equal((await get(outsider, live)).status, 404);
  assert.equal((await post(peer, live + '/activate', {})).status, 404);
  const { token } = await json(post(owner, live + '/activate', {}));
  assert.equal((await update(payload.sessionId, 'x'.repeat(43), point(13))).status, 404);
  const sample = point(13);
  assert.equal((await update(payload.sessionId, token, sample)).status, 204);
  assert.deepEqual((await json(get(peer, live))).point, sample);
  assert.equal((await update(payload.sessionId, token, point(15, '2001-01-01T00:00:00.000Z'))).status, 204);
  assert.deepEqual((await json(get(peer, live))).point, sample, 'the latest point survives delayed samples');
  assert.deepEqual(await json(get(peer, '/groups/unread')), { unreadCount: 1 });
  const [pushes] = await sql`SELECT count(*)::int AS count FROM notifications WHERE data->>'conversationId' = ${created.group.id}`;
  assert.equal(pushes!.count, 1, 'point updates produce no new messages and no new pushes');
  const [push] = await sql`SELECT data FROM notifications WHERE data->>'conversationId' = ${created.group.id}`;
  assert.equal(JSON.stringify(push!.data).includes('latitude'), false);

  const requests = (await json(get(invitee, '/groups'))).requests;
  await json(post(invitee, `/groups/requests/${requests[0].id}`, { action: 'accept' }));
  assert.equal((await get(invitee, live)).status, 404, 'late joiners cannot see this share');
  await json(post(owner, group + '/manage', { action: 'remove', profile: profile(peer) }));
  assert.equal((await get(peer, live)).status, 404);
  await json(post(owner, group + '/manage', { action: 'invite', participants: [profile(peer)] }));
  assert.equal((await get(peer, live)).status, 404, 'rejoining does not restore the old share');

  const sendAnother = async () => {
    const prepared = await sharePrepare({ type: 'group', conversationId: created.group.id });
    await json(post(owner, group + '/messages', { clientMessageId: randomUUID(), payload: prepared }));
    const path = `/locations/${prepared.sessionId}`;
    const writer = await json(post(owner, path + '/activate', {}));
    assert.equal((await update(prepared.sessionId, writer.token, point(12))).status, 204);
    return { path, id: prepared.sessionId as string, token: writer.token as string };
  };
  await json(post(owner, live + '/stop', {}));
  await json(post(owner, live + '/stop', {}));
  assert.ok([404, 410].includes((await update(payload.sessionId, token, point(14))).status));
  const [stopped] = await sql`SELECT point, writer_hash FROM chat_live_locations WHERE id = ${payload.sessionId}`;
  assert.deepEqual(stopped, { point: null, writer_hash: null });

  const expiring = await sendAnother();
  await sql`UPDATE chat_live_locations SET expires_at = now() - interval '1 second' WHERE id = ${expiring.id}`;
  const expired = await json(get(peer, expiring.path));
  assert.equal(expired.status, 'ended');
  assert.equal(expired.point, null);
  assert.ok([404, 410].includes((await update(expiring.id, expiring.token, point(15))).status));
  const [scrubbed] = await sql`SELECT point, writer_hash FROM chat_live_locations WHERE id = ${expiring.id}`;
  assert.deepEqual(scrubbed, { point: null, writer_hash: null });

  const signedOut = await sendAnother();
  await sql`UPDATE mobile_auth_sessions SET revoked_at = now() WHERE user_id = ${owner}`;
  assert.equal((await json(get(peer, signedOut.path))).point, null);
  assert.ok([404, 410].includes((await update(signedOut.id, signedOut.token, point(17))).status));
  const replacementSession = randomUUID();
  await sql`INSERT INTO mobile_auth_sessions(id, user_id, expires_at) VALUES (${replacementSession}, ${owner}, now() + interval '1 hour')`;
  tokens.set(owner, await signToken({ sub: owner, sid: replacementSession, name: 'Location QA', email: '', roles: [], kind: 'mobile' }));
  assert.ok([404, 410].includes((await post(owner, signedOut.path + '/activate', {})).status), 'a revoked session stays ended after sign-in');

  const leaving = await sendAnother();
  await json(post(owner, group + '/manage', { action: 'leave' }));
  assert.equal((await json(get(peer, leaving.path))).status, 'ended');
  assert.equal((await json(get(peer, leaving.path))).point, null);
  assert.ok([404, 410].includes((await update(leaving.id, leaving.token, point(16))).status));
});
