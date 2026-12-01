import type { ChatAttachment, ChatMessageInput, DirectChatShare, GroupProfileRef } from '@anticlock/contracts';
import type { ImageURISource } from 'react-native';
import { ApiError, apiClient, getApiToken } from '@/shared/api/client';
import { getApiBaseUrl } from '@/shared/api/config';
import type { GroupUpload } from './groupChatClient';

const sharing = '/v1/messages/sharing';
const direct = (id: string) => `${sharing}/direct/${encodeURIComponent(id)}`;
function profileQuery(viewer: GroupProfileRef) {
  return new URLSearchParams({ profileId: viewer.id, profileType: viewer.type });
}

export function directMediaSource(viewer: GroupProfileRef, conversationId: string, shareId: string, attachmentId: string, thumbnail = false): ImageURISource | undefined {
  const token = getApiToken();
  if (!token) return undefined;
  return {
    uri: `${getApiBaseUrl()}${direct(conversationId)}/${encodeURIComponent(shareId)}/media/${encodeURIComponent(attachmentId)}?${profileQuery(viewer)}${thumbnail ? '&thumbnail=1' : ''}`,
    headers: { Authorization: `Bearer ${token}`, 'Cache-Control': 'no-store' },
    cache: 'reload',
  };
}

export type SharedChatPage = {
  items: {
    id: string;
    text: string;
    createdAt: string;
    attachments: ChatAttachment[];
    legacyAttachments?: { name: string; kind?: ChatAttachment['kind']; url: string; mimeType?: string; size?: number }[];
  }[];
  nextCursor: string | null;
};

export const chatSharingClient = {
  sendDirect: (conversationId: string, viewerProfile: GroupProfileRef, body: ChatMessageInput & { replyToId?: string }) =>
    apiClient.post<{ messageId: string }>(direct(conversationId), { ...body, viewerProfile }),
  directShare: (conversationId: string, shareId: string, viewer: GroupProfileRef) =>
    apiClient.get<DirectChatShare>(`${direct(conversationId)}/${encodeURIComponent(shareId)}?${profileQuery(viewer)}`),
  sharedItems: (type: 'direct' | 'group', conversationId: string, viewer: GroupProfileRef, before?: string | null) => {
    const params = profileQuery(viewer);
    if (before) params.set('before', before);
    const path = type === 'direct' ? direct(conversationId) : `/v1/messages/groups/${encodeURIComponent(conversationId)}`;
    return apiClient.get<SharedChatPage>(`${path}/shared?${params}`);
  },
};

function cancelled() {
  return new ApiError(0, 'upload_cancelled', 'Upload canceled.');
}

function sendFile(path: string, token: string, file: GroupUpload, signal: AbortSignal, onProgress: (fraction: number) => void): Promise<ChatAttachment> {
  return new Promise((resolve, reject) => {
    if (signal.aborted || getApiToken() !== token) { reject(cancelled()); return; }
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    const cleanup = () => signal.removeEventListener('abort', abort);
    xhr.open('PUT', `${getApiBaseUrl()}${path}`);
    xhr.setRequestHeader('Authorization', `Bearer ${token}`);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.timeout = 5 * 60_000;
    xhr.upload.onprogress = event => {
      if (event.lengthComputable && event.total > 0) onProgress(Math.min(0.98, event.loaded / event.total));
    };
    xhr.onload = () => {
      cleanup();
      if (getApiToken() !== token || signal.aborted) { reject(cancelled()); return; }
      try {
        const result = JSON.parse(xhr.responseText) as { attachment?: ChatAttachment; error?: { code: string; message: string } };
        if (xhr.status >= 200 && xhr.status < 300 && result.attachment) { resolve(result.attachment); return; }
        reject(new ApiError(xhr.status, result.error?.code ?? 'chat_upload_failed', result.error?.message ?? 'Could not upload the attachment.'));
      } catch { reject(new ApiError(xhr.status, 'chat_upload_failed', 'Could not upload the attachment.')); }
    };
    xhr.onerror = () => { cleanup(); reject(new ApiError(0, 'network_error', 'Could not upload the attachment. Check your connection.')); };
    xhr.ontimeout = () => { cleanup(); reject(new ApiError(0, 'request_timeout', 'The attachment upload timed out.')); };
    xhr.onabort = () => { cleanup(); reject(cancelled()); };
    const body = new FormData();
    body.append('file', { uri: file.uri, name: file.name, type: file.type } as unknown as Blob);
    signal.addEventListener('abort', abort, { once: true });
    try { xhr.send(body); } catch (error) { cleanup(); reject(error); }
  });
}

export async function uploadChatFiles(
  viewer: GroupProfileRef, files: readonly (GroupUpload & { localId: string; attachmentId?: string })[],
  signal: AbortSignal, onProgress: (fraction: number) => void, onReady: (localId: string, attachmentId: string) => void,
) {
  const token = getApiToken();
  if (!token && files.length) throw new ApiError(401, 'chat_signed_out', 'Sign in to send attachments.');
  const attachmentIds: string[] = [];
  const attachmentCaptions: Record<string, string> = {};
  for (const [index, file] of files.entries()) {
    if (signal.aborted) throw cancelled();
    let id = file.attachmentId;
    if (!id) {
      const session = await apiClient.post<{ id: string; attachment: ChatAttachment | null }>(`${sharing}/uploads`, {
        viewerProfile: viewer, uploadId: file.localId, name: file.name, mimeType: file.type,
        size: file.fileSize || undefined, kind: file.mediaKind, durationMs: file.durationMs ? Math.round(file.durationMs) : undefined,
      }, { signal });
      const ready = session.attachment ?? await sendFile(
        `${sharing}/uploads/${encodeURIComponent(session.id)}/content?${profileQuery(viewer)}`,
        token!, file, signal, fraction => onProgress((index + fraction) / files.length),
      );
      id = ready.id;
      onReady(file.localId, id);
    }
    attachmentIds.push(id);
    if (file.caption?.trim()) attachmentCaptions[id] = file.caption.trim();
    onProgress((index + 1) / files.length);
  }
  return { attachmentIds, attachmentCaptions };
}
