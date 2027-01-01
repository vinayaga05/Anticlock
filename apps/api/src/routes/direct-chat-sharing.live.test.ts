import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { config } from 'dotenv';
import { Hono } from 'hono';

const enabled = process.env.RUN_STREAM_LIVE_TEST === '1' && Boolean(process.env.TEST_DATABASE_URL);
if (enabled) {
  config({ path: new URL('../../.env', import.meta.url), quiet: true });
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  process.env.FIREBASE_SERVICE_ACCOUNT_JSON = '';
}

function fixtureWave() {
  const sampleBytes = 320;
  const bytes = Buffer.alloc(44 + sampleBytes);
  bytes.write('RIFF');
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(8000, 24);
  bytes.writeUInt32LE(16000, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(sampleBytes, 40);
  return bytes;
}

test('private direct shares reuse one Stream message and protect audio, static pins, and polls', { skip: !enabled, timeout: 75000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'knock-direct-sharing-'));
  process.env.MEDIA_LOCAL_DIR = directory;
  process.env.MEDIA_STORAGE = 'local';
  const [{ sql }, { signToken }, { getStreamClient }, { messagesRoutes }, { chatSharingRoutes }, { chatPollRoutes }] = await Promise.all([
    import('../db/client.js'), import('../lib/auth.js'), import('../lib/stream.js'),
    import('./messages.js'), import('./chat-sharing.js'), import('./chat-polls.js'),
  ]);
  const stream = getStreamClient();
  const [owner, peer, outsider] = Array.from({ length: 3 }, () => randomUUID()) as [string, string, string];
  let channelId = '';
  const actors = [owner, peer, outsider];
  const tokens = new Map<string, string>();
  const profile = (id: string) => ({ id, type: 'personal' as const });
  t.after(async () => {
    try {
      if (channelId) await stream.channel('messaging', channelId).delete({ hard_delete: true });
      await stream.deleteUsers([owner, peer], { user: 'hard', messages: 'hard', conversations: 'hard' });
    } finally {
      try {
        await sql`DELETE FROM chat_poll_votes WHERE conversation_type = 'direct' AND conversation_id = ${channelId}`;
        await sql`DELETE FROM group_attachments WHERE owner_user_id IN ${sql(actors)}`;
        await sql`DELETE FROM direct_chat_shares WHERE owner_user_id IN ${sql(actors)}`;
        await sql`DELETE FROM profile_follows WHERE follower_profile_id IN ${sql(actors)}`;
        await sql`DELETE FROM mobile_users WHERE id IN ${sql(actors)}`;
      } finally {
        await sql.end();
        await rm(directory, { recursive: true, force: true });
      }
    }
  });
  for (const id of actors) {
    const sid = randomUUID();
    await sql`INSERT INTO mobile_users(id, phone, display_name) VALUES (${id}, ${id}, 'Knock Direct Sharing QA')`;
    await sql`INSERT INTO mobile_auth_sessions(id, user_id, expires_at) VALUES (${sid}, ${id}, now() + interval '1 hour')`;
    tokens.set(id, await signToken({ sub: id, sid, kind: 'mobile', name: 'Knock Direct Sharing QA', email: '', roles: [] }));
  }
  await sql`INSERT INTO profile_follows(follower_profile_id, follower_profile_type, followed_profile_id, followed_profile_type, status, accepted_at)
    VALUES (${owner}, 'personal', ${peer}, 'personal', 'accepted', now())`;

  const root = '/v1/messages';
  const sharing = root + '/sharing';
  const app = new Hono().route(root, messagesRoutes).route(sharing, chatSharingRoutes).route(root + '/polls', chatPollRoutes);
  const auth = (id: string) => ({ Authorization: `Bearer ${tokens.get(id)}` });
  const viewerQuery = (id: string) => `?profileId=${id}&profileType=personal`;
  const json = (id: string, path: string, input: object, method = 'POST') => app.request(path, {
    method,
    headers: { ...auth(id), 'Content-Type': 'application/json' },
    body: JSON.stringify({ viewerProfile: profile(id), ...input }),
  });
  const get = (id: string, path: string, headers?: HeadersInit) => app.request(path + viewerQuery(id), {
    headers: { ...auth(id), ...headers },
  });
  const data = async (result: Promise<Response>, status = 200) => {
    const response = await result;
    const payload = await response.json() as any;
    assert.equal(response.status, status, JSON.stringify(payload));
    return payload;
  };
  const channel = await data(json(owner, root + '/channels', { otherProfile: profile(peer) }));
  channelId = channel.channelId;
  const direct = `${sharing}/direct/${channelId}`;
  const wav = fixtureWave();
  const upload = { uploadId: randomUUID(), name: 'qa-audio.wav', mimeType: 'audio/wav', size: wav.length, kind: 'audio' };
  const staged = await data(json(owner, sharing + '/uploads', upload));
  const retried = await data(json(owner, sharing + '/uploads', upload));
  assert.equal(staged.id, retried.id);
  const form = new FormData();
  form.set('file', new File([Uint8Array.from(wav)], upload.name, { type: upload.mimeType }));
  const content = sharing + '/uploads/' + staged.id + '/content';
  await data(app.request(content + viewerQuery(outsider), { method: 'PUT', body: form, headers: auth(outsider) }), 404);
  const finalized = await data(app.request(content + viewerQuery(owner), { method: 'PUT', body: form, headers: auth(owner) }));
  assert.equal(finalized.attachment.kind, 'audio');
  const uploadAgain = await data(app.request(content + viewerQuery(owner), { method: 'PUT', body: form, headers: auth(owner) }));
  assert.equal(uploadAgain.attachment.id, finalized.attachment.id);

  const input = { clientMessageId: randomUUID(), attachmentIds: [finalized.attachment.id] };
  const [sent, replay] = await Promise.all([data(json(owner, direct, input)), data(json(owner, direct, input))]);
  assert.equal(sent.messageId, replay.messageId);
  const share = `${direct}/${sent.messageId}`;
  const open = await data(get(peer, share));
  assert.equal(open.attachments[0].name, upload.name);
  const media = share + '/media/' + open.attachments[0].id;
  const file = await get(peer, media, { Range: 'bytes=0-11' });
  assert.equal(file.status, 206);
  assert.equal(file.headers.get('Content-Type'), 'audio/wav');
  assert.equal(file.headers.get('Cache-Control'), 'private, no-store');
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), wav.subarray(0, 12));
  await data(get(outsider, media), 404);
  assert.equal((await data(get(peer, direct + '/shared'))).items.filter((item: { id: string }) => item.id === sent.messageId).length, 1);

  const pin = { kind: 'location', latitude: 12.123456, longitude: 70.654321, label: 'Synthetic fixture' };
  const map = await data(json(owner, direct, { clientMessageId: randomUUID(), payload: pin }));
  assert.deepEqual((await data(get(peer, direct + '/' + map.messageId))).payload, pin);
  const visibleMap = (await stream.getMessage(map.messageId)).message;
  assert.equal(visibleMap.text, 'Shared a location');
  assert.equal(JSON.stringify(visibleMap).includes(String(pin.latitude)), false);

  const pollBody = { kind: 'poll', question: 'Pick a date', options: ['Friday', 'Saturday'], multiple: false };
  const poll = await data(json(owner, direct, { clientMessageId: randomUUID(), payload: pollBody }));
  assert.deepEqual((await data(get(peer, direct + '/' + poll.messageId))).payload, pollBody);
  const votePath = `${root}/polls/direct/${channelId}/${poll.messageId}`;
  const unread = (await stream.getUnreadCount(owner)).total_unread_count;
  const vote = await data(json(peer, votePath, { choices: [1] }, 'PUT'));
  const votedAt = vote.voters[0]?.votedAt;
  assert.ok(Number.isFinite(Date.parse(votedAt)));
  const voters = [{ profile: { ...profile(peer), displayName: 'Knock Direct Sharing QA', avatarUrl: null }, choices: [1], votedAt }];
  assert.deepEqual(vote, { options: pollBody.options, canAddOptions: false, counts: [0, 1], voterCount: 1, choices: [1], voters });
  assert.deepEqual(await data(get(owner, votePath)), { options: pollBody.options, canAddOptions: true, counts: [0, 1], voterCount: 1, choices: [], voters });
  assert.equal((await stream.getUnreadCount(owner)).total_unread_count, unread);
  await data(get(outsider, votePath), 404);

  await sql`DELETE FROM profile_follows WHERE follower_profile_id = ${owner} AND followed_profile_id = ${peer}`;
  await data(get(peer, media), 404);
  await data(get(peer, votePath), 404);
});
