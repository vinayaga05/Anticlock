import React, { useEffect, useRef, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { FilterPills } from '@/shared/components/FilterPills';
import { useTheme } from '@/shared/hooks/useTheme';
import { locateBusinessViewer } from '@/features/business-profile/businessLocation';

type LocationChoice =
  | { areaLabel: string }
  | { radiusKm: number; position: { latitude: number; longitude: number } };

export function ProviderLocationFilter({
  areaLabel,
  radiusKm,
  onApply,
  onClose,
}: {
  areaLabel?: string;
  radiusKm?: number;
  onApply: (choice: LocationChoice) => void;
  onClose: () => void;
}) {
  const { colors, spacing, typography, radius } = useTheme();
  const [text, setText] = useState(areaLabel ?? '');
  const [km, setKm] = useState(radiusKm ?? 5);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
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
  const nearby = async () => {
    setBusy(true);
    setError('');
    try {
      const position = await locateBusinessViewer(
        'Nearby services',
        'Share your location with Knock to search this area.',
      );
      if (mounted.current) onApply({ position, radiusKm: km });
    } catch {
      if (mounted.current) setError('Location unavailable. Enter an area or PIN instead.');
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  const label = [typography.bodySmall, { color: colors.primary, fontWeight: '600' as const }];
  return (
    <View
      style={{
        padding: spacing.md,
        gap: spacing.sm,
        borderRadius: radius.md,
        backgroundColor: colors.surface,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
        <TextInput
          placeholder="City, area or PIN"
          accessibilityLabel="City, area or PIN"
          value={text}
          onChangeText={setText}
          editable={!busy}
          maxLength={100}
          onSubmitEditing={applyArea}
          style={{
            flex: 1,
            color: colors.textPrimary,
            borderColor: colors.border,
            borderWidth: 1,
            borderRadius: radius.md,
            padding: spacing.sm,
          }}
          placeholderTextColor={colors.textSecondary}
          returnKeyType="search"
        />
        <Pressable accessibilityRole="button" disabled={busy} onPress={applyArea} hitSlop={8}>
          <Text style={label}>Apply</Text>
        </Pressable>
      </View>
      <Text style={[typography.bodySmall, { color: colors.textSecondary }]}>
        Or share your location with Knock to find nearby providers.
      </Text>
      <FilterPills
        pills={[...new Set([2, 5, 10, 25, km])]
          .sort((a, b) => a - b)
          .map(value => ({ id: String(value), label: value + ' km' }))}
        activeId={String(km)}
        onChange={id => {
          if (!busy) setKm(Number(id));
        }}
      />
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          gap: spacing.md,
          paddingVertical: spacing.sm,
        }}
      >
        <Pressable accessibilityRole="button" disabled={busy} onPress={nearby} hitSlop={8}>
          <Text style={label}>{busy ? 'Finding location…' : 'Share location and search'}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" onPress={onClose} hitSlop={8}>
          <Text style={label}>Cancel</Text>
        </Pressable>
      </View>
      {!!error && (
        <Text accessibilityRole="alert" style={{ color: colors.textPrimary }}>
          {error}
        </Text>
      )}
    </View>
  );
}
