import { createHmac } from 'node:crypto';
import { configured, graphVersion } from '../oauth/config.js';
import {
  type Context,
  type Result,
  DeliveryError,
  send,
  json,
  remoteId,
  nativeLink,
  review,
} from './transport.js';

function graph(ctx: Context) {
  const config = configured(ctx.provider);
  const token = ctx.provider === 'facebook' ? ctx.credentials.pageAccess : ctx.credentials.access;
  if (!token) throw new DeliveryError('needs_reconnect', 'Reconnect to obtain Page access.');
  const proof = createHmac('sha256', config.secret).update(token).digest('hex');
  const headers = { authorization: 'Bearer ' + token };
  const endpoint = (path: string, video = false) =>
    new URL('https://' + (video ? 'graph-video' : 'graph') + '.facebook.com/' + graphVersion + '/' + path);
  return {
    async read(id: string, fields: string) {
      const url = endpoint(remoteId(id));
      url.search = new URLSearchParams({ fields, appsecret_proof: proof }).toString();
      return json(await send(ctx, url, { headers }));
    },
    async post(path: string, fields: Record<string, string>, final = false, source?: Blob) {
      const url = endpoint(remoteId(ctx.external) + '/' + path, path === 'videos');
      if (ctx.provider === 'instagram') {
        return json(
          await send(
            ctx,
            url,
            {
              method: 'POST',
              headers: { ...headers, 'content-type': 'application/json' },
              body: JSON.stringify({ ...fields, appsecret_proof: proof }),
            },
            final,
          ),
        );
      }
      const body = new FormData();
      for (const [key, value] of Object.entries(fields)) body.set(key, value);
      body.set('appsecret_proof', proof);
      if (source)
        body.set(
          'source',
          source,
          'studio.' + (source.type === 'video/mp4' ? 'mp4' : source.type === 'image/png' ? 'png' : 'jpg'),
        );
      return json(await send(ctx, url, { method: 'POST', headers, body }, final));
    },
  };
}

type FacebookVideoStatus = {
  video_status?: string;
  uploading_phase?: { status?: string; bytes_transfered?: number | string };
  processing_phase?: { status?: string };
  publishing_phase?: { status?: string; publish_status?: string };
};

function readReelUploadPath(value: unknown, videoId: string) {
  if (typeof value !== 'string' || !URL.canParse(value))
    review('Facebook returned an invalid Reel upload URL.');
  const url = new URL(value);
  if (
    url.origin !== 'https://rupload.facebook.com' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !['/video-upload/' + videoId, '/video-upload/' + graphVersion + '/' + videoId].includes(url.pathname)
  )
    review('Facebook returned an unexpected Reel upload URL.');
  return url.pathname;
}

export async function facebook(ctx: Context): Promise<Result> {
  const {
    progress: p,
    assets,
    preview: { text, plan },
  } = ctx;
  const api = graph(ctx);
  const reel = plan.format === 'Reel';
  if (p.post && !p.video) {
    const post = await api.read(p.post, 'id,is_published,permalink_url');
    if (post.id !== p.post || post.is_published !== true)
      return { state: 'submitted', progress: p, delay: 30 };
    return {
      state: 'published',
      progress: p,
      url: nativeLink(post.permalink_url, 'facebook.com') ?? 'https://www.facebook.com/' + p.post,
    };
  }
  if (p.photo && !p.post) {
    const photo = await api.read(p.photo, 'id,page_story_id,link');
    if (photo.id !== p.photo) review('Facebook returned a different photo.');
    if (photo.page_story_id)
      return { state: 'submitted', progress: { ...p, post: remoteId(photo.page_story_id) } };
    return { state: 'submitted', progress: p, delay: 30, detail: 'Waiting for the Page post ID.' };
  }
  if (p.video && (p.submitted || ctx.uncertain)) {
    const video = await api.read(p.video, 'id,status');
    const status = video.status as FacebookVideoStatus | undefined;
    if (
      ['error', 'expired', 'upload_failed'].includes(status?.video_status ?? '') ||
      status?.processing_phase?.status === 'error' ||
      status?.publishing_phase?.status === 'error'
    )
      review('Facebook video processing failed. Verify in Meta Business Suite.');
    const published = status?.publishing_phase?.publish_status?.toLowerCase() === 'published';
    if (video.id !== p.video || status?.video_status !== 'ready' || !published)
      return { state: 'processing', progress: { ...p, submitted: true }, delay: 30 };
    return {
      state: 'published',
      progress: { ...p, post: p.video },
      url: reel ? 'https://www.facebook.com/reel/' + p.video : 'https://www.facebook.com/watch/?v=' + p.video,
    };
  }
  if (ctx.uncertain) review('Facebook may have received this post. Check the Page before posting again.');
  async function source(index: number) {
    const bytes = await (await ctx.media(assets[index])).bytes();
    return new Blob([new Uint8Array(bytes)], { type: assets[index].mime });
  }
  if (reel) {
    if (!p.video) {
      const r = await api.post('video_reels', { upload_phase: 'start' });
      const id = remoteId(r.video_id);
      if (!/^\d+$/.test(id)) review();
      return {
        state: 'processing',
        progress: { video: id, reelUploadPath: readReelUploadPath(r.upload_url, id), reelUploadFresh: true },
      };
    }
    if (!p.transferred) {
      const uploadUrl = 'https://rupload.facebook.com' + p.reelUploadPath;
      readReelUploadPath(uploadUrl, p.video);
      const { status: rawStatus } = await api.read(p.video, 'status');
      const status = rawStatus as FacebookVideoStatus | undefined;
      const uploading = status?.uploading_phase;
      const size = assets[0].byteSize;
      const offset = Number(uploading?.bytes_transfered ?? 0);
      if (
        ['error', 'upload_failed', 'expired'].includes(status?.video_status ?? '') ||
        uploading?.status === 'error'
      )
        return {
          state: 'failed',
          progress: {},
          detail: 'Facebook could not upload the Reel. Retry to start a fresh upload.',
        };
      const complete =
        ['complete', 'completed'].includes(uploading?.status ?? '') ||
        status?.video_status === 'upload_complete';
      if (
        !status ||
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        offset > size ||
        (complete && uploading?.bytes_transfered !== undefined && offset !== size) ||
        (uploading?.status === 'in_progress' && uploading.bytes_transfered === undefined && !p.reelUploadFresh)
      )
        review('Facebook did not report a valid Reel upload offset.');
      if (offset === size || complete) return { state: 'uploaded', progress: { ...p, transferred: true } };
      const bytes = await (await ctx.media(assets[0])).bytes();
      const { reelUploadFresh: _, ...attempted } = p;
      // Meta can report in_progress without an offset as soon as a session
      // is created. Consume the known-fresh state before any bytes are sent.
      const r = await json(
        await send(ctx, uploadUrl, {
          method: 'POST',
          body: new Uint8Array(bytes.subarray(offset)),
          headers: {
            Authorization: 'OAuth ' + ctx.credentials.pageAccess,
            offset: String(offset),
            file_size: String(size),
            'content-type': 'application/octet-stream',
          },
        }, false, attempted),
      );
      if (r.success !== true) review('Verify Reel upload status with Facebook.');
      return { state: 'uploaded', progress: { ...attempted, transferred: true } };
    }
    const r = await api.post(
      'video_reels',
      { upload_phase: 'finish', video_id: p.video, video_state: 'PUBLISHED', description: text },
      true,
    );
    if (r.success !== true) review();
    return { state: 'submitted', progress: { ...p, submitted: true }, delay: 20 };
  }
  if (assets[0]?.mime === 'video/mp4') {
    const r = await api.post('videos', { description: text, published: 'true' }, true, await source(0));
    return { state: 'submitted', progress: { video: remoteId(r.id), submitted: true }, delay: 20 };
  }
  if (assets.length === 1) {
    const r = await api.post('photos', { caption: text, published: 'true' }, true, await source(0));
    const photo = remoteId(r.id);
    return { state: 'submitted', progress: { photo, ...(r.post_id ? { post: remoteId(r.post_id) } : {}) } };
  }
  const children = p.children ?? [];
  if (children.length < assets.length) {
    const r = await api.post('photos', { published: 'false' }, false, await source(children.length));
    return { state: 'uploaded', progress: { children: [...children, remoteId(r.id)] } };
  }
  const fields: Record<string, string> = { message: text };
  if (children.length) fields.attached_media = JSON.stringify(children.map((media_fbid) => ({ media_fbid })));
  const r = await api.post('feed', fields, true);
  return { state: 'submitted', progress: { ...p, post: remoteId(r.id) } };
}

export async function instagram(ctx: Context): Promise<Result> {
  const {
    progress: p,
    assets,
    preview: { text, plan },
  } = ctx;
  const api = graph(ctx);
  if (p.post) {
    const media = await api.read(p.post, 'id,permalink');
    if (media.id !== p.post) review();
    return { state: 'published', progress: p, url: nativeLink(media.permalink, 'instagram.com') };
  }
  const children = p.children ?? [];
  const waiting = p.child ?? p.container;
  if (waiting) {
    const { status_code: status } = await api.read(waiting, 'status_code');
    if (status === 'IN_PROGRESS')
      return { state: 'processing', progress: { ...p, submitted: ctx.uncertain || p.submitted }, delay: 60 };
    if (status === 'PUBLISHED')
      return {
        state: 'review',
        progress: p,
        detail:
          'Instagram reports a published container without a media ID. Check container ' + waiting + '.',
      };
    if (ctx.uncertain || p.submitted)
      review('Instagram may have accepted container ' + waiting + '. Check Instagram before posting again.');
    if (status === 'ERROR' || status === 'EXPIRED')
      return {
        state: 'failed',
        progress: {},
        detail: 'Instagram could not prepare the media. Verify the file and retry.',
      };
    if (status !== 'FINISHED') review();
    if (p.child) return { state: 'uploaded', progress: { children: [...children, p.child] } };
    const result = await api.post('media_publish', { creation_id: waiting }, true);
    return { state: 'submitted', progress: { ...p, post: remoteId(result.id) } };
  }
  if (ctx.uncertain) review();
  const carousel = assets.length > 1;
  const creatingChild = carousel && children.length < assets.length;
  const fields: Record<string, string> = creatingChild ? { is_carousel_item: 'true' } : { caption: text };
  if (carousel && !creatingChild) {
    fields.media_type = 'CAROUSEL';
    fields.children = children.join(',');
  } else {
    const asset = assets[children.length];
    const url = await (await ctx.media(asset)).url();
    if (asset.mime === 'video/mp4') {
      fields.video_url = url;
      fields.media_type = carousel ? 'VIDEO' : 'REELS';
      if (!carousel && plan.platform === 'instagram' && plan.coverMs !== undefined)
        fields.thumb_offset = String(plan.coverMs);
    } else fields.image_url = url;
  }
  const id = remoteId((await api.post('media', fields)).id);
  return {
    state: 'processing',
    progress: creatingChild ? { children, child: id } : { children, container: id },
    delay: assets[children.length]?.durationMs ? 60 : 5,
  };
}
