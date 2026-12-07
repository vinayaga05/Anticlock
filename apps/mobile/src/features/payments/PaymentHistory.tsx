import React from 'react';
import Clipboard from '@react-native-clipboard/clipboard';
import { useNavigation } from '@react-navigation/native';
import { Text } from 'react-native';
import type { PaymentPurchase } from '@anticlock/contracts';
import { Button } from '@/shared/components/Button';
import { Card } from '@/shared/components/Card';
import { useAuth } from '@/shared/context/AuthProvider';
import { useTheme } from '@/shared/hooks/useTheme';
import { formatPaise, paymentSummary, usePaymentHistory } from './paymentApi';

export function PendingPayments({ kind }: { kind: PaymentPurchase['kind'] }) {
  const { user } = useAuth();
  const navigation = useNavigation<any>();
  const theme = useTheme();
  const { data } = usePaymentHistory(user?.id, kind);
  const checkouts = data?.filter(payment => payment.fulfillment !== 'fulfilled' &&
    (payment.status !== 'expired' || Date.now() - new Date(payment.expiresAt).getTime() < 86_400_000)) ?? [];
  if (!checkouts.length) return null;
  return (
    <Card style={{ gap: 8 }}>
      <Text accessibilityRole="header" style={[theme.typography.section, { color: theme.colors.textPrimary }]}>Recent checkouts</Text>
      {checkouts.map(payment => (
        <Button key={payment.checkoutId} title={`${payment.title} · ${formatPaise(payment.amountPaise)}${payment.status === 'expired' ? ' · Expired' : ''}`}
          variant="secondary" onPress={() => navigation.navigate('PaymentCheckout', { checkoutId: payment.checkoutId })} />
      ))}
    </Card>
  );
}

export function PaymentDetails({ kind, purchaseId, payment }: {
  kind: PaymentPurchase['kind']; purchaseId: string; payment?: PaymentPurchase;
}) {
  const { user } = useAuth();
  const theme = useTheme();
  const { data } = usePaymentHistory(payment ? undefined : user?.id, kind, purchaseId);
  const latest = payment ?? data?.[0];
  if (!latest) return null;
  return (
    <>
      <Text style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}>{paymentSummary(latest)}</Text>
      {latest.paymentReference ? <Button title={`Copy ${latest.paymentReference}`} variant="secondary"
        onPress={() => Clipboard.setString(latest.paymentReference!)} /> : null}
    </>
  );
}
