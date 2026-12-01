import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { GroupInbox, GroupProfileRef } from '@anticlock/contracts';
import { ApiError, apiClient } from '@/shared/api/client';
import { useAuth } from '@/shared/context/AuthProvider';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';

export type GroupViewer = GroupProfileRef;

export const groupChatKeys = {
  profile: (viewer: GroupViewer | null) => ['group-chat', viewer?.type, viewer?.id] as const,
  inbox: (viewer: GroupViewer | null) => [...groupChatKeys.profile(viewer), 'inbox'] as const,
  unread: (viewer: GroupViewer | null) => [...groupChatKeys.profile(viewer), 'unread'] as const,
};

function useGroupViewer(override?: GroupViewer | null) {
  const { user } = useAuth();
  const { active } = useActiveProfile();
  return useMemo(() => {
    if (!user?.id || user.id === 'temporary-guest') return null;
    if (override !== undefined) return override;
    return active ? { id: active.id, type: identityProfileType(active) } : null;
  }, [active, override, user?.id]);
}

export function groupProfileParams(viewer: GroupViewer) {
  return new URLSearchParams({ profileId: viewer.id, profileType: viewer.type });
}

function retryGroupQuery(failureCount: number, error: Error) {
  return failureCount < 2 && (!(error instanceof ApiError) || error.status < 400 || error.status >= 500);
}

function groupQueryLostAccess(error: Error | null) {
  return error instanceof ApiError && [401, 403, 404, 410].includes(error.status);
}

export function useGroupInbox(override?: GroupViewer | null) {
  const viewer = useGroupViewer(override);
  const query = useQuery({
    queryKey: groupChatKeys.inbox(viewer),
    enabled: Boolean(viewer),
    queryFn: () => apiClient.get<GroupInbox>(`/v1/messages/groups?${groupProfileParams(viewer!)}`),
    staleTime: 10_000,
    retry: retryGroupQuery,
  });
  return { ...query, viewer, data: groupQueryLostAccess(query.error) ? undefined : query.data };
}

export function useGroupUnread() {
  const viewer = useGroupViewer();
  const query = useQuery({
    queryKey: groupChatKeys.unread(viewer),
    enabled: Boolean(viewer),
    queryFn: () => apiClient.get<{ unreadCount: number }>(`/v1/messages/groups/unread?${groupProfileParams(viewer!)}`),
    staleTime: 10_000,
    refetchInterval: 30_000,
    retry: retryGroupQuery,
  });
  return groupQueryLostAccess(query.error) ? 0 : query.data?.unreadCount ?? 0;
}
