import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Button } from '@/shared/components/Button';
import type { Dashboard } from './api';
import { Copy, dateLabel, money, readableStatus, Section } from './ui';

type PayoutHistoryData = Pick<Dashboard, 'payouts' | 'payoutSetup' | 'nextPayoutAt' | 'minimumPayoutAmount'>;

export function PayoutHistory({ data, refreshing, onRefresh, onOpenSettings }: {
  data: PayoutHistoryData;
  refreshing: boolean;
  onRefresh: () => void;
  onOpenSettings: () => void;
}) {
  const retries = new Map(data.payouts.flatMap(payout => payout.retryOf ? [[payout.retryOf, payout] as const] : []));
  const payoutSetupReady = data.payoutSetup?.status === 'ready';

  return (
    <Section title="Payout history">
      {data.nextPayoutAt ? <Copy>Next payout cycle {dateLabel(data.nextPayoutAt)}</Copy> : null}
      <Copy>Minimum payout {money(data.minimumPayoutAmount)}</Copy>
      {!payoutSetupReady ? (
        <Button title={data.payoutSetup?.status === 'pending_verification' ? 'Check payout account verification' : 'Set up a payout account'}
          variant="secondary" onPress={onOpenSettings} />
      ) : null}
      {!data.payouts.length ? <Copy>No payouts yet.</Copy> : null}
      {data.payouts.map(payout => {
        const retry = retries.get(payout.id);
        const amount = money(payout.amount);
        return (
          <View key={payout.id} style={styles.attempt}>
            <Copy strong>{payout.retryOf ? `Retry · ${amount}` : amount} · {readableStatus(payout.status)}</Copy>
            <Copy>{payout.paidAt ? `Paid on ${dateLabel(payout.paidAt)}` : `Scheduled for ${dateLabel(payout.scheduledAt)}`}</Copy>
            {payout.providerReference ? <Copy>Transfer reference {payout.providerReference}</Copy> : null}
            {payout.status === 'processing' ? <Copy>Awaiting transfer confirmation.</Copy> : null}
            {payout.status === 'failed' && payout.failureReason ? <Copy>{payout.failureReason}</Copy> : null}
            {retry ? <Copy>Retry {retry.status}</Copy> : null}
            {payout.status === 'failed' && !retry ? (
              <>
                <Copy>Finance reviews failed transfers before retrying to prevent duplicate payouts.</Copy>
                <Button title="Review payout details" variant="secondary" onPress={onOpenSettings} />
              </>
            ) : null}
          </View>
        );
      })}
      <Button title="Refresh payouts" variant="ghost" loading={refreshing} onPress={onRefresh} />
    </Section>
  );
}

const styles = StyleSheet.create({
  attempt: { gap: 5 },
});
