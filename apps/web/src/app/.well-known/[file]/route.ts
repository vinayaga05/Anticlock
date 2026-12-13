const cacheHeaders = { 'Cache-Control': 'public, max-age=3600' };
const knockAppId = 'com.anticlock.app';

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ file: string }> }
) {
  const { file } = await params;
  if (file === 'assetlinks.json') {
    const fingerprints = (process.env.ANDROID_SHA256_CERT_FINGERPRINTS ?? '')
      .split(',')
      .map((value) => value.trim().toUpperCase())
      .filter((value) => /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(value));
    if (fingerprints.length) {
      return Response.json(
        [
          {
            relation: ['delegate_permission/common.handle_all_urls'],
            target: {
              namespace: 'android_app',
              package_name: knockAppId,
              sha256_cert_fingerprints: [...new Set(fingerprints)],
            },
          },
        ],
        { headers: cacheHeaders }
      );
    }
  }
  if (file === 'apple-app-site-association') {
    const teamId = process.env.APPLE_TEAM_ID?.trim();
    if (teamId && /^[A-Z0-9]{10}$/.test(teamId)) {
      return Response.json(
        {
          applinks: {
            apps: [],
            details: [
              { appID: `${teamId}.${knockAppId}`, paths: ['/promotions/*', '/r/*', '/shop/store/*'] },
            ],
          },
        },
        { headers: cacheHeaders }
      );
    }
  }
  return new Response(null, { status: 404 });
}
