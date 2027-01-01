import React, { useCallback, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useProfileSearch, type ProfileSearchItem } from '@/shared/api/profileSearch';
import { Button } from '@/shared/components/Button';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useAuth } from '@/shared/context/AuthProvider';
import { useDeleteProviderApplicationMutation } from '@/shared/api/providerHooks';
import { useStartPayment } from '@/features/payments/paymentApi';
import { useTheme } from '@/shared/hooks/useTheme';
import type { RootStackParamList } from '@/shared/navigation/types';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import {
  useBusinessEarnings, useBusinessInvitations, useBusinessReferralAction, useInfluencerBusinesses,
  type BusinessReferral,
} from './businessReferralApi';
import { Copy, Field, Notice, Page, QueryState, Section, dateLabel, errorMessage, money, readableStatus } from './ui';

const reviewStatus: Record<BusinessReferral['reviewStatus'], string> = {
  draft: 'Draft',
  pending_review: 'In review',
  approved: 'Live',
  changes_requested: 'Changes requested',
  rejected: 'Rejected',
  unpublished: 'Unavailable',
};

function BusinessReferralCard({ business, refresh }: { business: BusinessReferral; refresh: () => void }) {
  const theme = useTheme();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { user } = useAuth();
  const startPayment = useStartPayment(user?.id);
  const action = useBusinessReferralAction();
  const remove = useDeleteProviderApplicationMutation();
  const [notice, setNotice] = useState<string>();
  const [paying, setPaying] = useState(false);
  const needsPlan = !!business.businessPlanId || !business.paymentAmountPaise;
  const awaitingPayment = business.ownerStatus === 'selected' && business.paymentStatus === 'required';
  const status = business.visibility === 'public' ? 'Live' :
    awaitingPayment ? 'Payment needed' : business.canConfirm ? 'Confirmation needed' : reviewStatus[business.reviewStatus];
  const edit = () => business.categoryIds.length
    ? navigation.navigate('ProviderApplicationForm', { applicationId: business.id })
    : navigation.navigate('ProviderApplicationServices', { applicationId: business.id });
  const deleteDraft = () => Alert.alert('Delete draft?', `Delete ${business.name}?`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => {
      void remove.mutateAsync(business.id).then(refresh).catch(error => setNotice(errorMessage(error)));
    } },
  ]);
  return (
    <View style={[styles.businessCard, { backgroundColor: theme.colors.surface, borderColor: theme.colors.border }]}>
      <View style={[styles.businessIcon, { backgroundColor: theme.colors.primarySoft }]}>
        <AppIcon name="store" size={22} color={theme.colors.primary} />
      </View>
      <View style={styles.ownerName}>
        <Text numberOfLines={1} style={[theme.typography.body, styles.businessName, { color: theme.colors.textPrimary }]}>{business.name}</Text>
        <Text style={[theme.typography.bodySmall, { color: theme.colors.textSecondary }]}>{status}{business.ownerName ? ` · ${business.ownerName}` : ''}</Text>
        {notice ? <Notice message={notice} /> : null}
      </View>
      {business.canEdit ? <>
        <PressableScale accessibilityLabel={`Edit ${business.name}`} onPress={edit} style={styles.iconAction}>
          <AppIcon name="edit" size={20} color={theme.colors.primary} />
        </PressableScale>
        <PressableScale accessibilityLabel={`Delete ${business.name}`} disabled={remove.isPending || paying} onPress={deleteDraft} style={styles.iconAction}>
          <AppIcon name="trash" size={20} color={theme.colors.error} />
        </PressableScale>
      </> : null}
      {business.visibility === 'public' && business.providerId ? <PressableScale accessibilityLabel={`View ${business.name}`}
        style={styles.iconAction} onPress={() => navigation.navigate('BusinessProfile', { providerId: business.providerId! })}>
        <AppIcon name="chevron-right" size={22} color={theme.colors.textSecondary} />
      </PressableScale> : null}
      {awaitingPayment ? <Button title={needsPlan ? 'Business plans' : `Pay ${money(business.paymentAmountPaise)}`} loading={paying} onPress={() => {
        if (needsPlan) {
          navigation.navigate('BusinessPlans', { applicationId: business.id, businessName: business.name });
          return;
        }
        void (async () => {
          setPaying(true);
          setNotice(undefined);
          try {
            const checkout = await startPayment({ kind: 'business_publication', applicationId: business.id });
            navigation.navigate('PaymentCheckout', { checkoutId: checkout.checkoutId, reviewedPaise: checkout.amountPaise });
          } catch (error) { setNotice(errorMessage(error)); }
          finally { setPaying(false); }
        })();
      }} /> : null}
      {business.canConfirm ? <View style={styles.confirmDetails}>
        {business.details.description ? <Copy>{business.details.description}</Copy> : null}
        {business.details.categoryNames?.length ? <Copy>{business.details.categoryNames.join(', ')}</Copy> : null}
        {business.details.address ? <Copy>{business.details.address}</Copy> : null}
        {business.details.phone ? <Copy>{business.details.phone}</Copy> : null}
        {business.details.email ? <Copy>{business.details.email}</Copy> : null}
        {business.details.website ? <Copy>{business.details.website}</Copy> : null}
      </View> : null}
      {business.canConfirm ? <Button title="Confirm details" loading={action.isPending} onPress={() => {
        void action.mutateAsync({ action: 'confirm', businessId: business.id, version: business.version })
          .catch(error => setNotice(errorMessage(error)));
      }} /> : null}
    </View>
  );
}

export function InfluencerBusinessesTab() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  return (
    <Page>
      <Section title="Businesses">
        <Button title="New business" icon="plus" onPress={() => navigation.navigate('ProviderApplicationStart', { source: 'influencer' })} />
        <Button title="My businesses" variant="secondary" icon="store" onPress={() => navigation.navigate('InfluencerBusinessList')} />
      </Section>
    </Page>
  );
}

export function InfluencerBusinessList() {
  const query = useInfluencerBusinesses();
  const { refetch } = query;
  useFocusEffect(useCallback(() => { void refetch(); }, [refetch]));
  const businesses = query.data?.businesses ?? [];
  return (
    <Page>
      <QueryState loading={query.isLoading} error={query.error} reload={() => refetch()} />
      {query.data && !businesses.length ? <Copy>No businesses yet.</Copy> : null}
      {businesses.map(business => <BusinessReferralCard key={business.id} business={business} refresh={() => { void refetch(); }} />)}
    </Page>
  );
}

export function InfluencerEarningsTab() {
  const query = useBusinessEarnings();
  const { refetch } = query;
  useFocusEffect(useCallback(() => { void refetch(); }, [refetch]));
  const data = query.data;
  return (
    <Page>
      <QueryState loading={query.isLoading} error={query.error} reload={() => refetch()} />
      {data ? (
        <>
          <Section title="Business referral earnings">
            <View style={styles.totals}>
              <View style={styles.total}><Copy>Earned</Copy><Copy strong>{money(data.earnedPaise)}</Copy></View>
              <View style={styles.total}><Copy>Outstanding</Copy><Copy strong>{money(data.outstandingPaise)}</Copy></View>
              <View style={styles.total}><Copy>Paid out</Copy><Copy strong>{money(data.paidOutPaise)}</Copy></View>
            </View>
            {!data.earnings.length ? <Copy>Earn ₹250 when an eligible new business goes live and receives admin approval.</Copy> : null}
          </Section>
          {data.earnings.map(entry => (
            <Section key={entry.id} title={entry.businessName}>
              <Copy strong>{money(entry.amountPaise)} earned · {dateLabel(entry.createdAt)}</Copy>
              {entry.paidOutPaise ? <Copy>{money(entry.paidOutPaise)} paid out</Copy> : null}
              {entry.adjustedPaise ? <Copy>{money(entry.adjustedPaise)} in adjustments</Copy> : null}
              {entry.history.map(event => (
                <View key={event.id} style={styles.earningEvent}>
                  <Copy strong>{readableStatus(event.kind)} · {money(event.amountPaise)}</Copy>
                  <Copy>{dateLabel(event.createdAt)}{event.reference ? ` · ${event.reference}` : ''}</Copy>
                  {event.reason ? <Copy>{event.reason}</Copy> : null}
                </View>
              ))}
            </Section>
          ))}
        </>
      ) : null}
    </Page>
  );
}

export function BusinessInvitationsScreen() {
  const query = useBusinessInvitations();
  const { refetch } = query;
  useFocusEffect(useCallback(() => { void refetch(); }, [refetch]));
  return (
    <Page>
      <QueryState loading={query.isLoading} error={query.error} reload={() => refetch()} />
      {query.data && !query.data.invitations.length ? (
        <Section title="No business invitations"><Copy>New influencer businesses are assigned automatically after the influencer payment is verified.</Copy></Section>
      ) : null}
      {query.data?.invitations.map(business => <Section key={business.id} title={business.name}><Copy>Ask the influencer to select your account again.</Copy></Section>)}
    </Page>
  );
}

export function BusinessOwnerPicker({ businessId }: { businessId: string }) {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { user } = useAuth();
  const startPayment = useStartPayment(user?.id);
  const selected = useRef<{ ownerId: string; business: BusinessReferral } | null>(null);
  const selection = useBusinessReferralAction();
  return <KnockBusinessOwnerPicker
    actionLabel="Continue to business plans"
    instructions="Choose the account that will own and manage this business. You choose and pay for the business plan."
    onConfirm={async owner => {
      if (selected.current?.ownerId !== owner.id) {
        const result = await selection.mutateAsync({ action: 'select-owner', businessId, ownerId: owner.id });
        selected.current = { ownerId: owner.id, business: result.business };
      }
      if (selected.current.business.paymentStatus !== 'required') {
        navigation.popTo('InfluencerWorkspace', { initialTab: 'Businesses' });
        return;
      }
      const { business } = selected.current;
      if (business.businessPlanId || !business.paymentAmountPaise) {
        navigation.navigate('BusinessPlans', { applicationId: businessId, businessName: business.name });
        return;
      }
      const checkout = await startPayment({ kind: 'business_publication', applicationId: businessId });
      navigation.navigate('PaymentCheckout', {
        checkoutId: checkout.checkoutId, reviewedPaise: checkout.amountPaise, autoOpen: true,
      });
    }}
  />;
}

export function KnockBusinessOwnerPicker({ actionLabel, instructions, onConfirm }: {
  actionLabel: string; instructions: string; onConfirm: (owner: ProfileSearchItem) => Promise<void>;
}) {
  const { user } = useAuth();
  const theme = useTheme();
  const [submitting, setSubmitting] = useState(false);
  const [search, setSearch] = useState('');
  const [owner, setOwner] = useState<ProfileSearchItem>();
  const [notice, setNotice] = useState<string>();
  const term = search.trim().replace(/^@+/, '');
  const directory = useProfileSearch(term, user ? { id: user.id, type: 'personal' } : null, {
    enabled: !owner && term.length >= 2 && Boolean(user), profileType: 'personal',
  });
  const profiles = directory.data?.items.filter(profile => profile.type === 'personal' && profile.id !== user?.id);
  const send = async () => {
    if (!owner || submitting) return;
    setSubmitting(true);
    setNotice(undefined);
    try { await onConfirm(owner); }
    catch (error) { setNotice(errorMessage(error)); }
    finally { setSubmitting(false); }
  };
  return (
    <Section title="Business owner">
      {owner ? (
        <View style={[styles.selectedOwner, { backgroundColor: theme.colors.primarySoft }]}>
          <ProfileAvatar name={owner.displayName} uri={owner.avatarUrl} size={44} />
          <View style={styles.ownerName}>
            <Copy strong>{owner.displayName}</Copy>
            {owner.handle ? <Copy>@{owner.handle}</Copy> : null}
          </View>
          <Button title="Change" variant="ghost" disabled={submitting} onPress={() => setOwner(undefined)} />
        </View>
      ) : (
        <>
          <Field label="Find a Knock account" value={search} onChangeText={setSearch} placeholder="Name or @username"
            autoCorrect={false} autoCapitalize="none" maxLength={80} />
          <QueryState loading={directory.isLoading} error={directory.error} reload={() => directory.refetch()} />
          {profiles?.length === 0 ? <Copy>No matching accounts. Ask the owner to sign in to Knock, then search for their username.</Copy> : null}
          {profiles?.slice(0, 8).map(profile => (
            <Button key={profile.id} title={`${profile.displayName}${profile.handle ? ` · @${profile.handle}` : ''}`} variant="secondary"
              onPress={() => { setOwner(profile); setNotice(undefined); }} />
          ))}
        </>
      )}
      <Copy>{instructions}</Copy>
      {notice ? <Notice message={notice} /> : null}
      <Button title={actionLabel} disabled={!owner} loading={submitting} onPress={() => void send()} />
    </Section>
  );
}

const styles = StyleSheet.create({
  businessCard: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10, padding: 14, borderWidth: StyleSheet.hairlineWidth, borderRadius: 18 },
  confirmDetails: { width: '100%', gap: 5 },
  businessIcon: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  businessName: { fontWeight: '700' },
  iconAction: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  totals: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  total: { minWidth: 88, gap: 4, flexGrow: 1 },
  earningEvent: { gap: 4, paddingTop: 4 },
  selectedOwner: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', borderRadius: 12, padding: 12, gap: 8 },
  ownerName: { flex: 1, minWidth: 96 },
});
