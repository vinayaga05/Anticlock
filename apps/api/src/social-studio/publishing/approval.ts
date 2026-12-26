import type { TransactionSql } from 'postgres';
import {
  publishingPreview,
  type StudioApproval,
  type StudioPublication,
} from '@anticlock/contracts/social-studio';
import { sql } from '../../db/client.js';
import { ApiError } from '../../lib/httpError.js';
import { getDraft } from '../drafts.js';
import { digest, oauthConfig } from '../oauth/config.js';
import { capabilities } from './capabilities.js';

const changed = () =>
  new ApiError(409, 'approval_changed', 'This revision or destination changed. Reload before confirming.');
async function log(tx: TransactionSql, business: string, user: string, action: string, id: string) {
  await tx`INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,metadata)
    VALUES (${user},${'social_studio.' + action},'studio_publication',${id},${JSON.stringify({
    businessId: business,
  })}::jsonb)`;
}
export async function approve(business: string, user: string, input: StudioApproval) {
  const hash = digest(JSON.stringify(input));
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${business + '/' + input.id},0))`;
    const [prior] =
      await tx`SELECT request_hash,approved_by FROM social_studio_revisions WHERE business_id=${business} AND id=${input.id}`;
    if (prior) {
      if (prior.request_hash !== hash || prior.approved_by !== user) throw changed();
      return { id: input.id };
    }
    if (input.scheduledAt && Date.parse(input.scheduledAt) <= Date.now())
      throw new ApiError(400, 'invalid_schedule', 'Choose a future date and time.');
    await tx`SELECT id FROM social_studio_drafts WHERE business_id=${business} AND id=${input.draftId} FOR UPDATE`;
    const draft = await getDraft(business, input.draftId, tx);
    if (draft.version !== input.version) throw changed();
    const rows =
      await tx`SELECT id,external_id,name,provider,scopes,tasks,config_id,needs_reconnect,expires_at
      FROM social_studio_connections WHERE business_id=${business} AND id IN ${tx(
        input.targets.map((t) => t.id),
      )} ORDER BY id FOR SHARE`;
    for (const target of input.targets) {
      const row = rows.find((r) => r.id === target.id);
      const config = oauthConfig(target.provider);
      if (
        !row ||
        !config ||
        row.provider !== target.provider ||
        row.name !== target.name ||
        row.external_id !== target.externalId ||
        row.needs_reconnect ||
        config.binding !== row.config_id ||
        !config.scopes.every((s) => row.scopes.includes(s))
      )
        throw changed();
      if (
        row.provider !== 'youtube' &&
        row.expires_at &&
        Date.parse(row.expires_at) <= (input.scheduledAt ? Date.parse(input.scheduledAt) : Date.now())
      )
        throw new ApiError(
          409,
          'grant_expiring',
          'Reconnect before scheduling beyond the current access expiry.',
        );
      const { publishIssue } = capabilities(target.provider, row.scopes, row.tasks);
      if (publishIssue) throw new ApiError(403, 'publish_disabled', publishIssue);
      const preview = publishingPreview(draft, target.provider);
      if (!preview || preview.issues.length)
        throw new ApiError(
          400,
          'invalid_publication',
          preview?.issues[0] ?? 'Choose a format for the account.',
        );
    }
    // Revocation erases YouTube channel IDs. Keep the same draft version
    // from being accidentally sent again after reconnecting the channel.
    if (input.targets.some((target) => target.provider === 'youtube')) {
      const [previous] =
        await tx`SELECT 1 FROM social_studio_targets WHERE business_id=${business} AND draft_id=${draft.id}
        AND version=${draft.version} AND provider='youtube' AND external_id=connection_id::text AND state<>'canceled' LIMIT 1`;
      if (previous)
        throw new ApiError(
          409,
          'already_approved',
          'A disconnected channel has a delivery for this version. Review Publishing first.',
        );
    }
    await tx`INSERT INTO social_studio_revisions (id,business_id,draft_id,version,snapshot,request_hash,approved_by,scheduled_at,zone,schedule_consent,youtube_consent)
      VALUES (${input.id},${business},${draft.id},${draft.version},${JSON.stringify(
      draft,
    )}::jsonb,${hash},${user},${input.scheduledAt},${input.zone},${input.scheduleConsent},${
      input.youtubeConsent
    })`;
    await tx`INSERT INTO social_studio_revision_assets(business_id,revision_id,asset_id)
      SELECT business_id,${input.id},asset_id FROM social_studio_draft_assets WHERE business_id=${business} AND draft_id=${draft.id}`;
    for (const target of [...input.targets].sort((a, b) => a.id.localeCompare(b.id))) {
      const [created] = await tx`INSERT INTO social_studio_targets
        (business_id,revision_id,draft_id,version,connection_id,provider,external_id,account_name,state,next_at)
        VALUES (${business},${input.id},${draft.id},${draft.version},${target.id},${target.provider},${
        target.externalId
      },${target.name},
          ${input.scheduledAt ? 'scheduled' : 'queued'},coalesce(${
        input.scheduledAt
      }::timestamptz,now())) ON CONFLICT DO NOTHING RETURNING id`;
      if (!created)
        throw new ApiError(
          409,
          'already_approved',
          'This account already has a delivery for this version. Check Publishing.',
        );
    }
    await log(tx, business, user, input.scheduledAt ? 'scheduled' : 'approved', input.id);
    return { id: input.id };
  });
}

export async function history(business: string, before?: string) {
  const rows = await sql<StudioPublication[]>`SELECT r.id,r.draft_id AS "draftId",r.version,
    coalesce(nullif(trim(r.snapshot->'content'->>'title'),''),nullif(left(r.snapshot->'content'->>'text',90),''),'Media post') AS title,
    r.scheduled_at AS "scheduledAt",r.approved_at AS "approvedAt",r.zone,
    (SELECT jsonb_agg(jsonb_build_object('id',t.id,'provider',t.provider,'name',t.account_name,
      'externalId',t.external_id,'remoteId',t.remote_id,'nativeUrl',t.native_url,'state',t.state,'detail',t.detail,'updatedAt',t.updated_at,
      'canCancel',t.started_at IS NULL AND t.state IN ('scheduled','queued','processing','uploaded','failed','needs_reconnect'),
      'canRetry',t.state IN ('failed','needs_reconnect') AND NOT t.in_flight AND d.version=t.version)
      ORDER BY t.provider,t.account_name) FROM social_studio_targets t WHERE t.business_id=r.business_id AND t.revision_id=r.id) AS targets
    FROM social_studio_revisions r JOIN social_studio_drafts d ON d.business_id=r.business_id AND d.id=r.draft_id
    WHERE r.business_id=${business}
      ${
        before
          ? sql`AND (r.approved_at,r.id)<(SELECT approved_at,id FROM social_studio_revisions WHERE business_id=${business} AND id=${before})`
          : sql``
      }
    ORDER BY r.approved_at DESC,r.id DESC LIMIT 26`;
  return { items: rows.slice(0, 25), next: rows.length > 25 ? rows[24].id : null };
}

export async function control(business: string, user: string, id: string, action: 'retry' | 'cancel') {
  return sql.begin(async (tx) => {
    const [row] =
      action === 'cancel'
        ? await tx`UPDATE social_studio_targets SET state='canceled',detail='Canceled before dispatch.',
      lease=NULL,lease_until=NULL,progress='{}',updated_at=now() WHERE id=${id} AND business_id=${business}
      AND started_at IS NULL AND state IN ('scheduled','queued','processing','uploaded','failed','needs_reconnect') RETURNING id`
        : await tx`UPDATE social_studio_targets t SET state='queued',detail=NULL,failures=0,steps=0,
      lease=NULL,lease_until=NULL,next_at=now(),updated_at=now()
      FROM social_studio_drafts d WHERE t.id=${id} AND t.business_id=${business} AND d.business_id=t.business_id
      AND d.id=t.draft_id AND d.version=t.version AND NOT t.in_flight AND t.state IN ('failed','needs_reconnect') RETURNING t.id`;
    if (!row) throw changed();
    await log(tx, business, user, action, id);
    return { ok: true };
  });
}
