type Scalar = string | number;
type Check<T> = (value: unknown) => value is T;

const oneOf = <const T extends readonly string[]>(...values: T): Check<T[number]> =>
  (value): value is T[number] => typeof value === 'string' && values.includes(value);
const nonnegative: Check<number> = (value): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0;
const count: Check<number> = (value): value is number =>
  nonnegative(value) && Number.isSafeInteger(value);
export const opaqueId: Check<string> = (value): value is string =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const contentId = opaqueId;
const latency = { time_to_first_frame_ms: count };
const clip = {
  entry_point: oneOf('clips_feed', 'flash', 'profile', 'search', 'share', 'other'),
};
const clipIdentity = { content_id: contentId };
const shop = { commerce_type: oneOf('shop'), currency: oneOf('INR'), value: nonnegative };
const commerceType = oneOf('shop', 'paid_booking');
const shopItem = { item_id: opaqueId, price: nonnegative, quantity: count };
type Shape = Record<string, Check<unknown>>;
type Fields<S extends Shape> = { [K in keyof S]: S[K] extends Check<infer T> ? T : never };

export type CommerceItem = Fields<typeof shopItem>;
const items: Check<CommerceItem[]> = (value): value is CommerceItem[] =>
  Array.isArray(value) && value.length > 0 && value.length <= 200 &&
  value.every(item => sanitize(shopItem, item) !== null && item.quantity > 0);

function event<R extends Shape, O extends Shape = Record<never, never>>(required: R, optional?: O) {
  return { required, optional };
}

const otpReason = oneOf('invalid_input', 'invalid_code', 'expired', 'rate_limited', 'disabled',
  'timeout', 'network', 'unavailable', 'unknown');
const paymentReason = oneOf('user_canceled', 'network', 'declined', 'sdk_error', 'unknown');
const engagementSurface = oneOf('clips', 'flash', 'search', 'profile', 'share', 'needs', 'shop');
const discoverySurface = oneOf('search', 'needs', 'shop', 'flash', 'profile');

export const registry = {
  otp_requested: event({ method: oneOf('phone_otp') }),
  sign_up: event({ method: oneOf('phone_otp') }),
  login: event({ method: oneOf('phone_otp') }),
  otp_failed: event({ phase: oneOf('request', 'verify'), reason_code: otpReason }),
  clip_impression: event(clip, clipIdentity),
  clip_start: event(clip, { ...clipIdentity, ...latency }),
  clip_complete: event(clip, clipIdentity),
  clip_watch_summary: event({ ...clip, watch_ms: count }, clipIdentity),
  post_view: event({ surface: engagementSurface }, { content_id: contentId }),
  content_engagement: event({
    content_type: oneOf('clip', 'post'), surface: engagementSurface,
    action: oneOf('like', 'comment', 'save', 'follow', 'share'),
  }),
  search_performed: event({
    surface: discoverySurface, result_count_bucket: oneOf('zero', '1_5', '6_20', '21_plus', 'unknown'),
    outcome: oneOf('results', 'empty', 'failed'),
  }),
  service_detail_view: event({ surface: discoverySurface }),
  booking_start: event({ surface: discoverySurface }),
  view_item: event({ ...shop, items }),
  add_to_cart: event({ ...shop, items }),
  begin_checkout: event({ ...shop, items }),
  payment_canceled: event({ commerce_type: commerceType, reason_code: paymentReason }),
  payment_failed: event({ commerce_type: commerceType, reason_code: paymentReason }),
  referral_share: event({ channel: oneOf('more', 'copy_link', 'copy_code') }),
  business_submission: event({ entry_point: oneOf('provider_onboarding') }),
};

export type EventName = keyof typeof registry;
export type EventParams<N extends EventName> =
  Fields<(typeof registry)[N]['required']> & Partial<Fields<NonNullable<(typeof registry)[N]['optional']>>>;
export type EventPayload = Record<string, Scalar | CommerceItem[]>;

function sanitize(fields: Shape, input: unknown, required = true): Record<string, unknown> | null {
  if (!input || typeof input !== 'object') return null;
  const source = input as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const [key, check] of Object.entries(fields)) {
    const value = source[key];
    if (check(value)) result[key] = value;
    else if (required) return null;
  }
  return result;
}

export function analyticsPayload<N extends EventName>(name: N, input: EventParams<N>): EventPayload | null {
  const definition = registry[name];
  if (!definition) return null;
  const required = sanitize(definition.required, input);
  if (!required) return null;
  const payload = { ...required, ...sanitize(definition.optional ?? {}, input, false) } as EventPayload;
  if (Array.isArray(payload.items)) {
    payload.items = payload.items.map(({ item_id, price, quantity }) => ({ item_id, price, quantity }));
  }
  return payload;
}

export function resultCountBucket(total: number): EventParams<'search_performed'>['result_count_bucket'] {
  if (total === 0) return 'zero';
  if (total <= 5) return '1_5';
  if (total <= 20) return '6_20';
  return '21_plus';
}

export function otpFailureReason(code: unknown): EventParams<'otp_failed'>['reason_code'] | null {
  switch (code) {
    case 'otp_cancelled': return null;
    case 'invalid_phone': return 'invalid_input';
    case 'invalid_otp':
    case 'otp_invalid': return 'invalid_code';
    case 'otp_expired':
    case 'otp_used': return 'expired';
    case 'rate_limit_exceeded':
    case 'max_attempts_exceeded':
    case 'otp_locked':
    case 'resend_cooldown': return 'rate_limited';
    case 'account_disabled':
    case 'phone_not_allowed': return 'disabled';
    case 'request_timeout': return 'timeout';
    case 'network_error': return 'network';
    case 'api_disabled':
    case 'invalid_response':
    case 'otp_unavailable': return 'unavailable';
    default: return 'unknown';
  }
}
