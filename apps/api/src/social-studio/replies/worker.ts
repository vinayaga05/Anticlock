import type { SocialInboxReplyLane, SocialInboxReplyState } from '@anticlock/contracts/social-inbox';
import { sql } from '../../db/client.js';
import { ApiError } from '../../lib/httpError.js';
import { publishContentEvent } from '../../realtime/contentEvents.js';
import { enabledInboxProviders } from '../inbox/access.js';
import { unseal } from '../oauth/config.js';
import { changedReply, liveReplySource, replyContext, requireReplyStaff, type ReplyActor } from './access.js';
import { deliveryKey, verifyApprovedAudience, type DeliveryPayload } from './approval.js';
import { findSentPrivateReply, preparePrivateReply, streamReplyMessageId } from './private.js';
import {
  checkPublicReply,
  checkYoutubeAuthor,
  PublicReplyError,
  verifyPostedReply,
  writePublicReply,
} from './public.js';
import { cleanContactIdentity, matchesPrivateAuthor } from './identity.js';

type Delivery = {
  id: string;
  job_id: string;
  business_id: string;
  thread_id: string;
  comment_id: string;
  actor_id: string | null;
  session_id: string | null;
  created_at: string;
  lane: SocialInboxReplyLane;
  payload: string | null;
  lease: string;
  attempts: number;
  in_flight: boolean;
  stream_channel_id: string | null;
};
type Outcome = {
  state: SocialInboxReplyState;
  detail?: string;
  remoteId?: string;
  delay?: number;
  uncertain?: boolean;
};
const review = 'Delivery could not be confirmed. Check the original conversation before sending again.';
function statusCode(error: unknown) {
  if (!error || typeof error !== 'object') return 0;
  const source = error as { status?: number; response?: { status?: number } };
  return source.status ?? source.response?.status ?? 0;
}

async function claim(business?: string) {
  const [delivery] = await sql<Delivery[]>`WITH candidate AS (
    SELECT d.id FROM social_reply_deliveries d JOIN social_reply_jobs j ON j.id=d.job_id
    WHERE d.state IN ('queued','sending','retrying') AND d.next_at<=now()
      AND (d.lease_until IS NULL OR d.lease_until<=now()) ${
        business ? sql`AND j.business_id=${business}` : sql``
      }
    ORDER BY d.next_at,d.id LIMIT 1 FOR UPDATE OF d SKIP LOCKED
  ) UPDATE social_reply_deliveries d SET lease=gen_random_uuid(),lease_until=now()+interval '5 minutes',
    state='sending',updated_at=now(),attempts=attempts+1
    FROM candidate,social_reply_jobs j WHERE d.id=candidate.id AND j.id=d.job_id
    RETURNING d.*,j.business_id,j.thread_id,j.comment_id,j.actor_id,j.session_id,j.created_at`;
  return delivery;
}

async function fence(
  job: Delivery,
  actor: ReplyActor,
  payload: DeliveryPayload,
  channelId: string | null,
  liveAuthorId?: string,
) {
  await sql.begin(async (tx) => {
    const context = await replyContext(actor, job.business_id, job.thread_id, job.comment_id, tx);
    await verifyApprovedAudience(context, payload, job.lane, tx);
    if (
      job.lane === 'private' && !payload.private?.selected &&
      (!liveAuthorId || !(await matchesPrivateAuthor(job.business_id, job.comment_id, liveAuthorId, tx)))
    )
      throw changedReply();
    const [fenced] =
      await tx`UPDATE social_reply_deliveries SET in_flight=true,stream_channel_id=${channelId},updated_at=now()
      WHERE id=${job.id} AND lease=${job.lease} AND lease_until>now()+interval '30 seconds' RETURNING id`;
    if (!fenced) throw changedReply();
  });
}

function backoff(job: Delivery, detail: string, retryAfter = 0): Outcome {
  if (job.attempts >= 6) return { state: 'failed', detail };
  const delay = Math.min(21600, Math.max(retryAfter, 15 * 2 ** Math.min(job.attempts - 1, 6)));
  return { state: 'retrying', detail, delay };
}

function failure(job: Delivery, error: unknown, sending: boolean): Outcome {
  const status = statusCode(error);
  if (error instanceof PublicReplyError) {
    if (error.kind === 'needs_review')
      return { state: 'needs_review', detail: error.message, remoteId: error.remoteId, uncertain: true };
    if (error.kind === 'blocked' || error.kind === 'needs_reconnect')
      return { state: 'failed', detail: error.message };
    return backoff(job, error.message, error.retryAfterSeconds);
  }
  if (error instanceof ApiError) {
    if (error.code === 'connection_changed') return backoff(job, 'The connection is being refreshed.');
    if (status === 409 || status === 404 || error.code === 'consent_unavailable')
      return { state: 'canceled', detail: error.message };
    if (status === 400 || status === 403) return { state: 'failed', detail: error.message };
    if (status === 429) return backoff(job, error.message, 300);
  }
  if (sending && status !== 429) return { state: 'needs_review', detail: review, uncertain: true };
  return backoff(
    job,
    status === 429 ? 'The provider is rate limiting replies.' : 'Delivery could not reach the provider.',
    status === 429 ? 120 : 0,
  );
}

async function dispatch(job: Delivery): Promise<Outcome> {
  let crossed = false;
  try {
    if (!job.actor_id || !job.session_id || !job.payload)
      return job.in_flight
        ? { state: 'needs_review', detail: review, uncertain: true }
        : { state: 'canceled', detail: 'The approved sender or message is unavailable.' };
    const actor = { userId: job.actor_id, sessionId: job.session_id };
    await requireReplyStaff(actor, job.business_id);
    if (job.in_flight) {
      // An exact Stream message ID can confirm a previous write. Public
      // writes without an ID stay in review after an interrupted request.
      if (job.lane === 'private' && job.stream_channel_id) {
        const known = await findSentPrivateReply(job.id, job.stream_channel_id, actor.userId);
        if (known) return { state: 'sent', remoteId: known };
      }
      return { state: 'needs_review', detail: review, uncertain: true };
    }
    if (Date.parse(job.created_at) <= Date.now() - 86400000)
      return { state: 'canceled', detail: 'The reviewed delivery expired. Review a new reply.' };
    let payload: DeliveryPayload;
    try {
      payload = unseal<DeliveryPayload>(deliveryKey(job.business_id, job.job_id, job.lane), job.payload);
    } catch {
      return { state: 'canceled', detail: 'The reviewed delivery expired. Review a new reply.' };
    }
    const context = await replyContext(actor, job.business_id, job.thread_id, job.comment_id);
    await verifyApprovedAudience(context, payload, job.lane);
    const source = job.lane === 'public' || !payload.private?.selected ? await liveReplySource(context) : null;
    if (job.lane === 'public') {
      if (!source) throw changedReply();
      await checkPublicReply(source);
      await fence(job, actor, payload, null);
      crossed = true;
      try {
        const sent = await writePublicReply(source, payload.text);
        return { state: 'sent', remoteId: sent.remoteId };
      } catch (error) {
        if (error instanceof PublicReplyError && error.remoteId) {
          try {
            const confirmed = await verifyPostedReply(source, error.remoteId);
            return { state: 'sent', remoteId: confirmed.remoteId };
          } catch {
            /* Keep the provider receipt and require review. */
          }
        }
        throw error;
      }
    }
    if (!payload.private) throw changedReply();
    const liveAuthor = payload.private.selected ? undefined : await checkYoutubeAuthor(source!);
    const prepared = await preparePrivateReply(actor.userId, job.business_id, payload.private.customerId);
    const id = streamReplyMessageId(job.id);
    await fence(job, actor, payload, prepared.channelId, liveAuthor);
    crossed = true;
    try {
      const sent = await prepared.channel.sendMessage({ id, text: payload.text, user_id: actor.userId });
      if (sent.message.id === id) return { state: 'sent', remoteId: id };
    } catch (error) {
      const status = statusCode(error);
      if (status === 429) return backoff(job, 'Knock chat is rate limiting messages.', 120);
      if ([400, 401, 403, 404, 422].includes(status)) {
        if (await findSentPrivateReply(job.id, prepared.channelId, actor.userId))
          return { state: 'sent', remoteId: id };
        return {
          state: 'failed',
          detail: 'Knock chat rejected this message. Check the conversation before retrying.',
        };
      }
    }
    const known = await findSentPrivateReply(job.id, prepared.channelId, actor.userId);
    return known
      ? { state: 'sent', remoteId: known }
      : { state: 'needs_review', detail: review, uncertain: true };
  } catch (error) {
    if (job.in_flight) return { state: 'needs_review', detail: review, uncertain: true };
    return failure(job, error, crossed);
  }
}

export async function runReplyDelivery(business?: string) {
  if (!enabledInboxProviders().length) return false;
  const job = await claim(business);
  if (!job) return false;
  const outcome = await dispatch(job);
  const keepBody = outcome.state === 'failed' || outcome.state === 'retrying';
  const [saved] = await sql`UPDATE social_reply_deliveries SET state=${outcome.state},detail=${
    outcome.detail ?? null
  },
    remote_id=coalesce(${outcome.remoteId ?? null},remote_id),in_flight=${!!outcome.uncertain},
    payload=CASE WHEN ${keepBody} THEN payload ELSE NULL END,lease=NULL,lease_until=NULL,
    updated_at=now(),next_at=now()+make_interval(secs=>${outcome.delay ?? 0})
    WHERE id=${job.id} AND lease=${job.lease} RETURNING id`;
  if (saved) void publishContentEvent({ type: 'social-inbox.changed', businessId: job.business_id });
  return true;
}

export function startSocialReplyWorker() {
  let maintenanceAt = 0;
  const run = async () => {
    let worked = false;
    try {
      if (Date.now() >= maintenanceAt) {
        maintenanceAt = Date.now() + 15 * 60000;
        await cleanContactIdentity();
        await sql`DELETE FROM social_reply_youtube_quota WHERE day<current_date-7`;
        await sql`UPDATE social_reply_deliveries d SET payload=NULL,lease=NULL,lease_until=NULL,
          state=CASE WHEN d.in_flight THEN 'needs_review' WHEN d.state='failed' THEN 'failed' ELSE 'canceled' END,
          detail=CASE WHEN d.in_flight THEN ${review} WHEN d.state='failed' THEN d.detail ELSE 'Review a new reply. This approval expired.' END
          FROM social_reply_jobs j WHERE j.id=d.job_id AND j.created_at<now()-interval '1 day'
            AND d.state IN ('failed','queued','retrying','sending') AND d.payload IS NOT NULL
            AND (d.lease_until IS NULL OR d.lease_until<=now())`;
        const counts = await sql`SELECT lane,state,count(*)::int AS count,
          extract(epoch FROM now()-min(next_at) FILTER (WHERE next_at<=now() AND state IN ('queued','retrying','sending')))::int AS oldest_due_seconds
          FROM social_reply_deliveries WHERE updated_at>now()-interval '1 day' OR state='needs_review' GROUP BY lane,state`;
        if (counts.length) console.info(JSON.stringify({ metric: 'studio_reply_delivery_status', counts }));
      }
      worked = await runReplyDelivery();
    } catch {
      console.warn(JSON.stringify({ metric: 'studio_reply_worker_failed' }));
    }
    setTimeout(run, worked ? 250 : 3500).unref();
  };
  void run();
}
