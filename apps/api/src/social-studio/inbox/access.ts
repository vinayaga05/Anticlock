import type { SocialInboxProvider } from '@anticlock/contracts/social-inbox';
import { sql } from '../../db/client.js';
import { ApiError } from '../../lib/httpError.js';
import { configured, googleScope, oauthConfig } from '../oauth/config.js';

export function inboxEnabled() {
  return process.env.SOCIAL_STUDIO_ENABLED === 'true' && process.env.SOCIAL_STUDIO_INBOX_ENABLED === 'true';
}

export function enabledInboxProviders(): SocialInboxProvider[] {
  if (!inboxEnabled()) return [];
  return (['facebook', 'instagram', 'youtube'] as const).filter(
    (provider) => process.env['SOCIAL_STUDIO_' + provider.toUpperCase() + '_INBOX_ENABLED'] === 'true',
  );
}

export function requiredInboxScopes(provider: SocialInboxProvider): string[] {
  if (provider === 'facebook')
    return ['pages_show_list', 'pages_read_engagement', 'pages_manage_metadata', 'pages_read_user_content'];
  if (provider === 'instagram') return ['instagram_basic', 'instagram_manage_comments'];
  return [googleScope + 'readonly', googleScope + 'force-ssl'];
}

export type InboxConnection = {
  id: string;
  business_id: string;
  provider: SocialInboxProvider;
  external_id: string;
  name: string;
  scopes: string[];
  needs_reconnect: boolean;
  config_id: string;
  expires_at: string | null;
};

export function canSyncAccount(account: InboxConnection) {
  if (!enabledInboxProviders().includes(account.provider)) return false;
  if (account.provider === 'youtube' && process.env.SOCIAL_STUDIO_YOUTUBE_COMMENT_SCOPE !== 'true')
    return false;
  const config = oauthConfig(account.provider);
  return (
    config?.binding === account.config_id &&
    !account.needs_reconnect &&
    (account.provider === 'youtube' || !account.expires_at || Date.parse(account.expires_at) > Date.now()) &&
    [...config.scopes, ...requiredInboxScopes(account.provider)].every((scope) =>
      account.scopes.includes(scope),
    )
  );
}

export async function inboxCredentials(
  business: string,
  id: string,
  externalId: string,
  requireUniqueChannel = false,
) {
  // Use the stored encrypted OAuth connection and the existing provider verification.
  const { verifyConnectionForSync } = await import('../oauth/accounts.js');
  const [account] = await sql<InboxConnection[]>`SELECT id,business_id,provider,external_id,name,scopes,
    needs_reconnect,config_id,expires_at FROM social_studio_connections WHERE business_id=${business} AND id=${id} AND external_id=${externalId}`;
  if (!account || !canSyncAccount(account))
    throw new ApiError(403, 'social_permissions', 'Reconnect with comment permissions.');
  const config = configured(account.provider, account.config_id);
  const verified = await verifyConnectionForSync(
    account.business_id,
    account.id,
    account.external_id,
    requireUniqueChannel,
  );
  if (!requiredInboxScopes(account.provider).every((scope) => verified.scopes.includes(scope)))
    throw new ApiError(403, 'social_permissions', 'Reconnect with comment permissions.');
  return { account, config, credentials: verified.credentials };
}
