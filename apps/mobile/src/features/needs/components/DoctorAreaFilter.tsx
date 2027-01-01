import React, { useMemo, useState } from 'react';
import { TextInput, View } from 'react-native';
import { Button } from '@/shared/components/Button';
import {
  useDirectoryAreas,
  type AreaRecord,
} from '@/shared/api/serviceDirectory';
import { useTheme } from '@/shared/hooks/useTheme';
import { LocationPicker, type LocationPickerHandle } from '@/shared/location/LocationPicker';
import {
  areaLocationNodes,
  findLocationDistrict,
  restoreLocation,
  type LocationNode,
  type LocationSelection,
} from '@/shared/location/locationData';
import { detectCurrentLocation } from '@/shared/location/locationGps';
import { districtName, mappedWard } from '../doctorSearch';
import type { ServiceArea } from '../useServiceArea';

function directoryLocationNodes(rows: AreaRecord[], district: string) {
  const parent = findLocationDistrict(district);
  return parent ? areaLocationNodes(parent, rows.map(row => ({ ...row, ...mappedWard(row) }))) : [];
}

export function directoryServiceArea(selection: LocationSelection): ServiceArea {
  const district = districtName(selection.district);
  if (selection.source === 'gps') {
    return {
      current: true,
      district,
      point: selection.point,
      label: selection.locality ?? (districtName(selection.city) === district
        ? undefined
        : selection.city),
      radiusKm: selection.radiusKm ?? (district ? undefined : 25),
    };
  }
  if (selection.kind === 'district') return { district };
  return {
    district,
    ward: selection.ward,
    wardLabel: selection.wardLabel,
    locality: selection.ward ? undefined : selection.locality ?? selection.name,
    point: selection.point,
    radiusKm: selection.point ? selection.radiusKm ?? 2 : undefined,
  };
}

function storedLocation(area: ServiceArea) {
  const saved = restoreLocation({
    district: area.district,
    locality: area.locality ?? area.label,
    ward: area.ward,
    wardLabel: area.wardLabel,
    point: area.point,
    radiusKm: area.radiusKm,
    current: area.current,
  });
  if (saved) return area.ward ? { ...saved, ward: area.ward, wardLabel: area.wardLabel ?? saved.wardLabel } : saved;
  return area.current && area.point ? {
    id: 'service-area-current',
    name: 'Current location',
    kind: 'locality' as const,
    district: '',
    source: 'gps' as const,
    point: area.point,
    radiusKm: area.radiusKm,
  } : undefined;
}

export function DoctorAreaFilter({
  current,
  onApply,
  onClose,
  extra,
  children,
  presentation,
  pickerRef,
  canSelect,
}: {
  current: ServiceArea;
  onApply: (area: ServiceArea) => void;
  onClose: () => void;
  extra?: Array<AreaRecord & { district: string }>;
  children?: React.ReactNode;
  presentation?: 'inline' | 'modal';
  pickerRef?: React.Ref<LocationPickerHandle>;
  canSelect?: (node: LocationNode) => boolean;
}) {
  const { colors, typography, radius } = useTheme();
  const [district, setDistrict] = useState(current.district);
  const [manualWard, setManualWard] = useState(false);
  const [wardInput, setWardInput] = useState('');
  const areas = useDirectoryAreas(district);
  const mappedNodes = useMemo(() => [...new Set(extra?.map(row => districtName(row.district)))].flatMap(name =>
    name ? directoryLocationNodes(extra?.filter(row => districtName(row.district) === name) ?? [], name) : []), [extra]);
  const selected = storedLocation(current);
  const manualCode = wardInput.trim().replace(/^0+(?=\d)/, '');
  const validWard = Boolean(district && /^[1-9]\d*$/.test(manualCode));
  return (
    <LocationPicker
      title="Choose service area"
      presentation={presentation}
      pickerRef={pickerRef}
      current={selected}
      extra={mappedNodes}
      onBrowse={node => {
        setDistrict(node ? districtName(node.district) : undefined);
        setManualWard(false);
        setWardInput('');
      }}
      allowBroaderArea
      canSelect={canSelect}
      locate={detectCurrentLocation}
      onSelect={selection => onApply(directoryServiceArea(selection))}
      onClear={() => onApply({})}
      clearLabel="All locations"
      onClose={onClose}
      footer={(
        <View style={{ gap: 8 }}>
          {district && areas.isError ? (
            <Button title="Retry directory areas" variant="ghost" onPress={() => void areas.refetch()} />
          ) : null}
          {district && !manualWard ? (
            <Button title="Enter a ward or LGD code" variant="ghost" onPress={() => setManualWard(true)} />
          ) : null}
          {district && manualWard ? (
            <>
              <TextInput
                accessibilityLabel="Ward number or LGD code"
                placeholder="Ward number or LGD code"
                placeholderTextColor={colors.textSecondary}
                keyboardType="number-pad"
                maxLength={16}
                value={wardInput}
                onChangeText={setWardInput}
                style={[typography.bodySmall, {
                  color: colors.textPrimary,
                  borderWidth: 1,
                  borderColor: colors.border,
                  borderRadius: radius.md,
                  minHeight: 44,
                  paddingHorizontal: 12,
                }]}
              />
              <Button title="Apply ward filter" disabled={!validWard} onPress={() => {
                if (!validWard) return;
                const match = district ? [...directoryLocationNodes(areas.data ?? [], district), ...mappedNodes]
                  .find(node => node.district === district && (node.ward === manualCode || node.wardLabel === manualCode)) : undefined;
                onApply(match
                  ? directoryServiceArea({ ...match, source: 'manual' })
                  : { district, ward: manualCode });
              }} />
            </>
          ) : null}
          {children}
        </View>
      )}
    />
  );
}
