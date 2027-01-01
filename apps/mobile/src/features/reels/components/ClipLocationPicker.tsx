import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Keyboard,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { ProfileRef } from '@/shared/api/profileFollows';
import { AppIcon, type IconName } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useTheme } from '@/shared/hooks/useTheme';
import {
  LocationPicker,
  type LocationPickerHandle,
} from '@/shared/location/LocationPicker';
import {
  findLocationDistrict,
  locationKey,
  locationPath,
  searchLocations,
  type LocationNode,
} from '@/shared/location/locationData';
import {
  locationLabel,
  restoreLocationLabel,
} from '@/shared/location/locationLabel';
import { storage } from '@/shared/services/storage';
import { searchPlaces } from '@/features/provider-onboarding/utils/placeSearch';
import { ClipComposerPanel } from './ClipComposerPanel';

export type ClipLocation = {
  name: string;
  latitude?: number;
  longitude?: number;
};

type Props = {
  viewer: ProfileRef | null;
  location: ClipLocation | null;
  onLocation(value: ClipLocation | null): void;
  onClose(): void;
};

type PlaceChoice = {
  place: ClipLocation;
  title?: string;
  detail?: string;
  icon?: IconName;
};

const RECENT_LIMIT = 4;
const MAX_NAME_LENGTH = 160;

function fromArea(area: LocationNode): ClipLocation {
  return {
    name: locationLabel(area).slice(0, MAX_NAME_LENGTH),
    ...(area.point ?? {}),
  };
}

const suggestedAreas: PlaceChoice[] = ['Chennai', 'Coimbatore', 'Madurai', 'Puducherry']
  .map(findLocationDistrict)
  .filter((area): area is LocationNode => Boolean(area))
  .map(area => ({ place: fromArea(area), detail: area.state }));

function readRecentPlaces(key: string | undefined): ClipLocation[] {
  if (!key) return [];
  try {
    const saved: unknown = JSON.parse(storage.getString(key) ?? '[]');
    if (!Array.isArray(saved)) return [];
    return saved.flatMap((entry: unknown) => {
      if (!entry || typeof entry !== 'object' || !('name' in entry) || typeof entry.name !== 'string') return [];
      const name = entry.name.trim().slice(0, MAX_NAME_LENGTH);
      if (!name) return [];
      const latitude = 'latitude' in entry ? entry.latitude : undefined;
      const longitude = 'longitude' in entry ? entry.longitude : undefined;
      return typeof latitude === 'number' && Math.abs(latitude) <= 90 &&
        typeof longitude === 'number' && Math.abs(longitude) <= 180
        ? [{ name, latitude, longitude }]
        : [{ name }];
    }).slice(0, RECENT_LIMIT);
  } catch {
    return [];
  }
}

export function ClipLocationPicker({ viewer, location, onLocation, onClose }: Props) {
  const { colors, mode } = useTheme();
  const [query, setQuery] = useState('');
  const [browse, setBrowse] = useState(false);
  const [results, setResults] = useState<ClipLocation[]>([]);
  const [searchStatus, setSearchStatus] = useState<'idle' | 'loading' | 'complete' | 'error'>('idle');
  const picker = useRef<LocationPickerHandle>(null);
  const searchGeneration = useRef(0);
  const searchInput = useRef<TextInput>(null);
  const recentKey = viewer ? `clip-recent-places:${viewer.type}:${viewer.id}` : undefined;
  const recent = useMemo(() => readRecentPlaces(recentKey), [recentKey]);
  const term = query.trim();
  const accent = mode === 'dark' ? '#a8edcf' : '#14634e';
  const accentSurface = mode === 'dark' ? '#203b35' : '#e0f5e9';
  const catalogMatches = useMemo(
    () => term.length < 2 ? [] : searchLocations(term).slice(0, 5).map(area => ({
      place: fromArea(area),
      title: area.name,
      detail: locationPath(area) || area.state,
    })),
    [term],
  );

  useEffect(() => () => { searchGeneration.current += 1; }, []);

  const choose = (place: ClipLocation | null, rememberPoint = true) => {
    searchGeneration.current += 1;
    Keyboard.dismiss();
    if (recentKey && place) {
      const nameKey = locationKey(place.name);
      const remembered = rememberPoint ? place : { name: place.name };
      try {
        storage.set(recentKey, JSON.stringify([
          remembered,
          ...recent.filter(item => locationKey(item.name) !== nameKey),
        ].slice(0, RECENT_LIMIT)));
      } catch {
        // Picking a place also works when local suggestion history cannot be saved.
      }
    }
    onLocation(place);
    onClose();
  };

  const changeQuery = (value: string) => {
    searchGeneration.current += 1;
    setQuery(value);
    setResults([]);
    setSearchStatus('idle');
  };

  const searchAddresses = async () => {
    if (term.length < 3 || searchStatus === 'loading') return;
    const generation = ++searchGeneration.current;
    setSearchStatus('loading');
    try {
      const found = await searchPlaces(term);
      if (generation !== searchGeneration.current) return;
      setResults(found.flatMap(({ address, latitude, longitude }) => {
        const name = address.trim().slice(0, MAX_NAME_LENGTH);
        return name ? [{ name, latitude, longitude }] : [];
      }));
      setSearchStatus('complete');
    } catch {
      if (generation === searchGeneration.current) setSearchStatus('error');
    }
  };

  const openBrowse = () => {
    searchGeneration.current += 1;
    setSearchStatus('idle');
    Keyboard.dismiss();
    setBrowse(true);
  };

  const current = restoreLocationLabel(location?.name);
  const input = (
    <View style={[styles.field, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <AppIcon name="search" size={18} color={colors.textSecondary} />
      <TextInput
        ref={searchInput}
        accessibilityLabel="Search places"
        value={query}
        placeholder="City, area or address"
        placeholderTextColor={colors.textSecondary}
        style={[styles.input, { color: colors.textPrimary }]}
        maxLength={MAX_NAME_LENGTH}
        autoCapitalize="words"
        returnKeyType="search"
        submitBehavior="submit"
        onChangeText={changeQuery}
        onSubmitEditing={() => { void searchAddresses(); }}
      />
      {term ? (
        <PressableScale
          accessibilityLabel="Clear place search"
          style={styles.clear}
          onPress={() => {
            changeQuery('');
            searchInput.current?.focus();
          }}
        >
          <AppIcon name="close" size={16} color={colors.textSecondary} />
        </PressableScale>
      ) : null}
    </View>
  );

  function renderChoices(entries: PlaceChoice[]) {
    const seen = new Set<string>();
    return entries.map(({ place, title, detail, icon }) => {
      const key = locationKey(place.name);
      if (seen.has(key)) return null;
      seen.add(key);
      const selected = location ? locationKey(location.name) === key : false;
      return (
        <PressableScale
          key={key}
          accessibilityLabel={selected ? `Selected place, ${place.name}` : `Add ${place.name}`}
          accessibilityState={{ selected }}
          onPress={selected ? onClose : () => choose(place)}
          style={[styles.choice, { backgroundColor: colors.surface, borderColor: colors.border }]}
        >
          <View style={[styles.icon, { backgroundColor: accentSurface }]}>
            <AppIcon name={icon ?? 'map-pin'} size={17} color={accent} />
          </View>
          <View style={styles.choiceCopy}>
            <Text numberOfLines={detail ? 1 : 2} style={[styles.placeTitle, { color: colors.textPrimary }]}>{title ?? place.name}</Text>
            {detail ? <Text numberOfLines={1} style={[styles.detail, { color: colors.textSecondary }]}>{detail}</Text> : null}
          </View>
          <AppIcon name={selected ? 'check' : 'plus'} size={16} color={accent} />
        </PressableScale>
      );
    });
  }

  const addressMatches = results.map(place => ({ place }));
  const recentChoices = recent.filter(place => !location || locationKey(place.name) !== locationKey(location.name));
  const defaultChoices = [
    ...(location ? [{ place: location, detail: 'Selected for this clip' }] : []),
    ...recentChoices.slice(0, 2).map(place => ({ place, detail: 'Recently used', icon: 'clock' as const })),
    ...suggestedAreas.filter(({ place }) =>
      ![...(location ? [location] : []), ...recentChoices].some(saved => locationKey(saved.name) === locationKey(place.name))),
  ].slice(0, 4);

  return (
    <ClipComposerPanel
      title="Add location"
      variant="location"
      onClose={onClose}
      onRequestClose={browse ? () => picker.current?.requestBack() : onClose}
      done={term && !browse ? () => {
        if (location?.name === term) onClose();
        else choose({ name: term });
      } : undefined}
      actionLabel="Use name"
      fullScreenContent={browse ? (
        <LocationPicker
          title="Clip location"
          current={current}
          viewer={viewer ?? undefined}
          allowBroaderArea
          presentation="inline"
          pickerRef={picker}
          onClose={() => setBrowse(false)}
          onClear={location ? () => choose(null) : undefined}
          clearLabel="Remove location"
          onSelect={selection => choose(fromArea(selection), selection.source !== 'gps')}
        />
      ) : undefined}
    >
      {input}
      {term ? (
        <>
          <PressableScale
            accessibilityLabel="Search addresses"
            accessibilityState={{ disabled: term.length < 3, busy: searchStatus === 'loading' }}
            disabled={term.length < 3 || searchStatus === 'loading'}
            onPress={() => { void searchAddresses(); }}
            style={[styles.action, { backgroundColor: accentSurface, opacity: term.length < 3 ? 0.55 : 1 }]}
          >
            {searchStatus === 'loading' ? <ActivityIndicator size="small" color={accent} /> : <AppIcon name="search" size={16} color={accent} />}
            <Text style={[styles.actionText, { color: accent }]}>Search addresses</Text>
          </PressableScale>
          {searchStatus === 'error' || (searchStatus === 'complete' && !addressMatches.length) ? (
            <Text accessibilityLiveRegion="polite" style={[styles.detail, { color: colors.textSecondary }]}>
              {searchStatus === 'error' ? 'Address search is unavailable. You can use the name you typed.' : 'No address matches. You can use the name you typed.'}
            </Text>
          ) : null}
          {renderChoices([...addressMatches, ...catalogMatches])}
        </>
      ) : (
        <>
          <PressableScale
            accessibilityLabel="Browse areas and GPS"
            style={[styles.action, { backgroundColor: accentSurface }]}
            onPress={openBrowse}
          >
            <AppIcon name="map" size={17} color={accent} />
            <Text style={[styles.actionText, { color: accent }]}>Browse areas &amp; GPS</Text>
            <AppIcon name="chevron-right" size={15} color={accent} />
          </PressableScale>
          <Text accessibilityRole="header" style={[styles.section, { color: colors.textSecondary }]}>Suggested places</Text>
          {renderChoices(defaultChoices)}
          {location ? <PressableScale accessibilityLabel="Remove location" onPress={() => choose(null)} style={styles.remove}>
            <AppIcon name="trash" size={16} color={colors.error} />
            <Text style={[styles.actionText, { color: colors.error }]}>Remove location</Text>
          </PressableScale> : null}
        </>
      )}
    </ClipComposerPanel>
  );
}

const styles = StyleSheet.create({
  field: { flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 48, paddingHorizontal: 13, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  input: { flex: 1, minWidth: 0, minHeight: 46, fontSize: 16, paddingVertical: 8 },
  clear: { width: 44, height: 44, marginRight: -9, alignItems: 'center', justifyContent: 'center' },
  section: { fontSize: 13, fontWeight: '700', marginTop: 5 },
  choice: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, borderRadius: 15, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 10, paddingVertical: 5 },
  icon: { width: 33, height: 33, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  choiceCopy: { flex: 1, minWidth: 0, gap: 1 },
  placeTitle: { fontSize: 15, fontWeight: '700' },
  detail: { fontSize: 12, lineHeight: 16 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 13, minHeight: 44, paddingHorizontal: 12, paddingVertical: 5 },
  actionText: { flex: 1, fontSize: 14, fontWeight: '700' },
  remove: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10, minHeight: 44 },
});
