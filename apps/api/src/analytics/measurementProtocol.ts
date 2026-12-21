import { AnalyticsInstallationSchema, type AnalyticsAttribution } from '@anticlock/contracts';
import type { RazorpayEnvironment } from '../payments/paymentConfig.js';

export type DeliveryMode = 'collect' | 'validate';
export type Stream = { mode: DeliveryMode; appId: string; secret: string; environment: RazorpayEnvironment };
type CommerceType = 'shop' | 'paid_booking';
type ItemPaise = { id: string; pricePaise: number; quantity: number };
type Commerce = {
  transactionId: string;
  type: CommerceType;
  items: ItemPaise[];
  shippingPaise: number;
  taxPaise: number;
};
export type MeasurementEvent =
  | { name: 'purchase'; params: ReturnType<typeof purchaseParameters> }
  | { name: 'refund'; params: ReturnType<typeof refundParameters> }
  | { name: 'referral_qualified' | 'business_approved'; params: Record<string, never> };

export function configuredStreams(): Stream[] {
  const mode = process.env.KNOCK_GA4_MODE;
  if (mode !== 'collect' && mode !== 'validate') return [];
  const streams: Stream[] = [];
  for (const [deployment, environment] of [['STAGING', 'test'], ['PRODUCTION', 'live']] as const) {
    for (const platform of ['IOS', 'ANDROID'] as const) {
      const prefix = 'KNOCK_GA4_' + deployment + '_' + platform;
      const appId = process.env[prefix + '_FIREBASE_APP_ID']?.trim();
      const secret = process.env[prefix + '_API_SECRET']?.trim();
      const installation = AnalyticsInstallationSchema.safeParse({ firebaseAppId: appId, appInstanceId: '0'.repeat(32) });
      if (appId && secret && installation.success && appId.split(':')[2] === platform.toLowerCase()) {
        streams.push({ mode, appId, secret, environment });
      }
    }
  }
  // If the same app is configured for staging and production, fail closed.
  return streams.filter(stream => streams.filter(candidate => candidate.appId === stream.appId).length === 1);
}

const rupees = (amountPaise: number) => amountPaise / 100;

export function purchaseParameters(commerce: Commerce) {
  return {
    transaction_id: commerce.transactionId,
    commerce_type: commerce.type,
    currency: 'INR' as const,
    value: rupees(commerce.items.reduce((sum, item) => sum + item.pricePaise * item.quantity, 0)),
    ...(commerce.shippingPaise > 0 ? { shipping: rupees(commerce.shippingPaise) } : {}),
    ...(commerce.taxPaise > 0 ? { tax: rupees(commerce.taxPaise) } : {}),
    items: commerce.items.map(item => ({ item_id: item.id, price: rupees(item.pricePaise), quantity: item.quantity })),
  };
}

export function refundParameters(commerce: Commerce, amountPaise: number, checkoutAmountPaise: number) {
  if (amountPaise === checkoutAmountPaise) return purchaseParameters(commerce);
  if (commerce.type === 'paid_booking') {
    return purchaseParameters({ ...commerce, items: [{ id: 'in_person_booking', pricePaise: amountPaise, quantity: 1 }] });
  }
  // The gateway confirms the total of a partial Shop refund without allocating it to products, tax or shipping.
  return {
    transaction_id: commerce.transactionId,
    commerce_type: commerce.type,
    currency: 'INR' as const,
    refund_amount: rupees(amountPaise),
  };
}

export function measurementPayload(
  attribution: AnalyticsAttribution,
  event: MeasurementEvent,
  occurredAt: Date,
  mode: DeliveryMode,
) {
  // GA4 session IDs are Unix seconds. Keep the SDK ID only within its attribution window.
  const ageFromSessionSeconds = occurredAt.getTime() / 1000 - (attribution.sessionId ?? 0);
  const session = attribution.sessionId && ageFromSessionSeconds >= 0 && ageFromSessionSeconds <= 86_400
    ? { session_id: attribution.sessionId }
    : {};
  return {
    app_instance_id: attribution.appInstanceId,
    timestamp_micros: occurredAt.getTime() * 1000,
    consent: { ad_user_data: 'DENIED', ad_personalization: 'DENIED' },
    ...(mode === 'validate' ? { validation_behavior: 'ENFORCE_RECOMMENDATIONS' } : {}),
    events: [{ name: event.name, params: { ...event.params, ...session } }],
  };
}

export async function dispatchMeasurement(
  stream: Stream,
  attribution: AnalyticsAttribution,
  event: MeasurementEvent,
  occurredAt: Date,
): Promise<'accepted' | 'validated' | 'discarded' | 'retry'> {
  const path = stream.mode === 'validate' ? '/debug/mp/collect' : '/mp/collect';
  const url = new URL(path, 'https://www.google-analytics.com');
  url.searchParams.set('firebase_app_id', stream.appId);
  url.searchParams.set('api_secret', stream.secret);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(measurementPayload(attribution, event, occurredAt, stream.mode)),
      redirect: 'error',
      signal: AbortSignal.timeout(8_000),
    });
    if (response.status === 429 || response.status >= 500) return 'retry';
    if (!response.ok) return 'discarded';
    if (stream.mode === 'validate') {
      const result = await response.json() as { validationMessages?: unknown[] };
      return Array.isArray(result.validationMessages) && result.validationMessages.length === 0 ? 'validated' : 'discarded';
    }
    return 'accepted';
  } catch {
    return 'retry';
  }
}
