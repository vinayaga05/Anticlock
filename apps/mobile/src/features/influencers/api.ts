import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/shared/api/client';
import { useAuth } from '@/shared/context/AuthProvider';

export type ReferralSource = 'shared_link' | 'shop_button';
export type InfluencerRole = 'influencer' | 'seller';
export type InfluencerProfile = {
  id: string;
  username: string;
  displayName: string;
  photoUrl: string | null;
  bio: string;
  location: string | null;
  categories: string[];
  portfolioVideoUrl: string | null;
};
export type Promotion = {
  id: string;
  productId: string;
  productTitle: string;
  productImageUrl: string | null;
  productAvailable: boolean;
  caption: string;
  displayName: string;
  username: string;
  videoUrl: string | null;
  active: boolean;
  clipId: string | null;
  disclosure: string;
  shareUrl: string;
};
export type Offer = {
  id: string;
  productId: string;
  productTitle: string;
  businessId: string;
  sellerName: string;
  commissionBps: number;
  startsAt: string;
  endsAt: string;
  requirements: string;
  status: string;
  terms: { fundedBy: string; calculation: string; payableAfter: string };
  reason: string | null;
  moderationPaused: boolean;
};
export type PromotionDraft = {
  id: string;
  mediaId: string;
  caption: string;
  videoUrl: string | null;
  status: string;
  reason: string | null;
  clipId: string | null;
  clipStatus: string | null;
  shareUrl: string | null;
  disclosure: string;
};
export type Collaboration = {
  id: string;
  status: string;
  offer: Offer;
  profile: InfluencerProfile;
  reason: string | null;
  promotion: PromotionDraft | null;
  outcome: 'completed' | 'missed' | 'seller_caused' | 'disputed' | null;
  canReview: boolean;
  review?: Review | null;
  dispute?: { outcome: string | null; reason: string; resolution: string | null } | null;
};
export type Review = {
  id: string;
  rating: number;
  communication: number;
  contentQuality: number;
  reliability: number;
  body: string | null;
  sellerName: string;
  createdAt: string;
};
export type ProfileScore = {
  status: 'new' | 'scored';
  percent: number | null;
  sampleSize: number;
  sellerCount: number;
  completed: number;
  missed: number;
};
export type PublicProfile = {
  profile: InfluencerProfile;
  promotions: Promotion[];
  reviews: Review[];
  score: Pick<ProfileScore, 'status' | 'percent' | 'sampleSize' | 'sellerCount'>;
  rating: number | null;
  reviewCount: number;
};
export type PayoutSetup = {
  status: 'not_started' | 'pending_verification' | 'ready';
  providerAccountReference: string | null;
};
type Balances = {
  pending: number;
  available: number;
  scheduled: number;
  processing: number;
  paid: number;
  adjustments: number;
};
type Funnel = {
  views: number;
  clicks: number;
  clicksBySource: Record<ReferralSource, number>;
  leads: number;
  paidOrders: number;
};
type LeadCheckout = {
  orderId: string;
  orderNumber: string;
  promotionId: string;
  productId: string;
  productTitle: string;
  source: ReferralSource;
  status: string;
  createdAt: string;
};
export type Dashboard = {
  balances: Balances;
  funnel: Funnel;
  promotions: Array<Balances & Funnel & {
    promotionId: string;
    productId: string;
    productTitle?: string;
  }>;
  commissions: Array<{
    id: string;
    orderNumber: string;
    orderId: string;
    promotionId: string;
    productId: string;
    productTitle?: string;
    source: ReferralSource;
    status: string;
    grossAmount: number;
    amount: number;
    fundedAmount: number;
    adjustmentReason?: string | null;
    adjustments?: Array<{ amount: number; reason: string; createdAt: string }>;
    createdAt: string;
  }>;
  leadCheckouts: LeadCheckout[];
  payouts: Array<{
    id: string;
    amount: number;
    status: 'scheduled' | 'processing' | 'paid' | 'failed';
    scheduledAt: string;
    paidAt: string | null;
    providerReference: string | null;
    failureReason: string | null;
    retryOf: string | null;
  }>;
  nextPayoutAt: string | null;
  minimumPayoutAmount: number;
  payoutSetup: PayoutSetup | null;
};
export type SellerDashboard = {
  funnel: Funnel;
  promotions: Array<Funnel & {
    promotionId: string;
    productId: string;
    commissionCost: number;
    fundedAmount: number;
  }>;
  commissions: Dashboard['commissions'];
  leadCheckouts: LeadCheckout[];
  commissionCost: number;
  fundedAmount: number;
  sellerNetSettled?: number;
  sellerNetPending?: number;
};

export type DashboardFilters = {
  from?: string;
  to?: string;
  promotionId?: string;
  productId?: string;
  source?: ReferralSource;
};

export type ProfileInput = {
  username: string;
  displayName: string;
  bio: string;
  categories: string[];
  photoMediaId?: string;
  portfolioMediaId?: string;
};

export type Referral = { referralToken: string; productId: string; expiresAt: string };
type CampaignMessage = {
  id: string;
  senderRole: InfluencerRole;
  message: string;
  createdAt: string;
};

const base = '/v1/influencers';
const key = ['influencers'] as const;
const encode = encodeURIComponent;

function pathWithParams(path: string, values: Record<string, string | undefined>) {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(values)) {
    if (value) params.set(name, value);
  }
  const query = params.toString();
  return query ? `${path}?${query}` : path;
}

function request<T>(path: string, method = 'GET', data?: unknown) {
  return apiRequest<T>(`${base}${path}`, {
    method,
    ...(data === undefined ? {} : { body: JSON.stringify(data) }),
  });
}

export function useInfluencerAccount(enabled = true) {
  const { user } = useAuth();
  return useQuery({
    queryKey: [...key, user?.id, 'me'],
    queryFn: () => request<{ profile: InfluencerProfile | null; score: ProfileScore | null }>('/me'),
    enabled: enabled && Boolean(user) && user?.id !== 'temporary-guest',
  });
}

export function usePublicInfluencer(username: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: [...key, user?.id, 'public', username],
    queryFn: () => request<PublicProfile>(`/profiles/${encode(username)}`),
    enabled: Boolean(username),
  });
}

export function usePublicPromotion(id: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: [...key, user?.id, 'promotion', id],
    queryFn: async () => (await request<{ promotion: Promotion }>(`/promotions/${encode(id)}`)).promotion,
  });
}

export function useOffers(role: InfluencerRole, businessId?: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: [...key, user?.id, 'offers', role, businessId],
    queryFn: async () => (await request<{ offers: Offer[] }>(pathWithParams('/offers', { role, businessId }))).offers,
  });
}

export function useCollaborations(role: InfluencerRole, businessId?: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: [...key, user?.id, 'collaborations', role, businessId],
    queryFn: async () => (await request<{ collaborations: Collaboration[] }>(pathWithParams('/collaborations', { role, businessId }))).collaborations,
  });
}

export function useCampaignMessages(collaborationId: string, role: InfluencerRole, businessId?: string) {
  const { user } = useAuth();
  const path = pathWithParams(`/collaborations/${encode(collaborationId)}/messages`, { role, businessId });
  return useQuery({
    queryKey: [...key, user?.id, 'messages', collaborationId, role, businessId],
    queryFn: async () => (await request<{ messages: CampaignMessage[] }>(path)).messages,
  });
}

export function useInfluencerDashboard(filters: DashboardFilters = {}) {
  const { user } = useAuth();
  return useQuery({
    queryKey: [...key, user?.id, 'dashboard', filters],
    queryFn: () => request<Dashboard>(pathWithParams('/dashboard', filters)),
  });
}

export function useSellerDashboard(businessId: string) {
  const { user } = useAuth();
  return useQuery({
    queryKey: [...key, user?.id, 'seller-dashboard', businessId],
    queryFn: () => request<SellerDashboard>(`/sellers/${encode(businessId)}/dashboard`),
  });
}

export function usePayoutSetup() {
  const { user } = useAuth();
  return useQuery({
    queryKey: [...key, user?.id, 'payout-setup'],
    queryFn: async () => (await request<{ payoutSetup: PayoutSetup }>('/payout-setup')).payoutSetup,
  });
}

export function useInfluencerAction() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ path, method = 'POST', data = {} }: {
      path: string; method?: 'POST' | 'PUT' | 'PATCH'; data?: unknown;
    }) => request(path, method, data),
    onSuccess: async (_, { path }) => {
      const updates = [client.invalidateQueries({ queryKey: key })];
      if (path.startsWith('/promotions/') || path.endsWith('/state')) {
        updates.push(client.invalidateQueries({ queryKey: ['reels'] }));
      }
      await Promise.all(updates);
    },
  });
}

export function recordPromotionClick(id: string, source: ReferralSource) {
  return request<Referral>(`/promotions/${encode(id)}/click`, 'POST', { source });
}

export function claimPromotionReferral(referralToken: string, promotionId: string) {
  return request<Referral>('/referrals/claim', 'POST', { referralToken, promotionId });
}
