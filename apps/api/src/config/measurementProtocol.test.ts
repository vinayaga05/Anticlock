import assert from 'node:assert/strict';
import { it } from 'node:test';
import { OptionalAnalyticsAttributionSchema } from '@anticlock/contracts';
import {
  configuredStreams, dispatchMeasurement, measurementPayload, purchaseParameters, refundParameters,
  type MeasurementEvent, type Stream,
} from '../analytics/measurementProtocol.js';

const attribution = {
  firebaseAppId: '1:123456789:android:123abc',
  appInstanceId: 'a0'.repeat(16),
  sessionId: 1_700_000_000,
};
const commerce = {
  transactionId: 'd84e20f0-601f-4564-a1ed-d97d498ea836',
  type: 'shop' as const,
  items: [{ id: '2190ee7f-0864-4bc6-8f34-64e582cb0986', pricePaise: 10_125, quantity: 3 }],
  shippingPaise: 500,
  taxPaise: 350,
};
const event: MeasurementEvent = { name: 'purchase', params: purchaseParameters(commerce) };
const now = new Date((attribution.sessionId + 120) * 1_000);

it('uses item prices times quantities, excludes tax and shipping from value, and preserves verified refund totals', () => {
  assert.equal(event.params.value, 303.75);
  assert.equal(event.params.shipping, 5);
  assert.equal(event.params.tax, 3.5);
  assert.equal(event.params.currency, 'INR');
  assert.deepEqual(refundParameters(commerce, 31_225, 31_225), event.params);
  assert.deepEqual(refundParameters(commerce, 5_375, 31_225), {
    transaction_id: commerce.transactionId, commerce_type: 'shop', currency: 'INR', refund_amount: 53.75,
  });
});

it('allows only SDK attribution keys and drops invalid optional telemetry', () => {
  assert.equal(OptionalAnalyticsAttributionSchema.parse({ ...attribution, rawError: 'private detail' }), undefined);
  assert.equal(OptionalAnalyticsAttributionSchema.parse({ ...attribution, appInstanceId: 'wrong-installation-id' }), undefined);
  assert.deepEqual(OptionalAnalyticsAttributionSchema.parse(attribution), attribution);
  assert.equal(measurementPayload(attribution, event, now, 'collect').events[0]?.params.session_id, attribution.sessionId);
  const nextDay = new Date(now.getTime() + 86_400_000);
  assert.equal(measurementPayload(attribution, event, nextDay, 'collect').events[0]?.params.session_id, undefined);
});

it('fails closed for streams configured as both staging and production', t => {
  const values = {
    KNOCK_GA4_MODE: 'collect',
    KNOCK_GA4_STAGING_ANDROID_FIREBASE_APP_ID: attribution.firebaseAppId,
    KNOCK_GA4_STAGING_ANDROID_API_SECRET: 'staging-secret',
    KNOCK_GA4_PRODUCTION_ANDROID_FIREBASE_APP_ID: attribution.firebaseAppId,
    KNOCK_GA4_PRODUCTION_ANDROID_API_SECRET: 'production-secret',
  };
  const names = Object.keys(values);
  const previous = new Map(names.map(name => [name, process.env[name]]));
  t.after(() => {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  Object.assign(process.env, values);
  assert.equal(configuredStreams().some(stream => stream.appId === attribution.firebaseAppId), false);
  delete process.env.KNOCK_GA4_PRODUCTION_ANDROID_FIREBASE_APP_ID;
  assert.deepEqual(configuredStreams().find(stream => stream.appId === attribution.firebaseAppId), {
    appId: attribution.firebaseAppId, secret: 'staging-secret', environment: 'test', mode: 'collect',
  });
});

it('uses the debug endpoint to validate staged payloads without collecting them', async t => {
  const stream: Stream = { appId: attribution.firebaseAppId, secret: 'test-secret', environment: 'test', mode: 'validate' };
  let response = Response.json({ validationMessages: [] });
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(url.origin, 'https://www.google-analytics.com');
    assert.equal(url.pathname, '/debug/mp/collect');
    assert.equal(url.searchParams.get('firebase_app_id'), stream.appId);
    assert.equal(url.searchParams.get('api_secret'), stream.secret);
    const payload = JSON.parse(String(init.body));
    assert.equal(payload.app_instance_id, attribution.appInstanceId);
    assert.equal(payload.validation_behavior, 'ENFORCE_RECOMMENDATIONS');
    assert.equal(payload.consent.ad_personalization, 'DENIED');
    return response;
  });
  assert.equal(await dispatchMeasurement(stream, attribution, event, now), 'validated');
  response = Response.json({ validationMessages: [{ validationCode: 'VALUE_INVALID' }] });
  assert.equal(await dispatchMeasurement(stream, attribution, event, now), 'discarded');
});
