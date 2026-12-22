import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@/shared/context/AuthProvider';
import { apiRequest } from './client';

export type ChallengeDraft = {
  title: string;
  description: string;
  category: string;
  location: string;
  rules: string;
  startDate: string;
  endDate: string;
};

export type RemoteChallenge = ChallengeDraft & {
  id: string;
  creatorName: string;
  creatorId: string;
  reviewStatus: 'pending_review' | 'approved';
  participantCount: number;
  participating: boolean;
};

function signedIn(user: ReturnType<typeof useAuth>['user']) {
  return Boolean(user && user.id !== 'temporary-guest');
}

export function useChallengesQuery() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['community-challenges', user?.id],
    enabled: signedIn(user),
    staleTime: 0,
    refetchInterval: 30_000,
    queryFn: () => apiRequest<{ challenges: RemoteChallenge[] }>('/v1/challenges'),
  });
}

export function useRemoteChallengeQuery(id: string, enabled: boolean) {
  const { user } = useAuth();
  return useQuery({
    queryKey: ['community-challenges', user?.id, id],
    enabled: enabled && signedIn(user),
    staleTime: 0,
    queryFn: () => apiRequest<{ challenge: RemoteChallenge }>(`/v1/challenges/${id}`),
  });
}

export function useCreateChallengeMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: ChallengeDraft) => apiRequest('/v1/challenges', { method: 'POST', body: JSON.stringify(input) }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['community-challenges'] }); },
  });
}

export function useParticipateInChallengeMutation(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => apiRequest<{ participation: { id: string; joinedAt: string }; alreadyParticipating: boolean }>(`/v1/challenges/${id}/participate`, { method: 'POST' }),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['community-challenges'] }); },
  });
}
