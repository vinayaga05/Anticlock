import { useMemo } from 'react';
import type {
  CreateGroupRequest,
  ChatAttachment,
  GroupAttachment,
  GroupManagementRequest,
  GroupMessage,
  GroupMessagePage,
  GroupMessageReaders,
  GroupMessageReactionSummary,
  GroupMessageReactionType,
  GroupProfileRef,
  GroupSummary,
  SendGroupMessageRequest,
} from '@anticlock/contracts';
import {
  ApiError,
  apiClient,
  apiRequest,
  getApiToken,
} from '@/shared/api/client';
import { getApiBaseUrl } from '@/shared/api/config';
import { useActiveProfile } from '@/shared/publishing/useActiveProfile';
import { identityProfileType } from '@/shared/publishing/publisherSelection';
import type { ImageURISource } from 'react-native';

export type GroupViewer = GroupProfileRef;
export type GroupUpload = {
  uri: string;
  name: string;
  type: string;
  caption?: string;
  durationMs?: number;
  thumbnailUri?: string;
  fileSize?: number;
  mediaKind?: ChatAttachment['kind'];
};
type WithoutViewer<T> = T extends { viewerProfile: GroupViewer }
  ? Omit<T, 'viewerProfile'>
  : never;

const basePath = '/v1/messages/groups';
const groupPath = (id: string) => `${basePath}/${encodeURIComponent(id)}`;

export const profileKey = (profile: GroupViewer) =>
  `${profile.type}:${profile.id}`;

export function useGroupViewer(override?: GroupViewer) {
  const { active, isLoading } = useActiveProfile();
  const id = override?.id ?? active?.id;
  const type =
    override?.type ?? (active ? identityProfileType(active) : undefined);
  const viewer = useMemo(() => (id && type ? { id, type } : null), [id, type]);
  return {
    viewer,
    isLoading: !override && isLoading,
  };
}

function viewerParams(profile: GroupViewer) {
  return new URLSearchParams({
    profileId: profile.id,
    profileType: profile.type,
  });
}

export function groupMediaSource(
  viewer: GroupViewer,
  conversationId: string,
  attachmentId: string,
  thumbnail = false,
): ImageURISource | undefined {
  const token = getApiToken();
  return token
    ? {
        uri: `${getApiBaseUrl()}${groupPath(
          conversationId,
        )}/media/${encodeURIComponent(attachmentId)}?${viewerParams(viewer)}${thumbnail ? '&thumbnail=1' : ''}`,
        headers: {
          Authorization: `Bearer ${token}`,
          'Cache-Control': 'no-store',
        },
        cache: 'reload',
      }
    : undefined;
}

export function createGroupChatId(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, digit => {
    const value = Math.floor(Math.random() * 16);
    return (digit === 'x' ? value : (value & 3) | 8).toString(16);
  });
}

export function groupAccessUnavailable(error: unknown) {
  return (
    error instanceof ApiError &&
    (error.code === 'group_unavailable' ||
      error.code === 'forbidden' ||
      error.status === 410)
  );
}

export function groupErrorMessage(error: unknown) {
  return error instanceof Error && error.message
    ? error.message
    : 'Something went wrong. Please try again.';
}

export const groupChatClient = {
  details: (id: string, viewer: GroupViewer, signal?: AbortSignal) =>
    apiClient.get<{ group: GroupSummary }>(
      `${groupPath(id)}?${viewerParams(viewer)}`,
      { signal },
    ),
  history: (
    id: string,
    viewer: GroupViewer,
    options: { before?: number; after?: number; signal?: AbortSignal } = {},
  ) => {
    const params = viewerParams(viewer);
    if (options.before !== undefined)
      params.set('before', String(options.before));
    if (options.after !== undefined) params.set('after', String(options.after));
    return apiClient.get<GroupMessagePage>(
      `${groupPath(id)}/messages?${params}`,
      { signal: options.signal },
    );
  },
  reactionsForMessages: (
    id: string,
    viewer: GroupViewer,
    messageIds: readonly string[],
    signal?: AbortSignal,
  ) => {
    const params = viewerParams(viewer);
    for (const messageId of messageIds) params.append('messageId', messageId);
    return apiClient.get<{
      reactions: Record<string, GroupMessageReactionSummary>;
    }>(`${groupPath(id)}/reactions?${params}`, { signal });
  },
  messageReaders: (id: string, messageId: string, viewer: GroupViewer, signal?: AbortSignal) =>
    apiClient.get<GroupMessageReaders>(
      `${groupPath(id)}/messages/${encodeURIComponent(messageId)}/readers?${viewerParams(viewer)}`,
      { signal },
    ),
  setReaction: (
    id: string,
    messageId: string,
    viewerProfile: GroupViewer,
    reaction: GroupMessageReactionType | null,
  ) =>
    apiRequest<{ reaction: GroupMessageReactionSummary }>(
      `${groupPath(id)}/messages/${encodeURIComponent(messageId)}/reaction`,
      { method: 'PUT', body: JSON.stringify({ viewerProfile, reaction }) },
    ),
  create: (
    viewerProfile: GroupViewer,
    input: WithoutViewer<CreateGroupRequest>,
    signal?: AbortSignal,
  ) =>
    apiClient.post<{ group: GroupSummary; message: GroupMessage | null }>(
      basePath,
      { viewerProfile, ...input },
      { signal },
    ),
  send: (
    id: string,
    viewerProfile: GroupViewer,
    message: WithoutViewer<SendGroupMessageRequest>,
  ) =>
    apiClient.post<{ message: GroupMessage; joinedSequence: number }>(
      `${groupPath(id)}/messages`,
      { viewerProfile, ...message },
    ),
  read: (id: string, viewerProfile: GroupViewer, sequence: number) =>
    apiClient.post<{ unreadCount: number }>(`${groupPath(id)}/read`, {
      viewerProfile,
      sequence,
    }),
  manage: (
    id: string,
    viewerProfile: GroupViewer,
    action: WithoutViewer<GroupManagementRequest>,
  ) =>
    apiClient.post<{ group: GroupSummary | null }>(`${groupPath(id)}/manage`, {
      viewerProfile,
      ...action,
    }),
  respond: (
    id: string,
    viewerProfile: GroupViewer,
    action: 'accept' | 'decline',
  ) =>
    apiClient.post<{ group: GroupSummary | null }>(
      `${basePath}/requests/${encodeURIComponent(id)}`,
      { viewerProfile, action },
    ),
  upload: (viewer: GroupViewer, media: GroupUpload, signal?: AbortSignal) => {
    const form = new FormData();
    form.append('profileId', viewer.id);
    form.append('profileType', viewer.type);
    form.append('file', media as unknown as Blob);
    return apiRequest<{ attachment: GroupAttachment }>(
      `${basePath}/uploads`,
      { method: 'POST', body: form, signal },
      45_000,
    );
  },
};
