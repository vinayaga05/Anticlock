import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useQuery } from '@tanstack/react-query';
import type { GroupProfileRef } from '@anticlock/contracts';
import { ApiError, apiClient, apiRequest } from '@/shared/api/client';
import { isApiEnabled } from '@/shared/api/config';
import { readStoredSession } from '@/shared/services/auth/authService';

export type LiveAudience = 'public' | 'followers';
export type LiveSummary = {
  durationSeconds: number;
  uniqueViewers: number;
  peakConcurrentViewers: number;
  comments: number;
  reactions: number;
};
export type LiveSession = {
  id: string;
  title: string;
  hostUserId: string | null;
  hostProfile: GroupProfileRef & {
    displayName: string;
    avatarUrl: string | null;
    handle: string | null;
  };
  audience: LiveAudience;
  practice: boolean;
  status:
    | 'backstage'
    | 'starting'
    | 'live'
    | 'ending'
    | 'ended'
    | 'failed'
    | 'canceled';
  commentsEnabled: boolean;
  viewerCount: number;
  reactionCount: number;
  canModerate: boolean;
  startedAt: string | null;
  endedAt: string | null;
  reconnecting: boolean;
  summary: LiveSummary | null;
};
export type LiveComment = {
  id: string;
  userId: string | null;
  displayName: string;
  body: string;
  createdAt: string;
  pinned: boolean;
};
export type LiveCredentials = {
  callId: string;
  callType: string;
  token: string;
  apiKey: string;
  userId: string;
};
export type LiveConnection = {
  session: LiveSession;
  video: LiveCredentials | null;
};
export type LiveModerationAction =
  | 'enable_comments'
  | 'disable_comments'
  | 'pin_comment'
  | 'delete_comment'
  | 'restrict_viewer'
  | 'remove_viewer';
export type LiveConfig = {
  enabled: boolean;
  approvedProfiles: GroupProfileRef[];
  activeSession: LiveSession | null;
};

const base = '/v1/live';
const sessionPath = (id: string) => `${base}/${encodeURIComponent(id)}`;
function profileQuery(profile?: GroupProfileRef | null) {
  return profile
    ? `?${new URLSearchParams({
        profileType: profile.type,
        profileId: profile.id,
      })}`
    : '';
}

export const liveKeys = {
  config: ['knock-live', 'config'] as const,
  discovery: ['knock-live', 'discovery'] as const,
};
export const isLiveSessionId = (id: unknown): id is string =>
  typeof id === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
export const isLiveTerminal = (status: LiveSession['status']) =>
  status === 'ended' || status === 'failed' || status === 'canceled';
export const isLiveAccessError = (error: unknown) =>
  error instanceof ApiError && [401, 403, 404, 410].includes(error.status);

export function useLiveForeground() {
  const [active, setActive] = useState(AppState.currentState === 'active');
  useEffect(() => {
    const sub = AppState.addEventListener('change', state =>
      setActive(state === 'active'),
    );
    return () => sub.remove();
  }, []);
  return active;
}

export function useLiveConfig(enabled = true) {
  const account = readStoredSession()?.user.id;
  return useQuery({
    queryKey: [...liveKeys.config, account],
    queryFn: ({ signal }) =>
      apiClient.get<LiveConfig>(`${base}/config`, { signal }),
    enabled: Boolean(isApiEnabled && account && enabled),
    staleTime: 15_000,
    refetchInterval: 30_000,
    retry: false,
  });
}

export function useLiveDiscovery(profile?: GroupProfileRef | null, host?: GroupProfileRef | null) {
  const account = readStoredSession()?.user.id;
  const focused = useIsFocused();
  const foreground = useLiveForeground();
  const config = useLiveConfig(focused && foreground && host !== null);
  const queryString = new URLSearchParams(profileQuery(profile));
  if (host) {
    queryString.set('hostProfileType', host.type);
    queryString.set('hostProfileId', host.id);
  }
  const search = queryString.toString();
  const query = useQuery({
    queryKey: [...liveKeys.discovery, account, profile?.type, profile?.id, host?.type, host?.id],
    queryFn: ({ signal }) =>
      apiClient.get<{ items: LiveSession[] }>(
        `${base}/discovery${search ? `?${search}` : ''}`,
        { signal },
      ),
    enabled: Boolean(
      isApiEnabled &&
        account &&
        focused &&
        foreground &&
        host !== null &&
        !config.isError &&
        config.data?.enabled,
    ),
    refetchInterval: 10_000,
    staleTime: 5_000,
    retry: false,
  });
  return host === null || !config.data?.enabled || config.isError || query.isError
    ? []
    : query.data?.items ?? [];
}

export async function getLiveSession(
  id: string,
  profile?: GroupProfileRef | null,
  signal?: AbortSignal,
) {
  return (
    await apiClient.get<{ session: LiveSession }>(
      `${sessionPath(id)}${profileQuery(profile)}`,
      { signal },
    )
  ).session;
}

export function createLiveSession(body: {
  title: string;
  hostProfile: GroupProfileRef;
  audience: LiveAudience;
  practice: boolean;
  clientRequestId: string;
}) {
  return apiClient.post<LiveConnection>(base, body);
}

export function joinLiveSession(
  id: string,
  viewerProfile?: GroupProfileRef | null,
) {
  return apiClient.post<LiveConnection>(`${sessionPath(id)}/join`, {
    viewerProfile: viewerProfile ?? undefined,
  });
}

export async function touchLiveSession(
  id: string,
  action: 'start' | 'heartbeat' | 'end',
  viewerProfile?: GroupProfileRef | null,
) {
  return (
    await apiClient.post<{ session: LiveSession }>(
      `${sessionPath(id)}/${action}`,
      { viewerProfile: viewerProfile ?? undefined },
    )
  ).session;
}

export function leaveLiveSession(
  id: string,
  viewerProfile?: GroupProfileRef | null,
) {
  return apiClient.post(`${sessionPath(id)}/leave`, {
    viewerProfile: viewerProfile ?? undefined,
  });
}

export function loadLiveComments(
  id: string,
  profile?: GroupProfileRef | null,
  signal?: AbortSignal,
) {
  return apiClient.get<{ items: LiveComment[]; enabled: boolean }>(
    `${sessionPath(id)}/comments${profileQuery(profile)}`,
    { signal },
  );
}

export function sendLiveComment(
  id: string,
  body: string,
  clientRequestId: string,
  viewerProfile?: GroupProfileRef | null,
) {
  return apiClient.post<{ comment: LiveComment }>(
    `${sessionPath(id)}/comments`,
    { body, clientRequestId, viewerProfile: viewerProfile ?? undefined },
  );
}

export function sendLiveReaction(
  id: string,
  clientRequestId: string,
  viewerProfile?: GroupProfileRef | null,
) {
  return apiClient.post(`${sessionPath(id)}/reactions`, {
    reaction: 'heart',
    clientRequestId,
    viewerProfile: viewerProfile ?? undefined,
  });
}

export function reportLive(
  id: string,
  reason: string,
  commentId?: string,
  viewerProfile?: GroupProfileRef | null,
) {
  return apiClient.post(`${sessionPath(id)}/reports`, {
    reason,
    commentId,
    viewerProfile: viewerProfile ?? undefined,
  });
}

export function moderateLive(
  id: string,
  action: LiveModerationAction,
  target?: { commentId?: string; userId?: string },
  viewerProfile?: GroupProfileRef,
) {
  return apiClient.post(`${sessionPath(id)}/moderation`, {
    action,
    ...target,
    viewerProfile,
  });
}

export type LiveSchedule = {
  id: string;
  title: string;
  hostProfile: GroupProfileRef;
  host?: { displayName: string; avatarUrl: string | null } | null;
  audience: LiveAudience;
  startsAt: string;
  timezone: string;
  isHost: boolean;
  reminded: boolean;
  status: 'scheduled' | 'canceled' | 'started';
  sessionId: string | null;
};
export type LiveScheduleFields = Pick<
  LiveSchedule,
  'title' | 'audience' | 'startsAt' | 'timezone'
>;
export type LiveRecording = {
  status:
    | 'disabled'
    | 'starting'
    | 'recording'
    | 'processing'
    | 'ready'
    | 'failed'
    | 'discarded';
  disposition: 'pending' | 'private' | 'published' | null;
  playbackUrl: string | null;
  canManage: boolean;
  canStart?: boolean;
};

const programming = '/v1/live-programming';
const schedulePath = (id: string) =>
  `${programming}/scheduled/${encodeURIComponent(id)}`;
const recordingPath = (id: string) =>
  `${programming}/recording/${encodeURIComponent(id)}`;
export const liveScheduleKey = ['knock-live', 'scheduled'] as const;

export function useLiveSchedules(profile?: GroupProfileRef | null) {
  const account = readStoredSession()?.user.id;
  const focused = useIsFocused();
  const active = useLiveForeground();
  const config = useLiveConfig(focused && active);
  const query = useQuery({
    queryKey: [...liveScheduleKey, account, profile?.type, profile?.id],
    queryFn: ({ signal }) =>
      apiClient.get<{ sessions: LiveSchedule[] }>(
        `${programming}/scheduled${profileQuery(profile)}`,
        { signal },
      ),
    enabled: Boolean(
      account &&
        focused &&
        active &&
        profile &&
        config.data?.enabled &&
        !config.isError,
    ),
    staleTime: 10_000,
    refetchInterval: 30_000,
    retry: false,
  });
  return {
    ...query,
    data: config.data?.enabled && !config.isError ? query.data : undefined,
  };
}

export function getLiveSchedule(
  id: string,
  profile: GroupProfileRef,
  signal?: AbortSignal,
) {
  return apiClient.get<{ schedule: LiveSchedule }>(
    `${schedulePath(id)}${profileQuery(profile)}`,
    { signal },
  );
}
export function createLiveSchedule(
  body: LiveScheduleFields & { id: string; hostProfile: GroupProfileRef },
) {
  return apiClient.post<{ schedule: LiveSchedule }>(
    `${programming}/scheduled`,
    body,
  );
}
export function changeLiveSchedule(id: string, fields?: LiveScheduleFields) {
  return apiRequest<{ schedule: LiveSchedule }>(
    schedulePath(id),
    fields
      ? { method: 'PATCH', body: JSON.stringify(fields) }
      : { method: 'DELETE' },
  );
}
export function setLiveReminder(
  id: string,
  viewerProfile: GroupProfileRef,
  enabled: boolean,
) {
  return apiRequest<{ schedule: LiveSchedule }>(
    `${schedulePath(id)}/reminder`,
    { method: 'PUT', body: JSON.stringify({ viewerProfile, enabled }) },
  );
}
export function prepareLiveSchedule(id: string) {
  return apiClient.post<LiveConnection>(`${schedulePath(id)}/prepare`, {});
}

export function getLiveRecording(
  id: string,
  profile?: GroupProfileRef | null,
  signal?: AbortSignal,
) {
  return apiClient.get<{ recording: LiveRecording }>(
    `${recordingPath(id)}${profileQuery(profile)}`,
    { signal },
  );
}
export function startLiveRecording(id: string) {
  return apiClient.post<{ recording: LiveRecording }>(
    `${recordingPath(id)}/start`,
    {},
  );
}
export function changeLiveRecording(
  id: string,
  disposition: 'private' | 'published' | 'discarded',
) {
  return apiRequest<{ recording: LiveRecording }>(recordingPath(id), {
    method: 'PUT',
    body: JSON.stringify({ disposition }),
  });
}
export function loadLiveViewers(id: string, viewer?: GroupProfileRef | null) {
  return apiClient.get<{
    items: {
      userId: string;
      displayName: string;
      restricted: boolean;
      removed: boolean;
    }[];
  }>(`${sessionPath(id)}/viewers${profileQuery(viewer)}`);
}

export type LiveGuest = {
  userId: string;
  displayName: string;
  status: 'requested' | 'invited' | 'approved' | 'active' | 'removed';
  isSelf: boolean;
};
export type LiveGuestAction =
  | 'request'
  | 'invite'
  | 'approve'
  | 'activate'
  | 'remove';
const guestsPath = (id: string) =>
  `${programming}/guests/${encodeURIComponent(id)}`;
export function getLiveGuests(
  id: string,
  viewer?: GroupProfileRef,
  signal?: AbortSignal,
) {
  return apiClient.get<{ enabled: boolean; items: LiveGuest[] }>(
    `${guestsPath(id)}${profileQuery(viewer)}`,
    { signal },
  );
}
export function changeLiveGuest(
  id: string,
  action: LiveGuestAction,
  viewerProfile?: GroupProfileRef,
  userId?: string,
) {
  return apiClient.post<{ ok: true }>(guestsPath(id), {
    action,
    viewerProfile,
    userId,
  });
}
