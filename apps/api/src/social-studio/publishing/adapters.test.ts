import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { randomUUID } from 'node:crypto';
import {
  publishingPreview,
  type StudioAsset,
  type StudioDraft,
  type StudioPlan,
} from '@anticlock/contracts/social-studio';
import { graphVersion } from '../oauth/config.js';
import { facebook, instagram } from './meta.js';
import { DeliveryError, send, type Context, type Result } from './transport.js';
import { youtube } from './youtube.js';

const image: StudioAsset = {
  id: randomUUID(),
  mime: 'image/jpeg',
  width: 1080,
  height: 1080,
  byteSize: 12,
  durationMs: null,
};
const reel: StudioAsset = {
  id: randomUUID(),
  mime: 'video/mp4',
  width: 1080,
  height: 1920,
  byteSize: 24,
  durationMs: 10000,
};
const youtubePlan = {
  platform: 'youtube',
  format: 'Video',
  title: 'Video title',
  text: 'Channel description',
  tags: 'studio, new release',
  category: '22',
  visibility: 'unlisted',
  madeForKids: false,
} as const;
const mediaBase = 'https://private-r2.example/media/';
const uploadId = 'opaque-session-fixture';
const uploadLocation = 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=' + uploadId;
const videoId = 'studioVID01';

function context(
  t: TestContext,
  plan: StudioPlan & { platform: Context['provider'] },
  assets: StudioAsset[],
) {
  const config: Record<string, string> = {
    SOCIAL_STUDIO_TOKEN_KEY: 'ab'.repeat(32),
    SOCIAL_STUDIO_META_APP_ID: '711234',
    SOCIAL_STUDIO_META_APP_SECRET: 'fixture-meta-secret',
    SOCIAL_STUDIO_INSTAGRAM_CONFIG_ID: '812345',
    SOCIAL_STUDIO_FACEBOOK_CONFIG_ID: '912345',
    SOCIAL_STUDIO_WEB_ORIGIN: 'https://studio.example',
    SOCIAL_STUDIO_FACEBOOK_ENABLED: 'true',
    SOCIAL_STUDIO_INSTAGRAM_ENABLED: 'true',
  };
  const previous = Object.fromEntries(Object.keys(config).map((key) => [key, process.env[key]]));
  Object.assign(process.env, config);
  t.after(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  const draft: StudioDraft = {
    id: randomUUID(),
    version: 2,
    updatedAt: '2026-12-26T09:00:00Z',
    assets,
    content: { title: 'Shared title', text: 'Shared caption', plans: [plan] },
  };
  const preview = publishingPreview(draft, plan.platform);
  assert.ok(preview);
  assert.deepEqual(preview.issues, []);
  const fences: boolean[] = [];
  const ctx: Context = {
    id: randomUUID(),
    provider: plan.platform,
    external: plan.platform === 'youtube' ? 'UCSampleChannel' : '164123',
    credentials: { access: 'authorized-account', pageAccess: 'page-credential', principal: 'authorizer' },
    assets,
    preview,
    progress: {},
    uncertain: false,
    before: async (final) => {
      fences.push(final);
    },
    media: async (asset) => ({
      bytes: async () => Buffer.alloc(asset.byteSize, 7),
      url: async () => mediaBase + asset.id + '?X-Amz-Signature=short-lived-fixture',
    }),
  };
  return { ctx, fences };
}

type Handler = (url: URL, request: RequestInit) => Response | Promise<Response>;
function script(t: TestContext, ...handlers: Handler[]) {
  let step = 0;
  t.mock.method(globalThis, 'fetch', async (url: RequestInfo | URL, request: RequestInit = {}) => {
    const handle = handlers[step++];
    assert.ok(handle, 'Unexpected call to ' + new URL(String(url)).origin);
    assert.equal(request.redirect, 'manual');
    return handle(new URL(String(url)), request);
  });
  return () => assert.equal(step, handlers.length);
}

async function apply(ctx: Context, adapter: (context: Context) => Promise<Result>, state: Result['state']) {
  const result = await adapter(ctx);
  assert.equal(result.state, state);
  ctx.progress = result.progress;
  return result;
}

test('Facebook stages images in order before one Page post and checks its final status', async (t) => {
  const { ctx, fences } = context(t, { platform: 'facebook', format: 'Feed', text: 'Page caption' }, [
    image,
    { ...image, id: randomUUID() },
  ]);
  const stage =
    (id: string): Handler =>
    (url, request) => {
      assert.equal(url.href, 'https://graph.facebook.com/' + graphVersion + '/' + ctx.external + '/photos');
      assert.equal(new Headers(request.headers).get('authorization'), 'Bearer page-credential');
      assert.equal(request.method, 'POST');
      const form = request.body as FormData;
      assert.equal(form.get('published'), 'false');
      assert.equal((form.get('source') as File).size, 12);
      return Response.json({ id });
    };
  const done = script(
    t,
    stage('101'),
    stage('102'),
    (url, request) => {
      assert.ok(url.pathname.endsWith('/feed'));
      const form = request.body as FormData;
      assert.equal(form.get('message'), 'Page caption');
      assert.deepEqual(JSON.parse(String(form.get('attached_media'))), [
        { media_fbid: '101' },
        { media_fbid: '102' },
      ]);
      return Response.json({ id: '164123_901' });
    },
    (url) => {
      assert.ok(url.pathname.endsWith('/164123_901'));
      assert.equal(url.searchParams.get('fields'), 'id,is_published,permalink_url');
      return Response.json({ id: '164123_901', is_published: false });
    },
    () => {
      return Response.json({
        id: '164123_901',
        is_published: true,
        permalink_url: 'https://www.facebook.com/shop/posts/901',
      });
    },
  );
  await apply(ctx, facebook, 'uploaded');
  await apply(ctx, facebook, 'uploaded');
  await apply(ctx, facebook, 'submitted');
  await apply(ctx, facebook, 'submitted');
  assert.equal((await apply(ctx, facebook, 'published')).url, 'https://www.facebook.com/shop/posts/901');
  assert.deepEqual(fences, [false, false, true]);
  done();
});

test('Facebook finds the Page story for a photo when creation returns only a photo ID', async (t) => {
  const { ctx, fences } = context(t, { platform: 'facebook', format: 'Feed' }, [image]);
  const done = script(
    t,
    (url, request) => {
      assert.ok(url.pathname.endsWith('/photos'));
      assert.equal((request.body as FormData).get('caption'), 'Shared caption');
      return Response.json({ id: '111' });
    },
    (url) => {
      assert.equal(url.searchParams.get('fields'), 'id,page_story_id,link');
      return Response.json({ id: '111', page_story_id: '164123_902' });
    },
    (url) => {
      assert.ok(url.pathname.endsWith('/164123_902'));
      return Response.json({ id: '164123_902', is_published: true });
    },
  );
  await apply(ctx, facebook, 'submitted');
  await apply(ctx, facebook, 'submitted');
  assert.equal((await apply(ctx, facebook, 'published')).url, 'https://www.facebook.com/164123_902');
  assert.deepEqual(fences, [true]);
  done();
});

test('Facebook polls a submitted feed video until both encoding and publishing complete', async (t) => {
  const { ctx, fences } = context(t, { platform: 'facebook', format: 'Feed' }, [reel]);
  const done = script(
    t,
    (url, request) => {
      assert.equal(
        url.href,
        'https://graph-video.facebook.com/' + graphVersion + '/' + ctx.external + '/videos',
      );
      assert.equal((request.body as FormData).get('description'), 'Shared caption');
      return Response.json({ id: '700' });
    },
    (url) => {
      assert.equal(url.searchParams.get('fields'), 'id,status');
      return Response.json({
        id: '700',
        status: { video_status: 'ready', publishing_phase: { publish_status: 'draft' } },
      });
    },
    () => {
      return Response.json({
        id: '700',
        status: { video_status: 'ready', publishing_phase: { publish_status: 'published' } },
      });
    },
  );
  await apply(ctx, facebook, 'submitted');
  await apply(ctx, facebook, 'processing');
  assert.equal((await apply(ctx, facebook, 'published')).url, 'https://www.facebook.com/watch/?v=700');
  assert.deepEqual(fences, [true]);
  done();
});

test('Facebook resumes a Reel at its reported offset and reconciles a lost publish reply', async (t) => {
  const { ctx, fences } = context(t, { platform: 'facebook', format: 'Reel' }, [reel]);
  const uploadUrl = 'https://rupload.facebook.com/video-upload/711';
  const done = script(
    t,
    (url, request) => {
      assert.ok(url.pathname.endsWith('/video_reels'));
      assert.equal((request.body as FormData).get('upload_phase'), 'start');
      return Response.json({ video_id: '711', upload_url: uploadUrl });
    },
    () => {
      return Response.json({
        id: '711',
        status: {
          video_status: 'uploading',
          uploading_phase: { status: 'in_progress', bytes_transfered: 5 },
        },
      });
    },
    (url, request) => {
      assert.equal(url.href, uploadUrl);
      const headers = new Headers(request.headers);
      assert.equal(headers.get('offset'), '5');
      assert.equal(headers.get('file_size'), '24');
      assert.equal(headers.get('authorization'), 'OAuth page-credential');
      assert.equal((request.body as Uint8Array).length, 19);
      return Response.json({ success: true });
    },
    (url, request) => {
      assert.ok(url.pathname.endsWith('/video_reels'));
      const form = request.body as FormData;
      assert.equal(form.get('upload_phase'), 'finish');
      assert.equal(form.get('video_state'), 'PUBLISHED');
      assert.equal(form.get('video_id'), '711');
      throw new TypeError('Connection lost');
    },
    (url, request) => {
      assert.ok(url.pathname.endsWith('/711'));
      assert.equal(request.method, undefined);
      return Response.json({
        id: '711',
        status: { video_status: 'ready', publishing_phase: { publish_status: 'published' } },
      });
    },
  );
  await apply(ctx, facebook, 'processing');
  await apply(ctx, facebook, 'uploaded');
  await assert.rejects(facebook(ctx), { kind: 'review' });
  ctx.uncertain = true;
  assert.equal((await apply(ctx, facebook, 'published')).url, 'https://www.facebook.com/reel/711');
  assert.deepEqual(fences, [false, false, true]);
  done();
});

test('Facebook accepts a missing offset only before the first upload attempt', async (t) => {
  const { ctx } = context(t, { platform: 'facebook', format: 'Reel' }, [reel]);
  const uploadUrl = 'https://rupload.facebook.com/video-upload/712';
  const noOffset = () => Response.json({
    id: '712', status: { video_status: 'uploading', uploading_phase: { status: 'in_progress' } },
  });
  let savedProgress: Context['progress'] | undefined;
  ctx.before = async (final, progress) => {
    assert.equal(final, false);
    savedProgress = progress;
  };
  const done = script(t,
    () => Response.json({ video_id: '712', upload_url: uploadUrl }),
    noOffset,
    (url, request) => {
      assert.equal(url.href, uploadUrl);
      assert.equal(new Headers(request.headers).get('offset'), '0');
      assert.ok(savedProgress);
      assert.equal(savedProgress.reelUploadFresh, undefined);
      throw new TypeError('Connection lost during upload');
    },
    noOffset,
  );
  await apply(ctx, facebook, 'processing');
  assert.equal(ctx.progress.reelUploadFresh, true);
  await assert.rejects(facebook(ctx), { kind: 'retry' });
  assert.ok(savedProgress);
  ctx.progress = savedProgress;
  await assert.rejects(facebook(ctx), { kind: 'review' });
  done();
});

test('Instagram publishes the ordered carousel using the Unified Login host', async (t) => {
  const squareVideo = { ...reel, width: 1080, height: 1080 };
  const { ctx, fences } = context(t, { platform: 'instagram', format: 'Post' }, [image, squareVideo]);
  const child =
    (id: string, asset: StudioAsset): Handler =>
    (url, request) => {
      assert.equal(url.href, 'https://graph.facebook.com/' + graphVersion + '/' + ctx.external + '/media');
      assert.equal(new Headers(request.headers).get('authorization'), 'Bearer authorized-account');
      const body = JSON.parse(String(request.body));
      assert.equal(body.is_carousel_item, 'true');
      assert.equal(body.caption, undefined);
      assert.equal(
        body[asset.mime === 'video/mp4' ? 'video_url' : 'image_url'],
        mediaBase + asset.id + '?X-Amz-Signature=short-lived-fixture',
      );
      assert.equal(body.media_type, asset.mime === 'video/mp4' ? 'VIDEO' : undefined);
      return Response.json({ id });
    };
  const lookup =
    (id: string, status_code = 'FINISHED'): Handler =>
    (url) => {
      assert.ok(url.pathname.endsWith('/' + id));
      assert.equal(url.searchParams.get('fields'), 'status_code');
      return Response.json({ id, status_code });
    };
  const done = script(
    t,
    child('501', image),
    lookup('501'),
    child('502', squareVideo),
    lookup('502', 'IN_PROGRESS'),
    lookup('502'),
    (url, request) => {
      assert.ok(url.pathname.endsWith('/media'));
      const body = JSON.parse(String(request.body));
      assert.equal(body.media_type, 'CAROUSEL');
      assert.equal(body.children, '501,502');
      assert.equal(body.caption, 'Shared caption');
      return Response.json({ id: '503' });
    },
    lookup('503'),
    (url, request) => {
      assert.ok(url.pathname.endsWith('/media_publish'));
      assert.equal(JSON.parse(String(request.body)).creation_id, '503');
      return Response.json({ id: '504' });
    },
    (url) => {
      assert.ok(url.pathname.endsWith('/504'));
      return Response.json({ id: '504', permalink: 'https://www.instagram.com/p/ABC1/' });
    },
  );
  await apply(ctx, instagram, 'processing');
  await apply(ctx, instagram, 'uploaded');
  await apply(ctx, instagram, 'processing');
  await apply(ctx, instagram, 'processing');
  await apply(ctx, instagram, 'uploaded');
  await apply(ctx, instagram, 'processing');
  await apply(ctx, instagram, 'submitted');
  assert.equal((await apply(ctx, instagram, 'published')).url, 'https://www.instagram.com/p/ABC1/');
  assert.deepEqual(fences, [false, false, false, true]);
  done();
});

test('Instagram reconciles the existing Reel container after an ambiguous publish', async (t) => {
  const { ctx, fences } = context(t, { platform: 'instagram', format: 'Reel', coverMs: 4000 }, [reel]);
  const done = script(
    t,
    (url, request) => {
      assert.ok(url.pathname.endsWith('/media'));
      const body = JSON.parse(String(request.body));
      assert.equal(body.media_type, 'REELS');
      assert.equal(body.thumb_offset, '4000');
      return Response.json({ id: '601' });
    },
    () => Response.json({ id: '601', status_code: 'FINISHED' }),
    () => {
      return new Response(null, { status: 503 });
    },
    (url) => {
      assert.ok(url.pathname.endsWith('/601'));
      return Response.json({ id: '601', status_code: 'PUBLISHED' });
    },
  );
  await apply(ctx, instagram, 'processing');
  await assert.rejects(instagram(ctx), { kind: 'review' });
  ctx.uncertain = true;
  const result = await apply(ctx, instagram, 'review');
  assert.match(result.detail ?? '', /published container without a media ID/i);
  assert.deepEqual(fences, [false, true]);
  done();
});

test('YouTube resumes a durable upload session after a lost response and verifies the channel and visibility', async (t) => {
  const { ctx, fences } = context(t, youtubePlan, [reel]);
  const done = script(
    t,
    (url, request) => {
      assert.equal(url.searchParams.get('uploadType'), 'resumable');
      const data = JSON.parse(String(request.body));
      assert.deepEqual(data.snippet, {
        title: 'Video title',
        description: 'Channel description',
        categoryId: '22',
        tags: ['studio', 'new release'],
      });
      assert.deepEqual(data.status, { privacyStatus: 'unlisted', selfDeclaredMadeForKids: false });
      return new Response(null, { headers: { location: uploadLocation, 'x-guploader-uploadid': uploadId } });
    },
    (url, request) => {
      assert.equal(url.href, uploadLocation);
      assert.equal(new Headers(request.headers).get('content-range'), 'bytes */24');
      return new Response(null, { status: 308, headers: { range: 'bytes=0-9' } });
    },
    (url, request) => {
      assert.equal(url.href, uploadLocation);
      const headers = new Headers(request.headers);
      assert.equal(headers.get('content-range'), 'bytes 10-23/24');
      assert.equal(headers.get('content-length'), '14');
      assert.equal((request.body as Uint8Array).length, 14);
      throw new TypeError('Connection lost');
    },
    (url, request) => {
      assert.equal(url.href, uploadLocation);
      assert.equal(new Headers(request.headers).get('content-range'), 'bytes */24');
      return Response.json({ id: videoId }, { status: 201 });
    },
    (url) => {
      assert.equal(url.searchParams.get('id'), videoId);
      return Response.json({
        items: [
          {
            id: videoId,
            snippet: { channelId: ctx.external },
            status: { uploadStatus: 'uploaded', privacyStatus: 'unlisted' },
          },
        ],
      });
    },
    () => {
      return Response.json({
        items: [
          {
            id: videoId,
            snippet: { channelId: ctx.external },
            status: { uploadStatus: 'processed', privacyStatus: 'unlisted' },
          },
        ],
      });
    },
  );
  await apply(ctx, youtube, 'processing');
  assert.ok(ctx.progress.session);
  assert.ok(!ctx.progress.session.includes(uploadId));
  assert.ok(ctx.requestId && !ctx.requestId.includes(uploadId));
  await assert.rejects(youtube(ctx), { kind: 'review' });
  ctx.uncertain = true;
  await apply(ctx, youtube, 'uploaded');
  assert.equal(ctx.progress.session, undefined);
  ctx.uncertain = false;
  await apply(ctx, youtube, 'processing');
  assert.equal((await apply(ctx, youtube, 'published')).url, 'https://www.youtube.com/watch?v=' + videoId);
  assert.deepEqual(fences, [false, false, true, false]);
  done();
});

test('YouTube honors resumable backoff and marks a privacy mismatch for review', async (t) => {
  const { ctx, fences } = context(t, youtubePlan, [reel]);
  const done = script(
    t,
    () => new Response(null, { headers: { location: uploadLocation } }),
    () => new Response(null, { status: 308, headers: { 'Retry-After': '120' } }),
    () => Response.json({ id: videoId }, { status: 201 }),
    () =>
      Response.json({
        items: [
          {
            id: videoId,
            snippet: { channelId: ctx.external },
            status: { uploadStatus: 'processed', privacyStatus: 'private' },
          },
        ],
      }),
  );
  await apply(ctx, youtube, 'processing');
  assert.equal((await apply(ctx, youtube, 'processing')).delay, 120);
  await apply(ctx, youtube, 'uploaded');
  assert.match((await apply(ctx, youtube, 'review')).detail ?? '', /visibility differs/);
  assert.deepEqual(fences, [false, false, false]);
  done();
});

test('YouTube refuses a foreign resumable location and never restarts an expired uncertain session', async (t) => {
  const { ctx, fences } = context(t, youtubePlan, [reel]);
  const done = script(
    t,
    () =>
      new Response(null, {
        headers: { location: 'https://media.example/upload/youtube/v3/videos?upload_id=x' },
      }),
    () => new Response(null, { headers: { location: uploadLocation } }),
    () => new Response(null, { status: 404 }),
  );
  await assert.rejects(youtube(ctx), { kind: 'review' });
  await apply(ctx, youtube, 'processing');
  ctx.uncertain = true;
  await assert.rejects(youtube(ctx), { kind: 'review' });
  assert.deepEqual(fences, [false, false, false]);
  done();
});

test('Transport handles quota, opt-in permission changes and uncertain provider writes without leaking bodies', async (t) => {
  const { ctx, fences } = context(t, { platform: 'instagram', format: 'Post' }, [image]);
  const done = script(
    t,
    () => Response.json({ error: { code: 9, error_subcode: 2207042, message: 'secret' } }, { status: 400 }),
    () => Response.json({ error: { code: 190, message: 'token' } }, { status: 400 }),
    () =>
      Response.json({ error: { is_transient: true, message: 'one-time upload address' } }, { status: 400 }),
  );
  const post = () => send(ctx, 'https://graph.facebook.com/test', { method: 'POST' }, true);
  await assert.rejects(
    post(),
    (error: unknown) =>
      error instanceof DeliveryError &&
      error.kind === 'retry' &&
      error.backoff >= 3600 &&
      !error.message.includes('secret'),
  );
  await assert.rejects(post(), { kind: 'needs_reconnect' });
  await assert.rejects(post(), { kind: 'review' });
  assert.deepEqual(fences, [true, true, true]);
  done();
});
