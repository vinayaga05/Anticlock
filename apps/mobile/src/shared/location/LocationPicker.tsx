import React, { useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Keyboard,
  Linking,
  Modal,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { initialWindowMetrics, SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import type { ProfileRef } from '@/shared/api/profileFollows';
import { AppIcon } from '@/shared/components/AppIcon';
import { Button } from '@/shared/components/Button';
import { IconButton } from '@/shared/components/IconButton';
import { PressableScale } from '@/shared/components/PressableScale';
import { SearchBar } from '@/shared/components/SearchBar';
import { useTheme } from '@/shared/hooks/useTheme';
import { palette } from '@/shared/theme/colors';
import { locationArtwork } from './locationArtwork';
import { locationLabel } from './locationLabel';
import {
  hasLocationChildren,
  locationPath,
  locationSelection,
  preferredLocationIds,
  type LocationNode,
  type LocationSelection,
} from './locationData';
import { detectCurrentLocation } from './locationGps';
import { useLocationOptions } from './useLocationOptions';

type Detection = Awaited<ReturnType<typeof detectCurrentLocation>>;
export type LocationPickerHandle = { requestBack: () => void };
export type LocationPickerProps = {
  title: string;
  current?: LocationSelection | null;
  currentId?: string;
  viewer?: ProfileRef;
  extra?: readonly LocationNode[];
  onSelect: (location: LocationSelection) => void;
  onClose: () => void;
  onBrowse?: (node?: LocationNode) => void;
  onClear?: () => void;
  clearLabel?: string;
  allowBroaderArea?: boolean | ((node: LocationNode) => boolean);
  canSelect?: (node: LocationNode) => boolean;
  locate?: () => Promise<Detection>;
  footer?: React.ReactNode;
  presentation?: 'modal' | 'inline';
  pickerRef?: React.Ref<LocationPickerHandle>;
};

const gridGap = 8;
const horizontalPadding = 16;
const limit = 9;
const locationErrors = {
  denied: 'Location access is off. You can search or choose a place below.',
  timeout:
    'Finding your location took too long. Try again or choose a place below.',
  unavailable:
    'Your current location is unavailable. You can choose a place below.',
  unsupported:
    'Your current location is outside the supported area. Choose a location below.',
};

export function LocationPicker({
  title,
  current,
  currentId = current?.id,
  viewer,
  extra,
  onSelect,
  onClose,
  onBrowse,
  onClear,
  clearLabel = 'Browse all locations',
  allowBroaderArea = false,
  canSelect,
  locate = detectCurrentLocation,
  footer,
  presentation = 'modal',
  pickerRef,
}: LocationPickerProps) {
  const theme = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const [term, setTerm] = useState('');
  const [path, setPath] = useState<LocationNode[]>([]);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [gps, setGps] = useState<Detection | 'locating' | null>(null);
  const operation = useRef(0);
  const finished = useRef(false);
  useEffect(
    () => () => {
      ++operation.current;
    },
    [],
  );

  const parent = path[path.length - 1];
  const query = term.trim();
  const options = useLocationOptions({ parent, query, viewer, extra });
  const availableWidth = measuredWidth || width;
  const columns =
    query || fontScale >= 1.8
      ? 1
      : fontScale >= 1.35 || availableWidth < 340
      ? 2
      : 3;
  const tileWidth = Math.max(
    1,
    (availableWidth - horizontalPadding * 2 - gridGap * (columns - 1)) /
      columns,
  );
  const actionColor =
    theme.mode === 'dark' ? palette.sky : theme.colors.primary;
  const scopeKey = parent?.id ?? 'root';

  const isBranch = (node: LocationNode) =>
    hasLocationChildren(node, options.extra) || Boolean(viewer && node.city &&
      (node.kind === 'municipality' || node.kind === 'town' || node.kind === 'panchayat'));
  const canChoose = (node: LocationNode) => canSelect?.(node) ?? true;
  const canChooseWhole = (node: LocationNode) =>
    canChoose(node) &&
    (typeof allowBroaderArea === 'function'
      ? allowBroaderArea(node)
      : allowBroaderArea);
  const nodes = options.nodes.filter(node => canChoose(node) || isBranch(node));
  const suggestions =
    !parent && !query
      ? preferredLocationIds
          .map(id => nodes.find(node => node.id === id))
          .filter((node): node is LocationNode => Boolean(node))
      : [];
  const featured = [
    ...suggestions,
    ...nodes.filter(node => !suggestions.includes(node)),
  ].slice(0, limit);
  const visible = query || expanded[scopeKey] ? nodes : featured;

  function cancelGps() {
    ++operation.current;
    setGps(null);
  }

  function finish(action: () => void) {
    if (finished.current) return;
    finished.current = true;
    ++operation.current;
    Keyboard.dismiss();
    action();
  }

  function scopeChange(nextPath: LocationNode[]) {
    cancelGps();
    Keyboard.dismiss();
    setTerm('');
    setPath(nextPath);
    onBrowse?.(nextPath[nextPath.length - 1]);
  }

  function closeOrBack() {
    if (query) setTerm('');
    else if (path.length) scopeChange(path.slice(0, -1));
    else finish(onClose);
  }

  // Native Back is delivered to the containing Modal when the picker is inline.
  useImperativeHandle(pickerRef, () => ({ requestBack: closeOrBack }));

  function openPlace(node: LocationNode) {
    const browse = isBranch(node) && (!query || !canChooseWhole(node));
    if (browse) scopeChange([...path, node]);
    else if (canChoose(node)) finish(() => onSelect(locationSelection(node)));
  }

  async function findCurrentLocation() {
    const request = ++operation.current;
    Keyboard.dismiss();
    setGps('locating');
    const result = await locate().catch(
      (): Detection => ({ status: 'unavailable' }),
    );
    if (operation.current === request) setGps(result);
  }

  const gpsAvailable =
    gps && gps !== 'locating' && gps.status === 'resolved'
      ? gps.selection
      : null;
  const error =
    gps && gps !== 'locating' && gps.status !== 'resolved'
      ? locationErrors[gps.status]
      : undefined;
  const header = (
    <View style={styles.listHeader}>
      <Button
        title="Use my location"
        icon="location"
        foregroundColor={palette.white}
        style={styles.locationButton}
        loading={gps === 'locating'}
        accessibilityLabel={
          gps === 'locating' ? 'Finding your location' : 'Use my location'
        }
        onPress={findCurrentLocation}
      />
      {gpsAvailable ? (
        <View
          style={[
            styles.confirmation,
            {
              backgroundColor: theme.colors.surface,
              borderColor: theme.colors.borderStrong,
            },
          ]}
        >
          <Text
            accessibilityLiveRegion="polite"
            style={[
              theme.typography.bodyBold,
              { color: theme.colors.textPrimary },
            ]}
          >
            {[gpsAvailable.name, locationPath(gpsAvailable)]
              .filter(Boolean)
              .join(', ')}
          </Text>
          <Text
            style={[
              theme.typography.bodySmall,
              { color: theme.colors.textSecondary },
            ]}
          >
            {canChoose(gpsAvailable)
              ? 'Confirm your current location'
              : 'Choose a more specific location below.'}
          </Text>
          <View style={styles.confirmActions}>
            <PickerAction
              label="Choose another location"
              color={actionColor}
              onPress={cancelGps}
            />
            {canChoose(gpsAvailable) ? (
              <PickerAction
                label="Use this location"
                color={actionColor}
                onPress={() => finish(() => onSelect(gpsAvailable))}
              />
            ) : null}
          </View>
        </View>
      ) : null}
      {error ? (
        <Text
          accessibilityLiveRegion="polite"
          style={[theme.typography.bodySmall, { color: theme.colors.error }]}
        >
          {error}
        </Text>
      ) : null}
      {current && !parent && !query && !visible.some(node => node.id === currentId) ? (
        <View style={styles.currentArea}>
          <AppIcon name="check-circle" size={17} color={actionColor} />
          <Text accessibilityLabel={`Current selection, ${locationLabel(current)}`}
            style={[theme.typography.bodySmall, styles.currentAreaText, { color: theme.colors.textPrimary }]}>
            {locationLabel(current)}
          </Text>
        </View>
      ) : null}
      {onClear ? (
        <PickerAction
          label={clearLabel}
          color={actionColor}
          onPress={() => finish(onClear)}
        />
      ) : null}
      {footer}
      {parent ? (
        <View style={styles.scope}>
          <PickerAction
            label="Back"
            icon="chevron-left"
            color={actionColor}
            onPress={() => scopeChange(path.slice(0, -1))}
          />
          {locationPath(parent) ? (
            <Text
              style={[
                theme.typography.bodySmall,
                { color: theme.colors.textSecondary },
              ]}
            >
              {locationPath(parent)}
            </Text>
          ) : null}
        </View>
      ) : null}
      <Text
        accessibilityRole="header"
        style={[
          theme.typography.section,
          styles.bold,
          { color: theme.colors.textPrimary },
        ]}
      >
        {query ? 'Search results' : parent?.name ?? 'Browse locations'}
      </Text>
      {parent && !query && canChooseWhole(parent) ? (
        <PickerAction
          label="Use this area"
          accessibilityLabel={`Use ${parent.name}`}
          icon="check"
          color={actionColor}
          onPress={() => finish(() => onSelect(locationSelection(parent)))}
        />
      ) : null}
    </View>
  );

  const listFooter = (
    <View style={styles.listFooter}>
      {!query && !expanded[scopeKey] && nodes.length > limit ? (
        <PickerAction
          label={parent ? 'View all places' : 'View all locations'}
          icon="chevron-down"
          color={actionColor}
          onPress={() =>
            setExpanded(previous => ({ ...previous, [scopeKey]: true }))
          }
        />
      ) : null}
      {options.isError ? (
        <>
          <Text
            accessibilityLiveRegion="polite"
            style={[
              theme.typography.bodySmall,
              { color: theme.colors.textSecondary },
            ]}
          >
            Some locations could not be loaded. You can still choose from the
            available places.
          </Text>
          {options.retry ? (
            <PickerAction
              label="Try again"
              color={actionColor}
              onPress={options.retry}
            />
          ) : null}
        </>
      ) : null}
      <Text
        accessibilityRole="link"
        style={[
          theme.typography.caption,
          styles.attribution,
          { color: theme.colors.textSecondary },
        ]}
        onPress={() => {
          void Linking.openURL('https://www.openstreetmap.org/copyright').catch(
            () => undefined,
          );
        }}
      >
        © OpenStreetMap contributors · ODbL
      </Text>
    </View>
  );

  const screen = (
    <View
      style={[styles.screen, { backgroundColor: theme.colors.background }]}
      onLayout={event => setMeasuredWidth(event.nativeEvent.layout.width)}
    >
      <View style={styles.toolbar}>
        <View style={styles.headingRow}>
          <Text
            accessibilityRole="header"
            style={[
              theme.typography.title,
              styles.title,
              { color: theme.colors.textPrimary },
            ]}
          >
            {title}
          </Text>
          <IconButton
            name="close"
            variant="plain"
            accessibilityLabel="Close location picker"
            onPress={() => finish(onClose)}
          />
        </View>
        <SearchBar
          placeholder="Search city, town or village"
          placeholderTextColor={theme.colors.textSecondary}
          value={term}
          onChangeText={text => {
            cancelGps();
            setTerm(text.slice(0, 100));
          }}
          showVoiceControls={false}
          emphasized={false}
          iconColor={actionColor}
          barStyle={styles.searchBar}
        />
      </View>
      <FlatList
        key={`${scopeKey}:${columns}:${Boolean(query)}`}
        style={styles.list}
        data={visible}
        keyExtractor={node => node.id}
        numColumns={columns}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={styles.listContent}
        columnWrapperStyle={columns > 1 ? styles.gridRow : undefined}
        ListHeaderComponent={header}
        ListFooterComponent={listFooter}
        ListEmptyComponent={
          options.isLoading ? (
            <ActivityIndicator
              accessibilityLabel="Loading locations"
              color={actionColor}
            />
          ) : (
            <Text
              accessibilityLiveRegion="polite"
              style={[
                theme.typography.bodySmall,
                { color: theme.colors.textSecondary },
              ]}
            >
              {query
                ? 'No matching locations. Try a city, locality or PIN code.'
                : 'No smaller areas are listed here.'}
            </Text>
          )
        }
        renderItem={({ item }) => (
          <LocationChoice
            node={item}
            selected={currentId === item.id}
            row={Boolean(query)}
            width={tileWidth}
            actionColor={actionColor}
            onPress={() => openPlace(item)}
          />
        )}
      />
    </View>
  );

  const safeScreen = (
    <SafeAreaProvider initialMetrics={initialWindowMetrics} style={styles.screen}>
      <SafeAreaView
        accessibilityViewIsModal
        onAccessibilityEscape={closeOrBack}
        style={[styles.screen, { backgroundColor: theme.colors.background }]}
      >
        {screen}
      </SafeAreaView>
    </SafeAreaProvider>
  );

  return presentation === 'inline' ? safeScreen : (
    <Modal
      visible
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={closeOrBack}
    >
      {safeScreen}
    </Modal>
  );
}

function PickerAction({
  label,
  accessibilityLabel = label,
  color,
  icon,
  onPress,
}: {
  label: string;
  accessibilityLabel?: string;
  color: string;
  icon?: 'check' | 'chevron-left' | 'chevron-down';
  onPress: () => void;
}) {
  const { typography } = useTheme();
  return (
    <PressableScale
      onPress={onPress}
      accessibilityLabel={accessibilityLabel}
      style={styles.action}
    >
      {icon === 'chevron-left' && (
        <AppIcon name={icon} color={color} size={17} />
      )}
      <Text style={[typography.bodyBold, styles.actionLabel, { color }]}>
        {label}
      </Text>
      {icon && icon !== 'chevron-left' ? (
        <AppIcon name={icon} color={color} size={17} />
      ) : null}
    </PressableScale>
  );
}

function LocationChoice({
  node,
  selected,
  row,
  width,
  actionColor,
  onPress,
}: {
  node: LocationNode;
  selected: boolean;
  row: boolean;
  width: number;
  actionColor: string;
  onPress: () => void;
}) {
  const theme = useTheme();
  const [artAttempt, setArtAttempt] = useState(0);
  const parentPath = locationPath(node);
  const scopeLabel = row && (!parentPath || parentPath === node.name)
    ? node.kind[0].toUpperCase() + node.kind.slice(1)
    : parentPath;
  const context = [scopeLabel, node.pincode]
    .filter(Boolean)
    .join(' · ');
  const bundled = row ? undefined : locationArtwork(node.id, true);
  const artwork = row
    ? []
    : [
        locationArtwork(node.id),
        bundled,
        locationArtwork('__fallback__', true),
      ];
  const sources = [...new Set(artwork.filter(Boolean))];
  const image = sources[artAttempt];
  return (
    <PressableScale
      onPress={onPress}
      accessibilityLabel={[node.name, context].filter(Boolean).join(', ')}
      accessibilityState={{ selected }}
      testID={`location-choice-${node.id}`}
      style={
        row
          ? [
              styles.optionRow,
              { borderColor: selected ? actionColor : theme.colors.borderSoft },
            ]
          : [
              theme.shadows.soft,
              styles.tile,
              {
                width,
                backgroundColor: theme.colors.surface,
                borderColor: selected ? actionColor : theme.colors.borderSoft,
              },
              selected && styles.activeTile,
            ]
      }
    >
      {row ? (
        <AppIcon name="map-pin" size={18} color={actionColor} />
      ) : (
        <View style={[styles.art, { backgroundColor: theme.colors.tile }]}>
          {image ? (
            <Image
              key={artAttempt}
              source={image}
              defaultSource={artAttempt === 0 && typeof bundled === 'number' ? bundled : undefined}
              style={StyleSheet.absoluteFill}
              resizeMode="cover"
              accessible={false}
              onError={() =>
                setArtAttempt(attempt =>
                  attempt === artAttempt ? attempt + 1 : attempt,
                )
              }
            />
          ) : (
            <AppIcon name="map-pin" size={32} color={actionColor} />
          )}
        </View>
      )}
      <View style={row ? styles.optionLabel : styles.tileLabel}>
        <Text
          style={[
            theme.typography.bodyBold,
            !row && styles.tileText,
            { color: theme.colors.textPrimary },
          ]}
        >
          {node.name}
        </Text>
        {row && context ? (
          <Text
            style={[
              theme.typography.bodySmall,
              { color: theme.colors.textSecondary },
            ]}
          >
            {context}
          </Text>
        ) : null}
      </View>
      {selected ? (
        <View
          pointerEvents="none"
          style={
            !row && [styles.check, { backgroundColor: theme.colors.surface }]
          }
        >
          <AppIcon name="check-circle" size={18} color={actionColor} />
        </View>
      ) : null}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  currentArea: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  currentAreaText: { flex: 1 },
  toolbar: { paddingHorizontal: horizontalPadding, gap: 10, paddingBottom: 12 },
  headingRow: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: { flex: 1, fontWeight: '700' },
  bold: { fontWeight: '700' },
  searchBar: {
    borderRadius: 18,
    height: 'auto',
    minHeight: 48,
    paddingVertical: 8,
  },
  list: { flex: 1 },
  listContent: {
    paddingHorizontal: horizontalPadding,
    paddingBottom: 16,
    rowGap: 12,
  },
  listHeader: { gap: 10, paddingBottom: 4 },
  locationButton: { borderRadius: 18, minHeight: 48, paddingVertical: 6 },
  gridRow: { gap: gridGap, alignItems: 'stretch' },
  confirmation: {
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 14,
    padding: 12,
    gap: 4,
  },
  confirmActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  scope: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  action: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
  },
  actionLabel: { flexShrink: 1 },
  tile: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth },
  activeTile: { borderWidth: 1.5 },
  art: {
    aspectRatio: 1,
    borderTopLeftRadius: 13,
    borderTopRightRadius: 13,
    overflow: 'hidden',
    justifyContent: 'center',
    alignItems: 'center',
  },
  tileLabel: {
    justifyContent: 'center',
    flexGrow: 1,
    minHeight: 36,
    paddingHorizontal: 4,
    paddingVertical: 5,
  },
  tileText: { textAlign: 'center', fontWeight: '700', fontSize: 14, lineHeight: 18 },
  check: {
    position: 'absolute',
    top: 5,
    right: 5,
    borderRadius: 16,
    padding: 3,
  },
  optionRow: {
    minHeight: 46,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 5,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  optionLabel: { flex: 1, minWidth: 0 },
  listFooter: { gap: 10 },
  attribution: { textAlign: 'center', paddingVertical: 4 },
});
