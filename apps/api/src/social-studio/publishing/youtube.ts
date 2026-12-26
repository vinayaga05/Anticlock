import { seal, unseal } from '../oauth/config.js';
import {
  type Context,
  type Result,
  send,
  json,
  remoteId,
  review,
  DeliveryError,
  retryAfter,
} from './transport.js';

const endpoint = 'https://www.googleapis.com/upload/youtube/v3/videos';
function uploadLocation(location: string | null) {
  if (!location || !URL.canParse(location)) review('YouTube did not return an upload session.');
  const url = new URL(location);
  if (
    !['https://www.googleapis.com', 'https://youtube.googleapis.com'].includes(url.origin) ||
    url.pathname !== '/upload/youtube/v3/videos' ||
    url.username ||
    url.password ||
    url.hash ||
    url.searchParams.getAll('upload_id').length !== 1 ||
    !url.searchParams.get('upload_id')
  )
    review('YouTube returned an unexpected upload session.');
  return url;
}

export async function youtube(ctx: Context): Promise<Result> {
  const {
    progress: p,
    preview: { plan, title, text, tags },
    assets: [asset],
  } = ctx;
  if (plan.platform !== 'youtube') review();
  const headers = { authorization: 'Bearer ' + ctx.credentials.access };
  if (p.post) {
    const url = new URL('https://youtube.googleapis.com/youtube/v3/videos');
    url.search = new URLSearchParams({
      part: 'snippet,status',
      id: p.post,
      fields: 'items(id,snippet/channelId,status(uploadStatus,privacyStatus))',
    }).toString();
    const r = await json(await send(ctx, url, { headers }));
    const item = (Array.isArray(r.items) ? r.items[0] : undefined) as
      | {
          id: string;
          snippet?: { channelId?: string };
          status?: { uploadStatus?: string; privacyStatus?: string };
        }
      | undefined;
    if (!item) return { state: 'processing', progress: p, delay: 60 };
    if (item.id !== p.post || item.snippet?.channelId !== ctx.external)
      review('Channel mismatch. Check YouTube Studio.');
    const status = item.status;
    if (['failed', 'rejected', 'deleted'].includes(status?.uploadStatus ?? ''))
      review('YouTube rejected or removed this upload. Inspect YouTube Studio.');
    if (status?.uploadStatus !== 'processed') return { state: 'processing', progress: p, delay: 60 };
    const link = 'https://www.youtube.com/watch?v=' + p.post;
    if (status.privacyStatus !== plan.visibility)
      return {
        state: 'review',
        progress: p,
        url: link,
        detail: 'YouTube visibility differs from approval. Check the project audit and video settings.',
      };
    return { state: 'published', progress: p, url: link };
  }
  const key = 'upload/' + ctx.id + '/' + ctx.external;
  const length = asset.byteSize;
  if (!p.session) {
    if (ctx.uncertain) review();
    const r = await send(
      ctx,
      endpoint + '?part=snippet,status&uploadType=resumable&notifySubscribers=false',
      {
        method: 'POST',
        headers: {
          ...headers,
          'content-type': 'application/json',
          'x-upload-content-length': String(length),
          'x-upload-content-type': asset.mime,
        },
        body: JSON.stringify({
          snippet: { title, description: text, categoryId: plan.category, ...(tags.length ? { tags } : {}) },
          status: { privacyStatus: plan.visibility, selfDeclaredMadeForKids: plan.madeForKids },
        }),
      },
    );
    const location = uploadLocation(r.headers.get('location'));
    return { state: 'processing', progress: { session: seal(key, location.href) } };
  }
  const location = savedSession(key, p.session);
  // Query the same session before every resume, including after a crashed PUT.
  // Only an explicit 308 with a valid range permits another chunk.
  let probe: Response;
  try {
    probe = await send(ctx, location, {
      method: 'PUT',
      headers: { ...headers, 'Content-Range': 'bytes */' + length, 'Content-Length': '0' },
      body: new Uint8Array(),
    });
  } catch (e) {
    if (e instanceof DeliveryError && e.kind === 'failed')
      review('YouTube upload session unavailable. Check the channel before creating another upload.');
    throw e;
  }
  if (probe.status !== 308)
    return { state: 'uploaded', progress: { post: remoteId((await json(probe)).id) } };
  const wait = retryAfter(probe);
  if (wait) return { state: 'processing', progress: p, delay: wait };
  const range = probe.headers.get('range');
  const offset = range === null ? 0 : Number(range.match(/^bytes=0-(\d+)$/)?.[1]) + 1;
  if (!Number.isSafeInteger(offset) || offset < 0 || offset >= length) review();
  const bytes = await (await ctx.media(asset)).bytes();
  const end = Math.min(offset + 8 * 1024 * 1024, length);
  const r = await send(
    ctx,
    location,
    {
      method: 'PUT',
      headers: {
        ...headers,
        'content-type': asset.mime,
        'Content-Length': String(end - offset),
        'Content-Range': `bytes ${offset}-${end - 1}/${length}`,
      },
      body: new Uint8Array(bytes.subarray(offset, end)),
    },
    true,
  );
  if (r.status === 308) return { state: 'processing', progress: p, delay: retryAfter(r) };
  return { state: 'uploaded', progress: { post: remoteId((await json(r)).id) } };
}

function savedSession(key: string, envelope: string) {
  let value: string;
  try {
    value = unseal<string>(key, envelope);
  } catch {
    review('YouTube upload session unavailable. Check the channel before creating another upload.');
  }
  return uploadLocation(value);
}
