import React, { useState } from 'react';
import { Text, View, StyleSheet, Pressable } from 'react-native';
import MapView, { Marker, PROVIDER_GOOGLE } from 'react-native-maps';
import { useTheme } from '@/shared/hooks/useTheme';
import { AppIcon } from '@/shared/components/AppIcon';
import { DirectoryFeedback } from '@/shared/components/DirectoryFeedback';
import {
  validPoint,
  type BusinessCoordinates as Coordinates,
} from '@/features/business-profile/businessProfileModel';
export type MapListing = {
  id: string;
  name: string;
  location: Coordinates;
  card: () => React.ReactNode;
};

export function MapToggle({
  map,
  onChange,
}: {
  map: boolean;
  onChange: (map: boolean) => void;
}) {
  const { colors, typography } = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={map ? 'Show list' : 'Show map'}
      onPress={() => onChange(!map)}
      style={styles.toggle}
    >
      <AppIcon
        name={map ? 'clipboard-list' : 'map-pin'}
        size={18}
        color={colors.primary}
      />
      <Text style={[typography.bodySmall, { color: colors.primary }]}>
        {map ? 'List' : 'Map'}
      </Text>
    </Pressable>
  );
}

export function ProviderPin({
  name,
  location,
}: {
  name: string;
  location: Coordinates;
}) {
  if (!validPoint(location)) return null;
  return (
    <ProviderMap
      profile
      entries={[{ id: name, name, location, card: () => null }]}
    />
  );
}

export function ProviderMap({
  entries,
  profile = false,
  accessibilityLabel,
}: {
  accessibilityLabel?: string;
  entries: MapListing[];
  profile?: boolean;
}) {
  const { colors } = useTheme();
  const [selected, select] = useState<string>();
  const pins = entries.flatMap(entry =>
    validPoint(entry.location)
      ? [
          {
            ...entry,
            coordinate: {
              latitude: entry.location.latitude,
              longitude: entry.location.longitude,
            },
          },
        ]
      : [],
  );
  if (!pins.length) {
    return profile ? (
      <Text style={{ color: colors.textSecondary }}>No mapped locations</Text>
    ) : (
      <DirectoryFeedback
        kind="empty"
        title="No locations to pin yet"
        description="Switch to the list or try a different location."
      />
    );
  }
  const lat = pins.map(p => p.coordinate.latitude),
    lng = pins.map(p => p.coordinate.longitude);
  const region = {
    latitude: (Math.min(...lat) + Math.max(...lat)) / 2,
    longitude: (Math.min(...lng) + Math.max(...lng)) / 2,
    latitudeDelta: Math.max(0.012, (Math.max(...lat) - Math.min(...lat)) * 1.5),
    longitudeDelta: Math.max(
      0.012,
      (Math.max(...lng) - Math.min(...lng)) * 1.5,
    ),
  };
  const active = pins.find(p => p.id === selected);
  return (
    <View style={{ gap: 8 }}>
      <View
        style={{
          height: profile ? 190 : 340,
          borderRadius: 16,
          overflow: 'hidden',
        }}
      >
        <MapView
          key={JSON.stringify(region)}
          accessibilityLabel={accessibilityLabel ?? (profile ? 'Provider location' : 'Service map')}
          provider={PROVIDER_GOOGLE}
          initialRegion={profile ? undefined : region}
          initialCamera={profile ? {
            center: pins[0].coordinate,
            zoom: 15,
            heading: 0,
            pitch: 0,
            altitude: 1200,
          } : undefined}
          style={StyleSheet.absoluteFill}
          scrollEnabled={!profile}
          zoomEnabled={!profile}
          toolbarEnabled={false}
          pitchEnabled={false}
          rotateEnabled={false}
          moveOnMarkerPress={false}
          onPress={event => {
            if (event.nativeEvent.action !== 'marker-press') select(undefined);
          }}
        >
          {pins.map(pin => (
            <Marker
              key={pin.id}
              identifier={pin.id}
              title={pin.name}
              coordinate={pin.coordinate}
              pinColor={pin.id === selected ? colors.primary : undefined}
              onPress={event => {
                event.stopPropagation();
                select(pin.id);
              }}
            />
          ))}
        </MapView>
      </View>
      {active &&
        pins
          .filter(
            pin =>
              pin.coordinate.latitude === active.coordinate.latitude &&
              pin.coordinate.longitude === active.coordinate.longitude,
          )
          .sort(
            (a, b) => Number(b.id === active.id) - Number(a.id === active.id),
          )
          .map(pin => (
            <React.Fragment key={pin.id}>{pin.card()}</React.Fragment>
          ))}
    </View>
  );
}
const styles = StyleSheet.create({
  toggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 12,
  },
});
