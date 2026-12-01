import React, { useEffect, useState } from 'react';
import { AppState, NativeModules, StyleSheet, Text, View } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { create } from 'zustand';
import type {
  ChatLiveLocationDuration, ChatLiveLocationScope, ChatLiveLocationState, ChatLocationPayload, ChatSharePayload, GroupProfileRef,
} from '@anticlock/contracts';
import { ApiError, apiClient, getApiToken } from '@/shared/api/client';
import { getApiBaseUrl } from '@/shared/api/config';
import { useAuth } from '@/shared/context/AuthProvider';
import { useTheme } from '@/shared/hooks/useTheme';
import { PressableScale } from '@/shared/components/PressableScale';
import { storage } from '@/shared/services/storage';
import { ensureLocationPermission } from '@/features/provider-onboarding/utils/deviceLocation';

type NativeShare = {
  start: (id: string, endpoint: string, token: string, expiry: number) => Promise<void>;
  stop: (id: string) => Promise<void>;
  isActive: (id: string) => Promise<boolean>;
};
const nativeLocation = NativeModules.KnockChatLocation as NativeShare | undefined;
const liveBase = '/v1/messages/locations';
const activeKey = 'chat-live-location-v1';
const stoppedKey = 'chat-live-location-stops-v1';

type SenderContext = { userId: string; viewerProfile: GroupProfileRef; chatName: string };
type LocalShare = SenderContext & { id: string; expiresAt: number | null };
type ShareState = { share: LocalShare | null; starting: boolean; running: boolean; error: string | null; stopped: string[] };

function readStored<T>(key: string, fallback: T) {
  try { return JSON.parse(storage.getString(key) ?? 'null') as T ?? fallback; }
  catch { return fallback; }
}

export const useChatLiveSharing = create<ShareState>(() => ({
  share: readStored<LocalShare | null>(activeKey, null),
  starting: false,
  running: false,
  error: null,
  stopped: readStored<LocalShare[]>(stoppedKey, []).map(share => share.id),
}));

const endpoint = (id: string) => `${liveBase}/${encodeURIComponent(id)}`;
const terminalError = (error: unknown) => error instanceof ApiError && [401, 403, 404, 410].includes(error.status);

function setLocalShare(share: LocalShare | null, running: boolean, error: string | null = null) {
  if (share) storage.set(activeKey, JSON.stringify(share));
  else storage.remove(activeKey);
  useChatLiveSharing.setState({ share, starting: false, running, error });
}

export const chatLiveLocationAvailable = Boolean(nativeLocation);

export function prepareChatLiveLocation(
  viewerProfile: GroupProfileRef, scope: ChatLiveLocationScope, durationMinutes: ChatLiveLocationDuration, signal?: AbortSignal,
) {
  return apiClient.post<Extract<ChatLocationPayload, { kind: 'live_location' }>>(
    `${liveBase}/prepare`, { viewerProfile, scope, durationMinutes }, { signal },
  );
}

export function getChatLiveLocation(id: string, profile: GroupProfileRef, signal?: AbortSignal) {
  const query = new URLSearchParams({ profileId: profile.id, profileType: profile.type });
  return apiClient.get<ChatLiveLocationState>(`${endpoint(id)}?${query}`, { signal });
}

async function startSharing(share: LocalShare, checkPermission = false) {
  if (!nativeLocation || AppState.currentState !== 'active' || useChatLiveSharing.getState().starting) return;
  const authToken = getApiToken();
  if (!authToken) return;
  const isCurrent = () => getApiToken() === authToken && useChatLiveSharing.getState().share?.id === share.id;
  useChatLiveSharing.setState({ starting: true, error: null });
  let expiresAt = share.expiresAt;
  try {
    if (checkPermission && !await ensureLocationPermission()) throw new Error('Allow location access to resume sharing.');
    if (!isCurrent()) return;
    const response = await apiClient.post<{ token: string; expiresAt: string }>(
      `${endpoint(share.id)}/activate`, { viewerProfile: share.viewerProfile },
    );
    expiresAt = Date.parse(response.expiresAt);
    if (!isCurrent()) return;
    await nativeLocation.start(share.id, `${getApiBaseUrl()}${endpoint(share.id)}/point`, response.token, expiresAt);
    if (!isCurrent()) {
      await nativeLocation.stop(share.id);
      return;
    }
    setLocalShare({ ...share, expiresAt }, true);
  } catch (cause) {
    if (!isCurrent()) return;
    if (terminalError(cause)) setLocalShare(null, false);
    else setLocalShare(
      { ...share, expiresAt }, false,
      cause instanceof Error ? cause.message : 'Live location is paused.',
    );
  } finally {
    if (isCurrent()) useChatLiveSharing.setState({ starting: false });
  }
}

/** Call after the message transport confirms that the card was sent. */
export async function confirmChatLiveLocationSent(payload: ChatSharePayload | null | undefined, sender: SenderContext) {
  if (!nativeLocation || payload?.kind !== 'live_location') return;
  const current = useChatLiveSharing.getState();
  if (current.share?.id === payload.sessionId) return;
  if (current.share) stopSharingLocally(current.share);
  const share = { ...sender, id: payload.sessionId, expiresAt: null };
  setLocalShare(share, false);
  await startSharing(share);
}

function queuedStops() {
  return readStored<LocalShare[]>(stoppedKey, []).filter(share => (share.expiresAt ?? Infinity) > Date.now());
}

function stopSharingLocally(share: LocalShare) {
  storage.set(stoppedKey, JSON.stringify([
    ...queuedStops().filter(item => item.id !== share.id),
    { ...share, expiresAt: share.expiresAt ?? Date.now() + 8 * 60 * 60_000 },
  ]));
  if (useChatLiveSharing.getState().share?.id === share.id) setLocalShare(null, false);
  useChatLiveSharing.setState(state => ({ stopped: [...state.stopped.slice(-49), share.id] }));
  void nativeLocation?.stop(share.id).catch(() => undefined);
}

export function stopChatLiveLocationFromCard(id: string, sender: SenderContext, expiresAt: string) {
  const active = useChatLiveSharing.getState().share;
  stopSharingLocally(active?.id === id ? active : { ...sender, id, expiresAt: Date.parse(expiresAt) });
  void flushStops(sender.userId);
}

let flushing = false;
async function flushStops(userId: string) {
  if (flushing) return;
  const authToken = getApiToken();
  if (!authToken) return;
  flushing = true;
  try {
    for (const share of queuedStops().filter(item => item.userId === userId)) {
      if (getApiToken() !== authToken) return;
      try {
        await apiClient.post(`${endpoint(share.id)}/stop`, { viewerProfile: share.viewerProfile });
      } catch (error) {
        if (!(error instanceof ApiError) || ![404, 410].includes(error.status)) continue;
      }
      storage.set(stoppedKey, JSON.stringify(queuedStops().filter(item => item.id !== share.id)));
    }
  } finally { flushing = false; }
}

function remainingLabel(milliseconds: number) {
  const minutes = Math.max(1, Math.ceil(milliseconds / 60_000));
  return minutes < 60 ? `${minutes} min left` : `${Math.floor(minutes / 60)} hr ${minutes % 60} min left`;
}

export function ChatLiveLocationIndicator() {
  const { user, loading } = useAuth();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { share, starting, running, error } = useChatLiveSharing();
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const [online, setOnline] = useState(true);
  const [now, setNow] = useState(Date.now);
  const userId = user?.id;

  useEffect(() => {
    const appState = AppState.addEventListener('change', value => setForeground(value === 'active'));
    const network = NetInfo.addEventListener(state => setOnline(state.isConnected !== false && state.isInternetReachable !== false));
    return () => { appState.remove(); network(); };
  }, []);

  useEffect(() => {
    if (!loading && share && share.userId !== userId) stopSharingLocally(share);
  }, [loading, share, userId]);

  useEffect(() => {
    if (!userId || !online || !foreground) return;
    void flushStops(userId);
    const interval = setInterval(() => void flushStops(userId), 15_000);
    return () => clearInterval(interval);
  }, [foreground, online, userId]);

  useEffect(() => {
    if (!share || !foreground || share.userId !== userId) return;
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && useChatLiveSharing.getState().share?.id === share.id;
    const reconcile = async () => {
      if (share.expiresAt && share.expiresAt <= Date.now()) {
        setLocalShare(null, false);
        await nativeLocation?.stop(share.id).catch(() => undefined);
        return;
      }
      if (!online || useChatLiveSharing.getState().starting) return;
      try {
        const result = await getChatLiveLocation(share.id, share.viewerProfile, controller.signal);
        if (!current()) return;
        if (result.status === 'ended') {
          setLocalShare(null, false);
          await nativeLocation?.stop(share.id).catch(() => undefined);
          return;
        }
        const active = await nativeLocation?.isActive(share.id).catch(() => false);
        if (!current()) return;
        const expiresAt = Date.parse(result.expiresAt);
        if (expiresAt !== share.expiresAt) {
          setLocalShare({ ...share, expiresAt }, Boolean(active), useChatLiveSharing.getState().error);
        } else {
          useChatLiveSharing.setState({ running: Boolean(active) });
        }
      } catch (cause) {
        if (current() && terminalError(cause)) {
          setLocalShare(null, false);
          await nativeLocation?.stop(share.id).catch(() => undefined);
        }
      }
    };
    void reconcile();
    const refresh = setInterval(() => void reconcile(), 12_000);
    const clock = setInterval(() => setNow(Date.now()), 1_000);
    return () => { controller.abort(); clearInterval(refresh); clearInterval(clock); };
  }, [foreground, online, share, userId]);

  if (!share || share.userId !== userId) return null;
  const sharing = online && running;
  return (
    <View style={[styles.banner, { backgroundColor: theme.colors.primarySoft, paddingTop: Math.max(insets.top, 6) + 8 }]}>
      <View style={styles.bannerBody}>
        <Text style={[theme.typography.label, { color: theme.colors.textPrimary }]} accessibilityLiveRegion="polite">
          {starting ? 'Starting live location…' : sharing ? 'Sharing live location' : 'Location paused'}
        </Text>
        <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
          {share.chatName}{share.expiresAt ? ` · ${remainingLabel(share.expiresAt - now)}` : ''}
        </Text>
        {error ? <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>{error}</Text> : null}
      </View>
      {!running && online && !starting ? (
        <PressableScale style={styles.action} onPress={() => void startSharing(share, true)}>
          <Text style={{ color: theme.colors.primary }}>Resume</Text>
        </PressableScale>
      ) : null}
      <PressableScale style={styles.action} onPress={() => { stopSharingLocally(share); if (online && userId) void flushStops(userId); }}>
        <Text style={{ color: theme.colors.error }}>Stop sharing</Text>
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingBottom: 8 },
  bannerBody: { flexGrow: 1, flexShrink: 1, minWidth: 120, gap: 3 },
  action: { minHeight: 48, paddingHorizontal: 10, justifyContent: 'center' },
});
