export type UpdatePolicy = {
  enabled: boolean;
  minimumVersionCode: number;
  storeUrl: string;
};

export const DEFAULT_UPDATE_POLICY: UpdatePolicy = {
  enabled: false,
  minimumVersionCode: 0,
  storeUrl: '',
};

export function requiresUpdate(
  installedVersionCode: number,
  policy: UpdatePolicy,
) {
  return (
    policy.enabled &&
    Number.isSafeInteger(policy.minimumVersionCode) &&
    policy.minimumVersionCode > 0 &&
    installedVersionCode < policy.minimumVersionCode
  );
}

// Restrict remote destinations to the production app's HTTPS Google Play listing.
export function playStoreUrl(configured: string, packageName: string) {
  const fallback = `https://play.google.com/store/apps/details?id=${packageName}`;
  try {
    const url = new URL(configured);
    return url.protocol === 'https:' &&
      url.hostname === 'play.google.com' &&
      !url.username &&
      !url.password &&
      !url.port &&
      url.pathname === '/store/apps/details' &&
      url.searchParams.get('id') === packageName
      ? url.toString()
      : fallback;
  } catch {
    return fallback;
  }
}

export async function openPlayStore(
  configured: string,
  packageName: string,
  openUrl: (url: string) => Promise<unknown>,
) {
  const web = playStoreUrl(configured, packageName);
  try {
    await openUrl(
      web.replace(
        'https://play.google.com/store/apps/details',
        'market://details',
      ),
    );
  } catch {
    await openUrl(web);
  }
}
