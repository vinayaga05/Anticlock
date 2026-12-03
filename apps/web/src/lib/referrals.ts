const codePattern = /^[A-Z0-9]{5,16}$/;
const defaultPlayStore =
  'https://play.google.com/store/apps/details?id=com.anticlock.app';

export type PublicReferralOffer = {
  referrerRewardPaise: number;
  newUserRewardPaise: number;
  qualificationDays: number;
  creditExpiryDays: number;
  minimumPaidPaise: number;
  eligibleCategoryIds: string[];
  refundHoldHours: number;
  startsAt: string;
  endsAt: string | null;
};

export type PublicReferral = {
  enabled: boolean;
  valid: boolean;
  offer: PublicReferralOffer | null;
};

export function normalizeReferralCode(code: string) {
  const normalized = code.trim().toUpperCase();
  return codePattern.test(normalized) ? normalized : null;
}

export function referralApiUrl(code: string, endpoint: '' | '/open' = '') {
  return new URL(
    `/v1/referrals/public/${encodeURIComponent(code)}${endpoint}`,
    process.env.REFERRALS_API_URL ??
      process.env.PROMOTIONS_API_URL ??
      'https://api.anticlock.online',
  );
}

export function referralPlayStoreUrl(
  configuredUrl: string | undefined,
  code: string | null,
) {
  let url = new URL(defaultPlayStore);
  if (configuredUrl) {
    try {
      const configured = new URL(configuredUrl);
      if (configured.origin === url.origin) url = configured;
    } catch {
      // A malformed deployment setting can fall back to the default listing.
    }
  }
  if (code) {
    const referral = new URLSearchParams(
      url.searchParams.get('referrer') ?? '',
    );
    referral.set('referralCode', code);
    url.searchParams.set('referrer', referral.toString());
  }
  return url.toString();
}
