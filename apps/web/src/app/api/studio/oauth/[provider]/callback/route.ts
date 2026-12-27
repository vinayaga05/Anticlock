import { randomBytes } from 'node:crypto';
import { studioOAuthProviders } from '@anticlock/contracts/social-studio';

// A cross-site redirect cannot carry the Strict Knock cookie. Serve an isolated
// first-party page, clear the URL and submit once from our own origin. No user
// input is rendered into HTML. Provider tokens never pass through this page.
export async function GET(_request: Request, context: { params: Promise<{ provider: string }> }) {
  const { provider } = await context.params;
  if (!process.env.SOCIAL_STUDIO_API_URL || !studioOAuthProviders.some((p) => p === provider))
    return new Response(null, { status: 404 });
  const nonce = randomBytes(18).toString('base64');
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"><title>Connecting to Knock</title>
    </head><body><p role="status">Checking account access…</p>
    <noscript>Enable JavaScript and return to Knock Social Studio.</noscript>
    <script nonce="${nonce}">
    (async () => {
      const query = new URLSearchParams(location.search);
      history.replaceState(null, '', location.pathname);
      let status = 'failed';
      let business = '';
      try {
        business = sessionStorage.getItem('studio-return-business') || '';
        sessionStorage.removeItem('studio-return-business');
        const state = query.get('state');
        const code = !query.has('error') && query.getAll('code').length === 1 ? query.get('code') : undefined;
        if (!state || query.getAll('state').length !== 1) throw Error();
        const response = await fetch('/api/studio/oauth/${provider}/complete', {
          method:'POST', headers:{'Content-Type':'application/json','X-Knock-Studio':'1'},
          body:JSON.stringify({state,code})
        });
        const data = await response.json();
        if (response.ok && data.businessId) { status='select'; business=data.businessId; }
        else if (['oauth_cancelled','oauth_permission','no_accounts','facebook_portfolio_access',
          'facebook_pages_missing','facebook_pages_ineligible','instagram_accounts_missing',
          'reconnect_account_mismatch','provider_unavailable','flow_expired','manage_forbidden']
          .includes(data.error?.code)) status=data.error.code;
      } catch {}
      location.replace('/studio#' + new URLSearchParams({oauth:status,business}).toString());
    })();
    </script></body></html>`,
    {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        'X-Robots-Tag': 'noindex, nofollow',
        'Content-Security-Policy':
          "default-src 'none'; script-src 'nonce-" +
          nonce +
          "'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      },
    },
  );
}
