import React from 'react';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import type { BookingCreditPreview } from '@anticlock/contracts';
import { useTheme } from '@/shared/hooks/useTheme';

export function bookingAmount(paise: number) {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
  }).format(paise / 100);
}

export function BookingCredits({
  quote,
  checked,
  disabled,
  onChange,
}: {
  quote: BookingCreditPreview;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  const { colors, typography } = useTheme();
  if (!quote.enabled) return null;
  const selected = checked && quote.eligible;
  const payable = selected ? quote.payablePaise : quote.amountPaise;
  return (
    <View style={[styles.card, { borderColor: colors.borderSoft, backgroundColor: colors.surface }]}>
      <Pressable
        accessibilityRole="switch"
        accessibilityLabel="Use Knock Credits"
        accessibilityState={{ checked: selected, disabled: !quote.eligible || disabled }}
        disabled={!quote.eligible || disabled}
        onPress={() => onChange(!checked)}
        style={styles.control}
      >
        <Text style={[typography.body, styles.label, { color: colors.textPrimary }]}>Use Knock Credits</Text>
        <View pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
          <Switch value={selected} disabled={!quote.eligible || disabled} />
        </View>
      </Pressable>
      {quote.reason ? (
        <Text style={[typography.bodySmall, { color: colors.textSecondary }]}>{quote.reason}</Text>
      ) : null}
      {selected ? (
        <Text style={[typography.bodySmall, { color: colors.textSecondary }]}>
          Credit discount {bookingAmount(quote.discountPaise)}
        </Text>
      ) : null}
      {payable !== null ? (
        <Text accessibilityLiveRegion="polite" style={[typography.body, styles.total, { color: colors.textPrimary }]}>
          Amount due {bookingAmount(payable)}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: 16, borderWidth: StyleSheet.hairlineWidth, borderRadius: 16, gap: 8 },
  control: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 12 },
  label: { flex: 1 },
  total: { fontWeight: '700' },
});
