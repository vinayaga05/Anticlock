import { studioFormats, type StudioOAuthProvider } from '@anticlock/contracts/social-studio';
import { googleScope, oauthConfig } from '../oauth/config.js';
import { studioCanSignMedia } from '../assets.js';

export function enabled(provider: StudioOAuthProvider) {
  return (
    process.env.SOCIAL_STUDIO_ENABLED === 'true' &&
    process.env['SOCIAL_STUDIO_' + provider.toUpperCase() + '_PUBLISH_ENABLED'] === 'true'
  );
}
export function capabilities(provider: StudioOAuthProvider, scopes: string[], tasks: string[]) {
  const required = {
    facebook: 'pages_manage_posts',
    instagram: 'instagram_content_publish',
    youtube: googleScope + 'upload',
  }[provider];
  let issue: string | null = null;
  if (!enabled(provider)) issue = 'Publishing is off for this platform.';
  else if (!oauthConfig(provider)) issue = 'Configure the provider first.';
  else if (provider === 'instagram' && !studioCanSignMedia())
    issue = 'Configure private R2 storage for Instagram publishing.';
  else if (provider === 'youtube' && process.env.SOCIAL_STUDIO_YOUTUBE_UPLOAD_SCOPE !== 'true')
    issue = 'YouTube upload consent is disabled.';
  else if (!scopes.includes(required)) issue = 'Reconnect and grant ' + required + '.';
  else if (
    provider === 'facebook' &&
    !tasks.some((t) =>
      ['MANAGE', 'CREATE_CONTENT', 'PROFILE_PLUS_CREATE_CONTENT', 'PROFILE_PLUS_FULL_CONTROL'].includes(t),
    )
  )
    issue = 'Page content creation access is required.';
  return { publishIssue: issue, publishFormats: issue ? [] : [...studioFormats[provider]] };
}
