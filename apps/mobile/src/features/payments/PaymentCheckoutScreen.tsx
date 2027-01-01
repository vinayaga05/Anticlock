import React, { useCallback, useEffect, useRef, useState } from 'react';
import Clipboard from '@react-native-clipboard/clipboard';
import NetInfo from '@react-native-community/netinfo';
import { useIsFocused, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ActivityIndicator, AppState, Text, View } from 'react-native';
import { BUSINESS_PLANS, PaymentVerifySchema, type PaymentPurchase } from '@anticlock/contracts';
import { apiClient, apiRequest, getApiToken } from '@/shared/api/client';
import { useProviderApplicationQuery, useSubmitProviderApplicationMutation } from '@/shared/api/providerHooks';
import { Button } from '@/shared/components/Button';
import { Card } from '@/shared/components/Card';
import { ScreenContainer } from '@/shared/components/ScreenContainer';
import { useAuth } from '@/shared/context/AuthProvider';
import { useTheme } from '@/shared/hooks/useTheme';
import type { RootStackParamList } from '@/shared/navigation/types';
import { useCartStore } from '@/shared/store/cartStore';
import { acknowledgeCheckout, cartPaymentSignature, formatPaise, paymentSummary, savedCartForCheckout } from './paymentApi';
import { reportDiagnostic } from '@/shared/analytics';
import { reportCheckoutError } from './paymentTelemetry';

let nativeCheckoutOpen = false;

function PaidApplication({ applicationId }: { applicationId: string }) {
  const navigation = useNavigation<any>();
  const { colors } = useTheme();
  const { data: application, isFetching, refetch } = useProviderApplicationQuery(applicationId);
  const submit = useSubmitProviderApplicationMutation(applicationId);
  if (!application || !['draft', 'changes_requested'].includes(application.status)) return null;
  const ready = application.paymentStatus === 'verified' && application.readiness?.complete;
  return (
    <>
      {submit.error ? <Text accessibilityRole="alert" style={{ color: colors.error }}>{submit.error.message}</Text> : null}
      {ready ? (
        <Button title="Submit for review" loading={submit.isPending} disabled={isFetching || submit.isPending}
          onPress={() => submit.mutate(application.workflow?.revision, {
            onSuccess: () => navigation.replace('ProviderApplicationStatus', { applicationId }),
            onError: () => void refetch(),
          })} />
      ) : (
        <Button title="Continue application" disabled={isFetching}
          onPress={() => navigation.replace('ProviderApplicationStart', { applicationId })} />
      )}
    </>
  );
}

export function PaymentCheckoutScreen() {
  const { params } = useRoute<RouteProp<RootStackParamList, 'PaymentCheckout'>>();
  const { checkoutId, reviewedPaise, cartSnapshot } = params;
  const navigation = useNavigation<any>();
  const focused = useIsFocused();
  const { user } = useAuth();
  const theme = useTheme();
  const queryClient = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [checked, setChecked] = useState(false);
  const [copied, setCopied] = useState(false);
  const verifying = useRef(false);
  const handledCart = useRef(false);
  const autoOpened = useRef<string | null>(null);
  const ownerId = user?.id;
  const path = `/v1/payments/checkouts/${checkoutId}`;
  const { data: payment, isLoading, isError } = useQuery({
    queryKey: ['payments', ownerId, checkoutId],
    queryFn: ({ signal }) => apiRequest<PaymentPurchase>(path, { signal }),
    enabled: Boolean(ownerId),
    refetchInterval: query => focused && ['creating', 'pending'].includes(query.state.data?.status ?? '') ? 8_000 : false,
  });
  const store = useCallback((result: PaymentPurchase) => {
    const queryKey = ['payments', ownerId, checkoutId];
    void queryClient.cancelQueries({ queryKey, exact: true });
    queryClient.setQueryData(queryKey, result);
    void queryClient.invalidateQueries({ queryKey: ['payments', ownerId, 'history'] });
    if (result.fulfillment === 'fulfilled') {
      void queryClient.invalidateQueries({ queryKey: ['bookings'] });
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      void queryClient.invalidateQueries({ queryKey: ['referrals', 'rewards'] });
      if (result.kind === 'business_publication') {
        void queryClient.invalidateQueries({ queryKey: ['influencers'] });
        void queryClient.invalidateQueries({ queryKey: ['provider'] });
      }
    }
  }, [checkoutId, ownerId, queryClient]);

  const check = useCallback(async (interactive = true) => {
    if (!ownerId || verifying.current) return;
    const token = getApiToken();
    if (!token) return;
    verifying.current = true;
    if (interactive) setBusy(true);
    setError('');
    try {
      const result = await apiClient.post<PaymentPurchase>(`${path}/recheck`);
      if (getApiToken() === token) store(result);
    } catch {
      if (getApiToken() === token) {
        if (interactive) reportDiagnostic('payment_status_unavailable');
        setError('Could not check your payment. Try again when your connection returns.');
      }
    } finally {
      verifying.current = false;
      setChecked(true);
      if (interactive) setBusy(false);
    }
  }, [ownerId, path, store]);

  const unresolved = payment?.status !== 'captured' && payment?.status !== 'free';
  useEffect(() => {
    if (!focused || !unresolved) return;
    void check(false);
    const appState = AppState.addEventListener('change', state => { if (state === 'active') void check(false); });
    let wasOffline = false;
    const network = NetInfo.addEventListener(state => {
      if (state.isConnected && wasOffline) void check(false);
      wasOffline = state.isConnected === false;
    });
    return () => { appState.remove(); network(); };
  }, [check, focused, unresolved]);

  useEffect(() => {
    if (handledCart.current || !payment || !ownerId || payment.kind !== 'shop' || payment.fulfillment !== 'fulfilled') return;
    handledCart.current = true;
    const cart = useCartStore.getState();
    const purchasedCart = cartSnapshot ?? savedCartForCheckout(ownerId, checkoutId);
    if (purchasedCart === cartPaymentSignature(cart.items)) cart.clear();
    acknowledgeCheckout(ownerId, checkoutId, 'shop');
  }, [cartSnapshot, checkoutId, ownerId, payment]);

  const pay = useCallback(async () => {
    if (nativeCheckoutOpen || verifying.current || busy || !payment?.orderId || !payment.publicKeyId) return;
    const token = getApiToken();
    if (!token) return;
    nativeCheckoutOpen = true;
    setBusy(true);
    setError('');
    try {
      // Check authoritative state before opening again after any previous attempt.
      const latest = await apiClient.post<PaymentPurchase>(`${path}/recheck`);
      if (getApiToken() !== token) return;
      store(latest);
      const { orderId, publicKeyId } = latest;
      if (latest.status !== 'pending' || !orderId || !publicKeyId || latest.amountPaise !== payment.amountPaise) return;
      try {
        // Returning from UPI can foreground Knock without settling the SDK
        // promise. Keep authoritative status checks available during checkout.
        let awaitingCallback = true;
        const opening = import('react-native-razorpay').then(({ default: checkout }) =>
          checkout.open({
            key: publicKeyId, order_id: orderId, currency: latest.currency,
            amount: latest.amountPaise, name: 'Knock', description: latest.kind === 'booking' ? 'Service booking'
              : latest.businessPlanId ? `${BUSINESS_PLANS[latest.businessPlanId].name} business plan`
              : latest.kind === 'business_publication' ? 'Business publication' : 'Shop order',
            theme: { color: theme.colors.primary },
          }),
        ).catch(checkoutError => {
          if (awaitingCallback && getApiToken() === token) reportCheckoutError(latest.kind, checkoutError);
          return undefined;
        });
        let timer: ReturnType<typeof setTimeout> | undefined;
        const response = await Promise.race([
          opening,
          new Promise<undefined>(resolve => { timer = setTimeout(() => resolve(undefined), 120_000); }),
        ]).finally(() => {
          awaitingCallback = false;
          clearTimeout(timer);
        });
        const callback = PaymentVerifySchema.safeParse(response);
        if (callback.success && getApiToken() === token) {
          const verified = await apiClient.post<PaymentPurchase>(`${path}/verify`, callback.data);
          if (getApiToken() === token) store(verified);
        }
      } catch {
        // SDK errors and missing callbacks are not authoritative payment outcomes.
        if (getApiToken() === token) reportDiagnostic('payment_status_unavailable');
      }
      if (getApiToken() === token) {
        const verified = await apiClient.post<PaymentPurchase>(`${path}/recheck`);
        if (getApiToken() === token) store(verified);
      }
    } catch {
      if (getApiToken() === token) setError('Payment is still being verified. Check status before trying again.');
    } finally {
      nativeCheckoutOpen = false;
      setChecked(true);
      setBusy(false);
    }
  }, [busy, payment, path, store, theme.colors.primary]);

  const direct = payment?.kind === 'business_publication' && payment.publicationSource === 'direct';
  const history = direct ? 'ProviderApplicationStatus' : payment?.kind === 'business_publication' ? 'InfluencerWorkspace'
    : payment?.kind === 'shop' ? 'MyOrders' : 'MyBookings';
  const canPay = !error && checked && payment?.orderId && payment.publicKeyId && payment.status === 'pending';
  const finished = payment?.fulfillment === 'fulfilled';
  useEffect(() => {
    if (!params.autoOpen || payment?.kind !== 'business_publication' || !focused || !canPay || busy || nativeCheckoutOpen || verifying.current
      || reviewedPaise === undefined || reviewedPaise !== payment?.amountPaise
      || autoOpened.current === checkoutId) return;
    autoOpened.current = checkoutId;
    void pay();
  }, [params.autoOpen, focused, canPay, busy, reviewedPaise, payment?.kind, payment?.amountPaise, checkoutId, pay]);
  const line = (label: string, amount: number) => (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}>
      <Text style={{ color: theme.colors.textSecondary }}>{label}</Text>
      <Text style={{ color: theme.colors.textPrimary }}>{formatPaise(amount)}</Text>
    </View>
  );

  return (
    <ScreenContainer scrollable tabAware={false} contentStyle={{ gap: 16 }}>
      {payment && (
        <Card style={{ gap: 10 }}>
          <Text accessibilityRole="header" style={[theme.typography.section, { color: theme.colors.textPrimary }]}>{payment.title}</Text>
          {payment.merchant ? <Text style={{ color: theme.colors.textSecondary }}>{payment.merchant}</Text> : null}
          {payment.startsAt ? <Text style={{ color: theme.colors.textSecondary }}>
            {new Date(payment.startsAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' })}
          </Text> : null}
          {line('Subtotal', payment.subtotalPaise)}
          {payment.discountPaise > 0 ? line('Discount', -payment.discountPaise) : null}
          {payment.feesPaise > 0 ? line('Fees', payment.feesPaise) : null}
          {payment.taxPaise > 0 ? line('Tax', payment.taxPaise) : null}
          {line('Total', payment.amountPaise)}
          {canPay && reviewedPaise !== undefined && reviewedPaise !== payment.amountPaise ? (
            <Text style={{ color: theme.colors.warning }}>The total changed. Review the new price before you pay.</Text>
          ) : null}
          {payment.paymentReference ? (
            <Button title={copied ? 'Reference copied' : `Copy ${payment.paymentReference}`} variant="secondary" onPress={() => {
              Clipboard.setString(payment.paymentReference!);
              setCopied(true);
            }} />
          ) : null}
          {finished && payment.kind === 'shop' ? <Text selectable style={{ color: theme.colors.textSecondary }}>{payment.reference}</Text> : null}
        </Card>
      )}
      {busy || isLoading ? <ActivityIndicator color={theme.colors.primary} /> : null}
      <Text accessibilityLiveRegion="polite" style={[theme.typography.body, { color: theme.colors.textPrimary }]}>
        {(busy && unresolved) || isLoading || (!checked && !payment) ? 'Checking your payment…'
          : error || (payment ? (canPay ? 'Review and pay' : paymentSummary(payment)) : 'Could not load your payment.')}
      </Text>
      {canPay ? <Button title={`Pay ${formatPaise(payment.amountPaise)}`} onPress={() => void pay()} disabled={busy} /> : null}
      {(!finished || isError) && !busy ? <Button title="Check status" onPress={() => void check()} variant="secondary" /> : null}
      {finished && payment.kind === 'booking' ? <Button title="View booking" onPress={() => navigation.replace('BookingDetail', { bookingId: payment.purchaseId })} /> : null}
      {direct && finished ? <PaidApplication applicationId={payment.purchaseId} /> : null}
      <Button title={direct ? 'View application' : history === 'InfluencerWorkspace' ? 'View business history'
        : finished && payment.kind === 'shop' ? 'View order' : history === 'MyOrders' ? 'My Orders' : 'My Bookings'}
        variant="secondary" onPress={() => navigation.navigate(history,
          direct ? { applicationId: payment.purchaseId } : history === 'InfluencerWorkspace' ? { initialTab: 'Businesses' }
            : finished && payment?.kind === 'shop' ? { focusOrderId: payment.purchaseId } : undefined)} />
    </ScreenContainer>
  );
}
