import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { sql } from '../../db/client.js';
import { ApiError } from '../../lib/httpError.js';
import { getDraft } from '../drafts.js';
import { deliveryAsset } from '../assets.js';
import type { StudioAsset } from '@anticlock/contracts/social-studio';

const uuid = z.string().uuid().toLowerCase();
export const browserJobInput = z.object({
  id: uuid, draftId: uuid, version: z.number().int().positive(), confirmed: z.literal(true),
  target: z.object({
    platform: z.enum(['facebook','instagram','youtube']), account: z.string().trim().min(1).max(200),
    accountId: z.string().max(100).nullable().optional(),
    format: z.enum(['photo','video','reel','community']), caption: z.string().max(10000),
    title: z.string().max(200), visibility: z.enum(['private','unlisted','public']).nullable(),
    madeForKids: z.boolean().nullable(),
    scheduledAt: z.string().datetime().nullable(), zone: z.string().max(100).nullable(),
    scheduleMode: z.enum(['local','native']).nullable().optional(),
  }).strict(),
}).strict().superRefine((input, ctx) => {
  if (input.target.platform === 'youtube' && input.target.visibility === null) ctx.addIssue({ code: 'custom', message: 'Choose visibility.' });
  if (input.target.platform === 'youtube' && !/^UC[A-Za-z0-9_-]{22}$/.test(input.target.accountId ?? '')) ctx.addIssue({ code: 'custom', message: 'Enter the YouTube channel ID.' });
  if (input.target.platform !== 'youtube' && input.target.accountId) ctx.addIssue({ code: 'custom', message: 'Channel ID is not supported for this destination.' });
  if (input.target.platform === 'youtube' && input.target.format === 'video' && input.target.madeForKids === null) ctx.addIssue({ code: 'custom', message: 'Choose the video audience.' });
  if (input.target.platform !== 'youtube' && input.target.madeForKids !== null) ctx.addIssue({ code: 'custom', message: 'Audience is not supported for this destination.' });
  if (input.target.platform === 'youtube' && input.target.format === 'video' && (!input.target.title.trim() || Array.from(input.target.title).length > 100)) ctx.addIssue({ code: 'custom', message: 'Enter a video title of 1–100 characters.' });
  const formats = { facebook: ['photo','video','reel'], instagram: ['photo','reel'], youtube: ['video','community'] } as const;
  if (!(formats[input.target.platform] as readonly string[]).includes(input.target.format)) ctx.addIssue({ code: 'custom', message: 'Unsupported destination format.' });
  if (input.target.platform !== 'youtube' && input.target.visibility !== null) ctx.addIssue({ code: 'custom', message: 'Visibility is not supported for this destination.' });
  if (input.target.scheduledAt && !input.target.zone) ctx.addIssue({ code: 'custom', message: 'Choose a time zone.' });
  if (!input.target.scheduledAt && input.target.zone) ctx.addIssue({ code: 'custom', message: 'A time zone requires a schedule.' });
  if (!input.target.scheduledAt && input.target.scheduleMode) ctx.addIssue({ code: 'custom', message: 'A scheduling mode requires a schedule.' });
  if (input.target.zone) { try { new Intl.DateTimeFormat('en', { timeZone: input.target.zone }); } catch { ctx.addIssue({ code: 'custom', message: 'Choose a valid time zone.' }); } }
});
type Input = z.infer<typeof browserJobInput>;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const changed = () => new ApiError(409, 'browser_job_changed', 'Draft or publish request changed. Review it again.');

// Each format requires an explicit server-side permission attestation. No browser
// action is enabled by pairing or by a user-provided request field.
export function browserPermittedActions(env: NodeJS.ProcessEnv = process.env): string[] {
  if (env.SOCIAL_STUDIO_BROWSER_JOBS_ENABLED !== 'true') return [];
  return ([['facebook:photo','FACEBOOK_PHOTO'],['facebook:video','FACEBOOK_VIDEO'],['facebook:reel','FACEBOOK_REEL'],
    ['instagram:photo','INSTAGRAM_PHOTO'],['instagram:reel','INSTAGRAM_REEL'],
    ['youtube:video','YOUTUBE_VIDEO'],['youtube:community','YOUTUBE_COMMUNITY']] as const)
    .filter(([, key]) => env[`SOCIAL_STUDIO_BROWSER_${key}_PERMISSION_VERIFIED`] === 'true')
    .map(([action]) => action);
}

export async function enqueueBrowserJob(business: string, user: string, input: Input) {
  const requestHash = hash(input);
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${business + '/' + input.id},0))`;
    const [prior] = await tx`SELECT request_hash,created_by FROM studio_browser_jobs WHERE business_id=${business} AND id=${input.id}`;
    if (prior) { if (prior.request_hash !== requestHash || prior.created_by !== user) throw changed(); return { id: input.id }; }
    await tx`SELECT id FROM social_studio_drafts WHERE business_id=${business} AND id=${input.draftId} FOR UPDATE`;
    const draft = await getDraft(business, input.draftId, tx);
    if (draft.version !== input.version || !draft.assets.length) throw changed();
    const video = input.target.format === 'video' || input.target.format === 'reel';
    if (draft.assets.length !== 1 || (draft.assets[0]!.mime === 'video/mp4') !== video)
      throw new ApiError(400, 'invalid_media', 'Choose one matching image or video for this destination.');
    if (input.target.scheduledAt && Date.parse(input.target.scheduledAt) <= Date.now()) throw new ApiError(400, 'invalid_schedule', 'Choose a future time.');
    await tx`INSERT INTO studio_browser_jobs(id,business_id,draft_id,draft_version,created_by,request_hash,target,snapshot,state)
      VALUES (${input.id},${business},${draft.id},${draft.version},${user},${requestHash},${JSON.stringify(input.target)}::jsonb,${JSON.stringify(draft)}::jsonb,'queued')`;
    await tx`INSERT INTO studio_browser_job_assets(business_id,job_id,asset_id)
      SELECT business_id,${input.id},asset_id FROM social_studio_draft_assets WHERE business_id=${business} AND draft_id=${draft.id}`;
    return { id: input.id };
  });
}

export async function listBrowserJobs(business: string) {
  return sql`SELECT id,draft_id AS "draftId",draft_version AS "draftVersion",target,state,checkpoint,detail,
    snapshot->'assets'->0->>'id' AS "assetId",lease_device_id AS "deviceId",published_url AS "publishedUrl",created_at AS "createdAt",updated_at AS "updatedAt"
    FROM studio_browser_jobs WHERE business_id=${business} ORDER BY created_at DESC LIMIT 100`;
}

/** Resume only an explicitly reviewed, pre-submit Facebook photo on its original device. */
export async function resumeBrowserDraft(business:string,id:string,enabled:readonly string[]) {
  if (!enabled.includes('facebook:photo')) throw changed();
  const [job]=await sql`UPDATE studio_browser_jobs j SET state='queued',detail='Reviewed existing draft; waiting for the original device.',updated_at=now()
    FROM studio_browser_devices device,social_studio_drafts d
    WHERE j.id=${id} AND j.business_id=${business} AND j.state='needs_verification' AND j.checkpoint='upload_started'
      AND j.target->>'platform'='facebook' AND j.target->>'format'='photo' AND j.target->>'scheduledAt' IS NULL
      AND device.id=j.lease_device_id AND device.business_id=j.business_id AND device.revoked_at IS NULL
      AND device.resume_capable AND device.resume_seen_at>now()-interval '90 seconds'
      AND d.business_id=j.business_id AND d.id=j.draft_id AND d.version=j.draft_version
    RETURNING j.id`;
  if (!job) throw changed();
  return {id:job.id};
}

export async function cancelBrowserJob(business: string, id: string) {
  const [row] = await sql`UPDATE studio_browser_jobs SET state=CASE WHEN checkpoint='not_started' THEN 'canceled' ELSE 'needs_verification' END,
    detail=CASE WHEN checkpoint='not_started' THEN 'Canceled before upload.' ELSE 'Check the platform for an existing draft or post.' END,
    lease_id=NULL,lease_until=NULL,updated_at=now() WHERE business_id=${business} AND id=${id}
    AND state IN ('queued','leased','needs_attention') RETURNING state`;
  if (!row) throw new ApiError(409, 'cannot_cancel', 'Check the platform before taking further action.');
  return { state: row.state };
}

// The caller must authenticate the device and recheck authorization inside the transaction.
export async function claimBrowserJob(business: string, device: string, enabled: readonly string[], resumeExisting=false) {
  return sql.begin(async (tx) => {
    // Serialize claims within a business so two jobs cannot lease the same account together.
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${business + '/browser-claim'},0))`;
    const [active] = await tx`SELECT id FROM studio_browser_devices WHERE id=${device} AND business_id=${business}
      AND revoked_at IS NULL FOR UPDATE`;
    if (!active) throw new ApiError(403, 'forbidden', 'Device was unpaired.');
    await tx`UPDATE studio_browser_jobs j SET state=CASE WHEN checkpoint='not_started' THEN 'canceled' ELSE 'needs_verification' END,
      detail=CASE WHEN checkpoint='not_started' THEN 'Draft changed before upload.' ELSE 'Draft changed after upload began. Check the platform.' END,
      lease_id=NULL,lease_until=NULL,updated_at=now() WHERE j.business_id=${business} AND j.state IN ('queued','leased')
      AND NOT EXISTS (SELECT 1 FROM social_studio_drafts d WHERE d.business_id=j.business_id AND d.id=j.draft_id AND d.version=j.draft_version)`;
    await tx`UPDATE studio_browser_jobs SET state='needs_verification',lease_id=NULL,lease_until=NULL,
      detail='Connection interrupted. Check the platform before retrying.',updated_at=now()
      WHERE business_id=${business} AND state='leased' AND lease_until<=now() AND checkpoint<>'not_started'`;
    await tx`UPDATE studio_browser_jobs SET state='needs_attention',lease_id=NULL,lease_until=NULL,
      detail='A reviewed YouTube channel ID is required. Create a new job with the channel ID.',updated_at=now()
      WHERE business_id=${business} AND target->>'platform'='youtube' AND coalesce(target->>'accountId','') !~ '^UC[A-Za-z0-9_-]{22}$'
      AND (state='queued' OR (state='leased' AND lease_until<=now() AND checkpoint='not_started'))`;
    await tx`UPDATE studio_browser_jobs SET state='needs_attention',lease_id=NULL,lease_until=NULL,
      detail='The platform schedule time passed before upload. Review and create a new job.',updated_at=now()
      WHERE business_id=${business} AND target->>'scheduleMode'='native' AND (target->>'scheduledAt')::timestamptz<=now()
      AND (state='queued' OR (state='leased' AND lease_until<=now() AND checkpoint='not_started'))`;
    const lease = randomUUID();
    const [job] = await tx`WITH next AS (SELECT j.id FROM studio_browser_jobs j JOIN social_studio_drafts d
      ON d.business_id=j.business_id AND d.id=j.draft_id AND d.version=j.draft_version
      WHERE j.business_id=${business} AND concat(j.target->>'platform',':',j.target->>'format') = ANY(${enabled}::text[])
      AND (j.target->>'scheduleMode'='native' OR coalesce((j.target->>'scheduledAt')::timestamptz,now()) <= now())
      AND ((j.state='queued' AND (j.checkpoint='not_started' OR (${resumeExisting} AND j.checkpoint='upload_started'
        AND j.lease_device_id=${device} AND j.target->>'platform'='facebook' AND j.target->>'format'='photo')))
        OR (j.state='leased' AND j.lease_until<=now() AND j.checkpoint='not_started'))
      AND NOT EXISTS (SELECT 1 FROM studio_browser_jobs other WHERE other.business_id=j.business_id
        AND other.id<>j.id AND other.state='leased' AND other.lease_until>now()
        AND other.target->>'platform'=j.target->>'platform' AND other.target->>'account'=j.target->>'account')
      ORDER BY j.created_at FOR UPDATE OF j SKIP LOCKED LIMIT 1)
      UPDATE studio_browser_jobs j SET state='leased',lease_id=${lease},lease_device_id=${device},
      lease_until=now()+interval '2 minutes',updated_at=now() FROM next WHERE j.id=next.id
      RETURNING j.id,j.target,j.snapshot,j.checkpoint,j.lease_id AS lease,j.lease_until AS "leaseUntil"`;
    return job ?? null;
  });
}

export async function checkpointBrowserJob(business: string, device: string, id: string, lease: string,
  checkpoint: 'upload_started' | 'submit_started', enabled: readonly string[]) {
  return sql.begin(async (tx) => {
    const [active] = await tx`SELECT id FROM studio_browser_devices WHERE id=${device} AND business_id=${business}
      AND revoked_at IS NULL FOR UPDATE`;
    if (!active) throw new ApiError(403, 'forbidden', 'Device was unpaired.');
    const [job] = await tx`SELECT j.checkpoint,j.target,j.draft_version,d.version AS current_version
      FROM studio_browser_jobs j JOIN social_studio_drafts d ON d.business_id=j.business_id AND d.id=j.draft_id
      WHERE j.id=${id} AND j.business_id=${business} AND j.state='leased' AND j.lease_id=${lease}
      AND j.lease_device_id=${device} AND j.lease_until>now() FOR UPDATE OF j,d`;
    if (!job || job.draft_version !== job.current_version || !enabled.includes(`${job.target.platform}:${job.target.format}`)) throw changed();
    if ((checkpoint === 'upload_started' && job.checkpoint !== 'not_started') ||
        (checkpoint === 'submit_started' && job.checkpoint !== 'upload_started')) throw changed();
    if (job.target.scheduleMode === 'native' && (!job.target.scheduledAt || Date.parse(job.target.scheduledAt) <= Date.now())) throw changed();
    await tx`UPDATE studio_browser_jobs SET checkpoint=${checkpoint},lease_until=now()+interval '2 minutes',updated_at=now()
      WHERE id=${id} AND business_id=${business}`;
    return { checkpoint };
  });
}

export async function renewBrowserJob(business: string, device: string, id: string, lease: string, enabled: readonly string[]) {
  const [job] = await sql`UPDATE studio_browser_jobs j SET lease_until=now()+interval '2 minutes',updated_at=now()
    FROM studio_browser_devices device,social_studio_drafts d
    WHERE j.id=${id} AND j.business_id=${business} AND j.state='leased' AND j.lease_id=${lease}
      AND j.lease_device_id=${device} AND j.lease_until>now() AND device.id=${device}
      AND device.business_id=j.business_id AND device.revoked_at IS NULL
      AND d.business_id=j.business_id AND d.id=j.draft_id AND d.version=j.draft_version
      AND concat(j.target->>'platform',':',j.target->>'format')=ANY(${enabled}::text[])
    RETURNING j.lease_until AS "leaseUntil"`;
  if (!job) throw changed();
  return job;
}

export async function browserJobMedia(business: string, device: string, id: string, lease: string, enabled: readonly string[]) {
  const [job] = await sql`SELECT j.snapshot FROM studio_browser_jobs j
    JOIN studio_browser_devices device ON device.id=j.lease_device_id AND device.business_id=j.business_id
    JOIN social_studio_drafts d ON d.business_id=j.business_id AND d.id=j.draft_id
    WHERE j.id=${id} AND j.business_id=${business} AND j.state='leased' AND j.lease_id=${lease}
      AND j.lease_device_id=${device} AND j.lease_until>now() AND device.revoked_at IS NULL
      AND d.version=j.draft_version AND concat(j.target->>'platform',':',j.target->>'format')=ANY(${enabled}::text[])`;
  const asset = job?.snapshot?.assets?.[0] as StudioAsset | undefined;
  if (!asset) throw changed();
  const media = await deliveryAsset(business, asset);
  return { url: await media.url(60), mime: asset.mime, byteSize: asset.byteSize, checksum: media.checksum, expiresInSeconds: 60 };
}

export async function finishBrowserJob(business: string, device: string, id: string, lease: string,
  result: { state: 'published' | 'scheduled' | 'processing' | 'needs_attention' | 'needs_verification'; url?: string; videoId?: string }, enabled: readonly string[]) {
  const videoId = result.videoId ?? null;
  if (videoId !== null && (result.state !== 'processing' || !/^[A-Za-z0-9_-]{11}$/.test(videoId))) throw changed();
  let url: string | null = null;
  if (result.url) {
    let parsed: URL;
    try { parsed = new URL(result.url); } catch { throw changed(); }
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) throw changed();
    if (result.state !== 'published') throw changed();
    const videoId = parsed.hostname === 'www.youtube.com' && parsed.pathname === '/watch' ? parsed.searchParams.get('v') : null;
    if (parsed.hostname === 'www.youtube.com' && parsed.pathname === '/watch' && (!videoId || !/^[A-Za-z0-9_-]{11}$/.test(videoId))) throw changed();
    const facebookPhoto = ['www.facebook.com','facebook.com'].includes(parsed.hostname) && parsed.pathname.replace(/\/$/,'') === '/photo';
    const photoId = facebookPhoto ? parsed.searchParams.get('fbid') : null;
    if (facebookPhoto && (!photoId || !/^\d{1,30}$/.test(photoId))) throw changed();
    parsed.search = videoId ? '?v=' + videoId : photoId ? '?fbid=' + photoId : '';
    parsed.hash = '';
    url = parsed.toString();
  }
  const [job] = await sql`UPDATE studio_browser_jobs j SET state=${result.state},published_url=${url},
    processing_video_id=${videoId},processing_check_at=CASE WHEN ${videoId}::text IS NULL THEN NULL ELSE now() END,
    lease_id=NULL,lease_until=NULL,updated_at=now()
    FROM studio_browser_devices device,social_studio_drafts d
    WHERE j.id=${id} AND j.business_id=${business} AND j.state='leased' AND j.lease_id=${lease}
      AND j.lease_device_id=${device} AND j.lease_until>now() AND device.id=${device}
      AND device.business_id=j.business_id AND device.revoked_at IS NULL
      AND d.business_id=j.business_id AND d.id=j.draft_id AND d.version=j.draft_version
      AND concat(j.target->>'platform',':',j.target->>'format')=ANY(${enabled}::text[])
      AND ((${result.state} IN ('published','scheduled','processing') AND j.checkpoint='submit_started')
        OR (${result.state}='needs_attention' AND j.checkpoint='not_started')
        OR (${result.state}='needs_verification' AND j.checkpoint<>'not_started'))
      AND (${result.state} <> 'scheduled' OR (j.target->>'scheduledAt' IS NOT NULL AND j.target->>'scheduleMode'='native'))
      AND (${result.state} NOT IN ('published','processing') OR coalesce(j.target->>'scheduleMode','local') <> 'native')
      AND (${videoId}::text IS NULL OR (j.target->>'platform'='youtube' AND j.target->>'format'='video'))
      AND (${url}::text IS NULL OR
        (j.target->>'platform'='facebook' AND ${url}::text ~ '^https://(www\\.|business\\.)?facebook\\.com/') OR
        (j.target->>'platform'='instagram' AND ${url}::text ~ '^https://www\\.instagram\\.com/') OR
        (j.target->>'platform'='youtube' AND ${url}::text ~ '^https://(www\\.youtube\\.com|youtu\\.be|studio\\.youtube\\.com)/'))
    RETURNING j.state`;
  if (!job) throw changed();
  return job;
}
