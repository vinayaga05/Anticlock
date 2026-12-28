import { sql } from '../../db/client.js';
import { publishingAccess } from '../oauth/accounts.js';

type PendingVideo = {
  id: string;
  business_id: string;
  connection_id: string;
  channel_id: string;
  video_id: string;
  visibility: string;
};

type VideoStatus = {
  id?: string;
  snippet?: { channelId?: string };
  status?: { uploadStatus?: string; privacyStatus?: string };
};

export function youtubeProcessingOutcome(video: PendingVideo, items: VideoStatus[]) {
  const item = items.length === 1 ? items[0] : undefined;
  if (item?.id !== video.video_id || item.snippet?.channelId !== video.channel_id) return;
  const status = item.status;
  if (['failed', 'rejected', 'deleted'].includes(status?.uploadStatus ?? '')) {
    return { state: 'needs_verification', detail: 'YouTube reported an upload failure. Check the video in YouTube Studio.', url: null };
  }
  if (status?.uploadStatus !== 'processed') return;
  if (status.privacyStatus !== video.visibility) {
    return { state: 'needs_verification', detail: 'YouTube visibility differs from the reviewed settings.', url: null };
  }
  return {
    state: 'published',
    detail: 'YouTube confirmed that processing completed.',
    url: 'https://www.youtube.com/watch?v=' + video.video_id,
  };
}

export async function checkBrowserYouTubeProcessing() {
  // Reserve a status check only. This never leases a publish job.
  const [video] = await sql<PendingVideo[]>`WITH due AS (
    SELECT j.id, c.id AS connection_id, c.external_id AS channel_id
    FROM studio_browser_jobs j JOIN social_studio_connections c
      ON c.business_id=j.business_id AND c.provider='youtube'
      AND c.external_id=j.target->>'accountId' AND NOT c.needs_reconnect
    WHERE j.state='processing' AND j.checkpoint='submit_started'
      AND j.target->>'platform'='youtube' AND j.target->>'format'='video'
      AND j.processing_video_id IS NOT NULL AND j.processing_check_at<=now()
    ORDER BY j.processing_check_at,j.id LIMIT 1 FOR UPDATE OF j SKIP LOCKED
  ) UPDATE studio_browser_jobs j SET processing_check_at=now()+interval '5 minutes'
    FROM due WHERE j.id=due.id
    RETURNING j.id,j.business_id,due.connection_id,due.channel_id,
      j.processing_video_id AS video_id,j.target->>'visibility' AS visibility`;
  if (!video) return;

  const { credentials, generation } = await publishingAccess(
    video.business_id, video.connection_id, 'youtube', video.channel_id,
  );
  const endpoint = new URL('https://youtube.googleapis.com/youtube/v3/videos');
  endpoint.search = new URLSearchParams({
    id: video.video_id,
    part: 'snippet,status',
    fields: 'items(id,snippet/channelId,status(uploadStatus,privacyStatus))',
  }).toString();
  const response = await fetch(endpoint, {
    method: 'GET',
    headers: { authorization: 'Bearer ' + credentials.access },
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) return;
  const data = await response.json() as { items?: VideoStatus[] } | null;
  if (!Array.isArray(data?.items)) return;
  const outcome = youtubeProcessingOutcome(video, data.items);
  if (!outcome) return;

  await sql`UPDATE studio_browser_jobs SET state=${outcome.state},detail=${outcome.detail},
    published_url=${outcome.url},processing_check_at=NULL,updated_at=now()
    WHERE id=${video.id} AND business_id=${video.business_id}
      AND state='processing' AND processing_video_id=${video.video_id}
      AND EXISTS (SELECT 1 FROM social_studio_connections WHERE id=${video.connection_id}
        AND business_id=${video.business_id} AND generation=${generation} AND NOT needs_reconnect)`;
}

export function startBrowserYouTubeProcessing() {
  if (process.env.SOCIAL_STUDIO_ENABLED !== 'true' || process.env.SOCIAL_STUDIO_BROWSER_JOBS_ENABLED !== 'true') return;
  async function poll() {
    try {
      await checkBrowserYouTubeProcessing();
    } catch {
      console.warn(JSON.stringify({ metric: 'studio_browser_youtube_status_check_failed' }));
    }
    setTimeout(poll, 10_000).unref();
  }
  void poll();
}
