import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '@/shared/api/client';
import { isApiEnabled } from '@/shared/api/config';
import { useAuth } from '@/shared/context/AuthProvider';

export type IdentityDocumentType = 'passport' | 'driving_licence';

export type InfluencerApplication = {
  id: string;
  status: 'pending' | 'changes_requested' | 'approved' | 'rejected' | 'suspended';
  legalName: string;
  dateOfBirth: string | null;
  photoMediaId: string | null;
  photoUrl: string | null;
  email: string | null;
  phone: string;
  location: string | null;
  documentType: IdentityDocumentType;
  reason: string | null;
  submittedAt: string;
  decidedAt: string | null;
  identityVerifiedAt: string | null;
};

type ApplicationResponse = {
  application: InfluencerApplication | null;
  evidenceUploadAvailable: boolean;
};

const path = '/v1/influencers/application';
const applicationKey = (userId?: string) => ['influencers', userId, 'application'] as const;

export function useInfluencerApplication() {
  const { user } = useAuth();
  return useQuery({
    queryKey: applicationKey(user?.id),
    queryFn: ({ signal }) => apiRequest<ApplicationResponse>(path, { signal }),
    enabled: isApiEnabled && Boolean(user && user.id !== 'temporary-guest'),
    retry: false,
    gcTime: 0,
  });
}

export function useSubmitInfluencerApplication() {
  const { user } = useAuth();
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: FormData) => apiRequest<ApplicationResponse>(path, { method: 'POST', body }, 45_000),
    gcTime: 0,
    onSuccess: data => {
      client.setQueryData(applicationKey(user?.id), data);
      return client.invalidateQueries({ queryKey: ['influencers', user?.id, 'me'] });
    },
  });
}
