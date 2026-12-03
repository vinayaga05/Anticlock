import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/shared/api/client';

export type ReferralOffer = {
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

export type ReferralOfferResponse = {
  enabled: boolean;
  offer: ReferralOffer | null;
  code: string | null;
  inviteUrl: string | null;
};

export type ReferralVerification = {
  status: 'accepted' | 'invalid' | 'unavailable' | 'ineligible';
  offer?: ReferralOffer;
};

export type ReferralActivity = {
  id: string;
  status:
    | 'waiting_for_booking'
    | 'processing'
    | 'rewarded'
    | 'expired'
    | 'ineligible';
  role: 'referrer' | 'new_user';
  amountPaise: number;
  createdAt: string;
  updatedAt: string;
  qualifiesBy: string;
  availableAt: string | null;
};

export type CreditHistory = {
  id: string;
  kind: 'grant' | 'redemption' | 'expiration' | 'adjustment' | 'restoration';
  status: 'available' | 'reserved' | 'used' | 'expired' | 'adjusted';
  amountPaise: number;
  remainingPaise: number;
  createdAt: string;
  expiresAt: string | null;
};

export type RewardsResponse = {
  enabled: boolean;
  availablePaise: number;
  pendingPaise: number;
  activity: ReferralActivity[];
  history: CreditHistory[];
};

export type ReferralChannel =
  | 'whatsapp'
  | 'contacts'
  | 'more'
  | 'copy_link'
  | 'copy_code';

const base = '/v1/referrals';

export function useReferralOffer(userId?: string) {
  return useQuery({
    queryKey: ['referrals', 'offer', userId],
    queryFn: ({ signal }) =>
      apiClient.get<ReferralOfferResponse>(`${base}/offer`, { signal }),
    enabled: Boolean(userId && userId !== 'temporary-guest'),
    staleTime: 60_000,
    retry: false,
  });
}

export function useRewards(userId?: string, enabled = true) {
  return useQuery({
    queryKey: ['referrals', 'rewards', userId],
    queryFn: ({ signal }) =>
      apiClient.get<RewardsResponse>(`${base}/rewards`, { signal }),
    enabled: enabled && Boolean(userId && userId !== 'temporary-guest'),
    retry: false,
  });
}

export function getReferralCampaign(signal?: AbortSignal) {
  return apiClient.get<{ enabled: boolean; offer: ReferralOffer | null }>(
    `${base}/campaign`,
    { signal },
  );
}

export function validateReferralCode(code: string, signal?: AbortSignal) {
  return apiClient.get<{
    enabled: boolean;
    valid: boolean;
    offer: ReferralOffer | null;
  }>(`${base}/validate/${encodeURIComponent(code)}`, { signal });
}

export function recordReferralShare(channel: ReferralChannel) {
  void apiClient.post(`${base}/share`, { channel }).catch(() => {});
}

export function recordReferralOpen(code: string) {
  void apiClient
    .post(`${base}/public/${encodeURIComponent(code)}/open`)
    .catch(() => {});
}
