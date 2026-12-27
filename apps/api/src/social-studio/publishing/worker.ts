import {
  publishingPreview,
  type StudioDraft,
  type StudioOAuthProvider,
  type DeliveryState,
} from '@anticlock/contracts/social-studio';
import { sql } from '../../db/client.js';
import { ApiError } from '../../lib/httpError.js';
import { resolveOwnedPublisher } from '../../publishing/publisher.js';
import { publishingAccess } from '../oauth/accounts.js';
import { deliveryAsset } from '../assets.js';
import { enabled } from './capabilities.js';
import { facebook, instagram } from './meta.js';
import { youtube } from './youtube.js';
import { type Context, type Result, type Progress, DeliveryError } from './transport.js';

type Job = {
  id: string;
  lease: string;
  business_id: string;
  revision_id: string;
  connection_id: string;
  provider: StudioOAuthProvider;
  external_id: string;
  state: DeliveryState;
  progress: Progress;
  in_flight: boolean;
  steps: number;
  failures: number;
  started_at: string | null;
  approved_by: string | null;
  draft_id: string;
  version: number;
  snapshot: StudioDraft;
  scheduled_at: string | null;
  schedule_consent: boolean;
  youtube_consent: boolean;
};
const adapters = { facebook, instagram, youtube };

async function claim(business?: string) {
  return sql.begin(async (tx) => {
    const [job] = await tx<Job[]>`WITH due AS (
      SELECT id FROM social_studio_targets WHERE state IN ('scheduled','queued','processing','uploaded','submitted')
        AND next_at<=now() AND (lease_until IS NULL OR lease_until<now())
        ${business ? tx`AND business_id=${business}` : tx``}
      ORDER BY next_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
    ) UPDATE social_studio_targets t SET lease=gen_random_uuid(),lease_until=now()+interval '5 minutes',
        steps=steps+1,updated_at=now()
      FROM due,social_studio_revisions r WHERE t.id=due.id AND t.business_id=r.business_id AND t.revision_id=r.id
      RETURNING t.*,r.snapshot,r.approved_by,r.scheduled_at,r.schedule_consent,r.youtube_consent`;
    if (!job) return;
    await tx`UPDATE social_studio_attempts SET result='lease_expired',finished_at=now() WHERE target_id=${job.id} AND finished_at IS NULL`;
    await tx`INSERT INTO social_studio_attempts(lease,target_id) VALUES (${job.lease},${job.id})`;
    return job;
  });
}

async function authorize(job: Job) {
  const user = job.approved_by;
  if (
    !user ||
    !!job.scheduled_at !== job.schedule_consent ||
    (job.provider === 'youtube' && !job.youtube_consent)
  )
    throw new DeliveryError('failed', 'Missing approval. Review a new revision.');
  if (!enabled(job.provider))
    throw new DeliveryError('failed', 'Publishing is paused. Retry after enablement.');
  try {
    await resolveOwnedPublisher(user, { type: 'business', id: job.business_id });
  } catch (e) {
    if (e instanceof Error && 'status' in e && e.status === 403)
      throw new DeliveryError('failed', 'The approving member lost business access.');
    throw e;
  }
  const [eligible] = await sql`SELECT 1 FROM mobile_users WHERE id=${user} AND is_active`;
  if (!eligible) throw new DeliveryError('failed', 'The approving member is inactive.');
}

type DeliveryResult = Result & { failures?: number; uncertain?: boolean; resetDispatch?: boolean };

function failure(job: Job, e: unknown, writing: boolean): DeliveryResult {
  const p = job.progress;
  const attempted = job.in_flight || writing;
  const failures = job.failures + 1;
  const delay = Math.min(
    21600,
    Math.max(15 * 2 ** Math.min(failures - 1, 6), e instanceof DeliveryError ? e.backoff : 0),
  );
  const kind =
    e instanceof DeliveryError
      ? e.kind
      : e instanceof ApiError && ([403, 404].includes(e.status) || e.code === 'oauth_unavailable')
      ? 'needs_reconnect'
      : 'retry';
  const message =
    e instanceof DeliveryError
      ? e.message
      : kind === 'needs_reconnect'
      ? 'Reconnect the account and check permissions.'
      : e instanceof ApiError
      ? e.message
      : 'Delivery interrupted.';
  // A provider rejection is conclusive. A lost reply is not. Persist a
  // read-only reconciliation step if a known video/container/session exists.
  const ambiguous = job.in_flight || (attempted && (kind === 'review' || !(e instanceof DeliveryError)));
  const resetDispatch = writing && !job.started_at && !ambiguous;
  if (
    ambiguous &&
    !p.submitted &&
    !p.post &&
    (p.video || p.container || p.session) &&
    failures <= 5 &&
    job.steps <= 100 &&
    kind !== 'needs_reconnect'
  ) {
    return {
      state: 'processing',
      progress: p,
      uncertain: true,
      failures,
      delay,
      detail: 'Checking a previous submission.',
    };
  }
  if (kind === 'retry' && !ambiguous && failures <= 5)
    return {
      state: job.state,
      progress: p,
      failures,
      delay,
      resetDispatch,
      detail: message + ' Retrying automatically.',
    };
  const state =
    ambiguous || p.post || p.submitted || kind === 'review'
      ? 'review'
      : kind === 'needs_reconnect'
      ? 'needs_reconnect'
      : 'failed';
  return {
    state,
    progress: p,
    failures,
    resetDispatch,
    detail: state === 'review' ? 'Check the provider before posting again. ' + message : message,
  };
}

export async function runDelivery(business?: string) {
  if (process.env.SOCIAL_STUDIO_ENABLED !== 'true') return false;
  const job = await claim(business);
  if (!job) return false;
  let ctx: Context | undefined,
    writing = false;
  let result: DeliveryResult;
  try {
    if (job.steps > 100) throw new DeliveryError('review', 'Provider did not confirm delivery in time.');
    await authorize(job);
    const preview = publishingPreview(job.snapshot, job.provider);
    if (!preview || preview.issues.length || job.version !== job.snapshot.version)
      throw new DeliveryError('failed', 'The approved content is no longer eligible.');
    const { credentials, generation } = await publishingAccess(
      job.business_id,
      job.connection_id,
      job.provider,
      job.external_id,
    );
    ctx = {
      id: job.id,
      provider: job.provider,
      external: job.external_id,
      preview,
      credentials,
      assets: job.snapshot.assets,
      progress: job.progress,
      uncertain: job.in_flight,
      media: (asset) => deliveryAsset(job.business_id, asset),
      before: async (final, progress) => {
        await authorize(job);
        await sql.begin(async (tx) => {
          const [draft] =
            await tx`SELECT version FROM social_studio_drafts WHERE business_id=${job.business_id}
            AND id=${job.draft_id} FOR SHARE`;
          const [connection] =
            await tx`SELECT generation FROM social_studio_connections WHERE id=${job.connection_id}
            AND business_id=${job.business_id} AND external_id=${job.external_id} AND NOT needs_reconnect FOR SHARE`;
          if (!connection) throw new DeliveryError('needs_reconnect', 'Account access changed.');
          if (connection.generation !== generation)
            throw new DeliveryError('retry', 'Account access was updated.');
          const [member] =
            await tx`SELECT 1 FROM provider_memberships m JOIN mobile_users u ON u.id=m.mobile_user_id
            JOIN providers b ON b.id=m.provider_id
            WHERE b.id=${job.business_id} AND m.mobile_user_id=${job.approved_by}
              AND m.role IN ('owner','admin','content_creator') AND u.is_active AND b.status='active'
            FOR SHARE OF m,u,b`;
          if (!member) throw new DeliveryError('failed', 'The approving member lost business access.');
          const [active] = await tx`UPDATE social_studio_targets t
            SET started_at=CASE WHEN ${final} THEN coalesce(started_at,now()) ELSE started_at END,
              in_flight=in_flight OR ${final},
              progress=coalesce(${progress ? JSON.stringify(progress) : null}::jsonb, t.progress),updated_at=now()
            WHERE id=${job.id} AND lease=${job.lease} AND lease_until>now()+interval '65 seconds'
              AND (${draft?.version === job.version} OR started_at IS NOT NULL) RETURNING id`;
          if (!active) throw new DeliveryError('failed', 'Delivery stopped before dispatch.');
        });
        if (progress) job.progress = progress;
        writing = final;
      },
    };
    result = await adapters[job.provider](ctx);
  } catch (e) {
    result = failure(job, e, writing);
  }
  await sql.begin(async (tx) => {
    if (result.resetDispatch) {
      const [draft] = await tx`SELECT version FROM social_studio_drafts
        WHERE business_id=${job.business_id} AND id=${job.draft_id} FOR SHARE`;
      if (draft?.version !== job.version)
        result = {
          state: 'canceled',
          progress: {},
          resetDispatch: true,
          detail: 'Draft edited. Approve the new revision.',
        };
    }
    const {
      state,
      progress,
      detail,
      url,
      delay = 0,
      failures = 0,
      uncertain = false,
      resetDispatch = false,
    } = result;
    const remoteId = progress.post ?? progress.video ?? null;
    const [saved] = await tx`UPDATE social_studio_targets SET state=${state},progress=${JSON.stringify(
      progress,
    )}::jsonb,
      failures=${failures},next_at=now()+make_interval(secs=>${delay}),in_flight=${uncertain},
      started_at=CASE WHEN ${resetDispatch} THEN NULL ELSE started_at END,
      remote_id=${remoteId},native_url=${url ?? null},detail=${detail ?? null},
      lease=NULL,lease_until=NULL,updated_at=now() WHERE id=${job.id} AND lease=${job.lease} RETURNING id`;
    await tx`UPDATE social_studio_attempts SET result=${saved ? state : 'stopped'},finished_at=now(),
      provider_request_id=${ctx?.requestId ?? null} WHERE lease=${job.lease}`;
  });
  return true;
}

export function startPublishingWorker() {
  if (process.env.SOCIAL_STUDIO_ENABLED !== 'true') return;
  let nextReport = 0;
  async function poll() {
    let active = false;
    try {
      if (Date.now() >= nextReport) {
        nextReport = Date.now() + 5 * 60 * 1000;
        const totals = await sql`SELECT provider, state, count(*)::integer AS count,
          extract(epoch FROM now()-min(next_at) FILTER (
            WHERE state IN ('queued','scheduled','processing','uploaded','submitted') AND next_at<=now()
          ))::integer AS oldest_due_seconds
          FROM social_studio_targets
          WHERE updated_at>=now()-interval '1 day' OR state IN ('queued','scheduled','processing','uploaded','submitted','review')
          GROUP BY provider,state ORDER BY provider,state`;
        if (totals.length) console.info(JSON.stringify({ metric: 'studio_publishing_status', totals }));
      }
      active = await runDelivery();
    } catch {
      console.warn(JSON.stringify({ metric: 'studio_dispatch_failed' }));
    }
    setTimeout(poll, active ? 250 : 5000).unref();
  }
  void poll();
}
