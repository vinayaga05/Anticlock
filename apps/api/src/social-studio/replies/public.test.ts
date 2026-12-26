import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import {
  checkPublicReply,
  checkYoutubeAuthor,
  PublicReplyError,
  verifyPostedReply,
  writePublicReply,
  type PublicReplySource,
} from './public.js';

const secret = 'fixture-app-secret';
const credentials = {
  access: 'fixture-business-token',
  pageAccess: 'fixture-page-token',
  principal: 'fixture-owner',
};
const facebook: PublicReplySource = {
  provider: 'facebook',
  accountId: '123',
  postId: '123_500',
  commentId: '500_12',
  parentId: null,
  postAliases: ['500'],
  credentials,
};
const instagram: PublicReplySource = {
  provider: 'instagram',
  accountId: '701',
  postId: '703',
  commentId: '709',
  parentId: null,
  credentials,
};
const youtube: PublicReplySource = {
  provider: 'youtube',
  accountId: 'UC_youtube',
  postId: 'video_id',
  commentId: 'top_comment',
  youtubeThreadId: 'different_thread_id',
  parentId: null,
  credentials,
};
const isFailure = (kind: PublicReplyError['kind']) => (error: unknown) =>
  error instanceof PublicReplyError && error.kind === kind;

function setupMeta(t: TestContext) {
  const environment = {
    SOCIAL_STUDIO_FACEBOOK_ENABLED: 'true',
    SOCIAL_STUDIO_INSTAGRAM_ENABLED: 'true',
    SOCIAL_STUDIO_META_APP_ID: '555',
    SOCIAL_STUDIO_META_APP_SECRET: secret,
    SOCIAL_STUDIO_FACEBOOK_CONFIG_ID: '791',
    SOCIAL_STUDIO_INSTAGRAM_CONFIG_ID: '792',
    SOCIAL_STUDIO_WEB_ORIGIN: 'https://studio.example',
    SOCIAL_STUDIO_TOKEN_KEY: 'a'.repeat(64),
  };
  for (const [key, value] of Object.entries(environment)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }
}

test('Facebook checks can_comment, addresses the exact comment, and identifies the posted reply', async (t) => {
  setupMeta(t);
  let writes = 0;
  const proof = createHmac('sha256', secret).update(credentials.pageAccess).digest('hex');
  t.mock.method(globalThis, 'fetch', async (url: URL, request: RequestInit) => {
    assert.equal(url.origin, 'https://graph.facebook.com');
    assert.equal(new Headers(request.headers).get('authorization'), 'Bearer ' + credentials.pageAccess);
    assert.equal(request.redirect, 'error');
    assert.ok(!url.href.includes(credentials.pageAccess));
    if (request.method === 'POST') {
      assert.match(url.pathname, /^\/v\d+\.\d+\/500_12\/comments$/);
      const body = request.body as URLSearchParams;
      assert.equal(body.get('message'), 'An approved public reply');
      assert.equal(body.get('appsecret_proof'), proof);
      writes++;
      return Response.json({ id: '500_13' });
    }
    assert.equal(url.searchParams.get('appsecret_proof'), proof);
    if (url.pathname.endsWith('/500_13')) {
      return Response.json({ id: '500_13', from: { id: '123' }, parent: { id: '500_12' } });
    }
    assert.match(url.searchParams.get('fields') ?? '', /can_comment/);
    return Response.json({ id: '500_12', can_comment: true, parent: { id: '500' } });
  });
  await checkPublicReply(facebook);
  assert.equal(writes, 0);
  assert.deepEqual(await writePublicReply(facebook, 'An approved public reply'), { remoteId: '500_13' });
  assert.deepEqual(await verifyPostedReply(facebook, '500_13'), { remoteId: '500_13' });
  assert.equal(writes, 1);
});

test('Facebook rejects private, hidden, or otherwise ineligible comments and mismatched parents', async (t) => {
  setupMeta(t);
  const node = { id: facebook.commentId, can_comment: true };
  const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ ...node, is_private: true }),
  );
  for (const comment of [
    { ...node, is_private: true },
    { ...node, is_hidden: true },
    { ...node, can_comment: false },
    { ...node, id: 'another_comment' },
    { ...node, parent: { id: 'not_a_tracked_parent' } },
  ]) {
    fetchMock.mock.mockImplementation(async () => Response.json(comment));
    await assert.rejects(checkPublicReply(facebook), isFailure('blocked'));
  }
});

test('Instagram only replies to matching media owned by the connected account', async (t) => {
  setupMeta(t);
  let ownedBy = instagram.accountId;
  let enabled = true;
  let targetMedia = instagram.postId;
  let writes = 0;
  t.mock.method(globalThis, 'fetch', async (url: URL, request: RequestInit) => {
    assert.equal(new Headers(request.headers).get('authorization'), 'Bearer ' + credentials.access);
    if (request.method === 'POST') {
      assert.ok(url.pathname.endsWith('/709/replies'));
      assert.equal((request.body as URLSearchParams).get('message'), 'A public IG reply');
      writes++;
      return Response.json({ id: '718' });
    }
    if (url.pathname.endsWith('/703')) {
      return Response.json({ id: '703', owner: { id: ownedBy }, is_comment_enabled: enabled });
    }
    return Response.json({ id: '709', media: { id: targetMedia }, hidden: false });
  });
  await checkPublicReply(instagram);
  assert.deepEqual(await writePublicReply(instagram, 'A public IG reply'), { remoteId: '718' });
  ownedBy = '713';
  await assert.rejects(checkPublicReply(instagram), isFailure('blocked'));
  ownedBy = instagram.accountId;
  enabled = false;
  await assert.rejects(checkPublicReply(instagram), isFailure('blocked'));
  enabled = true;
  targetMedia = 'another_media_id';
  await assert.rejects(checkPublicReply(instagram), isFailure('blocked'));
  await assert.rejects(checkPublicReply({ ...instagram, parentId: '731' }), isFailure('blocked'));
  assert.equal(writes, 1);
});

function threadItem({
  videoId = youtube.postId,
  channelId = youtube.accountId,
  canReply = true,
  root = youtube.commentId,
} = {}) {
  return {
    id: youtube.youtubeThreadId,
    snippet: {
      videoId,
      channelId,
      isPublic: true,
      canReply,
      topLevelComment: {
        id: root,
        snippet: { videoId, channelId },
      },
    },
  };
}

test('YouTube uses the retained thread ID for eligibility and the original comment ID to send', async (t) => {
  const units: number[] = [];
  const source = {
    ...youtube,
    takeYoutubeQuota: async (cost: number) => {
      units.push(cost);
      return true;
    },
  };
  const authorComment = {
    id: youtube.commentId,
    snippet: {
      videoId: youtube.postId,
      channelId: youtube.accountId,
      authorChannelId: { value: 'UC_verified' },
    },
  };
  const reply = {
    id: 'top_comment.reply_id',
    snippet: {
      ...authorComment.snippet,
      authorChannelId: { value: youtube.accountId },
      parentId: youtube.commentId,
    },
  };
  t.mock.method(globalThis, 'fetch', async (url: URL, request: RequestInit) => {
    assert.equal(url.origin, 'https://youtube.googleapis.com');
    assert.equal(new Headers(request.headers).get('authorization'), 'Bearer ' + credentials.access);
    if (request.method === 'POST') {
      assert.equal(url.pathname, '/youtube/v3/comments');
      assert.deepEqual(JSON.parse(request.body as string), {
        snippet: { parentId: 'top_comment', textOriginal: 'A public YouTube reply' },
      });
      return Response.json(reply);
    }
    if (url.pathname.endsWith('/commentThreads')) {
      assert.equal(url.searchParams.get('id'), 'different_thread_id');
      return Response.json({ items: [threadItem()] });
    }
    return Response.json({
      items: [url.searchParams.get('id') === authorComment.id ? authorComment : reply],
    });
  });
  assert.equal(await checkYoutubeAuthor(source), 'UC_verified');
  await checkPublicReply(source);
  assert.deepEqual(await writePublicReply(source, 'A public YouTube reply'), { remoteId: reply.id });
  assert.deepEqual(await verifyPostedReply(source, reply.id), { remoteId: reply.id });
  assert.deepEqual(units, [1, 1, 50, 1]);
});

test('YouTube legacy lookup verifies root, channel, video and canReply, without silently rerouting nested replies', async (t) => {
  const legacy = { ...youtube, youtubeThreadId: undefined };
  let canReply = true;
  let videoId = youtube.postId;
  let channelId = youtube.accountId;
  const calls: URL[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    calls.push(url);
    if (url.searchParams.get('id')) return new Response(null, { status: 404 });
    if (!url.searchParams.get('pageToken')) {
      return Response.json({ items: [threadItem({ root: 'other' })], nextPageToken: 'page_two' });
    }
    return Response.json({ items: [threadItem({ canReply, videoId, channelId })] });
  });
  await checkPublicReply(legacy);
  assert.equal(calls.length, 3);
  assert.equal(calls[1].searchParams.get('videoId'), youtube.postId);
  assert.equal(calls[2].searchParams.get('pageToken'), 'page_two');
  canReply = false;
  await assert.rejects(checkPublicReply(legacy), isFailure('blocked'));
  canReply = true;
  videoId = 'other_video';
  await assert.rejects(checkPublicReply(legacy), isFailure('blocked'));
  videoId = youtube.postId;
  channelId = 'UC_other_channel';
  await assert.rejects(checkPublicReply(legacy), isFailure('blocked'));
  const before = calls.length;
  await assert.rejects(checkPublicReply({ ...legacy, parentId: 'different_root' }), isFailure('blocked'));
  await assert.rejects(
    writePublicReply({ ...legacy, parentId: 'different_root' }, 'text'),
    isFailure('blocked'),
  );
  assert.equal(calls.length, before);
});

test('only explicit provider limits are retryable after dispatch and unknown receipts go to review', async (t) => {
  setupMeta(t);
  const providerBody = { error: { code: 613, message: 'private provider message' } };
  const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
    Response.json(providerBody, { status: 429, headers: { 'Retry-After': '71' } }),
  );
  await assert.rejects(writePublicReply(facebook, 'Approved reply'), (error: unknown) => {
    assert.ok(error instanceof PublicReplyError);
    assert.equal(error.kind, 'retry');
    assert.equal(error.retryAfterSeconds, 71);
    assert.doesNotMatch(error.message, /private provider message/);
    return true;
  });
  fetchMock.mock.mockImplementation(async () => Response.json({ error: { code: 190 } }, { status: 400 }));
  await assert.rejects(writePublicReply(facebook, 'Approved reply'), isFailure('needs_reconnect'));
  fetchMock.mock.mockImplementation(async () => Response.json(providerBody, { status: 502 }));
  await assert.rejects(writePublicReply(facebook, 'Approved reply'), isFailure('needs_review'));
  await assert.rejects(checkPublicReply(facebook), isFailure('retry'));
  fetchMock.mock.mockImplementation(async () => {
    throw new Error('private fixture transport text');
  });
  await assert.rejects(writePublicReply(facebook, 'Approved reply'), isFailure('needs_review'));
  fetchMock.mock.mockImplementation(async () => Response.json({ id: 'accepted_known' }));
  await assert.rejects(writePublicReply(youtube, 'Approved reply'), (error: unknown) => {
    assert.ok(error instanceof PublicReplyError);
    assert.equal(error.kind, 'needs_review');
    assert.equal(error.remoteId, 'accepted_known');
    return true;
  });
});

test('invalid IDs and a depleted YouTube reply budget prevent network calls', async (t) => {
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    requests++;
    throw new Error('Unexpected network call');
  });
  await assert.rejects(
    writePublicReply({ ...facebook, commentId: '..' }, 'Approved reply'),
    isFailure('blocked'),
  );
  await assert.rejects(
    writePublicReply({ ...instagram, commentId: 'malicious/path' }, 'Approved reply'),
    isFailure('blocked'),
  );
  await assert.rejects(
    writePublicReply({ ...youtube, takeYoutubeQuota: async () => false }, 'Approved reply'),
    isFailure('retry'),
  );
  assert.equal(requests, 0);
});
