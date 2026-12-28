import { sql } from '../../db/client.js';
import { ApiError } from '../../lib/httpError.js';

const numericId = /^\d{1,30}$/;
const facebookPostId = /^(?:\d{1,30}|pfbid[A-Za-z0-9]{1,150})$/;

function singleParam(url: URL, key: string) {
  const values = url.searchParams.getAll(key);
  return values.length === 1 ? values[0]! : '';
}

/** Only direct platform permalinks may be attached to a manually verified job. */
export function canonicalBrowserEvidenceUrl(platform: string, input: string) {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;

  const path = url.pathname.replace(/\/$/, '');
  if (platform === 'youtube') {
    const videoId = url.hostname === 'youtu.be' ? path.slice(1)
      : ['www.youtube.com', 'youtube.com'].includes(url.hostname) && path === '/watch' ? singleParam(url, 'v') : '';
    return /^[A-Za-z0-9_-]{11}$/.test(videoId) ? `https://www.youtube.com/watch?v=${videoId}` : null;
  }
  if (platform === 'instagram' && ['instagram.com', 'www.instagram.com'].includes(url.hostname)) {
    const post = /^\/(?:[A-Za-z0-9._]{1,30}\/)?(p|reel)\/([A-Za-z0-9_-]{4,30})$/.exec(path);
    return post ? `https://www.instagram.com/${post[1]}/${post[2]}/` : null;
  }
  if (platform !== 'facebook' || !['facebook.com', 'www.facebook.com', 'm.facebook.com'].includes(url.hostname)) {
    return null;
  }

  const origin = 'https://www.facebook.com';
  if (path === '/photo' || path === '/photo.php') {
    const photoId = singleParam(url, 'fbid');
    return numericId.test(photoId) ? `${origin}/photo/?fbid=${photoId}` : null;
  }
  if (path === '/watch') {
    const videoId = singleParam(url, 'v');
    return numericId.test(videoId) ? `${origin}/watch/?v=${videoId}` : null;
  }
  if (path === '/story.php' || path === '/permalink.php') {
    const id = singleParam(url, 'id');
    const postId = singleParam(url, 'story_fbid');
    return numericId.test(id) && facebookPostId.test(postId) ? `${origin}/${id}/posts/${postId}` : null;
  }
  const post = /^\/([\w.]{1,100})\/posts\/([^/]+)$/.exec(path);
  if (post && facebookPostId.test(post[2]!)) return origin + path;
  return /^\/(?:reel\/\d{1,30}|[\w.]{1,100}\/videos\/\d{1,30})$/.test(path) ? origin + path : null;
}

const conflict = () => new ApiError(409, 'browser_job_not_reconcilable',
  'This job is no longer awaiting a submitted result. Refresh before recording an outcome.');

export async function reconcileBrowserJob(business: string, id: string, actor: string, evidenceUrl: string) {
  return sql.begin(async (tx) => {
    const [job] = await tx<{
      state: string;
      checkpoint: string;
      published_url: string | null;
      processing_video_id: string | null;
      platform: string;
      schedule_mode: string | null;
    }[]>`
      SELECT state, checkpoint, published_url, processing_video_id,
        target->>'platform' AS platform, target->>'scheduleMode' AS schedule_mode
      FROM studio_browser_jobs WHERE business_id=${business} AND id=${id} FOR UPDATE`;
    if (!job) throw new ApiError(404, 'browser_job_not_found', 'Browser job not found.');
    const url = canonicalBrowserEvidenceUrl(job.platform, evidenceUrl);
    if (!url) throw new ApiError(400, 'invalid_browser_evidence', 'Enter a direct post or video link for this platform.');

    if (job.state === 'published' && job.published_url && canonicalBrowserEvidenceUrl(job.platform, job.published_url) === url) {
      return { state: 'published' as const, publishedUrl: job.published_url };
    }
    if (job.checkpoint !== 'submit_started' || !['processing', 'needs_verification'].includes(job.state)
        || job.schedule_mode === 'native') throw conflict();
    if (job.platform === 'youtube' && job.processing_video_id && new URL(url).searchParams.get('v') !== job.processing_video_id) {
      throw new ApiError(409, 'browser_evidence_mismatch', 'This link belongs to a different video than the one the agent uploaded.');
    }

    await tx`UPDATE studio_browser_jobs SET state='published', published_url=${url},
                detail='Existing platform result verified.', processing_check_at=NULL, updated_at=now()
              WHERE business_id=${business} AND id=${id}`;
    await tx`INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,metadata)
      VALUES (${actor},'social_studio.browser_job_reconciled','studio_browser_job',${id},
        ${JSON.stringify({ businessId: business, platform: job.platform, previousState: job.state, publishedUrl: url })}::jsonb)`;
    return { state: 'published' as const, publishedUrl: url };
  });
}
