import { useNavigation } from '@react-navigation/native';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { NativeStackNavigationProp, NativeStackScreenProps } from '@react-navigation/native-stack';
import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button } from '@/shared/components/Button';
import { useTheme } from '@/shared/hooks/useTheme';
import type { InfluencerTabParamList, RootStackParamList } from '@/shared/navigation/types';
import {
  type Dashboard,
  type DashboardFilters,
  type ReferralSource,
  useCollaborations,
  useInfluencerDashboard,
  useInfluencerAccount,
} from './api';
import { Copy, dateLabel, Field, influencerStyles, money, Notice, Page, QueryState, readableStatus, Section } from './ui';
import { PayoutHistory } from './PayoutHistory';

const sources = { shared_link: 'Shared link', shop_button: 'Video Shop button' };

export function FunnelPanel({ funnel }: { funnel: Dashboard['funnel'] }) {
  const theme = useTheme();
  const metrics = [
    { label: 'Qualified views', value: funnel.views },
    { label: 'Clicks', value: funnel.clicks },
    { label: 'Checkout leads', value: funnel.leads },
    { label: 'Paid orders', value: funnel.paidOrders },
  ];
  const max = Math.max(1, ...metrics.map(metric => metric.value));

  return (
    <Section title="Promotion funnel">
      {metrics.map(metric => (
        <View key={metric.label} style={styles.metric}>
          <View style={styles.metricLabel}><Copy>{metric.label}</Copy><Copy strong>{metric.value}</Copy></View>
          <View accessible={false} style={[styles.track, { backgroundColor: theme.colors.primarySoft }]}>
            <View style={[styles.track, { backgroundColor: theme.colors.primary, width: `${metric.value / max * 100}%` }]} />
          </View>
        </View>
      ))}
      <Copy>{sources.shared_link} · {funnel.clicksBySource.shared_link}</Copy>
      <Copy>{sources.shop_button} · {funnel.clicksBySource.shop_button}</Copy>
    </Section>
  );
}

function Balances({ balances }: { balances: Dashboard['balances'] }) {
  const theme = useTheme();
  const tiles = [
    { label: 'Pending', amount: balances.pending },
    { label: 'Available', amount: balances.available },
    { label: 'Paid', amount: balances.paid },
  ];
  return (
    <Section title="Earnings">
      <View style={influencerStyles.row}>
        {tiles.map(tile => (
          <View key={tile.label} style={[styles.balance, { backgroundColor: theme.colors.primarySoft }]}>
            <Copy>{tile.label}</Copy>
            <Text style={[theme.typography.section, { color: theme.colors.textPrimary }]}>{money(tile.amount)}</Text>
          </View>
        ))}
      </View>
      <Copy>Scheduled {money(balances.scheduled)} · Processing {money(balances.processing)} · Adjustments {money(balances.adjustments)}</Copy>
      <Copy>Confirmed payments earn pending commission. It becomes available after delivery, the return window and confirmed funding from the seller’s settlement.</Copy>
    </Section>
  );
}

export function CommissionHistory({ commissions, showSettlement = false }: {
  commissions: Dashboard['commissions']; showSettlement?: boolean;
}) {
  return (
    <Section title="Commission history">
      {commissions.length === 0 ? <Copy>No commissions in this period.</Copy> : null}
      {commissions.map(commission => (
        <View key={commission.id} style={styles.metric}>
          <Copy strong>Order {commission.orderNumber} · {money(commission.amount)}</Copy>
          {commission.productTitle ? <Copy>{commission.productTitle}</Copy> : null}
          <Copy>{readableStatus(commission.status)} · {sources[commission.source]} · {dateLabel(commission.createdAt)}</Copy>
          {showSettlement ? <Copy>Confirmed commission funding {money(commission.fundedAmount)}</Copy> : null}
          {commission.grossAmount !== commission.amount ? <Copy>Original commission {money(commission.grossAmount)}</Copy> : null}
          {commission.adjustments?.map((adjustment, index) => (
            <Copy key={`${adjustment.createdAt}:${index}`}>{money(adjustment.amount)} · {adjustment.reason} · {dateLabel(adjustment.createdAt)}</Copy>
          ))}
          {!commission.adjustments?.length && commission.adjustmentReason ? <Copy>{commission.adjustmentReason}</Copy> : null}
        </View>
      ))}
    </Section>
  );
}

export function LeadHistory({ leads }: { leads: Dashboard['leadCheckouts'] }) {
  return (
    <Section title="Checkout activity">
      {!leads.length ? <Copy>No attributed checkouts in this period.</Copy> : null}
      {leads.map(lead => (
        <View key={`${lead.orderId}:${lead.productId}`} style={styles.metric}>
          <Copy strong>Order {lead.orderNumber} · {lead.productTitle}</Copy>
          <Copy>{lead.status === 'awaiting_payment' ? 'Awaiting payment confirmation' : readableStatus(lead.status)} · {sources[lead.source]} · {dateLabel(lead.createdAt)}</Copy>
        </View>
      ))}
    </Section>
  );
}

export function InfluencerDashboardTab() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const tabs = useNavigation<BottomTabNavigationProp<InfluencerTabParamList>>();
  const baseQuery = useInfluencerDashboard();
  const [filters, setFilters] = useState<DashboardFilters>({});
  const filteredQuery = useInfluencerDashboard(filters);
  const { data: account } = useInfluencerAccount();
  const score = account?.score;
  const collaborations = useCollaborations('influencer');
  const filtered = Object.values(filters).some(Boolean);
  const query = filtered ? filteredQuery : baseQuery;
  const data = query.data;
  const promotionNames = new Map((collaborations.data ?? []).flatMap(row =>
    row.promotion ? [[row.promotion.id, row.offer.productTitle] as const] : []));
  const products = new Map((baseQuery.data?.promotions ?? []).map(promotion =>
    [promotion.productId, promotion.productTitle ?? promotionNames.get(promotion.promotionId) ?? promotion.productId]));

  return (
    <Page>
      <QueryState loading={query.isLoading} error={query.error} reload={() => query.refetch()} />
      {data && <Balances balances={data.balances} />}
      <Button title="Find products to promote" icon="shopping-bag"
        onPress={() => tabs.navigate('Knock')} />
      <DashboardFilterPanel filters={filters} products={products}
        promotions={baseQuery.data?.promotions ?? []} names={promotionNames} onChange={setFilters} />
      {data ? (
        <>
          <FunnelPanel funnel={data.funnel} />
          <Section title="Promotions">
            {!data.promotions.length ? <Copy>No promotion activity in this period.</Copy> : null}
            {data.promotions.map(promotion => (
              <View key={promotion.promotionId} style={styles.metric}>
                <Button title={promotion.productTitle ?? promotionNames.get(promotion.promotionId) ?? 'Promotion details'}
                  variant="secondary" onPress={() => navigation.navigate('InfluencerPromotionMetrics', { promotionId: promotion.promotionId })} />
                <Copy>{promotion.views} views · {promotion.leads} leads · {promotion.paidOrders} paid orders</Copy>
              </View>
            ))}
          </Section>
          <PayoutHistory data={data} refreshing={query.isFetching} onRefresh={() => query.refetch()}
            onOpenSettings={() => tabs.navigate('InfluencerSettings')} />
          <CommissionHistory commissions={data.commissions} />
          <LeadHistory leads={data.leadCheckouts ?? []} />
        </>
      ) : null}
      {score ? (
        <Section title="Profile Score">
          <Copy strong>{score.status === 'scored' ? `${score.percent}%` : 'New influencer'}</Copy>
          <Copy>{score.completed} completed as agreed · {score.missed} missed</Copy>
          <Copy>{score.sampleSize} scored collaborations across {score.sellerCount} sellers</Copy>
          {(collaborations.data ?? []).filter(row => row.outcome).map(row => (
            <Copy key={row.id}>{row.offer.productTitle} · {row.outcome === 'completed' ? 'Completed as agreed' : readableStatus(row.outcome!)}</Copy>
          ))}
        </Section>
      ) : null}
    </Page>
  );
}

function DashboardFilterPanel({ filters, promotions, names, products, onChange }: {
  filters: DashboardFilters;
  promotions: Dashboard['promotions'];
  names: Map<string, string>;
  products: Map<string, string>;
  onChange: (value: DashboardFilters) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [notice, setNotice] = useState<string>();

  function applyDates() {
    const start = from ? parseFilterDate(from, '00:00:00.000') : undefined;
    const end = to ? parseFilterDate(to, '23:59:59.999') : undefined;
    if ((from && !start) || (to && !end) || (start && end && start > end)) {
      setNotice('Enter valid dates as YYYY-MM-DD with the end date after the start date.');
      return;
    }
    setNotice(undefined);
    onChange({ ...filters, from: start, to: end });
  }

  return (
    <Section>
      <Button title={expanded ? 'Hide filters' : 'Filter dashboard'} variant="secondary" onPress={() => setExpanded(!expanded)} />
      {expanded ? (
        <>
          <Field label="From date" placeholder="YYYY-MM-DD" value={from} onChangeText={setFrom} maxLength={10} />
          <Field label="To date" placeholder="YYYY-MM-DD" value={to} onChangeText={setTo} maxLength={10} />
          {notice ? <Notice message={notice} /> : null}
          <Button title="Apply dates" variant="secondary" onPress={applyDates} />
          <Copy strong>Source</Copy>
          <View style={influencerStyles.row}>
            {(Object.entries(sources) as [ReferralSource, string][]).map(([source, label]) => (
              <Button key={source} title={label} variant={filters.source === source ? 'primary' : 'secondary'}
                onPress={() => onChange({ ...filters, source: filters.source === source ? undefined : source })} />
            ))}
          </View>
          {products.size ? <Copy strong>Product</Copy> : null}
          {[...products].map(([productId, label]) => (
            <Button key={productId} title={label} variant={filters.productId === productId ? 'primary' : 'secondary'}
              onPress={() => onChange({ ...filters, promotionId: undefined, productId: filters.productId === productId ? undefined : productId })} />
          ))}
          {promotions.length ? <Copy strong>Promotion</Copy> : null}
          {promotions.map(({ promotionId, productId }) => (
            <Button key={promotionId} title={names.get(promotionId) ?? products.get(productId) ?? 'Promotion'}
              variant={filters.promotionId === promotionId ? 'primary' : 'secondary'}
              onPress={() => onChange({ ...filters, productId: undefined, promotionId: filters.promotionId === promotionId ? undefined : promotionId })} />
          ))}
          <Button title="Clear filters" variant="ghost" onPress={() => {
            setFrom(''); setTo(''); setNotice(undefined); onChange({});
          }} />
        </>
      ) : null}
    </Section>
  );
}

function parseFilterDate(value: string, time: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
  const utc = new Date(`${value}T${time}Z`);
  if (!Number.isFinite(utc.getTime()) || utc.toISOString().slice(0, 10) !== value) return undefined;
  return new Date(`${value}T${time}`).toISOString();
}

export function InfluencerPromotionMetricsScreen({ route, navigation }: NativeStackScreenProps<RootStackParamList, 'InfluencerPromotionMetrics'>) {
  const { promotionId } = route.params;
  const query = useInfluencerDashboard({ promotionId });
  const data = query.data;
  return (
    <Page>
      <QueryState loading={query.isLoading} error={query.error} reload={() => query.refetch()} />
      {data ? (
        <>
          <Balances balances={data.balances} />
          <FunnelPanel funnel={data.funnel} />
          <CommissionHistory commissions={data.commissions} />
          <LeadHistory leads={data.leadCheckouts ?? []} />
          <Button title="View promotion video" variant="secondary"
            onPress={() => navigation.navigate('InfluencerPromotion', { promotionId, browseVideo: true })} />
        </>
      ) : null}
    </Page>
  );
}

const styles = StyleSheet.create({
  metric: { gap: 5 },
  metricLabel: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  track: { height: 5, borderRadius: 3 },
  balance: { flexGrow: 1, minWidth: 96, borderRadius: 12, padding: 10, gap: 4 },
});
