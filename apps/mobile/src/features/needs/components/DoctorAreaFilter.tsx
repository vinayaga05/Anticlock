import React, { useState } from 'react';
import { Keyboard, StyleSheet, Text, TextInput, View } from 'react-native';
import { useTheme } from '@/shared/hooks/useTheme';
import { PressableScale } from '@/shared/components/PressableScale';
import { Button } from '@/shared/components/Button';
import { districtName, districts } from '../doctorSearch';

type Area = { district?: string; ward?: string };
export function DoctorAreaFilter({
  current,
  onApply,
  onClose,
}: {
  current: Area;
  onApply: (area: Area) => void;
  onClose: () => void;
}) {
  const { colors, typography, radius, spacing } = useTheme();
  const [district, setDistrict] = useState(current.district ?? '');
  const [ward, setWard] = useState(current.ward ?? '');
  const [error, setError] = useState('');
  const matches =
    district.trim() && !districtName(district)
      ? districts
          .filter(name =>
            name.toLowerCase().startsWith(district.trim().toLowerCase()),
          )
          .slice(0, 4)
      : [];
  const apply = () => {
    const selected = districtName(district);
    if (district.trim() && !selected)
      return setError('Choose a Tamil Nadu district.');
    const number = ward
      .trim()
      .replace(/^(ward|lgd)\s*/i, '')
      .replace(/^0+(?=\d)/, '');
    if (ward.trim() && !/^[1-9]\d*$/.test(number))
      return setError('Enter a ward number or LGD code.');
    Keyboard.dismiss();
    onApply({ district: selected, ward: number || undefined });
  };
  const input = [
    typography.bodySmall,
    styles.input,
    {
      color: colors.textPrimary,
      borderColor: colors.border,
      borderRadius: radius.md,
    },
  ];
  return (
    <View
      style={{
        backgroundColor: colors.surface,
        padding: spacing.md,
        gap: spacing.sm,
        borderRadius: radius.lg,
      }}
    >
      <Text style={[typography.bodyBold, { color: colors.textPrimary }]}>
        District and ward
      </Text>
      <View style={styles.row}>
        <TextInput
          style={input}
          placeholder="District"
          accessibilityLabel="District"
          value={district}
          placeholderTextColor={colors.textSecondary}
          maxLength={100}
          autoCorrect={false}
          onChangeText={value => {
            setError('');
            setDistrict(value);
          }}
          onSubmitEditing={apply}
          returnKeyType="search"
        />
        <TextInput
          style={input}
          placeholder="Ward or LGD code"
          accessibilityLabel="Ward number or LGD code"
          placeholderTextColor={colors.textSecondary}
          maxLength={12}
          keyboardType="number-pad"
          value={ward}
          onChangeText={value => {
            setError('');
            setWard(value);
          }}
          onSubmitEditing={apply}
          returnKeyType="search"
        />
      </View>
      {matches.length ? (
        <View style={styles.options}>
          {matches.map(name => (
            <PressableScale
              key={name}
              accessibilityLabel={name}
              onPress={() => setDistrict(name)}
              style={{ padding: spacing.sm }}
            >
              <Text style={[typography.bodySmall, { color: colors.primary }]}>
                {name}
              </Text>
            </PressableScale>
          ))}
        </View>
      ) : null}
      <Text style={[typography.caption, { color: colors.textSecondary }]}>
        District includes registered addresses. Ward results require a mapped
        practice.
      </Text>
      {error ? (
        <Text accessibilityRole="alert" style={{ color: colors.error }}>
          {error}
        </Text>
      ) : null}
      <View style={styles.row}>
        <Button title="Apply filters" variant="health" onPress={apply} />
        <Button title="Cancel" variant="ghost" onPress={onClose} />
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  options: { flexDirection: 'row', flexWrap: 'wrap' },
  input: { flex: 1, minHeight: 46, paddingHorizontal: 10, borderWidth: 1 },
});
