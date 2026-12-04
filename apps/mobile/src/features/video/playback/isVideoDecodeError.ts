type NativeVideoError = {
  errorCode?: string | number;
  code?: string | number;
  errorString?: string;
  localizedDescription?: string;
  localizedFailureReason?: string;
  errorException?: string;
};

/** Transport/authentication failures should retry or refresh the original URL. */
export function isVideoDecodeError(error: NativeVideoError) {
  // react-native-video prefixes Media3 codes with "2" on Android.
  const rawCode = String(error.errorCode ?? error.code ?? '');
  const code = Number(/^2\d{4}$/.test(rawCode) ? rawCode.slice(1) : rawCode);
  if ([3003, 4001, 4002, 4003, 4004, 4005, -11821, -11828, -11833, -11839].includes(code)) return true;
  return /decoder|decoding|decode failed|cannot decode|unsupported.*(codec|format)|format.*unsupported|mediacodec/i.test(
    [error.errorString, error.localizedDescription, error.localizedFailureReason, error.errorException].filter(Boolean).join(' '),
  );
}

/** A retained compatible copy can still play if the original object is gone. */
export function isMissingVideoSource(error: NativeVideoError) {
  if ([404, 410, -1100].includes(Number(error.errorCode ?? error.code))) return true;
  return /(?:HTTP(?:\s+(?:error|status))?|response\s+code:?|status\s+code:?)\s*(?:404|410)\b/i.test(
    [error.errorString, error.localizedDescription, error.localizedFailureReason, error.errorException].filter(Boolean).join(' '),
  );
}
