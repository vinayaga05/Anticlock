import { BUSINESS_PLANS } from '@anticlock/contracts';
import { ScrollView } from '@/shared/components/ScrollToTop';
import React, { useCallback } from 'react';
import { Alert, RefreshControl, StyleSheet, Text, View } from 'react-native';
import {
  RouteProp,
  useFocusEffect,
  useNavigation,
  useRoute,
} from '@react-navigation/native';
import { AppIcon } from '@/shared/components/AppIcon';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { Button } from '@/shared/components/Button';
import { useTheme } from '@/shared/hooks/useTheme';
import { RootStackParamList } from '@/shared/navigation/types';
import { statusLabel } from '@/features/provider-onboarding/utils/formValues';
import { money } from '@/features/influencers/ui';
import {
  useDeleteProviderApplicationMutation,
  useProviderApplicationQuery,
  useReopenProviderApplicationMutation,
} from '@/shared/api/providerHooks';

const STATUS_COPY: Record<string, string> = {
  draft: 'Finish your details and submit when you’re ready.',
  pending_review: 'Submitted. Our team is reviewing your details and documents.',
  changes_requested: 'The reviewer needs a few changes before approving.',
  approved: 'Approved! Your business is live in the marketplace.',
  rejected: 'This application was not approved. You can fix it and resubmit.',
  suspended: 'This business is currently suspended.',
  inactive: 'This business is currently inactive.',
};

const STEPS = ['draft', 'pending_review', 'approved'] as const;

export function ProviderApplicationStatusScreen() {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const route = useRoute<RouteProp<RootStackParamList, 'ProviderApplicationStatus'>>();
  const { data: app, refetch, isRefetching } = useProviderApplicationQuery(
    route.params.applicationId,
  );
  const deleteApplication = useDeleteProviderApplicationMutation();
  const reopen = useReopenProviderApplicationMutation(route.params.applicationId);

  // A reviewer decision may arrive while the app is open (push/in-app), so
  // re-read the status every time this screen gains focus.
  useFocusEffect(
    useCallback(() => {
      void refetch();
    }, [refetch]),
  );

  if (!app) {
    return (
      <ScreenContainer tabAware={false}>
        <Text style={{ padding: 20, color: theme.colors.textSecondary }}>Loading…</Text>
      </ScreenContainer>
    );
  }

  const canEdit = app.status === 'draft' || app.status === 'changes_requested';
  const canDelete = app.status !== 'approved' && !app.providerId && app.paymentStatus !== 'verified';
  const onReopen = () => {
    reopen.mutate(undefined, {
      onSuccess: () =>
        navigation.navigate(app.businessType === 'ECOMMERCE_SELLER' ? 'ShopApplicationDraft' : 'ProviderApplicationForm', { applicationId: app.id }),
      onError: error =>
        Alert.alert('Could not reopen', error instanceof Error ? error.message : 'Try again.'),
    });
  };
  const resumeEditing = () => {
    if (app.businessType === 'ECOMMERCE_SELLER') {
      navigation.navigate('ShopApplicationDraft', { applicationId: app.id });
      return;
    }
    if (app.categoryIds.length === 0) {
      navigation.navigate('ProviderApplicationServices', {
        applicationId: app.id,
      });
      return;
    }

    navigation.navigate('ProviderApplicationForm', {
      applicationId: app.id,
    });
  };

  const confirmDelete = () => {
    Alert.alert(
      `Delete ${app.businessName}?`,
      'This will permanently remove this business application and its uploaded documents.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete business',
          style: 'destructive',
          onPress: () => {
            deleteApplication.mutate(app.id, {
              onSuccess: () => navigation.replace('ProviderBusinesses'),
              onError: error => {
                Alert.alert(
                  'Could not delete business',
                  error instanceof Error ? error.message : 'Please try again.',
                );
              },
            });
          },
        },
      ],
    );
  };

  const reviewerMessage =
    app.status === 'changes_requested' ? app.infoRequestMessage : null;
  const reviewerNotes =
    app.status === 'rejected' || app.status === 'changes_requested' || app.status === 'inactive'
      ? app.reviewNotes && app.reviewNotes !== reviewerMessage
        ? app.reviewNotes
        : null
      : null;
  const reviewLabel = app.status === 'pending_review' ? 'Pending admin review'
    : app.status === 'approved' ? 'Admin Approved' : statusLabel(app.status);
  const publicationWaiting = app.paymentStatus === 'required';
  const publicListing = app.visibility === 'public' && (app.status === 'approved' || app.source === 'influencer')
    ? app.providerId : null;

  return (
    <ScreenContainer tabAware={false}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={isRefetching} onRefresh={() => void refetch()} />
        }>
        <Text style={[styles.title, { color: theme.colors.textPrimary }]}>
          {app.businessName}
        </Text>
        <Text
          style={[
            styles.status,
            {
              color:
                app.status === 'rejected'
                  ? theme.colors.error
                  : app.status === 'changes_requested'
                    ? theme.colors.warning
                    : theme.colors.primary,
            },
          ]}>
          {reviewLabel}
        </Text>
        <Text style={{ color: theme.colors.textSecondary }}>
          {publicationWaiting
            ? `Publication is waiting on payment${app.paymentAmountPaise ? ` of ${money(app.paymentAmountPaise)}` : ''}.`
            : publicListing && app.status === 'pending_review'
              ? 'Your listing is public and awaiting admin review.'
              : STATUS_COPY[app.status] ?? ''}
        </Text>
        {app.businessPlanId && app.paymentStatus === 'verified' ? (
          <Text style={{ color: theme.colors.success }}>{BUSINESS_PLANS[app.businessPlanId].name} plan · Paid {money(app.paymentAmountPaise ?? 0)}</Text>
        ) : null}
        {publicationWaiting && app.source === 'direct' && (app.status === 'pending_review' || (canEdit && app.readiness?.complete)) ? (
          <Button title="Choose a business plan" onPress={() =>
            navigation.navigate('BusinessPlans', { applicationId: app.id, businessName: app.businessName })} />
        ) : null}
        {publicListing ? (
          <Button title="View public listing" variant="secondary" onPress={() =>
            navigation.navigate('BusinessProfile', { providerId: publicListing })} />
        ) : null}
        {reviewerMessage || reviewerNotes ? (
          <View
            style={[
              styles.noteCard,
              {
                backgroundColor:
                  app.status === 'rejected'
                    ? `${theme.colors.error}14`
                    : `${theme.colors.warning}1A`,
              },
            ]}>
            <View style={styles.noteHeader}>
              <AppIcon name="message-circle" size={16} color={theme.colors.textPrimary} />
              <Text style={[styles.noteTitle, { color: theme.colors.textPrimary }]}>
                Reviewer notes
              </Text>
            </View>
            {reviewerMessage ? (
              <Text style={{ color: theme.colors.textPrimary }}>{reviewerMessage}</Text>
            ) : null}
            {reviewerNotes ? (
              <Text style={{ color: theme.colors.textPrimary }}>{reviewerNotes}</Text>
            ) : null}
          </View>
        ) : null}
        <View style={styles.timeline}>
          {STEPS.map(step => {
            const active =
              app.status === step ||
              (step === 'pending_review' && app.status === 'changes_requested');
            return (
              <Text
                key={step}
                style={{
                  color: active ? theme.colors.textPrimary : theme.colors.textTertiary,
                  fontWeight: active ? '700' : '400',
                }}>
                • {statusLabel(step)}
              </Text>
            );
          })}
        </View>
        {app.status === 'changes_requested' ? (
          <Button title="Edit & resubmit" onPress={resumeEditing} />
        ) : canEdit ? (
          <Button
            title={app.businessType === 'ECOMMERCE_SELLER' ? 'Continue shop application' : app.categoryIds.length === 0 ? 'Choose services' : 'Continue editing'}
            onPress={resumeEditing}
          />
        ) : null}
        {app.status === 'rejected' ? (
          <Button
            title="Fix & resubmit"
            onPress={onReopen}
            loading={reopen.isPending}
          />
        ) : null}
        {(app.status === 'approved' || (app.source === 'influencer' && app.status === 'pending_review' && publicListing)) && app.providerId ? (
          <Button
            title="Open business dashboard"
            onPress={() =>
              navigation.navigate('ProviderDashboard', { providerId: app.providerId })
            }
          />
        ) : null}
        <Button
          title="All businesses"
          variant="secondary"
          onPress={() => navigation.navigate('ProviderBusinesses')}
        />
        {canDelete ? (
          <Button
            icon="trash"
            variant="destructive"
            onPress={confirmDelete}
            disabled={deleteApplication.isPending}
            loading={deleteApplication.isPending}
            accessibilityLabel="Delete business"
            style={styles.deleteButton}
          />
        ) : null}
      </ScrollView>
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: 20,
    gap: 12,
  },
  title: {
    fontSize: 24,
    fontWeight: '700',
  },
  status: {
    fontSize: 20,
    fontWeight: '600',
  },
  timeline: {
    gap: 8,
    marginVertical: 8,
  },
  deleteButton: {
    alignSelf: 'flex-start',
  },
  noteCard: {
    borderRadius: 14,
    gap: 6,
    padding: 14,
  },
  noteHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
  },
  noteTitle: {
    fontSize: 14,
    fontWeight: '800',
  },
});
