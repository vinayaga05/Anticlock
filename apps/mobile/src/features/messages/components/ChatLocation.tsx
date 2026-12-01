import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, AppState, Linking, Modal, Platform, StyleSheet, Text, TextInput, View, useWindowDimensions,
} from 'react-native';
import MapView, { Marker, PROVIDER_GOOGLE, type Region } from 'react-native-maps';
import { useIsFocused } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type {
  ChatLiveLocationDuration, ChatLiveLocationScope, ChatLiveLocationState, ChatLocationPayload, GroupProfileRef,
} from '@anticlock/contracts';
import { ApiError } from '@/shared/api/client';
import { useAuth } from '@/shared/context/AuthProvider';
import { AppIcon } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { KeyboardAwareScrollView } from '@/shared/components/KeyboardAwareScrollView';
import { PressableScale } from '@/shared/components/PressableScale';
import { IconButton } from '@/shared/components/IconButton';
import { useTheme } from '@/shared/hooks/useTheme';
import { ensureLocationPermission, readCurrentPosition } from '@/features/provider-onboarding/utils/deviceLocation';
import { formatCoordinates, searchPlaces, type BusinessPlace, type MapPoint } from '@/features/provider-onboarding/utils/placeSearch';
import {
  chatLiveLocationAvailable, getChatLiveLocation, prepareChatLiveLocation, stopChatLiveLocationFromCard, useChatLiveSharing,
} from '../chatLiveLocation';

const DEFAULT_MAP_CENTER = { latitude: 13.0827, longitude: 80.2707 };
const chatMapProvider = Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined;
const region = (point: MapPoint): Region => ({ ...point, latitudeDelta: 0.012, longitudeDelta: 0.012 });
const durations: { minutes: ChatLiveLocationDuration; label: string }[] = [
  { minutes: 15, label: '15 min' }, { minutes: 60, label: '1 hour' }, { minutes: 480, label: '8 hours' },
];

type PickerProps = {
  visible: boolean;
  viewerProfile: GroupProfileRef;
  scope: ChatLiveLocationScope;
  chatName: string;
  onChoose: (payload: ChatLocationPayload) => void;
  onClose: () => void;
};

export function ChatLocationPicker({ visible, ...props }: PickerProps) {
  const choose = (payload: ChatLocationPayload) => {
    props.onChoose(payload);
    props.onClose();
  };
  return (
    <Modal visible={visible} onRequestClose={props.onClose} animationType="slide">
      {visible ? <LocationPickerContent {...props} onChoose={choose} /> : null}
    </Modal>
  );
}

function LocationPickerContent({ viewerProfile, scope, chatName, onChoose, onClose }: Omit<PickerProps, 'visible'>) {
  const theme = useTheme();
  const { height } = useWindowDimensions();
  const [mode, setMode] = useState<'pin' | 'live'>('pin');
  const [point, setPoint] = useState<MapPoint | null>(null);
  const [query, setQuery] = useState('');
  const [label, setLabel] = useState('');
  const [results, setResults] = useState<BusinessPlace[]>([]);
  const [duration, setDuration] = useState<ChatLiveLocationDuration>(15);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const sharing = useChatLiveSharing(s => Boolean(s.share));
  const map = useRef<MapView>(null);
  const request = useRef<AbortController>(null);
  const generation = useRef(0);

  useEffect(() => () => {
    generation.current++;
    request.current?.abort();
  }, []);

  useEffect(() => {
    if (mode === 'pin' && mapReady && point) map.current?.animateToRegion(region(point), 150);
  }, [mapReady, mode, point]);

  const movePin = (location: MapPoint, name = '') => {
    generation.current++;
    setPoint(location);
    setLabel(name.slice(0, 180));
    setResults([]);
    setStatus(null);
    setBusy(false);
  };

  const selectMode = (next: 'pin' | 'live') => {
    if (mode === next) return;
    generation.current++;
    request.current?.abort();
    setMode(next);
    setStatus(null);
    setBusy(false);
    setMapReady(false);
  };

  const find = async () => {
    const id = ++generation.current;
    setBusy(true);
    setStatus(null);
    setResults([]);
    try {
      const matches = await searchPlaces(query);
      if (generation.current !== id) return;
      setResults(matches);
      if (!matches.length) setStatus('No matching address. Try another search or place a pin on the map.');
    } catch {
      if (generation.current === id) setStatus('Address search is unavailable. You can place a pin on the map.');
    } finally {
      if (generation.current === id) setBusy(false);
    }
  };

  const selectCurrentLocation = async () => {
    const id = ++generation.current;
    setBusy(true);
    setStatus(null);
    try {
      const location = await readCurrentPosition();
      if (generation.current === id) movePin(location);
    } catch (error) {
      if (generation.current === id) setStatus(error instanceof Error ? error.message : 'Choose a pin on the map.');
    } finally {
      if (generation.current === id) setBusy(false);
    }
  };

  const prepareLive = async () => {
    if (!chatLiveLocationAvailable || sharing || busy) return;
    const id = ++generation.current;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setStatus(null);
    try {
      if (!await ensureLocationPermission()) {
        if (generation.current === id) setStatus('Allow location access to share live. You can still send a map pin.');
        return;
      }
      if (generation.current !== id) return;
      const payload = await prepareChatLiveLocation(viewerProfile, scope, duration, controller.signal);
      if (generation.current === id) onChoose(payload);
    } catch (error) {
      if (generation.current === id) setStatus(error instanceof Error ? error.message : 'Could not prepare live location.');
    } finally {
      if (generation.current === id) setBusy(false);
    }
  };

  const inputStyle = [
    theme.typography.body, styles.input, {
      color: theme.colors.textPrimary, borderColor: theme.colors.borderSoft, backgroundColor: theme.colors.surface,
    },
  ];

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: theme.colors.background }]}>
      <KeyboardAwareScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.contents}>
        <View style={styles.header}>
          <Text accessibilityRole="header" style={[theme.typography.section, styles.heading, { color: theme.colors.textPrimary }]}>
            Share location
          </Text>
          <IconButton name="x" accessibilityLabel="Close location picker" onPress={onClose} />
        </View>
        <View style={styles.choices}>
          {([{ value: 'pin', title: 'Map pin' }, { value: 'live', title: 'Live location' }] as const).map(option => (
            <PressableScale
              key={option.value}
              accessibilityState={{ selected: mode === option.value }}
              onPress={() => selectMode(option.value)}
              style={[styles.choice, { backgroundColor: mode === option.value ? theme.colors.primarySoft : theme.colors.surfaceMuted }]}
            >
              <Text style={[theme.typography.label, { color: theme.colors.textPrimary }]}>{option.title}</Text>
            </PressableScale>
          ))}
        </View>
        {mode === 'pin' ? (
          <>
            <TextInput
              accessibilityLabel="Search for an address" placeholder="Search for an address" placeholderTextColor={theme.colors.textSecondary}
              value={query} onChangeText={value => {
                generation.current++;
                setQuery(value);
                setResults([]);
                setBusy(false);
              }}
              style={inputStyle} onSubmitEditing={() => void find()} returnKeyType="search"
            />
            <View style={styles.choices}>
              <Button title="Find address" icon="search" variant="secondary" disabled={busy || query.trim().length < 3} onPress={() => void find()} />
              <Button title="Use current location" icon="location" variant="secondary" disabled={busy} onPress={() => void selectCurrentLocation()} />
            </View>
            {results.map((match, index) => (
              <Button key={`${match.latitude}/${match.longitude}/${index}`} title={match.address} variant="ghost" onPress={() => movePin(match, match.address)} />
            ))}
            <View style={[styles.map, { height: Math.min(380, Math.max(230, height * 0.36)), backgroundColor: theme.colors.surfaceMuted }]}>
              <MapView
                ref={map} accessibilityLabel="Map to choose a pin" provider={chatMapProvider}
                style={styles.root} initialRegion={region(point ?? DEFAULT_MAP_CENTER)}
                onMapReady={() => setMapReady(true)} onPress={event => movePin(event.nativeEvent.coordinate)}
                pitchEnabled={false} rotateEnabled={false}
              >
                {point ? <Marker coordinate={point} draggable onDragEnd={event => movePin(event.nativeEvent.coordinate)} /> : null}
              </MapView>
            </View>
            <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
              {point ? formatCoordinates(point) : 'Tap the map to place a pin, or choose an address.'}
            </Text>
            {point ? (
              <TextInput
                accessibilityLabel="Location label" placeholder="Add a label (optional)" placeholderTextColor={theme.colors.textSecondary}
                value={label} onChangeText={setLabel} style={inputStyle} maxLength={180}
              />
            ) : null}
            <Button title="Attach location" icon="location" disabled={!point || busy} onPress={() => {
              if (point) onChoose({ kind: 'location', ...point, ...(label.trim() ? { label: label.trim() } : {}) });
            }} />
          </>
        ) : (
          <>
            <Text style={[theme.typography.body, { color: theme.colors.textPrimary }]}>Share with {chatName}</Text>
            <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
              Knock starts sharing when you send the card and can update your location in the background. You can stop at any time.
            </Text>
            <View style={styles.choices}>
              {durations.map(option => (
                <PressableScale
                  key={option.minutes}
                  accessibilityState={{ selected: duration === option.minutes }}
                  onPress={() => setDuration(option.minutes)}
                  style={[styles.choice, { backgroundColor: duration === option.minutes ? theme.colors.primarySoft : theme.colors.surfaceMuted }]}
                >
                  <Text style={[theme.typography.label, { color: theme.colors.textPrimary }]}>{option.label}</Text>
                </PressableScale>
              ))}
            </View>
            {sharing || !chatLiveLocationAvailable ? (
              <Text style={{ color: theme.colors.textSecondary }}>
                {sharing ? 'Stop your current live share before starting another.' : 'Update Knock to share live location.'}
              </Text>
            ) : null}
            <Button
              title="Attach live location" icon="location" loading={busy}
              disabled={busy || sharing || !chatLiveLocationAvailable} onPress={() => void prepareLive()}
            />
          </>
        )}
        {status ? <Text accessibilityRole="alert" style={{ color: theme.colors.textPrimary }}>{status}</Text> : null}
        {busy && mode === 'pin' ? <ActivityIndicator color={theme.colors.primary} /> : null}
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

export function ChatLocationCard({ payload, viewerProfile }: { payload: ChatLocationPayload; viewerProfile: GroupProfileRef }) {
  const { user } = useAuth();
  if (payload.kind === 'live_location') return <LiveCard
    key={`${user?.id}/${viewerProfile.type}/${viewerProfile.id}/${payload.sessionId}`}
    id={payload.sessionId}
    viewerProfile={viewerProfile}
  />;
  return <LocationMap label={payload.label || 'Shared location'} point={payload} />;
}

function LiveCard({ id, viewerProfile }: { id: string; viewerProfile: GroupProfileRef }) {
  const theme = useTheme();
  const { user } = useAuth();
  const focused = useIsFocused();
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const [state, setState] = useState<ChatLiveLocationState | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [now, setNow] = useState(Date.now);
  const { id: profileId, type: profileType } = viewerProfile;

  useEffect(() => {
    const app = AppState.addEventListener('change', next => setForeground(next === 'active'));
    return () => app.remove();
  }, []);

  useEffect(() => {
    setState(null);
    setUnavailable(false);
    if (!focused || !foreground) return;
    const controller = new AbortController();
    let loading = false;
    let finished = false;
    const refresh = async () => {
      if (loading || finished) return;
      loading = true;
      try {
        const result = await getChatLiveLocation(id, { id: profileId, type: profileType }, controller.signal);
        if (controller.signal.aborted) return;
        finished = result.status === 'ended';
        setState(result);
        setUnavailable(false);
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && [401, 403, 404, 410].includes(error.status)) {
          setState(null);
          setUnavailable(true);
          finished = true;
        }
      } finally {
        loading = false;
      }
    };
    void refresh();
    const interval = setInterval(() => {
      setNow(Date.now());
      void refresh();
    }, 8_000);
    return () => { controller.abort(); clearInterval(interval); };
  }, [focused, foreground, id, profileId, profileType, user?.id]);

  const local = useChatLiveSharing(s => s.share?.id === id);
  const locallyStopped = useChatLiveSharing(s => s.stopped.includes(id));
  if (locallyStopped) return <LocationMap label="Live location ended" />;
  if (!focused || !foreground || unavailable) return <LocationMap label="Live location unavailable" />;
  if (!state) return <LocationMap label="Live location" details="Waiting for an update" />;
  if (state.status === 'ended' || Date.parse(state.expiresAt) <= now) return <LocationMap label="Live location ended" />;
  const updated = state.updatedAt ? new Date(state.updatedAt) : null;
  const stale = updated ? now - updated.getTime() >= 45_000 : false;
  const details = updated
    ? `Last updated ${updated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : 'Waiting for the first update';
  return (
    <LocationMap label={stale ? 'Location paused' : 'Live location'} point={state.point ?? undefined} details={details}>
      {state.point?.accuracy !== undefined ? (
        <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
          Accuracy about {Math.round(state.point.accuracy)} m
        </Text>
      ) : null}
      {state.canStop && user?.id && !local ? (
        <Button title="Stop sharing" variant="ghost" onPress={() => {
          stopChatLiveLocationFromCard(id, { userId: user.id, viewerProfile, chatName: 'Live location' }, state.expiresAt);
          setState({ ...state, status: 'ended', point: null, updatedAt: null, canStop: false });
        }} />
      ) : null}
    </LocationMap>
  );
}

function LocationMap({ label, details, point, children }: React.PropsWithChildren<{ label: string; details?: string; point?: MapPoint }>) {
  const theme = useTheme();
  const map = useRef<MapView>(null);
  const [mapReady, setMapReady] = useState(false);
  const lat = point?.latitude;
  const lng = point?.longitude;
  useEffect(() => {
    if (mapReady && lat !== undefined && lng !== undefined) map.current?.animateToRegion(region({ latitude: lat, longitude: lng }), 0);
  }, [lat, lng, mapReady]);
  const openMaps = () => {
    if (!point) return;
    const pair = `${point.latitude},${point.longitude}`;
    const url = Platform.OS === 'ios'
      ? `https://maps.apple.com/?ll=${encodeURIComponent(pair)}`
      : `geo:${pair}?q=${encodeURIComponent(pair)}`;
    void Linking.openURL(url).catch(() => Linking.openURL(
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(pair)}`,
    ).catch(() => undefined));
  };
  return (
    <View style={styles.card}>
      {point ? (
        <View style={[styles.preview, styles.map, { backgroundColor: theme.colors.surfaceMuted }]}>
          <MapView
            ref={map} provider={chatMapProvider} style={styles.root} initialRegion={region(point)}
            scrollEnabled={false} zoomEnabled={false} pitchEnabled={false} rotateEnabled={false}
            toolbarEnabled={false} liteMode={Platform.OS === 'android'} onMapReady={() => setMapReady(true)}
            accessible={false} importantForAccessibility="no-hide-descendants"
          >
            <Marker coordinate={point} />
          </MapView>
        </View>
      ) : null}
      <View style={styles.cardTitle}>
        <AppIcon name="location" size={18} color={theme.colors.primary} />
        <Text style={[theme.typography.label, styles.heading, { color: theme.colors.textPrimary }]}>{label}</Text>
      </View>
      {details ? <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>{details}</Text> : null}
      {children}
      {point ? <Button title="Open in Maps" variant="secondary" onPress={openMaps} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  contents: { padding: 16, gap: 12 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  heading: { flexShrink: 1, flexGrow: 1 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: { minHeight: 48, minWidth: 78, paddingHorizontal: 12, justifyContent: 'center', alignItems: 'center', borderRadius: 12 },
  input: { minHeight: 48, paddingHorizontal: 12, paddingVertical: 8, borderWidth: 1, borderRadius: 12 },
  map: { borderRadius: 12, overflow: 'hidden' },
  preview: { height: 144 },
  card: { width: 234, maxWidth: '100%', gap: 8 },
  cardTitle: { flexDirection: 'row', alignItems: 'center', gap: 8 },
});
