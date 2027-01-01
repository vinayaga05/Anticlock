import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { PaymentCheckoutRequest, PaymentPurchase } from '@anticlock/contracts';
import { apiClient, apiRequest, getApiToken } from '@/shared/api/client';
import { isApiEnabled } from '@/shared/api/config';
import { createAnalyticsEventId } from '@/shared/api/reelAnalytics';
import { storage } from '@/shared/services/storage';
import { checkoutAnalyticsAttribution } from '@/shared/analytics';

export function usePaymentAvailability(userId?: string) {
  return useQuery({
    queryKey: ['payments', userId, 'availability'],
    enabled: isApiEnabled && Boolean(userId && userId !== 'temporary-guest'),
    staleTime: 15_000,
    queryFn: () => apiRequest<{
      booking: boolean; shop: boolean; shopEnabled?: boolean; businessPublicationEnabled: boolean;
    }>('/v1/payments/availability'),
  });
}

export function useStartPayment(userId?: string) {
  const client = useQueryClient();
  return async (request: PaymentCheckoutRequest, key?: string) => {
    const token = getApiToken();
    if (!token || !userId) throw new Error('Sign in to continue to payment.');
    const quoteId = request.kind === 'shop' ? request.cart.quoteRecipientId : undefined;
    const storageKey = paymentDraftKey(userId, quoteId ? 'shop_quote' : request.kind);
    const intent = request.kind === 'business_publication'
      ? request.planId ? JSON.stringify([request.applicationId, request.planId]) : request.applicationId
      : request.kind === 'booking'
      ? JSON.stringify([request.booking.providerId, request.booking.startsAt])
      : quoteId ? JSON.stringify([quoteId, request.cart.quotePricePaise])
      : cartPaymentSignature(request.cart.items);
    let previous: { intent: string; key: string; checkoutId?: string } | undefined;
    try { previous = JSON.parse(storage.getString(storageKey) ?? 'null') ?? undefined; } catch { /* a new intent can replace damaged data */ }
    const current = previous?.intent === intent ? previous : { intent, key: key ?? createAnalyticsEventId() };
    storage.set(storageKey, JSON.stringify(current));
    const analyticsAttribution = request.kind === 'business_publication' ? undefined : checkoutAnalyticsAttribution();
    const result = await apiClient.post<PaymentPurchase>('/v1/payments/checkouts', {
      ...request, ...(analyticsAttribution ? { analyticsAttribution } : {}),
    }, {
      headers: { 'Idempotency-Key': current.key },
    });
    if (token !== getApiToken()) throw new Error('The signed-in account changed.');
    if (storage.getString(storageKey) === JSON.stringify(current)) {
      if (result.status === 'expired') storage.remove(storageKey);
      else storage.set(storageKey, JSON.stringify({ ...current, checkoutId: result.checkoutId }));
    }
    client.setQueryData(['payments', userId, result.checkoutId], result);
    void client.invalidateQueries({ queryKey: ['payments', userId, 'history'] });
    return result;
  };
}

function paymentDraftKey(userId: string, kind: PaymentPurchase['kind'] | 'shop_quote') {
  return `razorpay-checkout:${userId}:${kind}`;
}

export function cartPaymentSignature(items: { productId: string; quantity: number }[]) {
  return JSON.stringify(items.map(item => [item.productId, item.quantity] as const).sort(([a], [b]) => a.localeCompare(b)));
}

export function acknowledgeCheckout(userId: string, checkoutId: string, kind: PaymentPurchase['kind']) {
  const kinds = kind === 'shop' ? [kind, 'shop_quote'] as const : [kind];
  for (const draftKind of kinds) {
    const key = paymentDraftKey(userId, draftKind);
    try {
      if (JSON.parse(storage.getString(key) ?? 'null')?.checkoutId === checkoutId) storage.remove(key);
    } catch { /* ignore unrecognized legacy values */ }
  }
}

export function savedCartForCheckout(userId: string, checkoutId: string): string | undefined {
  try {
    const draft = JSON.parse(storage.getString(paymentDraftKey(userId, 'shop')) ?? 'null');
    return draft?.checkoutId === checkoutId && typeof draft.intent === 'string' ? draft.intent : undefined;
  } catch {
    return undefined;
  }
}

export function usePaymentHistory(userId: string | undefined, kind: PaymentPurchase['kind'], purchaseId?: string) {
  return useQuery({
    queryKey: ['payments', userId, 'history', kind, purchaseId],
    enabled: isApiEnabled && Boolean(userId && userId !== 'temporary-guest'),
    queryFn: async () => (await apiRequest<{ payments: PaymentPurchase[] }>(
      `/v1/payments/checkouts?kind=${kind}${purchaseId ? `&purchaseId=${encodeURIComponent(purchaseId)}` : ''}`,
    )).payments,
    refetchInterval: query => query.state.data?.some(payment => payment.status === 'creating' || payment.status === 'pending') ? 15_000 : false,
  });
}

export function formatPaise(amount: number) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: amount % 100 ? 2 : 0 }).format(amount / 100);
}

export function paymentSummary(payment: PaymentPurchase) {
  if (payment.refundStatus === 'refunded') return 'Refunded';
  if (payment.refundStatus === 'partial') return 'Partially refunded';
  if (payment.refundStatus === 'pending') return 'Refund pending';
  if (payment.refundStatus === 'failed') return 'Refund failed · Contact Knock support';
  if (payment.fulfillment === 'refund_review') return 'Payment received · Under review';
  if (payment.status === 'expired') return 'Reservation expired';
  if (payment.status === 'free') return payment.kind === 'booking' && payment.purchaseStatus === 'pending'
    ? 'Awaiting provider confirmation' : 'Checkout complete';
  if (payment.status === 'captured') return payment.kind === 'booking' && payment.purchaseStatus === 'pending'
    ? 'Payment received · Awaiting provider confirmation' : 'Payment received';
  return 'Payment is still being verified';
}
