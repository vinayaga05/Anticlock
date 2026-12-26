import { randomBytes } from 'node:crypto';

export async function GET() {
  if (!process.env.SOCIAL_STUDIO_API_URL) return new Response(null, { status: 404 });
  const nonce = randomBytes(18).toString('base64');
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"><title>Verifying YouTube for Knock</title>
    </head><body><p role="status">Checking your YouTube channel…</p>
    <noscript>Enable JavaScript and return to the Knock contact page.</noscript>
    <script nonce="${nonce}">
    (async () => {
      const params = new URLSearchParams(location.search);
      history.replaceState(null, '', location.pathname);
      let result = 'verification_failed';
      try {
        if (params.has('error')) {
          result = 'verification_canceled';
        } else {
          const state = params.get('state');
          const code = params.get('code');
          if (!state || !code || params.getAll('state').length !== 1 || params.getAll('code').length !== 1) throw Error();
          const response = await fetch('/api/studio/social-contact/complete', {
            method: 'POST', headers: {'Content-Type':'application/json','X-Knock-Studio':'1'},
            body: JSON.stringify({state, code})
          });
          const data = await response.json();
          if (response.ok && data.verified) result = 'verified';
          else if (data.error?.code === 'contact_channel_mismatch') result = 'channel_mismatch';
        }
      } catch {}
      try { sessionStorage.setItem('knock-contact-result', result); } catch {}
      location.replace('/social-contact');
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
