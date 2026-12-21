import { Platform } from 'react-native';
import { reportDiagnostic, track } from '@/shared/analytics';

// Razorpay's native iOS and Android Checkout constants differ.
const androidSdkErrorCodes = new Set([3, 6, 7, 8]);

export function reportCheckoutError(kind: string, error: unknown) {
  if (kind !== 'shop' && kind !== 'booking') return;
  const response = error && typeof error === 'object'
    ? error as { code?: unknown; error?: { reason?: unknown }; details?: { error?: { reason?: unknown } } }
    : undefined;
  const reason = response?.error?.reason ?? response?.details?.error?.reason;
  const code = response?.code;
  const ios = Platform.OS === 'ios';
  const commerce_type = kind === 'shop' ? 'shop' : 'paid_booking';
  if (reason === 'payment_cancelled' || reason === 'payment_canceled' ||
      (ios ? code === 2 : code === 0 && !reason)) {
    track('payment_canceled', { commerce_type, reason_code: 'user_canceled' });
    return;
  }
  const sdkFailure = error instanceof Error || (ios ? code === 1 : typeof code === 'number' && androidSdkErrorCodes.has(code));
  const reason_code = reason === 'payment_failed' || reason === 'card_declined' || reason === 'insufficient_funds'
    ? 'declined'
    : reason === 'network_error' || (ios ? code === 0 : code === 2)
    ? 'network'
    : sdkFailure ? 'sdk_error' : 'unknown';
  track('payment_failed', { commerce_type, reason_code });
  if (reason_code === 'sdk_error') reportDiagnostic('payment_sdk_error');
}
