import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { StudioOAuthProvider } from '@anticlock/contracts/social-studio';
import { ApiError } from '../../lib/httpError.js';

export const digest = (value: string) => createHash('sha256').update(value).digest('base64url');
export const randomSecret = () => randomBytes(32).toString('base64url');
export const googleScope = 'https://www.googleapis.com/auth/youtube.';
export const graphVersion = 'v27.0';

function key() {
  const value = process.env.SOCIAL_STUDIO_TOKEN_KEY?.trim() ?? '';
  return /^[0-9a-f]{64}$/i.test(value) ? Buffer.from(value, 'hex') : null;
}

function unavailable(): never {
  throw new ApiError(
    503,
    'oauth_unavailable',
    'This connection is not configured. Contact your Studio administrator.',
  );
}

export function seal(context: string, data: unknown) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key() ?? unavailable(), nonce);
  cipher.setAAD(Buffer.from('studio:v1:' + context));
  const body = Buffer.concat([cipher.update(JSON.stringify(data), 'utf8'), cipher.final()]);
  return [
    'v1',
    nonce.toString('base64url'),
    cipher.getAuthTag().toString('base64url'),
    body.toString('base64url'),
  ].join('.');
}

export function unseal<T>(context: string, envelope: string): T {
  const [version, nonce, tag, body, ...extra] = envelope.split('.');
  if (version !== 'v1' || !body || !nonce || !tag || extra.length) unavailable();
  const decipher = createDecipheriv('aes-256-gcm', key() ?? unavailable(), Buffer.from(nonce, 'base64url'), {
    authTagLength: 16,
  });
  decipher.setAAD(Buffer.from('studio:v1:' + context));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return JSON.parse(
    Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8'),
  );
}

export function oauthConfig(provider: StudioOAuthProvider) {
  const env = process.env;
  const google = provider === 'youtube';
  const prefix = google ? 'SOCIAL_STUDIO_GOOGLE' : 'SOCIAL_STUDIO_META';
  const clientId = env[prefix + (google ? '_CLIENT_ID' : '_APP_ID')]?.trim();
  const secret = env[prefix + (google ? '_CLIENT_SECRET' : '_APP_SECRET')]?.trim();
  const configId = google ? '' : env['SOCIAL_STUDIO_' + provider.toUpperCase() + '_CONFIG_ID']?.trim();
  const raw = env.SOCIAL_STUDIO_WEB_ORIGIN?.trim();
  const encryptionKey = key();
  if (
    env['SOCIAL_STUDIO_' + provider.toUpperCase() + '_ENABLED'] !== 'true' ||
    !raw ||
    !encryptionKey ||
    !clientId ||
    !secret ||
    !URL.canParse(raw)
  )
    return null;
  const web = new URL(raw);
  const local = google && env.NODE_ENV !== 'production' && ['localhost', '127.0.0.1'].includes(web.hostname);
  if (
    web.origin !== raw.replace(/\/$/, '') ||
    (web.protocol !== 'https:' && !(web.protocol === 'http:' && local))
  )
    return null;
  if (
    !google &&
    (!/^\d+$/.test(clientId) ||
      !/^\d+$/.test(configId ?? '') ||
      env.SOCIAL_STUDIO_FACEBOOK_CONFIG_ID?.trim() === env.SOCIAL_STUDIO_INSTAGRAM_CONFIG_ID?.trim())
  )
    return null;
  const redirect = web.origin + '/api/studio/oauth/' + provider + '/callback';
  const scopes = google
    ? [
        'openid',
        googleScope + 'readonly',
        ...(env.SOCIAL_STUDIO_YOUTUBE_UPLOAD_SCOPE === 'true' ? [googleScope + 'upload'] : []),
        ...(env.SOCIAL_STUDIO_YOUTUBE_COMMENT_SCOPE === 'true' ? [googleScope + 'force-ssl'] : []),
      ]
    : provider === 'instagram'
    ? ['instagram_basic']
    : ['pages_show_list', 'pages_read_engagement'];
  return {
    provider,
    clientId,
    secret,
    configId: configId ?? '',
    redirect,
    scopes,
    // Detect an unexpected key change without decrypting any credential on a list request.
    binding: [provider, clientId, configId, digest(encryptionKey.toString('hex')).slice(0, 16)].join(':'),
  };
}
export type OAuthConfig = NonNullable<ReturnType<typeof oauthConfig>>;

export function configured(provider: StudioOAuthProvider, binding?: string) {
  const config = oauthConfig(provider);
  if (!config || (binding && config.binding !== binding)) unavailable();
  return config;
}
