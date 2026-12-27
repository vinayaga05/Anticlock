import type { TransactionSql } from 'postgres';
import type {
  SocialInboxReplyCapability,
  SocialInboxReplyJob,
  SocialInboxReplyLane,
  SocialInboxReplyOptions,
  SocialInboxReplyState,
  SocialInboxReplySubmit,
} from '@anticlock/contracts/social-inbox';
import { sql } from '../../db/client.js';
import { ApiError } from '../../lib/httpError.js';
import { seal, unseal } from '../oauth/config.js';
import {
  changedReply,
  liveReplySource,
  pinnedComment,
  publicLocalIssue,
  replyContext,
  replyDigest,
  replyEnabled,
  requireReplyStaff,
  unavailableReply,
  type ReplyActor,
  type ReplyContext,
} from './access.js';
import { checkPublicReply, publicReplyLimit, PublicReplyError } from './public.js';
import { findPrivateConsent } from './identity.js';
import { privateChatAvailable, privateReplyAvailable, privateReplyLimit } from './private.js';

type PrivatePin = { consentId?: string; customerId: string; name: string; sender: string; selected?: boolean };
type Pin = {
  fingerprint: string;
  expiresAt: number;
  sender: string;
  public: boolean;
  private: PrivatePin | null;
};
export type DeliveryPayload = {
  fingerprint: string;
  sender: string;
  text: string;
  private: PrivatePin | null;
};
export const deliveryKey = (business: string, id: string, lane: SocialInboxReplyLane) =>
  ['reply', business, id, lane].join('/');
const approvalKey = (actor: ReplyActor, business: string, thread: string, comment: string) =>
  ['reply-review', actor.userId, actor.sessionId, business, thread, comment].join('/');

export async function verifyApprovedAudience(
  context: ReplyContext,
  payload: DeliveryPayload,
  lane: SocialInboxReplyLane,
  tx?: TransactionSql,
) {
  if (pinnedComment(context) !== payload.fingerprint) throw changedReply();
  if (!replyEnabled(context.provider, lane))
    throw new ApiError(403, 'reply_paused', 'This delivery route is paused.');
  if (lane === 'public') {
    const reason = publicLocalIssue(context);
    if (reason || context.name !== payload.sender)
      throw new ApiError(409, 'reply_changed', reason ?? 'The publishing account changed.');
    return;
  }
  if (payload.private?.selected) {
    const query = tx ?? sql;
    const [recipient] = await query`SELECT id FROM mobile_users WHERE id=${payload.private.customerId} AND is_active=true`;
    if (!recipient || context.business_name !== payload.sender || !(await privateChatAvailable(context.business_id, payload.private.customerId)))
      throw new ApiError(403, 'private_chat_unavailable', 'The selected Knock recipient is unavailable.');
    return;
  }
  const current = await findPrivateConsent(context.business_id, context.comment_id, tx);
  if (
    !current ||
    !payload.private ||
    current.consentId !== payload.private.consentId ||
    current.customerId !== payload.private.customerId ||
    current.displayName !== payload.private.name ||
    context.business_name !== payload.sender
  )
    throw new ApiError(
      403,
      'consent_unavailable',
      'The approved recipient’s contact consent is no longer available.',
    );
  if (!(await privateChatAvailable(context.business_id, current.customerId)))
    throw new ApiError(
      403,
      'private_chat_unavailable',
      'The customer’s Knock messaging permissions changed.',
    );
}

type HistoryRow = {
  id: string;
  comment_id: string;
  actor_id: string | null;
  created_at: string;
  lane: SocialInboxReplyLane;
  state: SocialInboxReplyState;
  detail: string | null;
  has_payload: boolean;
};
async function history(
  business: string,
  thread: string,
  comment: string,
  actor: string,
  id?: string,
  tx?: TransactionSql,
) {
  const query = tx ?? sql;
  const rows = await query<
    HistoryRow[]
  >`SELECT j.id,j.comment_id,j.actor_id,j.created_at,d.lane,d.state,d.detail,
    d.payload IS NOT NULL AND j.created_at>now()-interval '1 day' AS has_payload
    FROM (SELECT * FROM social_reply_jobs WHERE business_id=${business} AND thread_id=${thread} AND comment_id=${comment}
    ${id ? query`AND id=${id}` : query``} ORDER BY created_at DESC,id DESC LIMIT 20) j
    JOIN social_reply_deliveries d ON d.job_id=j.id ORDER BY j.created_at DESC,j.id DESC`;
  const jobs = new Map<string, SocialInboxReplyJob>();
  for (const row of rows) {
    const job = jobs.get(row.id) ?? {
      id: row.id,
      commentId: row.comment_id,
      createdAt: new Date(row.created_at).toISOString(),
      public: null,
      private: null,
    };
    job[row.lane] = {
      state: row.state,
      message: row.detail,
      canRetry: row.state === 'failed' && row.actor_id === actor && row.has_payload,
    };
    jobs.set(row.id, job);
  }
  return [...jobs.values()];
}

export async function replyJobs(actor: ReplyActor, business: string, thread: string, comment: string) {
  await requireReplyStaff(actor, business);
  await replyContext(actor, business, thread, comment);
  return { jobs: await history(business, thread, comment, actor.userId) };
}

function optionsReason(error: unknown) {
  if (error instanceof PublicReplyError || error instanceof ApiError) return error.message;
  return 'Could not verify public reply access. Refresh and try again.';
}

export async function replyOptions(
  actor: ReplyActor,
  business: string,
  thread: string,
  comment: string,
  recipientId?: string,
): Promise<SocialInboxReplyOptions> {
  await requireReplyStaff(actor, business);
  const context = await replyContext(actor, business, thread, comment);
  const [publicReply, privateReply, jobs] = await Promise.all([
    (async (): Promise<SocialInboxReplyCapability> => {
      const reason = publicLocalIssue(context);
      if (reason) return { eligible: false, reason };
      try {
        await checkPublicReply(await liveReplySource(context));
        return { eligible: true, sender: context.name, maxLength: publicReplyLimit };
      } catch (error) {
        return { eligible: false, reason: optionsReason(error) };
      }
    })(),
    (async (): Promise<{ capability: SocialInboxReplyCapability; pin: PrivatePin | null }> => {
      if (!replyEnabled(context.provider, 'private'))
        return {
          capability: { eligible: false, reason: 'Private Social Inbox replies are off.' },
          pin: null,
        };
      if (recipientId) {
        const [recipient] = await sql`SELECT id,display_name FROM mobile_users WHERE id=${recipientId} AND is_active=true`;
        if (!recipient || !(await privateReplyAvailable(actor.userId, business, recipientId)))
          return { capability: { eligible: false, reason: 'The selected Knock user cannot receive this message.' }, pin: null };
        return { capability: { eligible: true, sender: context.business_name, recipient: recipient.display_name, maxLength: privateReplyLimit },
          pin: { selected: true, customerId: recipientId, name: recipient.display_name, sender: context.business_name } };
      }
      const consent = await findPrivateConsent(business, comment);
      if (!consent)
        return {
          capability: {
            eligible: false,
            reason: 'Search for and select a Knock user to message.',
          },
          pin: null,
        };
      if (!(await privateReplyAvailable(actor.userId, business, consent.customerId)))
        return {
          capability: {
            eligible: false,
            reason: 'The approved customer cannot receive messages under their current Knock chat settings.',
          },
          pin: null,
        };
      return {
        capability: {
          eligible: true,
          sender: context.business_name,
          recipient: consent.displayName,
          maxLength: privateReplyLimit,
        },
        pin: {
          consentId: consent.consentId,
          customerId: consent.customerId,
          name: consent.displayName,
          sender: context.business_name,
        },
      };
    })(),
    history(business, thread, comment, actor.userId),
  ]);
  const pin: Pin = {
    fingerprint: pinnedComment(context),
    expiresAt: Date.now() + 10 * 60000,
    sender: context.name,
    public: publicReply.eligible,
    private: privateReply.pin,
  };
  return {
    commentId: comment,
    approvalToken: seal(approvalKey(actor, business, thread, comment), pin),
    original: {
      authorName: context.author_name,
      text: context.body,
      updatedAt: new Date(context.updated_at).toISOString(),
    },
    public: publicReply,
    private: privateReply.capability,
    jobs,
    canCreateContactLink: replyEnabled(context.provider, 'private') && !!process.env.SOCIAL_STUDIO_WEB_ORIGIN,
  };
}

export async function approveReply(
  actor: ReplyActor,
  business: string,
  thread: string,
  input: SocialInboxReplySubmit,
) {
  await requireReplyStaff(actor, business);
  const requestHash = replyDigest(input);
  const result = await sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'social-reply/' + input.id},0))`;
    const [previous] =
      await tx`SELECT id,business_id,thread_id,comment_id,actor_id,request_hash FROM social_reply_jobs WHERE id=${input.id}`;
    if (previous) {
      if (
        previous.business_id !== business ||
        previous.thread_id !== thread ||
        previous.comment_id !== input.commentId ||
        previous.actor_id !== actor.userId ||
        previous.request_hash !== requestHash
      )
        throw changedReply();
      const [existing] = await history(business, thread, input.commentId, actor.userId, input.id, tx);
      return existing;
    }
    let pin: Pin;
    try {
      pin = unseal<Pin>(approvalKey(actor, business, thread, input.commentId), input.approvalToken);
    } catch {
      throw changedReply();
    }
    if (pin.expiresAt <= Date.now()) throw changedReply();
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'social-reply-comment/' + input.commentId},0))`;
    const context = await replyContext(actor, business, thread, input.commentId, tx);
    const deliveries: { lane: SocialInboxReplyLane; payload: DeliveryPayload; hash: string }[] = [];
    for (const [lane, text] of [
      ['public', input.publicText],
      ['private', input.privateText],
    ] as const) {
      if (text === undefined) continue;
      if (lane === 'public' ? !pin.public : !pin.private) throw changedReply();
      const max = lane === 'public' ? publicReplyLimit : privateReplyLimit;
      if (!text.trim() || Array.from(text).length > max)
        throw new ApiError(
          400,
          'invalid_reply',
          'Enter a reply within the length limit for the selected destination.',
        );
      const payload = {
        fingerprint: pin.fingerprint,
        sender: lane === 'public' ? pin.sender : pin.private!.sender,
        text,
        private: lane === 'private' ? pin.private : null,
      };
      await verifyApprovedAudience(context, payload, lane, tx);
      const hash = replyDigest([
        input.commentId,
        lane,
        lane === 'public' ? context.id : pin.private?.customerId,
        text,
      ]);
      const [duplicate] =
        await tx`SELECT 1 FROM social_reply_deliveries d JOIN social_reply_jobs j ON j.id=d.job_id
        WHERE j.business_id=${business} AND j.comment_id=${input.commentId} AND d.lane=${lane}
        AND d.intent_hash=${hash} AND d.state IN ('queued','sending','retrying','sent','needs_review') LIMIT 1`;
      if (duplicate)
        throw new ApiError(
          409,
          'reply_duplicate',
          'An identical reply already has a delivery. Check its status before sending again.',
        );
      deliveries.push({ lane, payload, hash });
    }
    if (!deliveries.length) throw new ApiError(400, 'invalid_reply', 'Choose a reply destination.');
    await tx`INSERT INTO social_reply_jobs(id,business_id,post_id,thread_id,comment_id,actor_id,session_id,request_hash)
      VALUES (${input.id},${business},${context.post_id},${thread},${input.commentId},${actor.userId},${actor.sessionId},${requestHash})`;
    for (const { lane, payload, hash } of deliveries)
      await tx`INSERT INTO social_reply_deliveries(job_id,lane,state,intent_hash,payload)
        VALUES (${input.id},${lane},'queued',${hash},${seal(
        deliveryKey(business, input.id, lane),
        payload,
      )})`;
    await tx`INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,metadata)
      VALUES (${actor.userId},'social_reply.approved','social_reply',${input.id},
        ${JSON.stringify({
          businessId: business,
          lanes: deliveries.map((delivery) => delivery.lane),
        })}::jsonb)`;
    const [created] = await history(business, thread, input.commentId, actor.userId, input.id, tx);
    return created;
  });
  return result;
}

export async function retryReply(
  actor: ReplyActor,
  business: string,
  thread: string,
  id: string,
  lane: SocialInboxReplyLane,
) {
  await requireReplyStaff(actor, business);
  return sql.begin(async (tx) => {
    const [candidate] = await tx`SELECT j.comment_id,d.id,d.payload FROM social_reply_jobs j
      JOIN social_reply_deliveries d ON d.job_id=j.id AND d.lane=${lane}
      WHERE j.id=${id} AND j.business_id=${business} AND j.thread_id=${thread} AND j.actor_id=${actor.userId}
        AND d.state='failed' AND NOT d.in_flight AND j.created_at>now()-interval '1 day' FOR UPDATE OF j,d`;
    if (!candidate?.payload) throw unavailableReply();
    const context = await replyContext(actor, business, thread, candidate.comment_id, tx);
    await verifyApprovedAudience(
      context,
      unseal<DeliveryPayload>(deliveryKey(business, id, lane), candidate.payload),
      lane,
      tx,
    );
    await tx`UPDATE social_reply_jobs SET session_id=${actor.sessionId} WHERE id=${id}`;
    await tx`UPDATE social_reply_deliveries SET state='queued',updated_at=now(),next_at=now(),
      attempts=0,lease=NULL,lease_until=NULL,detail=NULL WHERE id=${candidate.id}`;
    const [job] = await history(business, thread, candidate.comment_id, actor.userId, id, tx);
    return job;
  });
}
