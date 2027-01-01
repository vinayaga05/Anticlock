import Geolocation from '@react-native-community/geolocation';
import { NativeModules, PermissionsAndroid, Platform } from 'react-native';
import type { MapPoint } from '@/features/provider-onboarding/utils/placeSearch';

export async function ensureLocationPermission() {
  if (Platform.OS === 'ios') {
    const permission = NativeModules.KnockChatLocation as { requestPermission?: () => Promise<boolean> } | undefined;
    if (permission?.requestPermission) return permission.requestPermission();
    return new Promise<boolean>(resolve => Geolocation.requestAuthorization(() => resolve(true), () => resolve(false)));
  }
  if (Platform.OS !== 'android') return true;
  const fine = PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION;
  const coarse = PermissionsAndroid.PERMISSIONS.ACCESS_COARSE_LOCATION;
  if (await PermissionsAndroid.check(fine) || await PermissionsAndroid.check(coarse)) return true;
  // Android 12+ needs both in one request to offer precise or approximate access.
  const result = await PermissionsAndroid.requestMultiple([fine, coarse]);
  return result[fine] === PermissionsAndroid.RESULTS.GRANTED || result[coarse] === PermissionsAndroid.RESULTS.GRANTED;
}

export async function readCurrentPosition(): Promise<MapPoint> {
  const allowed = await ensureLocationPermission();
  if (!allowed) {
    throw new DeviceLocationError('denied', 'Location permission was denied. You can still search or place the pin manually.');
  }
  // The Android geolocation module picks a provider based on this flag. GPS
  // requires fine access, while approximate access uses the network provider.
  const enableHighAccuracy = Platform.OS !== 'android' ||
    await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
  return new Promise((resolve, reject) => {
    Geolocation.getCurrentPosition(
      position => {
        resolve({
          latitude: position.coords.latitude,
          longitude: position.coords.longitude,
        });
      },
      error => {
        reject(new DeviceLocationError(error?.code === 3 ? 'timeout' : error?.code === 1 ? 'denied' : 'unavailable',
          'GPS is unavailable. You can still search or place the pin manually.'));
      },
      { enableHighAccuracy, timeout: 15000, maximumAge: 10000 },
    );
  });
}

class DeviceLocationError extends Error {
  constructor(readonly code: 'denied' | 'timeout' | 'unavailable', message: string) {
    super(message);
  }
}
