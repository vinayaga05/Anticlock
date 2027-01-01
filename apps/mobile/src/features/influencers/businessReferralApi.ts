import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/shared/api/client';
import { useAuth } from '@/shared/context/AuthProvider';

export type BusinessReferral = {
  id: string;
  name: string;
  providerId: string | null;
  ownerStatus: 'selected' | 'pending' | 'accepted' | 'declined' | 'expired' | 'revoked' | 'not_required';
  ownerName: string | null;
  history: Array<{ action: string; createdAt: string; reason: string | null }>;
  influencerStatus: 'pending' | 'confirmed';
  paymentStatus: 'not_required' | 'required' | 'verified';
  businessPlanId?: import('@anticlock/contracts').BusinessPlanId | null;
  paymentAmountPaise: number;
  visibility: 'private' | 'public';
  reviewStatus: 'draft' | 'pending_review' | 'approved' | 'changes_requested' | 'rejected' | 'unpublished';
  canEdit: boolean;
  canConfirm: boolean;
  categoryIds: string[];
  version: number;
  reason: string | null;
  invitationExpiresAt: string | null;
  updatedAt: string;
  details: {
    description: string | null;
    phone: string | null;
    email: string | null;
    address: string | null;
    website?: string | null;
    categoryNames?: string[];
    hours?: { days?: string[]; opens?: string | null; closes?: string | null };
    modes?: { atLocation?: boolean; homeVisit?: boolean; online?: boolean };
  };
};

export type BusinessEarnings = {
  earnings: Array<{
    id: string;
    businessId: string;
    businessName: string;
    amountPaise: number;
    createdAt: string;
    paidOutPaise: number;
    adjustedPaise: number;
    history: Array<{
      id: string;
      kind: string;
      amountPaise: number;
      reference: string | null;
      reason: string | null;
      createdAt: string;
    }>;
  }>;
  earnedPaise: number;
  paidOutPaise: number;
  outstandingPaise: number;
};

const businessesPath = '/v1/influencers/businesses';
const invitationsPath = '/v1/provider/business-invitations';

export function useInfluencerBusinesses() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['influencers', user?.id, 'businesses'],
    queryFn: ({ signal }) => apiRequest<{ businesses: BusinessReferral[] }>(businessesPath, { signal }),
  });
}

export function useBusinessEarnings() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['influencers', user?.id, 'business-earnings'],
    queryFn: ({ signal }) => apiRequest<BusinessEarnings>('/v1/influencers/business-earnings', { signal }),
  });
}

export function useBusinessInvitations() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['provider', 'business-invitations', user?.id],
    queryFn: ({ signal }) => apiRequest<{ invitations: BusinessReferral[] }>(invitationsPath, { signal }),
  });
}

type ReferralAction =
  | { action: 'select-owner'; ownerId: string; businessId: string }
  | { action: 'confirm'; businessId: string; version: number }
  | { action: 'revoke'; businessId: string };

export function useBusinessReferralAction() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: ReferralAction) => {
      const id = encodeURIComponent(input.businessId);
      const path = `${businessesPath}/${id}/${input.action}`;
      const body = input.action === 'select-owner' ? { ownerId: input.ownerId }
        : input.action === 'revoke' ? {} : { version: input.version };
      return apiRequest<{ business: BusinessReferral }>(path, {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: ['influencers'] }),
        client.invalidateQueries({ queryKey: ['provider'] }),
      ]);
    },
  });
}
