import { useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { navigateFromNotification, rootNavigationRef } from '@/shared/navigation/rootNavigation';
import { apiRequest, ApiError } from '../api/client';
import { isApiEnabled } from '../api/config';
import { readStoredSession } from '../services/auth/authService';
import { storage } from '../services/storage';
import {
  addNotificationPermissionListener,
  checkNotificationPermission,
  getDeviceToken,
  requestNotificationPermission,
  setBackgroundNotificationHandler,
  setForegroundNotificationHandler,
  setTokenRefreshHandler,
} from '../services/notificationService';
import type { Notification } from '@anticlock/contracts';

const lastTokenKey = 'push.lastRegisteredToken';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function useNotificationSetup(userId: string | undefined, navigationReady: boolean) {
  const queryClient = useQueryClient();
  const pending = useRef<string | null>(null);
  const handling = useRef(false);
  const current = useRef({ userId, navigationReady });
  current.current = { userId, navigationReady };
  const openPending = useRef<() => void>(() => {});
  const [foregroundGroup, setForegroundGroup] = useState<{ owner: string; id: string } | null>(null);

  useEffect(() => {
    if (!isApiEnabled) return;
    let active = true;
    let handled: string | null = null;

    async function open() {
      const id = pending.current;
      const account = current.current;
      if (!id || handling.current || !account.userId || !account.navigationReady || !rootNavigationRef.isReady()) return;
      const session = readStoredSession();
      if (session?.user.id !== account.userId) return;
      handling.current = true;
      try {
        const record = await apiRequest<Pick<Notification, 'type' | 'data'>>(`/v1/notifications/${id}`);
        if (!active || readStoredSession()?.token !== session.token || !current.current.navigationReady) return;
        if (!navigateFromNotification({ ...record.data, type: record.type }, true)) return;
        handled = id;
        // Opening a chat is not a read receipt. Thread acknowledges the exact
        // messages only after its visible, loaded message list marks them read.
        if (record.type !== 'new_message' && record.type !== 'social_comment') {
          void apiRequest(`/v1/notifications/${id}/read`, { method: 'POST' }).then(
            () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
            () => undefined,
          );
        }
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) handled = id;
      } finally {
        handling.current = false;
        if (pending.current === handled) pending.current = null;
        if (active && pending.current && pending.current !== id) void open();
      }
    }

    openPending.current = () => void open();
    const removeReady = rootNavigationRef.addListener('ready', openPending.current);
    const removeState = rootNavigationRef.addListener('state', openPending.current);
    const appState = AppState.addEventListener('change', state => {
      if (state === 'active') {
        openPending.current();
        if (current.current.userId) {
          void queryClient.invalidateQueries({ queryKey: ['notifications'] });
          void queryClient.invalidateQueries({ queryKey: ['social-inbox'] });
        }
      }
    });
    const removeTap = setBackgroundNotificationHandler(({ notificationId }) => {
      if (typeof notificationId !== 'string' || !uuid.test(notificationId) || handled === notificationId) return;
      pending.current = notificationId;
      openPending.current();
    });
    const removeForeground = setForegroundNotificationHandler(({ notificationId, type, kind }) => {
      if (!current.current.userId || !notificationId) return;
      void queryClient.invalidateQueries({ queryKey: ['notifications'] });
      if (type === 'social_comment') {
        void queryClient.invalidateQueries({ queryKey: ['social-inbox'] });
      }
      if (kind === 'live' || kind === 'live_scheduled') {
        void queryClient.invalidateQueries({ queryKey: ['knock-live'] });
      }
      if (kind === 'knock_rewards') {
        void queryClient.invalidateQueries({ queryKey: ['referrals', 'rewards', current.current.userId] });
      }
      if (kind === 'group_message' && type === 'new_message') {
        void queryClient.invalidateQueries({ queryKey: ['group-chat'] });
        if (current.current.navigationReady && typeof notificationId === 'string' && uuid.test(notificationId) && notificationId !== handled) {
          setForegroundGroup({ owner: current.current.userId, id: notificationId });
        }
      }
      if (typeof type === 'string' && type.startsWith('provider_application_')) {
        void queryClient.invalidateQueries({ queryKey: ['provider'] });
      }
      if (typeof type === 'string' && (type.startsWith('booking_') || type === 'provider_assigned' || type === 'status_update')) {
        void queryClient.invalidateQueries({ queryKey: ['bookings'] });
        void queryClient.invalidateQueries({ queryKey: ['provider', 'business'] });
      }
    });
    return () => {
      active = false;
      removeReady();
      removeState();
      removeTap();
      removeForeground();
      appState.remove();
    };
  }, [queryClient]);

  useEffect(() => openPending.current(), [userId, navigationReady]);

  useEffect(() => {
    if (!userId || !isApiEnabled) return;
    const session = readStoredSession();
    if (session?.user.id !== userId) return;
    const platform = Platform.OS;
    if (platform !== 'android' && platform !== 'ios') return;

    let active = true;
    let running = false;
    let syncAgain = false;
    let refreshedToken: string | undefined;
    const stillSignedIn = () => active && readStoredSession()?.token === session.token;

    async function sync() {
      if (running) {
        syncAgain = true;
        return;
      }
      running = true;
      try {
        const previousToken = storage.getString(lastTokenKey);
        const granted = await checkNotificationPermission();
        if (!stillSignedIn()) return;
        if (!granted) {
          if (previousToken) {
            await apiRequest('/v1/devices', { method: 'DELETE', body: JSON.stringify({ token: previousToken }) });
          }
          return;
        }
        const token = refreshedToken ?? (await getDeviceToken());
        if (!token || !stillSignedIn()) return;
        await apiRequest('/v1/devices', {
          method: 'POST',
          body: JSON.stringify({ token, platform, previousToken, supportsGroupChat: true }),
        });
        if (stillSignedIn()) {
          storage.set(lastTokenKey, token);
          if (refreshedToken === token) refreshedToken = undefined;
        }
      } catch (error) {
        if (active) console.warn('[Notifications] Device registration could not be synchronized', error instanceof ApiError ? error.code : '');
      } finally {
        running = false;
        if (syncAgain && stillSignedIn()) {
          syncAgain = false;
          void sync();
        }
      }
    }

    const removeRefresh = setTokenRefreshHandler(token => {
      refreshedToken = token;
      void sync();
    });
    const appState = AppState.addEventListener('change', state => {
      if (state === 'active') void sync();
    });
    const removePermission = addNotificationPermissionListener(() => void sync());
    if (platform === 'ios') void requestNotificationPermission().then(() => sync());
    else void sync();
    return () => {
      active = false;
      removeRefresh();
      removePermission();
      appState.remove();
    };
  }, [userId]);

  if (!navigationReady || foregroundGroup?.owner !== userId || !foregroundGroup) return null;
  return {
    open: () => {
      if (foregroundGroup.owner !== current.current.userId) return;
      setForegroundGroup(null);
      pending.current = foregroundGroup.id;
      openPending.current();
    },
    dismiss: () => setForegroundGroup(null),
  };
}
