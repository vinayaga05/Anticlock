import React, { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { Button } from '@/shared/components/Button';
import { FilterPills } from '@/shared/components/FilterPills';
import { useTheme } from '@/shared/hooks/useTheme';
import { LocationPicker } from '@/shared/location/LocationPicker';
import type { LocationPoint, LocationSelection } from '@/shared/location/locationData';
import { detectCurrentLocation } from '@/shared/location/locationGps';
import { restoreLocationLabel } from '@/shared/location/locationLabel';

type LocationChoice =
  | { areaLabel: string }
  | { radiusKm: number; position: LocationPoint };

function currentLocation(point: LocationPoint, radiusKm?: number): LocationSelection {
  return { id: 'provider-current', name: 'Current location', kind: 'locality', district: '', source: 'gps', point, radiusKm };
}

export function ProviderLocationFilter({
  areaLabel,
  radiusKm,
  currentPoint,
  onApply,
  onClose,
}: {
  areaLabel?: string;
  radiusKm?: number;
  currentPoint?: LocationPoint | null;
  onApply: (choice: LocationChoice) => void;
  onClose: () => void;
}) {
  const { colors, typography, radius } = useTheme();
  const [text, setText] = useState(areaLabel ?? '');
  const [km, setKm] = useState(radiusKm ?? 5);
  const [manual, setManual] = useState(false);
  const [error, setError] = useState('');
  const current: LocationSelection | undefined = areaLabel
    ? restoreLocationLabel(areaLabel) ?? {
      id: `provider-area:${areaLabel}`, name: areaLabel, kind: 'locality', district: '', source: 'manual',
      pincode: /^[1-9]\d{5}$/.test(areaLabel) ? areaLabel : undefined,
    }
    : currentPoint ? currentLocation(currentPoint, radiusKm) : undefined;
  const applyArea = () => {
    const area = text.trim();
    if (
      !area ||
      (/^\d+$/.test(area) && !/^[1-9]\d{5}$/.test(area)) ||
      area.split(',').some(part => !part.trim())
    ) {
      setError('Enter a city, locality or six-digit PIN.');
      return;
    }
    onApply({ areaLabel: area });
  };

  return (
    <LocationPicker
      title="Filter providers by area"
      current={current}
      allowBroaderArea
      onClose={onClose}
      locate={detectCurrentLocation}
      onSelect={selection => {
        if (selection.source === 'gps') {
          if (selection.point) onApply({ position: selection.point, radiusKm: km });
          return;
        }
        const parts = selection.kind === 'district' ? [selection.district] : [
          selection.locality ?? selection.name,
          selection.city ?? selection.district,
        ];
        onApply({ areaLabel: [...new Set(parts.filter(Boolean))].join(', ') });
      }}
      footer={(
        <View style={{ gap: 8 }}>
          <Text style={[typography.bodySmall, { color: colors.textSecondary }]}>Distance from current location</Text>
          <FilterPills
            pills={[...new Set([2, 5, 10, 25, km])]
              .sort((a, b) => a - b)
              .map(value => ({ id: String(value), label: `${value} km` }))}
            activeId={String(km)}
            onChange={id => setKm(Number(id))}
          />
          {manual ? (
            <>
              <TextInput
                placeholder="City, area or PIN"
                accessibilityLabel="City, area or PIN"
                value={text}
                onChangeText={value => { setText(value); setError(''); }}
                maxLength={100}
                onSubmitEditing={applyArea}
                style={[typography.bodySmall, {
                  color: colors.textPrimary,
                  borderColor: colors.border,
                  borderWidth: 1,
                  borderRadius: radius.md,
                  minHeight: 44,
                  paddingHorizontal: 12,
                }]}
                placeholderTextColor={colors.textSecondary}
                returnKeyType="search"
              />
              {error ? <Text accessibilityRole="alert" style={{ color: colors.error }}>{error}</Text> : null}
              <Button title="Apply area" onPress={applyArea} />
            </>
          ) : (
            <Button title="Enter another city or PIN" variant="ghost" onPress={() => setManual(true)} />
          )}
        </View>
      )}
    />
  );
}
