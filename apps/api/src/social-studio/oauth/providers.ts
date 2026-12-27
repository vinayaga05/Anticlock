import { createHmac } from 'node:crypto';
import { z } from 'zod';
import type { StudioAccountChoice } from '@anticlock/contracts/social-studio';
import { ApiError } from '../../lib/httpError.js';
import { digest, graphVersion, type OAuthConfig } from './config.js';

const graph = 'https://graph.facebook.com/' + graphVersion + '/';
const googleToken = 'https://oauth2.googleapis.com/token';
const tokenSchema = z.object({
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  expires_in: z.number().positive().optional(),
  scope: z.string().optional(),
});
type Token = z.infer<typeof tokenSchema>;
export type Credentials = {
  access: string;
  refresh?: string;
  pageAccess?: string;
  principal: string;
};
export type Candidate = StudioAccountChoice & { credentials: Credentials };

export function authorizationUrl(config: OAuthConfig, state: string, verifier: string) {
  const google = config.provider === 'youtube';
  const url = new URL(
    google ? 'https://accounts.google.com/o/oauth2/v2/auth' : 'https://www.facebook.com/dialog/oauth',
  );
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirect,
    response_type: 'code',
    state,
    ...(google
      ? {
          access_type: 'offline',
          prompt: 'consent select_account',
          scope: config.scopes.join(' '),
          code_challenge_method: 'S256',
          code_challenge: digest(verifier),
        }
      : {
          config_id: config.configId,
          override_default_response_type: 'true',
          ...(config.provider === 'instagram' ? { prompt: 'login' } : {}),
        }),
  }).toString();
  return url.href;
}

function denied(): never {
  throw new ApiError(
    403,
    'oauth_permission',
    'Access expired or required permissions were not granted. Reconnect and approve access.',
  );
}

function providerFailure(): never {
  throw new ApiError(503, 'provider_unavailable', 'Could not verify the provider response. Try again later.');
}

// Only call fixed provider endpoints. Never forward an error body, redirect,
// pagination URL or fetch exception (these can contain credentials).
async function request<T>(url: URL | string, schema: z.ZodType<T>, init: RequestInit = {}): Promise<T> {
  try {
    const response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(12000) });
    if (response.status === 401) denied();
    const data = (await response.json()) as {
      error?: string | { code?: number; errors?: { reason?: string }[] };
    };
    if (!response.ok) {
      const reason = typeof data?.error === 'string' ? data.error : data?.error?.code;
      if (
        (typeof data?.error === 'object' &&
          data.error?.errors?.some((item) => item.reason === 'insufficientPermissions')) ||
        [10, 102, 190, 200, 'invalid_grant', 'access_denied', 'invalid_token'].includes(reason ?? '')
      )
        denied();
      providerFailure();
    }
    return schema.parse(data);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    providerFailure();
  }
}

function bearer(token: string) {
  return { authorization: 'Bearer ' + token };
}

const metaId = z.string().regex(/^\d+$/);
const label = z.string().trim().min(1).max(512);

function graphRequest<T>(
  config: OAuthConfig,
  path: string,
  access: string,
  params: Record<string, string>,
  schema: z.ZodType<T>,
) {
  const url = new URL(graph + path);
  url.search = new URLSearchParams({
    ...params,
    appsecret_proof: createHmac('sha256', config.secret).update(access).digest('hex'),
  }).toString();
  return request(url, schema, { headers: bearer(access) });
}

function metaExchange(config: OAuthConfig, params: Record<string, string>) {
  const url = new URL(graph + 'oauth/access_token');
  url.search = new URLSearchParams({
    client_id: config.clientId,
    client_secret: config.secret,
    ...params,
  }).toString();
  return request(url, tokenSchema);
}

const debugSchema = z.object({
  data: z.object({
    app_id: metaId,
    is_valid: z.boolean(),
    user_id: metaId.optional(),
    expires_at: z.number().optional(),
    data_access_expires_at: z.number().optional(),
    scopes: z.array(z.string()).optional(),
    granular_scopes: z
      .array(z.object({ scope: z.string(), target_ids: z.array(z.string()).optional() }))
      .optional(),
  }),
});
const metaPage = z.object({
  data: z.array(
    z.object({
      id: metaId,
      name: label.optional(),
      username: label.optional(),
      tasks: z.array(z.string()).optional(),
      access_token: z.string().optional(),
    }),
  ),
  paging: z
    .object({ next: z.string().optional(), cursors: z.object({ after: z.string().optional() }).optional() })
    .optional(),
});

async function metaAccounts(config: OAuthConfig, token: Token, onboarding = false): Promise<Candidate[]> {
  const instagram = config.provider === 'instagram';
  const appToken = config.clientId + '|' + config.secret;
  const { data: debug } = await graphRequest(
    config,
    'debug_token',
    appToken,
    { input_token: token.access_token },
    debugSchema,
  );
  if (!debug.is_valid || debug.app_id !== config.clientId) denied();
  const expiry = [debug.expires_at, debug.data_access_expires_at].filter((x): x is number => !!x && x > 0);
  const expiresAt = expiry.length ? new Date(Math.min(...expiry) * 1000).toISOString() : null;
  if (expiresAt && Date.parse(expiresAt) <= Date.now()) denied();
  const principal = instagram
    ? (
        await graphRequest(
          config,
          'me',
          token.access_token,
          { fields: 'client_business_id' },
          z.object({ client_business_id: metaId }),
        )
      ).client_business_id
    : debug.user_id;
  if (!principal) denied();
  const grants = new Set([...(debug.scopes ?? []), ...(debug.granular_scopes ?? []).map((g) => g.scope)]);
  if (!config.scopes.every((scope) => grants.has(scope))) denied();
  const choices = new Map<string, Candidate>();
  const diagnostics = { returned: 0, missingName: 0, missingPageToken: 0, missingTasks: 0, missingScopes: 0 };
  let after = '';
  for (let page = 0; page < 10; page++) {
    const result = await graphRequest(
      config,
      instagram ? 'me/assigned_instagram_accounts' : 'me/accounts',
      token.access_token,
      {
        fields: instagram ? 'id,username' : 'id,name,tasks,access_token',
        limit: '100',
        ...(after ? { after } : {}),
      },
      metaPage,
    );
    for (const account of result.data) {
      diagnostics.returned++;
      const name = instagram ? account.username && '@' + account.username : account.name;
      const tasks = account.tasks ?? [];
      const eligibleTask = tasks.some((task) => [
        'MANAGE',
        'CREATE_CONTENT',
        'MODERATE',
        'PROFILE_PLUS_FULL_CONTROL',
        'PROFILE_PLUS_CREATE_CONTENT',
        'PROFILE_PLUS_MODERATE',
      ].includes(task));
      if (!name) diagnostics.missingName++;
      if (!instagram && !account.access_token) diagnostics.missingPageToken++;
      if (!instagram && !eligibleTask) diagnostics.missingTasks++;
      if (!name || (!instagram && (!account.access_token || !eligibleTask))) continue;
      const scopes = [...grants].filter((scope) => {
        const grantsForScope = debug.granular_scopes?.filter(
          (g) => g.scope === scope && g.target_ids?.length,
        );
        return !grantsForScope?.length || grantsForScope.some((g) => g.target_ids?.includes(account.id));
      });
      if (!config.scopes.every((scope) => scopes.includes(scope))) {
        diagnostics.missingScopes++;
        continue;
      }
      choices.set(account.id, {
        externalId: account.id,
        name,
        expiresAt,
        tasks,
        scopes,
        credentials: {
          access: token.access_token,
          principal,
          ...(!instagram ? { pageAccess: account.access_token } : {}),
        },
      });
    }
    if (!result.paging?.next) {
      if (onboarding && !choices.size) {
        const portfolioGrant = grants.has('business_management');
        console.info(JSON.stringify({ metric: 'studio_meta_discovery_empty', provider: config.provider, ...diagnostics, portfolioGrant }));
        if (instagram) {
          throw new ApiError(422, 'instagram_accounts_missing', 'Meta did not share an eligible Instagram professional account. Choose the business portfolio and Instagram account during consent.');
        }
        if (!diagnostics.returned && !portfolioGrant) {
          throw new ApiError(422, 'facebook_portfolio_access', 'Meta shared no Pages. Portfolio Pages require the business_management grant and a role in that portfolio.');
        }
        if (!diagnostics.returned) {
          throw new ApiError(422, 'facebook_pages_missing', 'Meta shared no Pages. Check your Page access and select the Page during consent.');
        }
        throw new ApiError(422, 'facebook_pages_ineligible', 'Meta returned Pages without the required Page access, tasks, or permissions. Review the grants and try again.');
      }
      return [...choices.values()];
    }
    const cursor = result.paging.cursors?.after;
    if (!cursor || cursor === after) providerFailure();
    after = cursor;
  }
  throw new ApiError(
    422,
    'too_many_accounts',
    'Share fewer accounts in the Meta login dialog and try again.',
  );
}

function googleExchange(config: OAuthConfig, params: Record<string, string>) {
  return request(googleToken, tokenSchema, {
    method: 'POST',
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.secret,
      ...params,
    }),
  });
}

async function channels(config: OAuthConfig, token: Token): Promise<Candidate[]> {
  const scopes = token.scope?.split(/\s+/) ?? [];
  if (!token.refresh_token || !token.expires_in || !config.scopes.every((scope) => scopes.includes(scope)))
    denied();
  const expiresAt = new Date(Date.now() + token.expires_in * 1000).toISOString();
  const headers = bearer(token.access_token);
  // A Google subject groups authorizations for revocation only. Channel IDs
  // come exclusively from channels.list(mine=true), never from a login name.
  const { sub } = await request(
    'https://openidconnect.googleapis.com/v1/userinfo',
    z.object({ sub: z.string().min(1).max(255) }),
    { headers },
  );
  const results: Candidate[] = [];
  let pageToken = '';
  for (let page = 0; page < 10; page++) {
    const url = new URL('https://youtube.googleapis.com/youtube/v3/channels');
    url.search = new URLSearchParams({
      part: 'id,snippet',
      mine: 'true',
      maxResults: '50',
      fields: 'nextPageToken,items(id,snippet/title)',
      ...(pageToken ? { pageToken } : {}),
    }).toString();
    const response = await request(
      url,
      z.object({
        items: z.array(z.object({ id: z.string().min(1), snippet: z.object({ title: label }) })).optional(),
        nextPageToken: z.string().optional(),
      }),
      { headers },
    );
    for (const item of response.items ?? []) {
      results.push({
        externalId: item.id,
        name: item.snippet.title,
        expiresAt,
        scopes,
        tasks: [],
        credentials: { access: token.access_token, refresh: token.refresh_token, principal: sub },
      });
    }
    if (!response.nextPageToken) return results;
    pageToken = response.nextPageToken;
  }
  providerFailure();
}

export async function exchange(config: OAuthConfig, code: string, verifier: string) {
  if (config.provider === 'youtube') {
    const token = await googleExchange(config, {
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      redirect_uri: config.redirect,
    });
    return channels(config, token);
  }
  const first = await metaExchange(config, { code, redirect_uri: config.redirect });
  const token =
    config.provider === 'facebook'
      ? await metaExchange(config, { grant_type: 'fb_exchange_token', fb_exchange_token: first.access_token })
      : first;
  return metaAccounts(config, token, true);
}

export async function verifyAccount(
  config: OAuthConfig,
  externalId: string,
  credentials: Credentials,
  previousScopes: string[],
  requireUniqueChannel = false,
) {
  let accounts: Candidate[];
  if (config.provider === 'youtube') {
    if (!credentials.refresh) denied();
    const token = await googleExchange(config, {
      grant_type: 'refresh_token',
      refresh_token: credentials.refresh,
    });
    accounts = await channels(config, {
      ...token,
      refresh_token: token.refresh_token ?? credentials.refresh,
      scope: token.scope ?? previousScopes.join(' '),
    });
    if (requireUniqueChannel && accounts.length !== 1) {
      throw new ApiError(403, 'channel_ambiguous', 'Reconnect and authorize a single YouTube channel.');
    }
  } else {
    accounts = await metaAccounts(config, { access_token: credentials.access });
  }
  const match = accounts.find(
    (a) => a.externalId === externalId && a.credentials.principal === credentials.principal,
  );
  if (!match) denied();
  return match;
}

export async function revoke(config: OAuthConfig, credentials: Credentials) {
  if (config.provider === 'instagram')
    throw new ApiError(409, 'portfolio_required', 'Remove the integration in Meta Business settings.');
  try {
    const google = config.provider === 'youtube';
    const url = new URL(google ? 'https://oauth2.googleapis.com/revoke' : graph + 'me/permissions');
    if (!google)
      url.searchParams.set(
        'appsecret_proof',
        createHmac('sha256', config.secret).update(credentials.access).digest('hex'),
      );
    const response = await fetch(url, {
      ...(google
        ? { method: 'POST', body: new URLSearchParams({ token: credentials.refresh ?? credentials.access }) }
        : { method: 'DELETE', headers: bearer(credentials.access) }),
      signal: AbortSignal.timeout(12000),
      redirect: 'error',
    });
    if (!response.ok) return false;
    if (google) return response.status === 200;
    const result = (await response.json()) as true | { success?: boolean };
    return result === true || result?.success === true;
  } catch {
    return false;
  }
}
