import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { Hono } from 'hono';
import type { ChatContentShareRequest, ChatContentShareResponse } from '@anticlock/contracts';

const database = process.env.TEST_DATABASE_URL;
if (database) process.env.DATABASE_URL = database;

test('shares reference-only Clips and Flash posts with eligible direct and group recipients', { skip: !database, timeout: 30000 }, async t => {
  process.env.MEDIA_STORAGE = 'local';
  process.env.STREAM_API_KEY = 'knock-share-local-test';
  process.env.STREAM_API_SECRET = 'knock-share-local-test';
  process.env.KNOCK_GROUP_CHAT_CREATE_ENABLED = 'true';
  const [{ sql }, { signToken }, { getStreamClient }, { chatSharingRoutes }, { groupChatRoutes }, { contentMobileRoutes }, { profileChannelId }] = await Promise.all([
    import('../db/client.js'), import('../lib/auth.js'), import('../lib/stream.js'), import('./chat-sharing.js'),
    import('./group-chat.js'), import('./content.js'), import('../messages/StreamChatService.js'),
  ]);
  const author = randomUUID();
  const follower = randomUUID();
  const peer = randomUUID();
  const blocked = randomUUID();
  const actors = [author, follower, peer, blocked];
  const flashId = randomUUID();
  const clipId = randomUUID();
  const videoId = randomUUID();
  const profile = (id: string) => ({ id, type: 'personal' as const });
  t.after(async () => {
    try {
      await sql`DELETE FROM group_conversations WHERE creator_profile_id = ${author}`;
      await sql`DELETE FROM direct_chat_shares WHERE owner_user_id = ${author}`;
      await sql`DELETE FROM profile_blocks WHERE blocker_profile_id IN ${sql(actors)}`;
      await sql`DELETE FROM profile_follows WHERE follower_profile_id IN ${sql(actors)}`;
      await sql`DELETE FROM mobile_users WHERE id IN ${sql(actors)}`;
      await sql`DELETE FROM media_assets WHERE id = ${videoId}`;
    } finally {
      await sql.end();
    }
  });

  // Use real API, auth, membership, privacy and storage. Stub the external Stream
  // transport so send failures and retry recovery are deterministic.
  type StreamMessage = { id: string; text: string; type?: string; user_id: string; knock_share_id?: string };
  type StoredMessage = StreamMessage & { type: string; cid: string; user: { id: string } };
  type ChannelData = { members?: string[]; profile_members?: unknown; welcome_message_sent?: boolean; frozen?: boolean };
  const channels = new Map<string, ChannelData>();
  const messages = new Map<string, StoredMessage>();
  let failNextContent = false;
  function channel(id: string, data: ChannelData) {
    return {
      id, data, state: {
        members: Object.fromEntries((data.members ?? []).map(accountId => [accountId, {}])),
        messages: [],
      },
      create: async () => { if (!channels.has(id)) channels.set(id, data); },
      addMembers: async () => undefined,
      updatePartial: async ({ set }: { set: ChannelData }) => { Object.assign(data, set); },
      show: async () => undefined,
      sendMessage: async (message: StreamMessage) => {
        if (message.knock_share_id && failNextContent) {
          failNextContent = false;
          throw Object.assign(new Error('Simulated transport request failure'), { status: 503, code: 'not_found' });
        }
        if (messages.has(message.id)) throw Object.assign(new Error('Duplicate message'), { status: 409 });
        messages.set(message.id, { ...message, type: message.type ?? 'regular', cid: `messaging:${id}`, user: { id: message.user_id } });
      },
    };
  }
  const stream = getStreamClient();
  t.mock.method(stream, 'upsertUsers', async () => undefined);
  t.mock.method(stream, 'channel', (_type: string, id: string, data: ChannelData) => channel(id, channels.get(id) ?? data));
  t.mock.method(stream, 'queryChannels', async (filters: { id: string; members: { $in: string[] } }) => {
    const data = channels.get(filters.id);
    return data?.members?.some(id => filters.members.$in.includes(id)) ? [channel(filters.id, data)] : [];
  });
  t.mock.method(stream, 'getMessage', async (id: string) => {
    const message = messages.get(id);
    if (!message) throw Object.assign(new Error('Message missing'), { status: 404 });
    return { message };
  });

  const tokens = new Map<string, string>();
  for (const actor of actors) {
    const sid = randomUUID();
    await sql`INSERT INTO mobile_users(id, phone, display_name) VALUES (${actor}, ${actor}, 'Share Test')`;
    await sql`INSERT INTO mobile_auth_sessions(id, user_id, expires_at) VALUES (${sid}, ${actor}, now() + interval '1 hour')`;
    tokens.set(actor, await signToken({ sub: actor, sid, name: 'Share Test', email: '', roles: [], kind: 'mobile' }));
  }
  await sql`INSERT INTO profile_follows(follower_profile_id, follower_profile_type, followed_profile_id, followed_profile_type, status, accepted_at)
    VALUES (${follower}, 'personal', ${author}, 'personal', 'accepted', now()), (${author}, 'personal', ${peer}, 'personal', 'accepted', now()),
      (${author}, 'personal', ${blocked}, 'personal', 'accepted', now())`;
  await sql`INSERT INTO profile_blocks(blocker_profile_id, blocker_profile_type, blocked_profile_id, blocked_profile_type)
    VALUES (${blocked}, 'personal', ${author}, 'personal')`;
  await sql`INSERT INTO media_assets(id, kind, storage_provider, storage_key, bucket, mime_type, byte_size, access_level, processing_status, moderation_status)
    VALUES (${videoId}, 'video', 'local', ${`public/share-test/${videoId}.mp4`}, 'public-media', 'video/mp4', 1000, 'public', 'ready', 'approved')`;
  await sql`INSERT INTO content_posts(id, created_by_mobile_user_id, author_mobile_user_id, format, media_type, caption, media_ids, duplicate_cluster_id, status, visibility)
    VALUES (${flashId}, ${author}, ${author}, 'flash', 'text', 'Original Flash caption', '[]'::jsonb, ${flashId}, 'published', 'public'),
      (${clipId}, ${author}, ${author}, 'clip', 'video', 'Original Clip caption', ${JSON.stringify([videoId])}::jsonb, ${clipId}, 'published', 'followers')`;
  const groups = '/v1/messages/groups';
  const sharing = '/v1/messages/sharing';
  const content = '/v1/content/posts';
  const app = new Hono().route(groups, groupChatRoutes).route(sharing, chatSharingRoutes).route('/v1/content', contentMobileRoutes);
  function request(userId: string, path: string, body?: object) {
    return app.request(path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${tokens.get(userId)}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify({ viewerProfile: profile(userId), ...body }) : undefined,
    });
  }
  async function response<T>(requestPromise: Promise<Response>, status = 200) {
    const res = await requestPromise;
    const result = await res.json() as T;
    assert.equal(res.status, status, JSON.stringify(result));
    return result;
  }

  const created = await response<{ group: { id: string } }>(request(author, groups, {
    requestId: randomUUID(), participants: [profile(follower), profile(peer)], name: 'Share group',
  }));
  const followerChannel = profileChannelId(profile(author), profile(follower));
  const fresh = { kind: 'profile', profile: profile(follower) } as const;
  const blockedRecipient = { kind: 'profile', profile: profile(blocked) } as const;
  const groupRecipient = { kind: 'group', conversationId: created.group.id } as const;
  const share = (input: Omit<ChatContentShareRequest, 'viewerProfile'>) => response<ChatContentShareResponse>(request(author, `${sharing}/content`, input));
  const flash = { kind: 'flash', id: flashId } as const;
  const clip = { kind: 'clip', id: clipId } as const;
  const batch = { requestId: randomUUID(), item: flash, caption: 'Take a look', recipients: [fresh, groupRecipient, blockedRecipient] };

  failNextContent = true;
  const partial = await share(batch);
  assert.deepEqual(partial.results.map(result => [result.status, result.status === 'failed' && result.retryable]), [
    ['failed', true], ['sent', false], ['failed', false],
  ]);
  assert.match(JSON.stringify(partial.results[0]), /Could not send this share/);
  const retry = await share({ ...batch, recipients: [fresh] });
  const [delivered] = retry.results;
  assert.equal(delivered?.status, 'sent');
  assert.deepEqual((await share(batch)).results.slice(0, 2), [delivered, partial.results[1]]);
  assert.equal([...messages.values()].filter(message => message.knock_share_id).length, 1);
  if (delivered?.status !== 'sent') assert.fail('Expected a delivered direct share');
  assert.equal(messages.get(delivered.messageId)?.text, 'Take a look\nShared Knock content');
  assert.equal(JSON.stringify(messages.get(delivered.messageId)).includes(flashId), false, 'Stream only carries an opaque share marker');
  const directShare = `${sharing}/direct/${followerChannel}/${delivered.messageId}`;
  const read = await response<{ payload: unknown; attachments: unknown[] }>(request(follower, `${directShare}?profileId=${follower}&profileType=personal`));
  assert.deepEqual(read.payload, { kind: 'knock', item: flash });
  assert.deepEqual(read.attachments, []);
  await response(request(blocked, `${directShare}?profileId=${blocked}&profileType=personal`), 404);
  const recent = { kind: 'direct', conversationId: followerChannel } as const;
  const clipBatch = { requestId: randomUUID(), item: clip, recipients: [recent, groupRecipient] };
  const [clipShare, duplicateTap] = await Promise.all([share(clipBatch), share(clipBatch)]);
  assert.deepEqual(clipShare.results.map(result => result.status), ['sent', 'failed']);
  assert.deepEqual(duplicateTap, clipShare, 'simultaneous sends share the original message ID');
  assert.equal([...messages.values()].filter(message => message.knock_share_id).length, 2);
  await response(request(peer, `${content}/${clipId}`), 404);
  assert.equal((await request(follower, `${content}/${clipId}`)).headers.get('Cache-Control'), 'private, no-store');
  const visible = await response<{ post: { id: string; format: string; caption: string; shareCount: number } }>(request(follower, `${content}/${clipId}`));
  assert.deepEqual([visible.post.id, visible.post.format, visible.post.caption], [clipId, 'clip', 'Original Clip caption']);
  assert.equal(visible.post.shareCount, 1, 'only the first confirmed direct delivery increments the counter');
  await sql`UPDATE content_posts SET visibility = 'only_me' WHERE id = ${clipId}`;
  await response(request(follower, `${content}/${clipId}`), 404);
  await response(request(peer, `${content}/${flashId}`));
  await sql`UPDATE content_posts SET status = 'removed' WHERE id = ${flashId}`;
  await response(request(peer, `${content}/${flashId}`), 404);
  assert.equal((await share({ requestId: randomUUID(), item: flash, recipients: [groupRecipient] })).results[0]?.status, 'failed');
  assert.deepEqual((await share({ ...batch, recipients: [groupRecipient] })).results[0], partial.results[1], 'retries acknowledge existing delivery even if the post was removed');
  const groupThread = await response<{ messages: Array<{ payload: unknown }> }>(request(peer, `${groups}/${created.group.id}/messages?profileId=${peer}&profileType=personal`));
  assert.deepEqual(groupThread.messages.map(message => message.payload), [{ kind: 'knock', item: flash }]);
  await sql`UPDATE content_posts SET visibility = 'public' WHERE id = ${clipId}`;
  const groupClip = { requestId: randomUUID(), item: clip, recipients: [groupRecipient] };
  assert.equal((await share(groupClip)).results[0]?.status, 'sent');
  assert.equal((await share(groupClip)).results[0]?.status, 'sent');
  const [{ shareCount }] = await sql`SELECT share_count AS "shareCount" FROM content_posts WHERE id = ${clipId}`;
  assert.equal(shareCount, 2, 'new group delivery counts once despite a replay');
});
