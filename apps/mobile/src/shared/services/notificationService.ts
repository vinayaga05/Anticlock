import { Linking, NativeModules, Platform, PermissionsAndroid } from 'react-native';
import {
  getMessaging,
  getToken,
  onMessage,
  onNotificationOpenedApp,
  getInitialNotification,
  onTokenRefresh,
  requestPermission,
  hasPermission,
  AuthorizationStatus,
  type RemoteMessage,
} from '@react-native-firebase/messaging';

export type NotificationData = NonNullable<RemoteMessage['data']>;
export type NotificationHandler = (data: NotificationData, notification?: RemoteMessage['notification']) => void;

const permissionListeners = new Set<() => void>();
export function addNotificationPermissionListener(listener: () => void) {
  permissionListeners.add(listener);
  return () => { permissionListeners.delete(listener); };
}

export async function requestNotificationPermission(): Promise<boolean> {
  try {
    if (Platform.OS === 'ios') {
      const status = await requestPermission(getMessaging());
      return status === AuthorizationStatus.AUTHORIZED || status === AuthorizationStatus.PROVISIONAL;
    }
    if (Platform.OS === 'android' && Number(Platform.Version) >= 33) {
      const status = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
      if (status === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) await openNotificationSettings();
      return status === PermissionsAndroid.RESULTS.GRANTED;
    }
    return true;
  } catch {
    return false;
  } finally {
    permissionListeners.forEach(listener => listener());
  }
}

export async function openNotificationSettings() {
  if (Platform.OS === 'android' && Number(Platform.Version) >= 26) {
    try {
      await Linking.sendIntent('android.settings.APP_NOTIFICATION_SETTINGS', [
        {
          key: 'android.provider.extra.APP_PACKAGE',
          value: NativeModules.KnockBuildInfo?.applicationId ?? 'com.anticlock.app',
        },
      ]);
      return;
    } catch {
      // Some Android builds only expose the app settings page.
    }
  }
  await Linking.openSettings();
}

export async function checkNotificationPermission(): Promise<boolean> {
  try {
    if (Platform.OS === 'android' && Number(Platform.Version) >= 33) {
      return await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
    }
    const status = await hasPermission(getMessaging());
    return status === AuthorizationStatus.AUTHORIZED || status === AuthorizationStatus.PROVISIONAL;
  } catch {
    return false;
  }
}

export async function getDeviceToken(): Promise<string | null> {
  try {
    return await getToken(getMessaging());
  } catch (error) {
    console.warn('[Notifications] Could not obtain an FCM token', (error as { code?: string })?.code ?? 'unknown');
    return null;
  }
}

export function setForegroundNotificationHandler(handler: NotificationHandler) {
  try {
    return onMessage(getMessaging(), message => handler(message.data ?? {}, message.notification));
  } catch {
    return () => {};
  }
}

export function setBackgroundNotificationHandler(handler: NotificationHandler) {
  let active = true;
  let unsubscribe: (() => void) | undefined;
  try {
    const messaging = getMessaging();
    const deliver = (message: RemoteMessage | null) => {
      if (active && message) handler(message.data ?? {}, message.notification);
    };
    unsubscribe = onNotificationOpenedApp(messaging, deliver);
    void getInitialNotification(messaging).then(deliver, () => undefined);
  } catch {
    // Firebase may be absent from local development builds.
  }
  return () => {
    active = false;
    unsubscribe?.();
  };
}

export function setTokenRefreshHandler(handler: (token: string) => void) {
  try {
    return onTokenRefresh(getMessaging(), handler);
  } catch {
    return () => {};
  }
}
