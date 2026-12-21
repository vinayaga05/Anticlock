import { AppState, NativeModules, TurboModuleRegistry, type TurboModule } from 'react-native';
import { analyticsPayload, opaqueId, type EventName, type EventParams, type EventPayload } from './events';
import { analyticsScreenName } from './screens';

export { otpFailureReason, resultCountBucket, type CommerceItem } from './events';

const preferencesKey = 'telemetry-preferences-v1';
const attributionKey = 'telemetry-payment-installation-v1';
type Preference = 'analytics' | 'crashReports';
type Preferences = Readonly<Record<Preference, boolean>>;
const disabled: Preferences = { analytics: false, crashReports: false };
let preferences: Preferences | undefined;
const listeners = new Set<() => void>();
const telemetryStorage = () => (require('@/shared/services/storage') as typeof import('@/shared/services/storage')).storage;

export function getTelemetryPreferences(): Preferences {
  if (preferences) return preferences;
  try {
    const saved = JSON.parse(telemetryStorage().getString(preferencesKey) ?? 'null');
    preferences = { analytics: saved?.analytics === true, crashReports: saved?.crashReports === true };
  } catch {
    preferences = disabled;
  }
  return preferences;
}

export function subscribeTelemetryPreferences(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

const analyticsSdk = () => require('@react-native-firebase/analytics') as typeof import('@react-native-firebase/analytics');
const crashSdk = () => require('@react-native-firebase/crashlytics') as typeof import('@react-native-firebase/crashlytics');
const buildInfo = NativeModules.KnockBuildInfo as { staging?: boolean; build?: string; version?: string } | undefined;
export const isStagingBuild = buildInfo?.staging === true;

let userId: string | null = null;
let initialized = false;
let analyticsReady = false;
let crashReady = false;
let analyticsEpoch = 0;
let crashEpoch = 0;
let analyticsQueue = Promise.resolve();
let crashQueue = Promise.resolve();
let route: { key: string; name: string } | undefined;
let lastScreen: string | undefined;

function queueAnalytics(task: () => Promise<unknown>) {
  analyticsQueue = analyticsQueue.then(task).then(() => {}, () => {});
}
function queueCrash(task: () => Promise<unknown>) {
  crashQueue = crashQueue.then(task).then(() => {}, () => {});
}

function applyAnalytics() {
  const allowed = getTelemetryPreferences().analytics;
  const epoch = analyticsEpoch;
  const nextUser = userId;
  queueAnalytics(async () => {
    if (epoch !== analyticsEpoch) return;
    analyticsReady = false;
    const sdk = analyticsSdk();
    const instance = sdk.getAnalytics();
    if (!allowed) await sdk.setAnalyticsCollectionEnabled(instance, false);
    await sdk.setUserId(instance, allowed ? nextUser : null);
    await sdk.setConsent(instance, {
      analytics_storage: allowed,
      ad_storage: false,
      ad_user_data: false,
      ad_personalization: false,
    });
    if (allowed) await sdk.setAnalyticsCollectionEnabled(instance, true);
    analyticsReady = allowed && epoch === analyticsEpoch;
    if (analyticsReady) refreshAttribution();
  });
}

function buildValue(value: unknown) {
  return typeof value === 'string' && /^\d+(?:\.\d+){0,3}$/.test(value) ? value : 'unknown';
}

function applyCrashReports(collectionChanged: boolean, coldLaunch = false) {
  const allowed = getTelemetryPreferences().crashReports;
  const epoch = crashEpoch;
  const nextUser = userId;
  queueCrash(async () => {
    if (epoch !== crashEpoch) return;
    crashReady = false;
    const sdk = crashSdk();
    const instance = sdk.getCrashlytics();
    if (!allowed) {
      await sdk.setUserId(instance, '');
      await sdk.setCrashlyticsCollectionEnabled(instance, false);
      await sdk.deleteUnsentReports(instance);
      return;
    }
    // Crashlytics may keep local reports while disabled. Drop those before the
    // first opt-in, while preserving opted-in reports across cold starts.
    if (collectionChanged) await sdk.deleteUnsentReports(instance);
    if (epoch !== crashEpoch) return;
    // This enables the RNFirebase bridge. Native auto-upload stays disabled
    // so opting out stops future uploads without waiting for another launch.
    await sdk.setCrashlyticsCollectionEnabled(instance, true);
    await sdk.setUserId(instance, nextUser ?? '');
    await sdk.setAttributes(instance, {
      app_build: buildValue(buildInfo?.build),
      app_version: buildValue(buildInfo?.version),
      visible_screen: route?.name ?? 'launch',
    });
    crashReady = epoch === crashEpoch;
    if (coldLaunch && crashReady) sdk.sendUnsentReports(instance);
  });
}

/** Called where the authoritative auth session is installed or cleared. */
export function setTelemetryUser(id: string | null) {
  const nextUser = opaqueId(id) ? id : null;
  if (initialized && userId === nextUser) return;
  const coldLaunch = !initialized;
  userId = nextUser;
  initialized = true;
  applyAnalytics();
  applyCrashReports(false, coldLaunch);
  emitVisibleScreen();
  void syncAttributionRevocation();
}

export function setTelemetryPreference(key: Preference, value: boolean) {
  const current = getTelemetryPreferences();
  if (current[key] === value) return;
  preferences = { ...current, [key]: value };
  try { telemetryStorage().set(preferencesKey, JSON.stringify(preferences)); } catch { /* apply in memory */ }
  listeners.forEach(listener => listener());
  if (key === 'analytics') {
    analyticsEpoch += 1;
    analyticsReady = false;
    attribution = undefined;
    if (!value) {
      lastScreen = undefined;
    }
    void syncAttributionRevocation();
    applyAnalytics();
    emitVisibleScreen();
  } else {
    crashEpoch += 1;
    crashReady = false;
    applyCrashReports(true);
  }
}

export function track<N extends EventName>(name: N, parameters: EventParams<N>) {
  if (!getTelemetryPreferences().analytics) return;
  const epoch = analyticsEpoch;
  const payload = analyticsPayload(name, parameters);
  if (!payload) return;
  queueAnalytics(async () => {
    if (!analyticsReady || epoch !== analyticsEpoch) return;
    // The v26 modular wrapper discards the native promise. Await the underlying
    // method so a native rejection cannot become an unhandled rejection.
    const analytics = analyticsSdk().getAnalytics() as unknown as {
      logEvent(event: EventName, parameters: EventPayload): Promise<void>;
    };
    await analytics.logEvent(name, payload);
  });
}

export function setVisibleTelemetryScreen(name: string, key: string) {
  if (route?.key === key) return;
  route = { key, name: analyticsScreenName(name) };
  emitVisibleScreen();
  if (!getTelemetryPreferences().crashReports) return;
  const screen = route.name;
  const epoch = crashEpoch;
  queueCrash(async () => {
    if (!crashReady || epoch !== crashEpoch) return;
    const sdk = crashSdk();
    await sdk.setAttribute(sdk.getCrashlytics(), 'visible_screen', screen);
  });
}

function emitVisibleScreen() {
  if (!route || !initialized || !getTelemetryPreferences().analytics || lastScreen === route.key) return;
  const screen = route.name;
  const epoch = analyticsEpoch;
  lastScreen = route.key;
  queueAnalytics(async () => {
    if (!analyticsReady || epoch !== analyticsEpoch) return;
    const sdk = analyticsSdk();
    await sdk.logScreenView(sdk.getAnalytics(), { screen_name: screen, screen_class: screen });
  });
}

type Attribution = { firebaseAppId: string; appInstanceId: string; sessionId?: number };
let attribution: Attribution | undefined;
let fetchingInstanceEpoch: number | undefined;
let sessionRequested = 0;

function refreshAttribution(refreshSession = false) {
  if (!analyticsReady || !getTelemetryPreferences().analytics) return;
  const epoch = analyticsEpoch;
  if (fetchingInstanceEpoch === epoch || (attribution && !refreshSession)) return;
  fetchingInstanceEpoch = epoch;
  const request = ++sessionRequested;
  if (refreshSession && attribution) {
    attribution = { firebaseAppId: attribution.firebaseAppId, appInstanceId: attribution.appInstanceId };
  }
  void (async () => {
    const sdk = analyticsSdk();
    const instance = sdk.getAnalytics();
    const firebaseAppId = instance.app.options.appId;
    if (!firebaseAppId) return;
    const appInstanceId = attribution?.appInstanceId ?? await sdk.getAppInstanceId(instance);
    if (epoch !== analyticsEpoch || !appInstanceId) return;
    attribution = { firebaseAppId, appInstanceId };
    fetchingInstanceEpoch = undefined;
    // The native session lookup can resolve after checkout starts. Prefer
    // attribution without a session to blocking the payment request.
    const sessionId = await sdk.getSessionId(instance);
    if (epoch === analyticsEpoch && request === sessionRequested && sessionId && Number.isSafeInteger(sessionId)) {
      attribution = { firebaseAppId, appInstanceId, sessionId };
    }
  })().catch(() => {}).finally(() => {
    if (request === sessionRequested) fetchingInstanceEpoch = undefined;
  });
}

export function refreshTelemetrySession() {
  if (AppState.currentState === 'active') {
    refreshAttribution(true);
    void syncAttributionRevocation();
  }
}

export function checkoutAnalyticsAttribution(): Attribution | undefined {
  if (!userId || !analyticsReady || !getTelemetryPreferences().analytics) return undefined;
  refreshAttribution();
  if (!attribution) return undefined;
  try {
    const { firebaseAppId, appInstanceId } = attribution;
    const key = `${attributionKey}:${userId}`;
    const storage = telemetryStorage();
    const saved = JSON.parse(storage.getString(key) ?? 'null') as StoredAttribution | null;
    if (saved?.revoke) return undefined;
    storage.set(key, JSON.stringify({ firebaseAppId, appInstanceId }));
  } catch {
    // Without a revocation marker, skip server attribution for this checkout.
    return undefined;
  }
  return { ...attribution };
}

type StoredAttribution = Omit<Attribution, 'sessionId'> & { revoke?: true };
let revokingToken: string | null = null;
async function syncAttributionRevocation() {
  if (!userId) return;
  const key = `${attributionKey}:${userId}`;
  let token: string | null = null;
  let started = false;
  try {
    const storage = telemetryStorage();
    const saved = JSON.parse(storage.getString(key) ?? 'null') as StoredAttribution | null;
    if (!saved || (getTelemetryPreferences().analytics && !saved.revoke)) return;
    const { firebaseAppId, appInstanceId } = saved;
    const marker = JSON.stringify({ firebaseAppId, appInstanceId, revoke: true });
    if (!saved.revoke) storage.set(key, marker);
    const { getApiToken, apiRequest } = require('@/shared/api/client') as typeof import('@/shared/api/client');
    token = getApiToken();
    if (!token || revokingToken === token) return;
    revokingToken = token;
    started = true;
    await apiRequest('/v1/payments/analytics-attribution', {
      method: 'DELETE', body: JSON.stringify({ firebaseAppId, appInstanceId }),
    });
    if (storage.getString(key) === marker) storage.remove(key);
  } catch {
    // A later foreground or authenticated launch can retry.
  } finally {
    if (started && revokingToken === token) revokingToken = null;
  }
}

type DiagnosticCode = 'otp_unavailable' | 'payment_status_unavailable' | 'payment_sdk_error' | 'javascript_fatal';
function sanitizedFrames(error: Error) {
  return (typeof error?.stack === 'string' ? error.stack : '').split('\n').slice(1, 41).flatMap(line => {
    const location = line.match(/(?:^|[/ (@])(index\.android\.bundle|main\.jsbundle|main\.bundle):([0-9]+):([0-9]+)\)?\s*$/);
    if (!location) return [];
    const [, bundle, row, column] = location;
    return [{
      src: bundle, fn: 'anonymous', file: `${bundle}:${row}:${column}`, line: Number(row), col: Number(column),
    }];
  });
}

function diagnosticError(code: DiagnosticCode, frames: ReturnType<typeof sanitizedFrames>) {
  const error = new Error(code);
  error.name = 'KnockDiagnostic';
  error.stack = [`KnockDiagnostic: ${code}`, ...frames.map(frame => `    at anonymous (${frame.file})`)].join('\n');
  return error;
}

export function reportDiagnostic(code: Exclude<DiagnosticCode, 'javascript_fatal'>) {
  if (!crashReady || !getTelemetryPreferences().crashReports) return;
  const epoch = crashEpoch;
  const error = diagnosticError(code, sanitizedFrames(new Error()));
  queueCrash(async () => {
    if (!crashReady || epoch !== crashEpoch) return;
    const sdk = crashSdk();
    const instance = sdk.getCrashlytics();
    sdk.recordError(instance, error, code);
  });
}

interface CrashlyticsBridge extends TurboModule {
  recordErrorPromise(report: {
    message: string;
    isUnhandledRejection: boolean;
    frames: ReturnType<typeof sanitizedFrames>;
  }): Promise<void>;
}

/** Keep the original RN fatal path, but send only bundle locations and a fixed code to Firebase. */
export function installCrashTelemetry() {
  const errors = (globalThis as typeof globalThis & {
    ErrorUtils?: { getGlobalHandler(): (error: Error, fatal?: boolean) => void;
      setGlobalHandler(handler: (error: Error, fatal?: boolean) => void): void };
  }).ErrorUtils;
  if (!errors) return;
  const previous = errors.getGlobalHandler();
  errors.setGlobalHandler(async (original, fatal) => {
    if (!fatal || __DEV__) {
      previous(original, fatal);
      return;
    }
    const frames = sanitizedFrames(original);
    const safe = diagnosticError('javascript_fatal', frames);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const native = getTelemetryPreferences().crashReports
        ? TurboModuleRegistry.get<CrashlyticsBridge>('NativeRNFBTurboCrashlytics')
        : null;
      if (native) {
        await Promise.race([
          native.recordErrorPromise({ message: 'javascript_fatal', isUnhandledRejection: false, frames }),
          new Promise<void>(resolve => { timer = setTimeout(resolve, 250); }),
        ]);
      }
    } catch {
      // Reporting must never replace the application error handler.
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      previous(safe, fatal);
    }
  });
}

export function triggerStagingCrash(kind: 'native' | 'javascript') {
  if (!isStagingBuild || !crashReady || !getTelemetryPreferences().crashReports) return;
  if (kind === 'javascript') {
    setTimeout(() => { throw new Error('Staging Crashlytics JavaScript test'); }, 0);
    return;
  }
  try {
    const sdk = crashSdk();
    sdk.crash(sdk.getCrashlytics());
  } catch {
    // A staging install with unavailable Firebase should remain usable.
  }
}
