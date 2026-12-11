import React, { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useProfileSearch, type ProfileSearchItem } from '@/shared/api/profileSearch';
import { Button } from '@/shared/components/Button';
import { AppIcon } from '@/shared/components/AppIcon';
import { PressableScale } from '@/shared/components/PressableScale';
import { useAuth } from '@/shared/context/AuthProvider';
import { useStartPayment } from '@/features/payments/paymentApi';
import { useTheme } from '@/shared/hooks/useTheme';
import type { RootStackParamList } from '@/shared/navigation/types';
import { ProfileAvatar } from '@/shared/publishing/ProfileAvatar';
import {
  useBusinessEarnings, useBusinessInvitations, useBusinessReferralAction, useInfluencerBusinesses,
  type BusinessReferral,
} from './businessReferralApi';
import { Copy, Field, Notice, Page, QueryState, Section, dateLabel, errorMessage, money, readableStatus } from './ui';

const ownerStatus: Record<BusinessReferral['ownerStatus'], string> = {
  not_required: 'Choose an owner',
  selected: 'Owner selected · awaiting influencer payment',
  pending: 'Waiting for owner',
  accepted: 'Assigned to owner',
  declined: 'Owner declined',
  expired: 'Invitation expired',
  revoked: 'Invitation revoked',
};

const reviewStatus: Record<BusinessReferral['reviewStatus'], string> = {
  draft: 'Draft',
  pending_review: 'Pending admin review',
  approved: 'Admin Approved',
  changes_requested: 'Changes requested',
  rejected: 'Rejected',
  unpublished: 'Unpublished',
};

function BusinessDetails({ business }: { business: BusinessReferral }) {
  const { description, address, phone, email, website, categoryNames, hours, modes } = business.details;
  const workingDays = Array.isArray(hours?.days) ? hours.days.map(readableStatus) : [];
  const openingHours = hours?.opens && hours.closes ? `${hours.opens}–${hours.closes}` : '';
  const hoursText = [workingDays.join(', '), openingHours].filter(Boolean).join(' · ');
  const serviceModes = [
    modes?.atLocation && 'At business location',
    modes?.homeVisit && 'Home visit',
    modes?.online && 'Online',
  ].filter(Boolean);
  return (
    <>
      {description ? <Copy>{description}</Copy> : null}
      {categoryNames?.length ? <Copy>Categories · {categoryNames.join(', ')}</Copy> : null}
      {serviceModes.length ? <Copy>Services · {serviceModes.join(', ')}</Copy> : null}
      {address ? <Copy>Address · {address}</Copy> : null}
      {hoursText ? <Copy>Business hours · {hoursText}</Copy> : null}
      {phone ? <Copy>Business phone · {phone}</Copy> : null}
      {email ? <Copy>Business email · {email}</Copy> : null}
      {website ? <Copy>Website · {website}</Copy> : null}
    </>
  );
}

function BusinessReferralCard({ business }: { business: BusinessReferral }) {
  const theme = useTheme();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { user } = useAuth();
  const startPayment = useStartPayment(user?.id);
  const action = useBusinessReferralAction();
  const [notice, setNotice] = useState<string>();
  const [paying, setPaying] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const { id, canEdit, canConfirm, categoryIds } = business;
  const awaitingPayment = business.ownerStatus === 'selected' && business.paymentStatus === 'required';
  const statusLabel = awaitingPayment ? 'Payment needed' : canConfirm ? 'Confirm details' : reviewStatus[business.reviewStatus];
  const edit = () => categoryIds.length
    ? navigation.navigate('ProviderApplicationForm', { applicationId: id })
    : navigation.navigate('ProviderApplicationServices', { applicationId: id });
  const update = async () => {
    setNotice(undefined);
    try {
      await action.mutateAsync({ action: 'confirm', businessId: id, version: business.version });
    }
    catch (error) { setNotice(errorMessage(error)); }
  };
  return (
    <Section title={business.name}>
      <View style={[styles.statusLabel, { backgroundColor: theme.colors.surfaceMuted, borderRadius: theme.radius.md }]}>
        <Copy strong>{statusLabel}</Copy>
      </View>
      <Copy>{business.visibility === 'public' ? 'Public' : 'Private'} · Updated {dateLabel(business.updatedAt)}</Copy>
      {awaitingPayment ? <Copy>The draft stays here until your payment is verified.</Copy> : null}
      {business.reason ? <Copy>{business.reason}</Copy> : null}
      {canConfirm ? <BusinessDetails business={business} /> : null}
      {notice ? <Notice message={notice} /> : null}
      {awaitingPayment ? <Button title={`Pay ${money(business.paymentAmountPaise)} and assign owner`}
        loading={paying} onPress={() => { void (async () => {
          setPaying(true);
          setNotice(undefined);
          try {
            const checkout = await startPayment({ kind: 'business_publication', applicationId: id });
            navigation.navigate('PaymentCheckout', { checkoutId: checkout.checkoutId, reviewedPaise: checkout.amountPaise });
          } catch (error) { setNotice(errorMessage(error)); }
          finally { setPaying(false); }
        })(); }} /> : null}
      {canConfirm ? <Button title="Confirm updated details" variant={awaitingPayment ? 'secondary' : 'primary'}
        loading={action.isPending} onPress={() => void update()} /> : null}
      {canEdit ? <Button title="Resume draft" variant={awaitingPayment || canConfirm ? 'secondary' : 'primary'}
        disabled={paying} onPress={edit} /> : null}
      {business.visibility === 'public' && business.providerId ? (
        <Button title="View listing" variant={awaitingPayment || canConfirm || canEdit ? 'secondary' : 'primary'} onPress={() => {
          if (business.providerId) navigation.navigate('BusinessProfile', { providerId: business.providerId });
        }} />
      ) : null}
      <PressableScale
        accessibilityLabel={`Details and history for ${business.name}`}
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(value => !value)}
        style={[styles.detailsToggle, { borderTopColor: theme.colors.border }]}
      >
        <View style={styles.ownerName}><Copy strong>Details and history</Copy></View>
        <AppIcon name={expanded ? 'chevron-down' : 'chevron-right'} size={18} color={theme.colors.textSecondary} />
      </PressableScale>
      {expanded ? (
        <>
          <Copy>{ownerStatus[business.ownerStatus]}</Copy>
          {business.ownerName ? <Copy>Selected owner · {business.ownerName}</Copy> : null}
          <Copy>{business.influencerStatus === 'confirmed' ? 'Details confirmed' : 'Details need your confirmation'}</Copy>
          {business.paymentStatus === 'required' ? <Copy>Publication fee · {money(business.paymentAmountPaise)}</Copy> : null}
          {business.paymentStatus === 'verified' ? <Copy>Publication payment verified</Copy> : null}
          {awaitingPayment ? <Button title="Change selected owner" variant="secondary" disabled={paying}
            onPress={() => navigation.navigate('ProviderApplicationReview', { applicationId: id })} /> : null}
          {!canConfirm ? <BusinessDetails business={business} /> : null}
          <Copy strong>History</Copy>
          <Copy>{dateLabel(business.updatedAt)} · {reviewStatus[business.reviewStatus]}</Copy>
          {business.history.map((event, index) => <View key={`${event.createdAt}:${index}`} style={styles.earningEvent}>
            <Copy>{readableStatus(event.action.replace(/^[^.]+\./, ''))} · {dateLabel(event.createdAt)}</Copy>
            {event.reason ? <Copy>{event.reason}</Copy> : null}
          </View>)}
        </>
      ) : null}
    </Section>
  );
}

export function InfluencerBusinessesTab() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const query = useInfluencerBusinesses();
  const { refetch } = query;
  useFocusEffect(useCallback(() => { void refetch(); }, [refetch]));
  const businesses = query.data?.businesses ?? [];
  return (
    <Page>
      <Section title="Business referrals">
        {query.data && !businesses.length ? <Copy>Start a draft, choose a Knock owner, and pay the publication fee to assign it automatically.</Copy> : null}
        <Button title="New Business" icon="plus" onPress={() => navigation.navigate('ProviderApplicationStart', { source: 'influencer' })} />
      </Section>
      <QueryState loading={query.isLoading} error={query.error} reload={() => refetch()} />
      {businesses.map(business => <BusinessReferralCard key={business.id} business={business} />)}
      <Button title="Shop campaigns" variant="secondary" icon="clapperboard"
        onPress={() => navigation.navigate('InfluencerCommerce', { section: 'campaigns' })} />
    </Page>
  );
}

export function InfluencerEarningsTab() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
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
      <Button title="Shop commission and payouts" variant="secondary" icon="activity"
        onPress={() => navigation.navigate('InfluencerCommerce', { section: 'earnings' })} />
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
  const selection = useBusinessReferralAction();
  return <KnockBusinessOwnerPicker
    actionLabel="Select owner"
    instructions="The draft stays with you until your publication payment is verified. Then the selected Knock account gets it automatically."
    onConfirm={async owner => {
      await selection.mutateAsync({ action: 'select-owner', businessId, ownerId: owner.id });
      navigation.popTo('InfluencerWorkspace', { initialTab: 'Businesses' });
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
  statusLabel: { alignSelf: 'flex-start', maxWidth: '100%', paddingHorizontal: 12, paddingVertical: 6 },
  detailsToggle: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8, borderTopWidth: StyleSheet.hairlineWidth },
  totals: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  total: { minWidth: 88, gap: 4, flexGrow: 1 },
  earningEvent: { gap: 4, paddingTop: 4 },
  selectedOwner: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', borderRadius: 12, padding: 12, gap: 8 },
  ownerName: { flex: 1, minWidth: 96 },
});
