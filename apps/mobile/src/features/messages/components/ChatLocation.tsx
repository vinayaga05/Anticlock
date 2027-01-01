import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, AppState, Keyboard, Linking, Modal, Platform, StyleSheet, Text, TextInput, View, useWindowDimensions,
} from 'react-native';
import MapView, { Marker, PROVIDER_GOOGLE, type Region } from 'react-native-maps';
import { useIsFocused } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type {
  ChatLiveLocationDuration, ChatLiveLocationScope, ChatLiveLocationState, ChatLocationPayload, GroupProfileRef,
} from '@anticlock/contracts';
import { ApiError } from '@/shared/api/client';
import { useAuth } from '@/shared/context/AuthProvider';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { KeyboardAwareScrollView } from '@/shared/components/KeyboardAwareScrollView';
import { PressableScale } from '@/shared/components/PressableScale';
import { IconButton } from '@/shared/components/IconButton';
import { useTheme } from '@/shared/hooks/useTheme';
import { palette } from '@/shared/theme/colors';
import { LocationPicker, type LocationPickerHandle } from '@/shared/location/LocationPicker';
import type { LocationSelection } from '@/shared/location/locationData';
import { locationLabel } from '@/shared/location/locationLabel';
import { ensureLocationPermission, readCurrentPosition } from '@/features/provider-onboarding/utils/deviceLocation';
import { formatCoordinates, searchPlaces, type BusinessPlace, type MapPoint } from '@/features/provider-onboarding/utils/placeSearch';
import {
  chatLiveLocationAvailable, getChatLiveLocation, prepareChatLiveLocation, stopChatLiveLocationFromCard, useChatLiveSharing,
} from '../chatLiveLocation';
import { ChatDetailsSheet } from './ChatDetailsSheet';

const DEFAULT_MAP_CENTER = { latitude: 13.0827, longitude: 80.2707 };
const chatMapProvider = Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined;
const region = (point: MapPoint): Region => ({ ...point, latitudeDelta: 0.012, longitudeDelta: 0.012 });
const locationModes = [
  { value: 'pin', title: 'Map pin', icon: 'map-pin' },
  { value: 'live', title: 'Live location', icon: 'activity' },
] as const;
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
  const areaPicker = useRef<LocationPickerHandle>(null);
  const choose = (payload: ChatLocationPayload) => {
    props.onChoose(payload);
    props.onClose();
  };
  return (
    <Modal visible={visible} onRequestClose={() => {
      if (areaPicker.current) areaPicker.current.requestBack();
      else props.onClose();
    }} animationType="slide">
      {visible ? <LocationPickerContent {...props} onChoose={choose} areaPicker={areaPicker} /> : null}
    </Modal>
  );
}

function LocationPickerContent({ viewerProfile, scope, chatName, onChoose, onClose, areaPicker }: Omit<PickerProps, 'visible'> & {
  areaPicker: React.Ref<LocationPickerHandle>;
}) {
  const theme = useTheme();
  const { height } = useWindowDimensions();
  const accent = theme.mode === 'dark' ? palette.sky : theme.colors.primary;
  const [mode, setMode] = useState<'pin' | 'live'>('pin');
  const [point, setPoint] = useState<MapPoint | null>(null);
  const [browseArea, setBrowseArea] = useState(false);
  const [area, setArea] = useState<LocationSelection | null>(null);
  const [areaCenter, setAreaCenter] = useState<MapPoint | null>(null);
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
    const center = point ?? areaCenter;
    if (mode === 'pin' && mapReady && center) map.current?.animateToRegion(region(center), 150);
  }, [mapReady, mode, point, areaCenter]);

  const selectArea = (choice: LocationSelection) => {
    const id = ++generation.current;
    const areaLabel = locationLabel(choice);
    setArea(choice);
    setPoint(null);
    setLabel('');
    setQuery(areaLabel);
    setResults([]);
    setBusy(false);
    setBrowseArea(false);
    setStatus('Choose the exact pin or search for its address before attaching it.');
    setAreaCenter(choice.point ?? null);
    if (!choice.point) {
      void searchPlaces(`${areaLabel}, India`).then(matches => {
        if (generation.current === id && matches[0]) setAreaCenter(matches[0]);
      }).catch(() => {});
    }
  };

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
    Keyboard.dismiss();
    setMode(next);
    setStatus(null);
    setBusy(false);
    setMapReady(false);
  };

  const find = async () => {
    if (busy || query.trim().length < 3) return;
    Keyboard.dismiss();
    const id = ++generation.current;
    setBusy(true);
    setStatus(null);
    setResults([]);
    try {
      const matches = await searchPlaces(query.trim());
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
    Keyboard.dismiss();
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

  const secondary = { color: theme.colors.textSecondary };
  const panel = { backgroundColor: theme.colors.surface, borderColor: theme.colors.borderStrong };
  const searchAvailable = !busy && query.trim().length >= 3;
  if (browseArea) {
    return (
      <LocationPicker
        title="Map area"
        presentation="inline"
        pickerRef={areaPicker}
        current={area}
        viewer={viewerProfile}
        allowBroaderArea
        onSelect={selectArea}
        onClose={() => setBrowseArea(false)}
      />
    );
  }

  return (
    <SafeAreaView style={[styles.root, { backgroundColor: theme.colors.background }]}>
      <View style={[styles.header, { borderBottomColor: theme.colors.border }]}>
        <View style={[styles.headerInner, styles.contentWidth]}>
          <Text accessibilityRole="header" style={[theme.typography.title, styles.heading, { color: theme.colors.textPrimary }]}>
            Share location
          </Text>
          <IconButton name="x" accessibilityLabel="Close location picker" onPress={onClose} variant="plain" />
        </View>
      </View>
      <KeyboardAwareScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[styles.contents, styles.contentWidth]}>
        <View style={[styles.choices, styles.modeRail, { backgroundColor: theme.colors.surfaceMuted }]}>
          {locationModes.map(option => {
            const selected = mode === option.value;
            return (
              <PressableScale
                key={option.value}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                onPress={() => selectMode(option.value)}
                style={[styles.choice, styles.modeChoice, selected && { backgroundColor: theme.colors.surface }]}
              >
                <AppIcon name={option.icon} size={17} color={selected ? accent : theme.colors.textSecondary} />
                <Text style={[theme.typography.bodySmall, styles.modeText, { color: selected ? accent : theme.colors.textSecondary }]}>
                  {option.title}
                </Text>
              </PressableScale>
            );
          })}
        </View>
        {mode === 'pin' ? (
          <>
            <View style={[styles.search, panel]}>
              <AppIcon name="search" size={19} color={theme.colors.textSecondary} />
              <TextInput
                accessibilityLabel="Search for an address" placeholder="Search for an address" placeholderTextColor={theme.colors.textSecondary}
                value={query} onChangeText={value => {
                  generation.current++;
                  setQuery(value);
                  setResults([]);
                  setBusy(false);
                }}
                style={[theme.typography.body, styles.searchInput, { color: theme.colors.textPrimary }]}
                onSubmitEditing={() => void find()} returnKeyType="search"
              />
              <IconButton name="arrow-right" accessibilityLabel="Find address" variant="plain" size={20}
                color={searchAvailable ? accent : theme.colors.textTertiary} disabled={!searchAvailable}
                onPress={() => void find()} />
            </View>
            {results.length ? (
              <View style={[styles.actionPanel, panel]}>
                {results.map((match, index) => (
                  <LocationAction key={`${match.latitude}/${match.longitude}/${index}`}
                    title={match.address} icon="map-pin" onPress={() => movePin(match, match.address)} />
                ))}
              </View>
            ) : null}
            <View style={[styles.map, { height: Math.min(360, Math.max(200, height * 0.34)), backgroundColor: theme.colors.surfaceMuted }]}>
              <MapView
                ref={map} accessibilityLabel="Map to choose a pin" provider={chatMapProvider}
                userInterfaceStyle={theme.mode}
                style={styles.root} initialRegion={region(point ?? areaCenter ?? DEFAULT_MAP_CENTER)}
                onMapReady={() => setMapReady(true)} onPress={event => movePin(event.nativeEvent.coordinate)}
                pitchEnabled={false} rotateEnabled={false}
              >
                {point ? <Marker coordinate={point} pinColor={theme.colors.accent} draggable onDragEnd={event => movePin(event.nativeEvent.coordinate)} /> : null}
              </MapView>
              <View pointerEvents="none" style={[styles.mapCaption, { backgroundColor: theme.colors.surface }]}>
                <AppIcon name={point ? 'check-circle' : 'map-pin'} size={15} color={accent} />
                <Text style={[theme.typography.caption, secondary]}>
                  {point ? formatCoordinates(point) : 'Tap the map to place a pin'}
                </Text>
              </View>
            </View>
            <View style={[styles.actionPanel, panel]}>
              <LocationAction title="Use current location" icon="location" disabled={busy} onPress={() => void selectCurrentLocation()} />
              <View style={[styles.divider, { backgroundColor: theme.colors.border }]} />
              <LocationAction title="Browse map areas" icon="map" disabled={busy} onPress={() => {
                Keyboard.dismiss();
                setMapReady(false);
                setBrowseArea(true);
              }} />
            </View>
            {point ? (
              <TextInput
                accessibilityLabel="Location label" placeholder="Add a label (optional)" placeholderTextColor={theme.colors.textSecondary}
                value={label} onChangeText={setLabel}
                style={[theme.typography.body, styles.labelInput, panel, { color: theme.colors.textPrimary }]} maxLength={180}
              />
            ) : null}
          </>
        ) : (
          <>
            <View style={[styles.livePanel, panel]}>
              <View style={[styles.liveIcon, { backgroundColor: theme.colors.primarySoft }]}>
                <AppIcon name="activity" size={24} color={accent} />
              </View>
              <View style={styles.liveDescription}>
                <Text style={[theme.typography.bodyBold, { color: theme.colors.textPrimary }]}>Share with {chatName}</Text>
                <Text style={[theme.typography.bodySmall, secondary]}>
                  Your location starts updating after you send it and can update in the background. You can stop sharing anytime.
                </Text>
              </View>
            </View>
            <View style={styles.duration}>
              <Text style={[theme.typography.bodyBold, { color: theme.colors.textPrimary }]}>Share for</Text>
              <View style={styles.choices}>
                {durations.map(option => {
                  const selected = duration === option.minutes;
                  return (
                    <PressableScale
                      key={option.minutes}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: selected }}
                      onPress={() => setDuration(option.minutes)}
                      style={[styles.choice, styles.durationChoice, {
                        backgroundColor: selected ? theme.colors.primarySoft : theme.colors.surface,
                        borderColor: selected ? accent : theme.colors.borderStrong,
                      }]}
                    >
                      <Text style={[theme.typography.bodyBold, { color: selected ? accent : theme.colors.textPrimary }]}>{option.label}</Text>
                    </PressableScale>
                  );
                })}
              </View>
            </View>
            {sharing || !chatLiveLocationAvailable ? (
              <Text style={[theme.typography.bodySmall, secondary]}>
                {sharing ? 'Stop your current live share before starting another.' : 'Update Knock to share live location.'}
              </Text>
            ) : null}
          </>
        )}
        {status ? <Text accessibilityRole="alert" style={[theme.typography.bodySmall, { color: theme.colors.textPrimary }]}>{status}</Text> : null}
        {busy && mode === 'pin' ? <ActivityIndicator color={accent} /> : null}
        {mode === 'pin' ? (
          <Button title="Attach location" icon="location" foregroundColor={palette.white} disabled={!point || busy} onPress={() => {
            if (point) onChoose({ kind: 'location', ...point, ...(label.trim() ? { label: label.trim() } : {}) });
          }} />
        ) : (
          <Button
            title="Attach live location" icon="activity" foregroundColor={palette.white} loading={busy}
            disabled={busy || sharing || !chatLiveLocationAvailable} onPress={() => void prepareLive()}
          />
        )}
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

function LocationAction({ title, icon, disabled, onPress }: {
  title: string;
  icon: IconName;
  disabled?: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  const accent = theme.mode === 'dark' ? palette.sky : theme.colors.primary;
  return (
    <PressableScale accessibilityLabel={title} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      style={[styles.actionRow, disabled && styles.disabled]}>
      <View style={[styles.actionIcon, { backgroundColor: theme.colors.primarySoft }]}>
        <AppIcon name={icon} size={17} color={accent} />
      </View>
      <Text style={[theme.typography.body, styles.heading, { color: theme.colors.textPrimary }]}>{title}</Text>
      <AppIcon name="chevron-right" size={16} color={theme.colors.textSecondary} />
    </PressableScale>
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
  if (locallyStopped) return <LocationMap label="Live location ended" icon="activity" />;
  if (!focused || !foreground || unavailable) return <LocationMap label="Live location unavailable" icon="activity" />;
  if (!state) return <LocationMap label="Live location" icon="activity" details="Waiting for an update" />;
  if (state.status === 'ended' || Date.parse(state.expiresAt) <= now) return <LocationMap label="Live location ended" icon="activity" />;
  const updated = state.updatedAt ? new Date(state.updatedAt) : null;
  const stale = updated ? now - updated.getTime() >= 45_000 : false;
  const details = updated
    ? `Last updated ${updated.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`
    : 'Waiting for the first update';
  return (
    <LocationMap label={stale ? 'Location paused' : 'Live location'} point={state.point ?? undefined} details={details}
      icon="activity" live={Boolean(state.point && !stale)} liveMap>
      {state.point?.accuracy !== undefined ? (
        <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>
          Accuracy about {Math.round(state.point.accuracy)} m
        </Text>
      ) : null}
      {state.canStop && user?.id && !local ? (
        <Button title="Stop sharing" variant="ghost" foregroundColor={theme.colors.error} onPress={() => {
          stopChatLiveLocationFromCard(id, { userId: user.id, viewerProfile, chatName: 'Live location' }, state.expiresAt);
          setState({ ...state, status: 'ended', point: null, updatedAt: null, canStop: false });
        }} />
      ) : null}
    </LocationMap>
  );
}

function LocationMap({ label, details, point, icon = 'map-pin', live, liveMap, children }: React.PropsWithChildren<{
  label: string;
  details?: string;
  point?: MapPoint;
  icon?: IconName;
  live?: boolean;
  liveMap?: boolean;
}>) {
  const theme = useTheme();
  const accent = theme.mode === 'dark' ? palette.sky : theme.colors.primary;
  const [showLiveMap, setShowLiveMap] = useState(false);
  const mapAction = liveMap ? (live ? 'View live map' : 'View last location') : 'Open in Maps';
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
  const summary = (
    <View style={styles.cardSummary}>
      {!point ? (
        <View style={[styles.actionIcon, { backgroundColor: theme.colors.primarySoft }]}>
          <AppIcon name={icon} size={18} color={accent} />
        </View>
      ) : null}
      <View style={styles.cardCopy}>
        <Text numberOfLines={point ? 2 : undefined} style={[theme.typography.bodyBold, { color: theme.colors.textPrimary }]}>{label}</Text>
        {details ? <Text style={[theme.typography.caption, { color: theme.colors.textSecondary }]}>{details}</Text> : null}
        {point ? <Text style={[theme.typography.caption, styles.mapLink, { color: accent }]}>{mapAction}</Text> : null}
      </View>
      {point ? <AppIcon name="chevron-right" size={17} color={accent} /> : null}
    </View>
  );
  return (
    <>
      <View style={[styles.card, {
        backgroundColor: theme.colors.surface,
        borderColor: theme.colors.border,
        borderRadius: theme.radius.lg,
      }]}>
        {point ? (
          <PressableScale
            accessibilityLabel={liveMap ? [mapAction, details].filter(Boolean).join('. ') : `Open ${label} in Maps`}
            onPress={liveMap ? () => setShowLiveMap(true) : openMaps}
            scaleTo={0.98}
          >
            <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
              style={[styles.preview, { backgroundColor: theme.colors.surfaceMuted }]}>
              <LocationPreviewMap point={point} />
              {live ? (
                <View style={[styles.liveBadge, { backgroundColor: theme.colors.surface }]}>
                  <View style={[styles.liveDot, { backgroundColor: theme.colors.success }]} />
                  <Text style={[theme.typography.label, { color: theme.colors.textPrimary }]}>Live</Text>
                </View>
              ) : null}
            </View>
            {summary}
          </PressableScale>
        ) : summary}
        {children ? <View style={styles.cardExtras}>{children}</View> : null}
      </View>
      {showLiveMap ? (
        <ChatDetailsSheet title="Live location" onClose={() => setShowLiveMap(false)}>
          {point ? (
            <View style={[styles.liveMap, { backgroundColor: theme.colors.surfaceMuted }]}>
              <LocationPreviewMap point={point} interactive />
            </View>
          ) : null}
          <View style={styles.cardCopy}>
            <Text style={[theme.typography.bodyBold, { color: theme.colors.textPrimary }]}>{label}</Text>
            {details ? <Text style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}>{details}</Text> : null}
          </View>
          {point ? <Button title="Open in Maps" icon="map-pin" variant="secondary" onPress={openMaps} /> : null}
        </ChatDetailsSheet>
      ) : null}
    </>
  );
}

function LocationPreviewMap({ point, interactive = false }: { point: MapPoint; interactive?: boolean }) {
  const theme = useTheme();
  return (
    <MapView
      provider={chatMapProvider}
      userInterfaceStyle={theme.mode}
      style={styles.root}
      region={region(point)}
      scrollEnabled={interactive}
      zoomEnabled={interactive}
      pitchEnabled={false}
      rotateEnabled={false}
      toolbarEnabled={false}
      liteMode={!interactive && Platform.OS === 'android'}
      accessible={interactive}
      accessibilityLabel={interactive ? 'Live location map' : undefined}
    >
      <Marker coordinate={point} pinColor={theme.colors.accent} />
    </MapView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  contentWidth: { width: '100%', maxWidth: 620, alignSelf: 'center' },
  contents: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 20, gap: 12 },
  header: { borderBottomWidth: StyleSheet.hairlineWidth },
  headerInner: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 4 },
  heading: { flex: 1, minWidth: 0 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  modeRail: { borderRadius: 16, padding: 4 },
  choice: { minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 12, paddingHorizontal: 8 },
  modeChoice: { flex: 1, flexDirection: 'row', gap: 6 },
  modeText: { flexShrink: 1, fontWeight: '600' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 12, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  searchInput: { minHeight: 48, flex: 1, minWidth: 0, paddingVertical: 8 },
  labelInput: { minHeight: 48, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  map: { borderRadius: 16, overflow: 'hidden' },
  mapCaption: { position: 'absolute', bottom: 10, alignSelf: 'center', flexDirection: 'row', gap: 5, alignItems: 'center', paddingHorizontal: 9, paddingVertical: 5, borderRadius: 12 },
  actionPanel: { borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 8, minHeight: 50 },
  actionIcon: { width: 32, height: 32, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  divider: { height: StyleSheet.hairlineWidth, marginLeft: 54 },
  disabled: { opacity: 0.5 },
  livePanel: { flexDirection: 'row', alignItems: 'flex-start', gap: 11, padding: 14, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth },
  liveIcon: { width: 42, height: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  liveDescription: { flex: 1, minWidth: 0, gap: 4 },
  duration: { gap: 8 },
  durationChoice: { flexGrow: 1, borderWidth: StyleSheet.hairlineWidth, minWidth: 73 },
  preview: { aspectRatio: 16 / 10 },
  liveMap: { aspectRatio: 1, borderRadius: 18, overflow: 'hidden' },
  liveBadge: { position: 'absolute', top: 9, left: 9, flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 12, paddingVertical: 4, paddingHorizontal: 8 },
  liveDot: { width: 6, height: 6, borderRadius: 3 },
  card: { width: 272, maxWidth: '100%', borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  cardSummary: { flexDirection: 'row', gap: 9, alignItems: 'center', padding: 12 },
  cardCopy: { flex: 1, minWidth: 0, gap: 2 },
  mapLink: { fontWeight: '600' },
  cardExtras: { paddingHorizontal: 10, paddingBottom: 8 },
});
