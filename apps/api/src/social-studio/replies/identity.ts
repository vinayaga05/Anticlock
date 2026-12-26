import type { TransactionSql } from 'postgres';
import { sql } from '../../db/client.js';
import { ApiError } from '../../lib/httpError.js';
import { resolveOwnedPublisher } from '../../publishing/publisher.js';
import { canSyncAccount, type InboxConnection } from '../inbox/access.js';
import { digest, randomSecret, seal, unseal } from '../oauth/config.js';
import {
  contactGoogleConfig,
  contactOrigin,
  customerConsentUrl,
  verifyYoutubeAuthor,
  youtubeAuthorFingerprint,
} from './identity-proof.js';

type Query = typeof sql | TransactionSql;
type Actor = { customerId: string; sessionId: string };
type Target = InboxConnection & {
  comment_id: string;
  author_fingerprint: string | null;
  business_name: string;
};
type Invite = { business_id: string; comment_id: string };

const missing = () => new ApiError(404, 'contact_unavailable', 'This contact invitation is unavailable.');
const unavailable = () =>
  new ApiError(
    403,
    'contact_unverified',
    'Verify that you control the YouTube channel that posted the comment.',
  );

function targetQuery(query: Query, businessId: string, commentId: string) {
  return query`FROM social_inbox_comments comment
    JOIN social_inbox_posts p ON p.id=comment.post_id AND p.business_id=${businessId}
    JOIN social_inbox_threads thread ON thread.id=comment.thread_id AND thread.post_id=p.id
    JOIN social_inbox_comments root ON root.post_id=p.id AND root.thread_id=thread.id
      AND root.external_id=thread.root_external_id AND root.parent_external_id IS NULL AND NOT root.deleted
    JOIN social_studio_targets published ON published.id=p.id AND published.state='published'
      AND published.business_id=p.business_id AND published.provider=p.provider
      AND published.external_id=p.account_id AND published.remote_id=p.external_id
    JOIN social_studio_connections c ON c.id=p.connection_id AND c.business_id=p.business_id
      AND c.provider=p.provider AND c.external_id=p.account_id
    JOIN providers business ON business.id=c.business_id AND business.status='active'
      AND business.listing_review_status='approved'
    WHERE comment.id=${commentId} AND NOT comment.deleted
      AND p.sync_status NOT IN ('disabled','needs_reconnect')
      AND comment.observed_at > now()-interval '29 days'`;
}

async function getTarget(query: Query, businessId: string, commentId: string, locked = false) {
  const source = targetQuery(query, businessId, commentId);
  const [target] = await query<Target[]>`
    SELECT c.id,c.business_id,c.provider,c.external_id,c.name,c.scopes,c.needs_reconnect,c.config_id,c.expires_at,
      comment.id AS comment_id,comment.author_fingerprint,business.name AS business_name ${source}
    ${locked ? query`FOR SHARE OF comment,root,p,c,published,business` : query``}`;
  return target && canSyncAccount(target) ? target : null;
}

function canVerify(target: Target) {
  return target.provider === 'youtube' && !!target.author_fingerprint && !!contactGoogleConfig();
}

async function inviteTarget(query: Query, inviteHash: string, locked = false) {
  const [invite] = await query<Invite[]>`
    SELECT business_id,comment_id FROM social_reply_contact_invites
    WHERE token_hash=${inviteHash} AND expires_at>now()
    ${locked ? query`FOR SHARE` : query``}`;
  if (!invite) throw missing();
  const target = await getTarget(query, invite.business_id, invite.comment_id, locked);
  if (!target) throw missing();
  return target;
}

async function lockCustomer(tx: TransactionSql, actor: Actor) {
  // Grant and revoke take locks on proof and consent rows in the same
  // per-customer critical section. It does not cover the Google request.
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${'social-contact:' + actor.customerId},0))`;
  const [valid] = await tx`SELECT 1 FROM mobile_auth_sessions s JOIN mobile_users u ON u.id=s.user_id
    WHERE s.id=${actor.sessionId} AND s.user_id=${actor.customerId}
      AND u.is_active AND s.revoked_at IS NULL AND s.expires_at>now()
    FOR SHARE OF s,u`;
  if (!valid) throw new ApiError(401, 'contact_session', 'Sign in to Knock again.');
}

export async function createContactLink(businessId: string, commentId: string, staffId: string) {
  const origin = contactOrigin();
  if (!origin) throw new ApiError(503, 'contact_origin', 'The contact page is not configured.');
  const permission = await resolveOwnedPublisher(staffId, { type: 'business', id: businessId });
  if (!['owner', 'admin', 'content_creator'].some((role) => role === permission.role))
    throw new ApiError(403, 'contact_staff', 'You cannot create a contact invitation for this business.');
  const token = randomSecret();
  return sql.begin(async (tx) => {
    const target = await getTarget(tx, businessId, commentId, true);
    if (!target) throw missing();
    const [membership] =
      await tx`SELECT 1 FROM provider_memberships m JOIN mobile_users u ON u.id=m.mobile_user_id
      WHERE m.provider_id=${businessId} AND m.mobile_user_id=${staffId} AND u.is_active
        AND m.role IN ('owner','admin','content_creator') FOR SHARE OF m,u`;
    if (!membership) throw new ApiError(403, 'contact_staff', 'Your business access has changed.');
    const [row] = await tx<{ expires_at: string }[]>`
      INSERT INTO social_reply_contact_invites(token_hash,business_id,comment_id,expires_at)
      VALUES (${digest(token)},${businessId},${commentId},now()+interval '3 days') RETURNING expires_at`;
    return {
      url: origin + '/social-contact#invite=' + token,
      expiresAt: new Date(row.expires_at).toISOString(),
      verification: canVerify(target) ? ('youtube' as const) : ('unavailable' as const),
    };
  });
}

export async function previewContactInvite(token: string) {
  const target = await inviteTarget(sql, digest(token));
  return {
    businessName: target.business_name,
    provider: target.provider,
    verifyYouTube: canVerify(target),
    openKnockUrl: 'anticlock://business/' + target.business_id,
  };
}

/** Exact observed author + same business/connection + unexpired explicit consent. */
export async function findPrivateConsent(businessId: string, commentId: string, tx?: TransactionSql) {
  if (!contactGoogleConfig()) return null;
  const query = tx ?? sql;
  const target = await getTarget(query, businessId, commentId, !!tx);
  if (!target || target.provider !== 'youtube' || !target.author_fingerprint) return null;
  const [row] = await query<{ consentId: string; customerId: string; displayName: string }[]>`
    SELECT consent.id AS "consentId",customer.id AS "customerId",
      COALESCE(NULLIF(customer.display_name,''),'Knock customer') AS "displayName"
    FROM social_reply_contact_consents consent JOIN mobile_users customer ON customer.id=consent.customer_id
    WHERE consent.business_id=${businessId} AND consent.connection_id=${target.id}
      AND consent.author_fingerprint=${target.author_fingerprint} AND consent.expires_at>clock_timestamp()
      AND customer.is_active
    ${tx ? tx`FOR SHARE OF consent,customer` : sql``}`;
  return row ?? null;
}

export async function matchesPrivateAuthor(
  businessId: string,
  commentId: string,
  channelId: string,
  tx?: TransactionSql,
) {
  const target = await getTarget(tx ?? sql, businessId, commentId, !!tx);
  if (!target || target.provider !== 'youtube' || !target.author_fingerprint) return false;
  return target.author_fingerprint === youtubeAuthorFingerprint(businessId, target.id, channelId);
}

export async function beginContactVerification(actor: Actor, token: string) {
  const config = contactGoogleConfig();
  if (!config) throw unavailable();
  const inviteHash = digest(token);
  const state = randomSecret();
  const stateHash = digest(state);
  const verifier = randomSecret();
  await sql.begin(async (tx) => {
    await lockCustomer(tx, actor);
    const target = await inviteTarget(tx, inviteHash, true);
    if (!canVerify(target)) throw unavailable();
    await tx`DELETE FROM social_reply_contact_proofs
      WHERE invite_hash=${inviteHash} AND customer_id=${actor.customerId} AND session_id=${actor.sessionId}`;
    await tx`INSERT INTO social_reply_contact_oauth(state_hash,invite_hash,customer_id,session_id,author_fingerprint,code_verifier,expires_at)
      VALUES (${stateHash},${inviteHash},${actor.customerId},${actor.sessionId},${target.author_fingerprint},
        ${seal('social-contact:' + stateHash, verifier)},now()+interval '10 minutes')
      ON CONFLICT (invite_hash,customer_id,session_id) DO UPDATE SET state_hash=excluded.state_hash,
        author_fingerprint=excluded.author_fingerprint,code_verifier=excluded.code_verifier,expires_at=excluded.expires_at`;
  });
  return { authorizeUrl: customerConsentUrl(config, state, verifier) };
}

export async function completeContactVerification(actor: Actor, state: string, code: string) {
  const config = contactGoogleConfig();
  if (!config) throw unavailable();
  const stateHash = digest(state);
  const [flow] = await sql<{ invite_hash: string; author_fingerprint: string; code_verifier: string }[]>`
    DELETE FROM social_reply_contact_oauth
    WHERE state_hash=${stateHash} AND customer_id=${actor.customerId} AND session_id=${actor.sessionId}
      AND expires_at>now() RETURNING invite_hash,author_fingerprint,code_verifier`;
  if (!flow) throw new ApiError(409, 'contact_flow_expired', 'This verification expired. Start again.');
  const target = await inviteTarget(sql, flow.invite_hash);
  if (!canVerify(target) || target.author_fingerprint !== flow.author_fingerprint) throw unavailable();
  const matched = await verifyYoutubeAuthor(
    config,
    code,
    unseal<string>('social-contact:' + stateHash, flow.code_verifier),
    (channelId) =>
      youtubeAuthorFingerprint(target.business_id, target.id, channelId) === flow.author_fingerprint,
  );
  if (!matched)
    throw new ApiError(
      403,
      'contact_channel_mismatch',
      'Select the YouTube channel that posted the comment.',
    );

  return sql.begin(async (tx) => {
    await lockCustomer(tx, actor);
    const current = await inviteTarget(tx, flow.invite_hash, true);
    if (!canVerify(current) || current.author_fingerprint !== flow.author_fingerprint) throw unavailable();
    await tx`INSERT INTO social_reply_contact_proofs(invite_hash,customer_id,session_id,author_fingerprint,expires_at)
      VALUES (${flow.invite_hash},${actor.customerId},${actor.sessionId},${flow.author_fingerprint},now()+interval '10 minutes')
      ON CONFLICT (invite_hash,customer_id,session_id) DO UPDATE
        SET author_fingerprint=excluded.author_fingerprint,expires_at=excluded.expires_at`;
    return { verified: true };
  });
}

export async function contactProofStatus(actor: Actor, token: string) {
  const inviteHash = digest(token);
  const target = await inviteTarget(sql, inviteHash);
  if (!canVerify(target)) return { verified: false };
  const [proof] = await sql`SELECT 1 FROM social_reply_contact_proofs
    WHERE invite_hash=${inviteHash} AND customer_id=${actor.customerId} AND session_id=${actor.sessionId}
      AND author_fingerprint=${target.author_fingerprint} AND expires_at>now()`;
  return { verified: !!proof };
}

export async function grantContactConsent(actor: Actor, token: string) {
  const inviteHash = digest(token);
  return sql.begin(async (tx) => {
    await lockCustomer(tx, actor);
    const target = await inviteTarget(tx, inviteHash, true);
    if (!canVerify(target)) throw unavailable();
    const [proof] = await tx`DELETE FROM social_reply_contact_proofs
      WHERE invite_hash=${inviteHash} AND customer_id=${actor.customerId} AND session_id=${actor.sessionId}
        AND author_fingerprint=${target.author_fingerprint} AND expires_at>now() RETURNING 1`;
    if (!proof) throw unavailable();
    const [consent] = await tx`INSERT INTO social_reply_contact_consents AS existing
      (business_id,connection_id,customer_id,author_fingerprint,verified_at,expires_at)
      VALUES (${target.business_id},${target.id},${actor.customerId},${target.author_fingerprint},
        now(),now()+interval '29 days')
      ON CONFLICT (business_id,connection_id,author_fingerprint) DO UPDATE
        SET id=excluded.id,customer_id=excluded.customer_id,verified_at=excluded.verified_at,
          consented_at=excluded.consented_at,expires_at=excluded.expires_at
        WHERE existing.customer_id=excluded.customer_id OR existing.expires_at<=now()
      RETURNING id,expires_at AS "expiresAt"`;
    if (!consent)
      throw new ApiError(
        409,
        'contact_already_linked',
        'This YouTube channel already has an active Knock association for this business.',
      );
    return { id: String(consent.id), expiresAt: new Date(consent.expiresAt).toISOString() };
  });
}

export async function contactConsents(customerId: string) {
  const rows = await sql<{ id: string; businessName: string; expiresAt: string }[]>`
    SELECT consent.id,business.name AS "businessName",consent.expires_at AS "expiresAt"
    FROM social_reply_contact_consents consent JOIN providers business ON business.id=consent.business_id
    WHERE consent.customer_id=${customerId} AND consent.expires_at>now() ORDER BY consent.consented_at DESC LIMIT 200`;
  return rows.map((row) => ({ ...row, expiresAt: new Date(row.expiresAt).toISOString() }));
}

export async function revokeContactConsent(actor: Actor, consentId: string) {
  await sql.begin(async (tx) => {
    await lockCustomer(tx, actor);
    const [grant] = await tx<{ business_id: string }[]>`
      DELETE FROM social_reply_contact_consents WHERE id=${consentId} AND customer_id=${actor.customerId}
      RETURNING business_id`;
    if (!grant) return;
    await tx`DELETE FROM social_reply_contact_oauth o USING social_reply_contact_invites i
      WHERE o.invite_hash=i.token_hash AND i.business_id=${grant.business_id} AND o.customer_id=${actor.customerId}`;
    await tx`DELETE FROM social_reply_contact_proofs p USING social_reply_contact_invites i
      WHERE p.invite_hash=i.token_hash AND i.business_id=${grant.business_id} AND p.customer_id=${actor.customerId}`;
  });
  return { revoked: true };
}

export async function cleanContactIdentity() {
  await sql.begin(async (tx) => {
    await tx`DELETE FROM social_reply_contact_invites WHERE expires_at<=now()`;
    await tx`DELETE FROM social_reply_contact_oauth WHERE expires_at<=now()`;
    await tx`DELETE FROM social_reply_contact_proofs WHERE expires_at<=now()`;
    await tx`DELETE FROM social_reply_contact_consents WHERE expires_at<=now()`;
  });
}
