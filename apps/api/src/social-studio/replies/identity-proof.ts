import { createHmac } from 'node:crypto';
import { z } from 'zod';
import { ApiError } from '../../lib/httpError.js';
import { digest, googleScope } from '../oauth/config.js';

const tokenResponse = z.object({ access_token: z.string().min(1).max(4096) });
const channelId = z.string().regex(/^UC[A-Za-z0-9_-]{22}$/);
const channelResponse = z.object({
  items: z
    .array(z.object({ id: channelId }))
    .max(50)
    .default([]),
  nextPageToken: z.string().min(1).max(2048).optional(),
});

export function contactOrigin() {
  const raw = process.env.SOCIAL_STUDIO_WEB_ORIGIN?.trim().replace(/\/$/, '');
  if (!raw || !URL.canParse(raw)) return null;
  const url = new URL(raw);
  const local = process.env.NODE_ENV !== 'production' && ['127.0.0.1', 'localhost'].includes(url.hostname);
  return url.origin === raw && (url.protocol === 'https:' || (url.protocol === 'http:' && local))
    ? raw
    : null;
}

export function contactGoogleConfig() {
  if (process.env.SOCIAL_STUDIO_YOUTUBE_CONTACT_ENABLED !== 'true') return null;
  const origin = contactOrigin();
  const clientId = process.env.SOCIAL_STUDIO_CONTACT_GOOGLE_CLIENT_ID?.trim();
  const secret = process.env.SOCIAL_STUDIO_CONTACT_GOOGLE_CLIENT_SECRET?.trim();
  const studioClientId = process.env.SOCIAL_STUDIO_GOOGLE_CLIENT_ID?.trim();
  if (!origin || !clientId || !secret || clientId === studioClientId) return null;
  return { clientId, secret, redirectUri: origin + '/api/studio/social-contact/callback' };
}

type GoogleConfig = NonNullable<ReturnType<typeof contactGoogleConfig>>;

export function youtubeAuthorFingerprint(businessId: string, connectionId: string, authorId: string | null) {
  const key = process.env.SOCIAL_STUDIO_TOKEN_KEY?.trim() ?? '';
  if (!authorId || !channelId.safeParse(authorId).success || !/^[0-9a-f]{64}$/i.test(key)) return null;
  const scopedKey = createHmac('sha256', Buffer.from(key, 'hex'))
    .update('knock:social-contact:youtube:v1')
    .digest();
  return createHmac('sha256', scopedKey)
    .update(JSON.stringify([businessId, connectionId, authorId]))
    .digest('base64url');
}

export function customerConsentUrl(config: GoogleConfig, state: string, verifier: string) {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search = new URLSearchParams({
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: googleScope + 'readonly',
    access_type: 'online',
    prompt: 'select_account',
    include_granted_scopes: 'false',
    state,
    code_challenge: digest(verifier),
    code_challenge_method: 'S256',
  }).toString();
  return url.toString();
}

function proofFailed() {
  return new ApiError(409, 'youtube_proof_failed', 'YouTube verification did not finish. Try again.');
}

async function googleJson(url: URL | string, init: RequestInit) {
  try {
    const response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(8_000) });
    if (!response.ok) throw proofFailed();
    return (await response.json()) as unknown;
  } catch {
    throw proofFailed();
  }
}

/** Use an access token during this request only. No offline grant is requested or stored. */
export async function verifyYoutubeAuthor(
  config: GoogleConfig,
  code: string,
  verifier: string,
  isExpectedChannel: (id: string) => boolean,
) {
  const token = tokenResponse.safeParse(
    await googleJson('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: new URLSearchParams({
        code,
        client_id: config.clientId,
        client_secret: config.secret,
        redirect_uri: config.redirectUri,
        grant_type: 'authorization_code',
        code_verifier: verifier,
      }),
    }),
  );
  if (!token.success) throw proofFailed();

  // YouTube, rather than Google Sign-In, vouches for the channels owned by
  // this authenticated account. Bound both pagination and duplicated cursors.
  const seen = new Set<string>();
  let nextPageToken: string | undefined;
  for (let pageNumber = 0; pageNumber < 5; pageNumber++) {
    const url = new URL('https://youtube.googleapis.com/youtube/v3/channels');
    url.searchParams.set('part', 'id');
    url.searchParams.set('mine', 'true');
    url.searchParams.set('maxResults', '50');
    url.searchParams.set('fields', 'items(id),nextPageToken');
    if (nextPageToken) url.searchParams.set('pageToken', nextPageToken);
    const page = channelResponse.safeParse(
      await googleJson(url, { headers: { Authorization: 'Bearer ' + token.data.access_token } }),
    );
    if (!page.success) throw proofFailed();
    if (page.data.items.some((item) => isExpectedChannel(item.id))) return true;
    nextPageToken = page.data.nextPageToken;
    if (!nextPageToken || seen.has(nextPageToken)) return false;
    seen.add(nextPageToken);
  }
  return false;
}
