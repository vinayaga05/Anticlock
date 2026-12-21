export type AppEnvironment = 'production' | 'development' | 'staging';

export const PRODUCTION_API_ORIGIN = 'https://api.anticlock.online';
export const DEVELOPMENT_METRO_PORT = '8082';

/** Only the dedicated development Metro server opts a debug app into Docker.
 * Ordinary debug launches and the production release bundle use production.
 * Keep this choice immutable for the lifetime of the JS runtime.
 */
export function resolveAppEnvironment(
  isDebug: boolean,
  scriptURL?: string,
): AppEnvironment {
  if (!isDebug || !scriptURL) return 'production';
  try {
    const url = new URL(scriptURL);
    return /^https?:$/.test(url.protocol) && url.port === DEVELOPMENT_METRO_PORT
      ? 'development'
      : 'production';
  } catch {
    return 'production';
  }
}

export function developmentApiOrigin(
  platform: string,
  scriptURL?: string,
): string {
  let host: string | undefined;
  try {
    host = scriptURL ? new URL(scriptURL).hostname : undefined;
  } catch {
    /* Use the emulator default. */
  }
  if (host && !['localhost', '127.0.0.1', '[::1]', '::1'].includes(host)) {
    return `http://${host}:4000`;
  }
  return platform === 'android'
    ? 'http://10.0.2.2:4000'
    : 'http://localhost:4000';
}

/** Retain the original production store so existing production data survives. */
export function environmentStorageId(
  base: string,
  environment: AppEnvironment,
): string {
  return environment === 'production' ? base : `${base}.${environment}`;
}

export function stagingApiOrigin(configuredOrigin?: string): string {
  if (!configuredOrigin) return '';
  try {
    const url = new URL(configuredOrigin);
    const hostname = url.hostname.toLowerCase().replace(/\.$/, '');
    if (
      url.protocol === 'https:' &&
      hostname && hostname !== new URL(PRODUCTION_API_ORIGIN).hostname &&
      !url.username && !url.password && !url.search && !url.hash &&
      url.pathname === '/'
    ) return url.origin;
  } catch {
    // An unconfigured staging build still supports launches and crash smoke tests.
  }
  return '';
}
