import React, { useState } from 'react';
import {
  Keyboard,
  ScrollView,
  Text,
  TextInput,
  View,
  Pressable,
} from 'react-native';
import { useTheme } from '@/shared/hooks/useTheme';
import { Button } from '@/shared/components/Button';
import {
  useDirectoryAreas,
  type AreaRecord,
} from '@/shared/api/serviceDirectory';
import { districtName, districts, mappedWard } from '../doctorSearch';
import type { ServiceArea } from '../useServiceArea';
import { validPoint } from '@/features/business-profile/businessProfileModel';

export function areaOptions(rows: AreaRecord[], district: string) {
  const options = new Map<string, ServiceArea>();
  for (const record of rows) {
    const row = { ...record, ...mappedWard(record) };
    const add = (label: string, choice: ServiceArea) => {
      if (options.get(label)?.point) return;
      const point = validPoint(row)
        ? { latitude: row.latitude, longitude: row.longitude }
        : undefined;
      options.set(label, {
        district,
        ...choice,
        point,
        radiusKm: point ? 2 : undefined,
      });
    };
    const ward = row.ward || row.wardCode;
    if (ward)
      add(
        'Ward ' + ward + (row.wardCode && row.ward ? ' · ' + row.wardCode : ''),
        { ward: row.wardCode || ward, wardLabel: row.ward ?? undefined },
      );
    for (const locality of [row.searchArea, row.localBody]) {
      if (
        locality?.trim() &&
        districtName(locality) !== district &&
        locality.length <= 100
      )
        add(locality, { locality });
    }
  }
  return Array.from(options).sort(([a], [b]) =>
    a.localeCompare(b, 'en', { numeric: true }),
  );
}

export function DoctorAreaFilter({
  current,
  onApply,
  onClose,
  onCurrent,
  extra = [],
  children,
}: {
  current: ServiceArea;
  onApply: (area: ServiceArea) => void;
  onClose: () => void;
  onCurrent: () => void;
  extra?: Array<AreaRecord & { district: string }>;
  children?: React.ReactNode;
}) {
  const { colors, typography, spacing, radius } = useTheme();
  const [district, setDistrict] = useState(current.district ?? '');
  const [term, setTerm] = useState('');
  const selected = districtName(district);
  const areas = useDirectoryAreas(selected);
  const options = selected
    ? areaOptions(
        [
          ...(areas.data ?? []),
          ...extra.filter(row => districtName(row.district) === selected),
        ],
        selected,
      )
    : [];
  const apply = (area: ServiceArea) => {
    Keyboard.dismiss();
    onApply(area);
  };
  const input = [
    typography.bodySmall,
    {
      color: colors.textPrimary,
      borderColor: colors.border,
      borderWidth: 1,
      borderRadius: radius.md,
      minHeight: 44,
      paddingHorizontal: 12,
    },
  ];
  const item = (label: string, press: () => void) => (
    <Pressable
      key={label}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={press}
      style={{ padding: 12 }}
    >
      <Text style={[typography.bodySmall, { color: colors.primary }]}>
        {label}
      </Text>
    </Pressable>
  );
  const number = term
    .trim()
    .replace(/^(ward|lgd)\s*/i, '')
    .replace(/^0+(?=\d)/, '');
  return (
    <View
      style={{
        backgroundColor: colors.surface,
        padding: spacing.md,
        gap: spacing.sm,
        borderRadius: radius.lg,
      }}
    >
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Button title="Current location" variant="ghost" onPress={onCurrent} />
        <Button title="Cancel" variant="ghost" onPress={onClose} />
      </View>
      <TextInput
        style={input}
        accessibilityLabel="District"
        placeholder="District"
        placeholderTextColor={colors.textSecondary}
        autoCorrect={false}
        value={district}
        maxLength={100}
        onChangeText={value => {
          setDistrict(value);
          setTerm('');
        }}
      />
      {!selected ? (
        <ScrollView
          nestedScrollEnabled
          keyboardShouldPersistTaps="handled"
          style={{ maxHeight: 210 }}
        >
          {districts
            .filter(d =>
              d.toLowerCase().includes(district.trim().toLowerCase()),
            )
            .map(d => item(d, () => setDistrict(d)))}
        </ScrollView>
      ) : (
        <>
          <View
            style={{ flexDirection: 'row', justifyContent: 'space-between' }}
          >
            {item('All ' + selected, () => apply({ district: selected }))}
            {item('Change district', () => {
              setDistrict('');
              setTerm('');
            })}
          </View>
          <TextInput
            style={input}
            placeholder="Ward or locality (optional)"
            placeholderTextColor={colors.textSecondary}
            accessibilityLabel="Ward number or LGD code"
            value={term}
            maxLength={100}
            onChangeText={setTerm}
          />
          {areas.isFetching ? (
            <Text style={{ color: colors.textSecondary }}>Loading areas…</Text>
          ) : null}
          {areas.isError && (
            <Button
              title="Retry areas"
              variant="ghost"
              onPress={() => void areas.refetch()}
            />
          )}
          <ScrollView
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
            style={{ maxHeight: 200 }}
          >
            {options
              .filter(([label]) =>
                label.toLowerCase().includes(term.trim().toLowerCase()),
              )
              .map(([label, choice]) => item(label, () => apply(choice)))}
          </ScrollView>
          {/^[1-9]\d*$/.test(number) && (
            <Button
              title="Apply filters"
              onPress={() =>
                apply(
                  options.find(
                    ([label, a]) =>
                      a.ward === number ||
                      label.split(' · ')[0] === 'Ward ' + number,
                  )?.[1] ?? { district: selected, ward: number },
                )
              }
            />
          )}
        </>
      )}
      {item('All locations', () => apply({}))}
      {children}
    </View>
  );
}
