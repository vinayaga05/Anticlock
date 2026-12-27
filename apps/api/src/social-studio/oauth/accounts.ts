import { randomUUID } from 'node:crypto';
import type { TransactionSql } from 'postgres';
import {
  studioOAuthProviders,
  type StudioAccountChoice,
  type StudioAccounts,
  type StudioOAuthProvider,
} from '@anticlock/contracts/social-studio';
import { sql } from '../../db/client.js';
import { capabilities } from '../publishing/capabilities.js';
import { ApiError } from '../../lib/httpError.js';
import { resolveOwnedPublisher } from '../../publishing/publisher.js';
import { configured, digest, oauthConfig, randomSecret, seal, unseal, type OAuthConfig } from './config.js';
import {
  authorizationUrl,
  exchange,
  revoke,
  verifyAccount,
  type Candidate,
  type Credentials,
} from './providers.js';

type Actor = { sub: string; sid: string };
type Flow = {
  id: string;
  business_id: string;
  member_id: string;
  session_id: string;
  provider: StudioOAuthProvider;
  config_id: string;
  reconnect_id: string | null;
  payload: string;
  expires_at: string;
};
type Connection = {
  id: string;
  business_id: string;
  provider: StudioOAuthProvider;
  external_id: string;
  name: string;
  scopes: string[];
  tasks: string[];
  checked_at: string;
  expires_at: string | null;
  needs_reconnect: boolean;
  credentials: string;
  config_id: string;
  connected_by: string | null;
  grant_fingerprint: string;
  generation: string;
};

const flowKey = (flow: Omit<Flow, 'payload' | 'expires_at'>) =>
  [
    'flow',
    flow.id,
    flow.business_id,
    flow.member_id,
    flow.session_id,
    flow.config_id,
    flow.reconnect_id,
  ].join('/');
const connectionKey = (business: string, id: string, config: string, external: string) =>
  ['connection', business, id, config, external].join('/');
const credentialsOf = (row: Connection) =>
  unseal<Credentials>(
    connectionKey(row.business_id, row.id, row.config_id, row.external_id),
    row.credentials,
  );
const fingerprint = (config: OAuthConfig, account: Candidate) =>
  digest([config.provider, config.clientId, account.credentials.principal].join('/'));
const accessDenied = () =>
  new ApiError(403, 'manage_forbidden', 'Only business owners and admins can manage connections.');
const conflict = () =>
  new ApiError(409, 'connection_changed', 'Account selection changed. Refresh and try again.');
const expired = () =>
  new ApiError(410, 'flow_expired', 'Authorization expired or already used. Start again.');
const missing = () => new ApiError(404, 'account_missing', 'This account is no longer connected.');
const expiredAt = (when: string | null) => when && Date.parse(when) <= Date.now();

function publicChoice({ externalId, name, scopes, tasks, expiresAt }: Candidate): StudioAccountChoice {
  return { externalId, name, scopes, tasks, expiresAt };
}

function requireManager(role?: string) {
  if (role !== 'owner' && role !== 'admin') throw accessDenied();
}

async function lockAccess(tx: TransactionSql, business: string, actor: Actor) {
  const [member] = await tx`SELECT m.id FROM provider_memberships m
    JOIN providers p ON p.id=m.provider_id JOIN mobile_users u ON u.id=m.mobile_user_id
    JOIN mobile_auth_sessions s ON s.user_id=u.id
    WHERE p.id=${business} AND u.id=${actor.sub} AND s.id=${actor.sid}
      AND m.role IN ('owner','admin') AND u.is_active AND p.status='active'
      AND s.revoked_at IS NULL AND s.expires_at>now() FOR SHARE OF m,p,u,s`;
  if (!member) throw accessDenied();
}

async function audit(
  tx: TransactionSql,
  business: string,
  actor: Actor,
  action: string,
  id: string,
  provider: StudioOAuthProvider,
  details: Record<string, unknown> = {},
) {
  await tx`INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,metadata)
    VALUES (${actor.sub},${'social_studio.' + action},'studio_connection',${id},
      ${JSON.stringify({ businessId: business, provider, ...details })}::jsonb)`;
}

export async function listAccounts(
  business: string,
  actor: Actor,
  canManage: boolean,
): Promise<StudioAccounts> {
  const providers = studioOAuthProviders.map((provider) => {
    const config = oauthConfig(provider);
    return { provider, enabled: !!config, requestedScopes: config?.scopes ?? [] };
  });
  const rows = await sql<(Connection & { shared: boolean })[]>`
    SELECT c.id,c.provider,c.external_id,c.name,c.scopes,c.tasks,c.checked_at,c.expires_at,
      c.needs_reconnect,c.config_id,c.connected_by,
      EXISTS (SELECT 1 FROM social_studio_connections other
        WHERE other.grant_fingerprint=c.grant_fingerprint AND other.id<>c.id) AS shared
    FROM social_studio_connections c WHERE c.business_id=${business} ORDER BY c.provider,c.name,c.id`;
  const accounts: StudioAccounts['accounts'] = rows.map((row) => {
    const config = oauthConfig(row.provider);
    const invalid =
      row.needs_reconnect ||
      config?.binding !== row.config_id ||
      (row.provider !== 'youtube' && expiredAt(row.expires_at)) ||
      config?.scopes.some((scope) => !row.scopes.includes(scope));
    return {
      id: row.id,
      provider: row.provider,
      name: row.name,
      externalId: row.external_id,
      scopes: row.scopes,
      tasks: row.tasks,
      expiresAt: row.expires_at,
      checkedAt: new Date(row.checked_at).toISOString(),
      status: !config ? 'paused' : invalid ? 'needs_reconnect' : 'connected',
      ...capabilities(row.provider, row.scopes, row.tasks),
      canRevoke:
        canManage &&
        !row.shared &&
        row.connected_by === actor.sub &&
        row.provider !== 'instagram' &&
        config?.binding === row.config_id,
    };
  });
  let pending: StudioAccounts['pending'] = null;
  if (canManage) {
    const [flow] = await sql<Flow[]>`SELECT * FROM social_studio_oauth WHERE business_id=${business}
      AND session_id=${actor.sid} AND member_id=${actor.sub} AND ready AND expires_at>now()`;
    if (flow && oauthConfig(flow.provider)?.binding === flow.config_id) {
      const choices = unseal<Candidate[]>(flowKey(flow), flow.payload).map(publicChoice);
      pending = {
        flowId: flow.id,
        provider: flow.provider,
        expiresAt: new Date(flow.expires_at).toISOString(),
        reconnect: !!flow.reconnect_id,
        choices,
      };
    }
  }
  return { canManage, providers, accounts, pending };
}

export async function startAuthorization(
  business: string,
  actor: Actor,
  provider: StudioOAuthProvider,
  reconnectId?: string,
) {
  const config = configured(provider);
  const state = randomSecret();
  const verifier = randomSecret();
  const id = randomUUID();
  const context = flowKey({
    id,
    business_id: business,
    member_id: actor.sub,
    session_id: actor.sid,
    provider,
    config_id: config.binding,
    reconnect_id: reconnectId ?? null,
  });
  await sql.begin(async (tx) => {
    await lockAccess(tx, business, actor);
    if (reconnectId) {
      const [existing] = await tx`SELECT id FROM social_studio_connections WHERE business_id=${business}
        AND id=${reconnectId} AND provider=${provider}`;
      if (!existing) throw missing();
    }
    await tx`INSERT INTO social_studio_oauth (id,business_id,member_id,session_id,provider,config_id,
        reconnect_id,state_hash,payload,expires_at)
      VALUES (${id},${business},${actor.sub},${actor.sid},${provider},${config.binding},${
      reconnectId ?? null
    },
        ${digest(state)},${seal(context, {
      verifier,
      redirect: config.redirect,
      scopes: config.scopes,
    })}, now()+interval '10 minutes')
      ON CONFLICT (business_id,session_id) DO UPDATE SET id=excluded.id,provider=excluded.provider,
        config_id=excluded.config_id,reconnect_id=excluded.reconnect_id,state_hash=excluded.state_hash,
        payload=excluded.payload,expires_at=excluded.expires_at,ready=false`;
  });
  return { url: authorizationUrl(config, state, verifier) };
}

export async function completeAuthorization(
  actor: Actor,
  provider: StudioOAuthProvider,
  state: string,
  code?: string,
) {
  // Burn the state in a separately committed statement even on denial, exchange
  // failure or revoked membership. Only the initiating session can consume it.
  const [flow] = await sql<Flow[]>`UPDATE social_studio_oauth SET state_hash=NULL
    WHERE state_hash=${digest(state)} AND member_id=${actor.sub} AND session_id=${actor.sid}
      AND provider=${provider} AND NOT ready AND expires_at>now() RETURNING *`;
  if (!flow) throw expired();
  try {
    const business = flow.business_id;
    requireManager((await resolveOwnedPublisher(actor.sub, { id: business, type: 'business' })).role);
    if (!code) throw new ApiError(400, 'oauth_cancelled', 'Authorization was canceled.');
    const config = configured(provider, flow.config_id);
    const challenge = unseal<{ verifier: string; redirect: string; scopes: string[] }>(
      flowKey(flow),
      flow.payload,
    );
    if (challenge.redirect !== config.redirect || challenge.scopes.join(' ') !== config.scopes.join(' '))
      throw expired();
    let choices = await exchange(config, code, challenge.verifier);
    if (flow.reconnect_id) {
      const [connection] = await sql`SELECT external_id FROM social_studio_connections
        WHERE id=${flow.reconnect_id} AND provider=${provider} AND business_id=${business}`;
      choices = choices.filter((item) => item.externalId === connection?.external_id);
      if (!choices.length)
        throw new ApiError(422, 'reconnect_account_mismatch', 'Reconnect the same account by selecting it in the provider dialog.');
    }
    if (!choices.length)
      throw new ApiError(
        422,
        'no_accounts',
        'No eligible account was shared. Check the account and granted permissions.',
      );
    await sql.begin(async (tx) => {
      await lockAccess(tx, business, actor);
      const [updated] = await tx`UPDATE social_studio_oauth SET payload=${seal(flowKey(flow), choices)},
        ready=true,expires_at=now()+interval '10 minutes'
        WHERE id=${flow.id} AND expires_at>now() RETURNING id`;
      if (!updated) throw expired();
    });
    return { businessId: business };
  } catch (error) {
    await sql`DELETE FROM social_studio_oauth WHERE id=${flow.id}`;
    throw error;
  }
}

export async function selectAccounts(business: string, actor: Actor, flowId: string, ids: string[]) {
  await sql.begin(async (tx) => {
    await lockAccess(tx, business, actor);
    const [flow] = await tx<Flow[]>`DELETE FROM social_studio_oauth WHERE id=${flowId}
      AND business_id=${business} AND session_id=${actor.sid} AND member_id=${actor.sub}
      AND ready AND expires_at>now() RETURNING *`;
    if (!flow) throw expired();
    if (!ids.length) return;
    const config = configured(flow.provider, flow.config_id);
    const choices = unseal<Candidate[]>(flowKey(flow), flow.payload);
    for (const external of [...ids].sort()) {
      const account = choices.find((option) => option.externalId === external);
      if (!account || expiredAt(account.expiresAt) || !config.scopes.every((s) => account.scopes.includes(s)))
        throw conflict();
      const grant = fingerprint(config, account);
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${grant},0))`;
      const id = flow.reconnect_id ?? randomUUID();
      const encrypted = seal(connectionKey(business, id, config.binding, external), account.credentials);
      const [row] = flow.reconnect_id
        ? await tx`UPDATE social_studio_connections SET
          name=${account.name}, scopes=${account.scopes}, tasks=${account.tasks}, grant_fingerprint=${grant},
          credentials=${encrypted},config_id=${config.binding},connected_by=${actor.sub},
          needs_reconnect=false, expires_at=${account.expiresAt}, checked_at=now(), generation=gen_random_uuid(),
          next_check_at=now()+interval '7 days'
          WHERE business_id=${business} AND id=${id} AND provider=${flow.provider} AND external_id=${external}
          RETURNING id`
        : await tx`INSERT INTO social_studio_connections
          (id,business_id,provider,external_id,name,scopes,tasks,grant_fingerprint,credentials,config_id,connected_by,expires_at)
          VALUES (${id},${business},${flow.provider},${external},${account.name},${account.scopes},${account.tasks},
            ${grant},${encrypted},${config.binding},${actor.sub},${account.expiresAt})
          ON CONFLICT (provider,external_id) DO NOTHING RETURNING id`;
      if (!row)
        throw new ApiError(
          409,
          'already_connected',
          'An account is already connected. Use Reconnect for an existing connection.',
        );
      await audit(tx, business, actor, flow.reconnect_id ? 'reconnected' : 'connected', id, flow.provider, {
        scopes: account.scopes,
        tasks: account.tasks,
        config: config.configId || config.clientId,
      });
    }
  });
}

async function connection(business: string, id: string) {
  const [row] = await sql<
    Connection[]
  >`SELECT * FROM social_studio_connections WHERE business_id=${business} AND id=${id}`;
  if (!row) throw missing();
  return row;
}

export async function checkConnection(business: string, actor: Actor, id: string) {
  const row = await connection(business, id);
  await recheck(row, actor);
}

export async function verifyConnectionForSync(
  business: string,
  id: string,
  externalId: string,
  requireUniqueChannel = false,
) {
  const row = await connection(business, id);
  if (row.external_id !== externalId || row.needs_reconnect) throw accessDenied();
  const { match } = await recheck(row, undefined, requireUniqueChannel);
  return match;
}

export async function publishingAccess(
  business: string,
  id: string,
  provider: StudioOAuthProvider,
  externalId: string,
) {
  const row = await connection(business, id);
  if (row.provider !== provider || row.external_id !== externalId || row.needs_reconnect)
    throw accessDenied();
  const verified = await recheck(row, undefined, true);
  const { publishIssue } = capabilities(provider, verified.match.scopes, verified.match.tasks);
  if (publishIssue) throw new ApiError(403, 'publish_permission', publishIssue);
  return { credentials: verified.match.credentials, generation: verified.generation };
}

async function recheck(row: Connection, actor?: Actor, publishing = false) {
  const { business_id: business, id } = row;
  const config = configured(row.provider, row.config_id);
  let match: Candidate;
  try {
    if (!actor) {
      if (!row.connected_by) throw accessDenied();
      requireManager(
        (await resolveOwnedPublisher(row.connected_by, { id: business, type: 'business' })).role,
      );
      const [eligible] = await sql`SELECT 1 FROM social_studio_connections c
        JOIN mobile_users u ON u.id=c.connected_by
        WHERE c.id=${id} AND c.generation=${row.generation} AND NOT c.needs_reconnect AND u.is_active`;
      if (!eligible) throw accessDenied();
    }
    match = await verifyAccount(config, row.external_id, credentialsOf(row), row.scopes, publishing);
  } catch (error) {
    if (error instanceof Error && 'status' in error && error.status === 403) {
      await sql`UPDATE social_studio_connections SET needs_reconnect=true
        WHERE business_id=${business} AND id=${id} AND generation=${row.generation}`;
    }
    throw error;
  }
  const generation = await sql.begin(async (tx) => {
    if (actor) await lockAccess(tx, business, actor);
    const [updated] = await tx`UPDATE social_studio_connections SET name=${match.name},scopes=${match.scopes},
      tasks=${match.tasks},needs_reconnect=false,expires_at=${match.expiresAt},
      checked_at=now(),next_check_at=now()+interval '7 days',generation=gen_random_uuid(),
      credentials=${seal(connectionKey(business, id, row.config_id, row.external_id), match.credentials)}
      WHERE business_id=${business} AND id=${id} AND generation=${row.generation} RETURNING generation`;
    if (!updated) throw conflict();
    if (actor) await audit(tx, business, actor, 'verified', id, row.provider);
    return updated.generation as string;
  });
  return { match, generation };
}

export async function disconnect(business: string, actor: Actor, id: string, revokeGrant: boolean) {
  const row = await connection(business, id);
  return sql.begin(async (tx) => {
    await lockAccess(tx, business, actor);
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${row.grant_fingerprint},0))`;
    const [removed] = await tx`DELETE FROM social_studio_connections WHERE business_id=${business}
      AND id=${id} AND generation=${row.generation} RETURNING id`;
    if (!removed) throw conflict();
    await tx`DELETE FROM social_studio_oauth WHERE business_id=${business} AND provider=${row.provider}`;
    let result: 'local' | 'revoked' | 'manual' = 'local';
    if (revokeGrant) {
      if (row.connected_by !== actor.sub || row.provider === 'instagram') throw accessDenied();
      const [shared] =
        await tx`SELECT 1 FROM social_studio_connections WHERE grant_fingerprint=${row.grant_fingerprint} LIMIT 1`;
      if (shared)
        throw new ApiError(
          409,
          'grant_shared',
          'Other accounts use this grant. Disconnect this account locally.',
        );
      const config = configured(row.provider, row.config_id);
      result = (await revoke(config, credentialsOf(row))) ? 'revoked' : 'manual';
    }
    await audit(tx, business, actor, 'disconnected', id, row.provider, { revocation: result });
    return { revocation: result };
  });
}

// Keep each claim short and bounded. Revoked grants stop being polled. Purge
// stale YouTube data even during a provider pause, outage or credential change.
export async function maintainConnections(businessId?: string) {
  const business = businessId ? sql`AND business_id=${businessId}` : sql``;
  await sql`DELETE FROM social_studio_oauth WHERE expires_at<=now() ${business}`;
  await sql`DELETE FROM social_studio_connections
    WHERE provider='youtube' AND checked_at<=now()-interval '29 days' ${business}`;
  if (process.env.SOCIAL_STUDIO_ENABLED !== 'true') return;
  const config = oauthConfig('youtube');
  if (!config) return;
  const due = await sql<Connection[]>`UPDATE social_studio_connections
    SET next_check_at=now()+interval '6 hours' WHERE id IN (
      SELECT id FROM social_studio_connections WHERE provider='youtube' AND config_id=${config.binding}
        AND NOT needs_reconnect AND next_check_at<=now() ${business}
      ORDER BY next_check_at LIMIT 4 FOR UPDATE SKIP LOCKED
    ) RETURNING *`;
  await Promise.all(
    due.map(async (row) => {
      try {
        await recheck(row);
      } catch {
        console.warn(JSON.stringify({ metric: 'studio_youtube_check_failed' }));
      }
    }),
  );
}

export function startOAuthCleanup() {
  const sweep = async () => {
    try {
      await maintainConnections();
    } catch {
      console.warn(JSON.stringify({ metric: 'studio_oauth_cleanup_failed' }));
    }
    setTimeout(sweep, 60000).unref();
  };
  void sweep();
}
