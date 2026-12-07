import { ApiError } from '../lib/httpError.js';

export type RazorpayEnvironment = 'test' | 'live';

export function checkoutEnvironment(): RazorpayEnvironment {
  return process.env.KNOCK_RAZORPAY_MODE === 'live' ? 'live' : 'test';
}

export function checkoutEnabled(kind: 'booking' | 'shop') {
  const suffix = kind === 'booking' ? 'BOOKINGS' : 'SHOP';
  return process.env[`KNOCK_RAZORPAY_ENABLE_${suffix}`] === 'true';
}

export function credentials(environment: RazorpayEnvironment) {
  const prefix = `RAZORPAY_${environment.toUpperCase()}`;
  const keyId = process.env[`${prefix}_KEY_ID`];
  const keySecret = process.env[`${prefix}_KEY_SECRET`];
  return keyId?.startsWith(`rzp_${environment}_`) && keySecret ? { keyId, keySecret } : null;
}

export function gatewayCredentials(environment: RazorpayEnvironment) {
  const config = credentials(environment);
  if (!config) throw new ApiError(503, 'payment_unavailable', 'Payment verification is temporarily unavailable.');
  return config;
}

export function webhookSecret(environment: RazorpayEnvironment) {
  return process.env[`RAZORPAY_${environment.toUpperCase()}_WEBHOOK_SECRET`];
}

export function assertNewCheckoutAllowed(kind: 'booking' | 'shop') {
  const environment = checkoutEnvironment();
  if (!checkoutEnabled(kind) || !credentials(environment) || !webhookSecret(environment) ||
      (environment === 'live' && process.env.KNOCK_RAZORPAY_LIVE_APPROVED !== 'true')) {
    throw new ApiError(503, 'checkout_unavailable', 'New online payments are temporarily unavailable.');
  }
}
