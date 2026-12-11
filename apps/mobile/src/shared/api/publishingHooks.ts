import type { StoryStyle } from '@/shared/data/flash/storyTypes';
import type { ClipSettings } from '@anticlock/contracts';
import { publishDraftProtocol } from '@/shared/publishing/publishDraftProtocol';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest, getApiToken, ApiError } from './client';
import { getApiBaseUrl, isApiEnabled } from './config';
import { readStoredSession } from '@/shared/services/auth/authService';
import type { ClipEditMetadata } from '@/features/reels/editor/clipEditModel';
import {
  canReuseDraft,
  identityProfileType,
  type PublisherProfileType,
} from '@/shared/publishing/publisherSelection';
import { publisherSelectionStore } from '@/shared/publishing/publisherSelectionStorage';
import { invalidateAfterPublish } from '@/shared/publishing/contentQueryKeys';

/** Server-derived publisher card (never sent by the client). */
export type ContentPublisher = {
  id: string;
  type: PublisherProfileType;
  displayName: string;
  handle: string | null;
  avatarUrl: string | null;
  verified: boolean;
  businessCategory: string | null;
};

export type PublishingIdentity = {
  type: 'user' | 'provider';
  id: string;
  name: string;
  avatarUrl: string | null;
  role?: 'owner' | 'admin' | 'content_creator' | 'analyst';
  profileType?: PublisherProfileType;
  publisher?: ContentPublisher;
};

type ContentContainerInput = {
  format: 'flash' | 'story' | 'clip' | 'news';
  headline?: string;
  mediaType: 'text' | 'image' | 'video' | 'hybrid';
  caption: string;
  mediaIds?: string[];
  thumbnailMediaId?: string | null;
  hashtags?: string[];
  taggedUserIds?: string[];
  location?: {
    name: string;
    latitude?: number;
    longitude?: number;
  } | null;
  visibility: 'public' | 'followers' | 'friends' | 'community' | 'only_me';
  /** On-device edit decisions for Clips (trim, segments, music mix). */
  edit?: ClipEditMetadata;
  clipSettings?: ClipSettings;
  storyStyle?: StoryStyle;
  identity: PublishingIdentity;
};

export type ContentUploadFile = {
  kind: 'video' | 'image';
  filename: string;
  contentType: string;
  byteSize: number;
  durationMs?: number;
  width?: number;
  height?: number;
  /** Links a separate compatibility rendition to its unchanged source. */
  sourceMediaId?: string;
  /**
   * A picker-owned local URI. Keeping the file native lets Android stream it
   * through its content resolver instead of copying a video through JS.
   */
  localUri?: string;
  /** Used by non-native picker adapters when a local URI is unavailable. */
  bytes?: ArrayBuffer;
};

/** Thrown when the creator cancels an in-flight upload. */
export class UploadCancelledError extends Error {
  constructor() {
    super('Upload cancelled');
    this.name = 'UploadCancelledError';
  }
}

export type UploadOptions = {
  /** Aborts the byte transfer (and any later step) when signalled. */
  signal?: AbortSignal;
  /** 0..1 fraction of the file sent, when the platform reports it. */
  onProgress?: (fraction: number) => void;
};

function throwIfCancelled(signal?: AbortSignal) {
  if (signal?.aborted) throw new UploadCancelledError();
}

function requireSession() {
  const session = readStoredSession();
  if (!session?.token) throw new Error('Please sign in to publish.');
  return session;
}

function contextHeaders(identity: PublishingIdentity) {
  return {
    'X-Anticlock-Context-Type': identity.type,
    'X-Anticlock-Context-ID': identity.id,
  };
}

/** A bearer token is valid only for the configured API origin, never R2. */
function isLocalContentUploadUrl(uploadUrl: string) {
  try {
    const upload = new URL(uploadUrl);
    const api = new URL(getApiBaseUrl());
    return (
      upload.origin === api.origin &&
      upload.pathname.startsWith('/v1/content/uploads/')
    );
  } catch {
    return false;
  }
}

function isNativeLocalMediaUri(value: string | undefined): value is string {
  return Boolean(value && /^(file|content):\/\//i.test(value));
}

/**
 * React Native's normal fetch implementation serializes ArrayBuffers through
 * JS. XMLHttpRequest supports its native `{ uri }` request body instead,
 * which uses the platform file/content resolver for a raw PUT upload.
 */
function putNativeMediaFile(
  uploadUrl: string,
  headers: Headers,
  file: Pick<ContentUploadFile, 'localUri' | 'contentType' | 'filename'>,
  options: UploadOptions = {},
): Promise<number> {
  if (!isNativeLocalMediaUri(file.localUri)) {
    return Promise.reject(
      new Error('The selected media file is no longer available.'),
    );
  }

  const { signal, onProgress } = options;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new UploadCancelledError());
      return;
    }
    const request = new XMLHttpRequest();
    const onAbortSignal = () => request.abort();
    signal?.addEventListener('abort', onAbortSignal);
    const done = () => signal?.removeEventListener('abort', onAbortSignal);
    request.open('PUT', uploadUrl);
    request.timeout = 120_000;
    headers.forEach((value, name) => request.setRequestHeader(name, value));
    if (onProgress && request.upload) {
      request.upload.onprogress = event => {
        if (event.lengthComputable && event.total > 0) {
          onProgress(Math.min(1, event.loaded / event.total));
        }
      };
    }
    request.onload = () => {
      done();
      resolve(request.status);
    };
    request.onerror = () => {
      done();
      reject(new Error('Upload failed. Check your connection and try again.'));
    };
    request.ontimeout = () => {
      done();
      reject(new Error('Upload timed out. Please try again.'));
    };
    request.onabort = () => {
      done();
      reject(new UploadCancelledError());
    };
    request.send({
      uri: file.localUri,
      type: file.contentType,
      name: file.filename,
    });
  });
}

/** Cloudflare Stream basic direct uploads require multipart POST `file`. */
function postNativeMediaFile(
  uploadUrl: string,
  headers: Headers,
  fieldName: string,
  file: Pick<ContentUploadFile, 'localUri' | 'contentType' | 'filename'>,
  options: UploadOptions = {},
): Promise<number> {
  if (!isNativeLocalMediaUri(file.localUri)) {
    return Promise.reject(
      new Error('The selected media file is no longer available.'),
    );
  }

  const { signal, onProgress } = options;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new UploadCancelledError());
      return;
    }
    const request = new XMLHttpRequest();
    const onAbortSignal = () => request.abort();
    signal?.addEventListener('abort', onAbortSignal);
    const done = () => signal?.removeEventListener('abort', onAbortSignal);
    request.open('POST', uploadUrl);
    request.timeout = 120_000;
    // Let React Native set the multipart boundary itself.
    headers.forEach((value, name) => {
      if (name.toLowerCase() !== 'content-type') {
        request.setRequestHeader(name, value);
      }
    });
    if (onProgress && request.upload) {
      request.upload.onprogress = event => {
        if (event.lengthComputable && event.total > 0) {
          onProgress(Math.min(1, event.loaded / event.total));
        }
      };
    }
    request.onload = () => {
      done();
      resolve(request.status);
    };
    request.onerror = () => {
      done();
      reject(new Error('Upload failed. Check your connection and try again.'));
    };
    request.ontimeout = () => {
      done();
      reject(new Error('Upload timed out. Please try again.'));
    };
    request.onabort = () => {
      done();
      reject(new UploadCancelledError());
    };
    const form = new FormData();
    form.append(fieldName, {
      uri: file.localUri,
      type: file.contentType,
      name: file.filename,
    } as unknown as Blob);
    request.send(form);
  });
}

/**
 * Uploads one creator-selected video or custom cover, then returns the media
 * id to put into `usePublishContentMutation`. This keeps direct R2 uploads
 * out of the API process while local development uses the same mobile-auth
 * endpoint transparently.
 */
export async function uploadContentMedia(
  identity: PublishingIdentity,
  file: ContentUploadFile,
  visibility: ContentContainerInput['visibility'],
  /** Server draft this upload belongs to (moves it to `uploading`). */
  draftId?: string,
  options: UploadOptions = {},
): Promise<string> {
  const session = requireSession();
  throwIfCancelled(options.signal);
  if (!isApiEnabled) {
    throw new ApiError(
      0,
      'api_disabled',
      'Configure the API before uploading media.',
    );
  }
  const headers = contextHeaders(identity);
  const created = await apiRequest<{
    upload: {
      sessionId: string;
      mediaId: string;
      uploadUrl: string;
      headers: Record<string, string>;
      method?: 'PUT' | 'POST';
      fieldName?: string;
      provider?: string;
    };
  }>('/v1/content/uploads', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      kind: file.kind,
      filename: file.filename,
      contentType: file.contentType,
      byteSize: file.byteSize,
      durationMs: file.durationMs,
      width: file.width,
      height: file.height,
      ...(file.sourceMediaId ? { sourceMediaId: file.sourceMediaId } : {}),
      visibility,
      ...(draftId ? { draftId } : {}),
    }),
  });
  throwIfCancelled(options.signal);
  const uploadHeaders = new Headers(created.upload.headers);
  // Local storage uses an authenticated API endpoint; a presigned R2 URL
  // must receive exactly its signed headers, so never attach the JWT there.
  if (isLocalContentUploadUrl(created.upload.uploadUrl)) {
    uploadHeaders.set(
      'Authorization',
      `Bearer ${session.token ?? getApiToken() ?? ''}`,
    );
  }
  const usesMultipartPost = created.upload.method === 'POST';
  const status = isNativeLocalMediaUri(file.localUri)
    ? usesMultipartPost
      ? await postNativeMediaFile(
          created.upload.uploadUrl,
          uploadHeaders,
          created.upload.fieldName ?? 'file',
          file,
          options,
        )
      : await putNativeMediaFile(
          created.upload.uploadUrl,
          uploadHeaders,
          file,
          options,
        )
    : await (async () => {
        if (!file.bytes) {
          throw new Error(
            'The selected media could not be read. Please choose it again.',
          );
        }
        let body: any = file.bytes;
        if (usesMultipartPost) {
          const form = new FormData();
          (form.append as any)(
            created.upload.fieldName ?? 'file',
            new Blob([file.bytes as any]),
            file.filename,
          );
          body = form;
          uploadHeaders.delete('content-type');
        }
        const put = await fetch(created.upload.uploadUrl, {
          method: usesMultipartPost ? 'POST' : 'PUT',
          headers: uploadHeaders,
          body,
          signal: options.signal,
        });
        options.onProgress?.(1);
        return put.status;
      })();
  if (status < 200 || status >= 300) {
    throw new ApiError(
      status,
      'upload_failed',
      'Video upload failed. Please try again.',
    );
  }
  throwIfCancelled(options.signal);
  await apiRequest(`/v1/content/uploads/${created.upload.sessionId}/complete`, {
    method: 'POST',
    headers,
    body: JSON.stringify({}),
  });
  return created.upload.mediaId;
}

export function usePublishingIdentitiesQuery() {
  const session = readStoredSession();
  return useQuery({
    queryKey: [
      'publishing',
      'identities',
      isApiEnabled ? 'api' : 'local',
      session?.user.id,
    ],
    queryFn: async (): Promise<PublishingIdentity[]> => {
      const current = requireSession().user;
      if (!isApiEnabled) {
        return [
          {
            type: 'user',
            id: current.id,
            name: current.displayName,
            avatarUrl: current.avatarUrl ?? null,
          },
        ];
      }
      const response = await apiRequest<{ identities: PublishingIdentity[] }>(
        '/v1/content/identities',
      );
      return response.identities;
    },
    enabled: Boolean(session),
  });
}

type DraftResponse = {
  draft: {
    id: string;
    contentStatus: string;
    publisherProfileId: string;
    publisherProfileType: PublisherProfileType;
  };
};

const OPEN_DRAFT_STATUSES = new Set([
  'draft',
  'uploading',
  'processing',
  'failed',
]);

type DraftSeed = Pick<
  ContentContainerInput,
  'format' | 'mediaType' | 'caption' | 'headline' | 'visibility' | 'identity' | 'storyStyle' | 'clipSettings'
>;

/**
 * Step 2 of the publish flow: a server draft that fixes owner + publisher
 * before any upload. The draft id is persisted per format so a retry after
 * a failed upload/publish (or an app relaunch) continues the same draft
 * instead of resetting the profile.
 */
export async function ensureContentDraft(seed: DraftSeed): Promise<string> {
  requireSession();
  const { identity, format, visibility } = seed;
  const persisted = publisherSelectionStore.loadDraft(format);
  if (persisted && canReuseDraft(persisted, identity, visibility)) {
    try {
      const existing = await apiRequest<DraftResponse>(
        `/v1/content/drafts/${persisted.draftId}`,
      );
      if (
        OPEN_DRAFT_STATUSES.has(existing.draft.contentStatus) &&
        existing.draft.publisherProfileId === identity.id
      ) {
        return existing.draft.id;
      }
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 404) throw error;
    }
  } else if (persisted) {
    // The creator switched profile/visibility: the old draft's publisher is
    // immutable, so discard it (best effort) and start a new one.
    apiRequest(`/v1/content/drafts/${persisted.draftId}`, {
      method: 'DELETE',
    }).catch(() => undefined);
  }
  const created = await apiRequest<DraftResponse>('/v1/content/drafts', {
    method: 'POST',
    body: JSON.stringify({
      contentType: format,
      publisherProfileId: identity.id,
      publisherProfileType: identityProfileType(identity),
      visibility,
      metadata: {
        mediaType: seed.mediaType,
        caption: seed.caption,
        ...(seed.headline !== undefined ? { headline: seed.headline } : {}),
        ...(seed.storyStyle ? { storyStyle: seed.storyStyle } : {}),
        ...(seed.clipSettings ? { clipSettings: seed.clipSettings } : {}),
      },
    }),
  });
  publisherSelectionStore.saveDraft({
    format,
    draftId: created.draft.id,
    publisherProfileId: created.draft.publisherProfileId,
    publisherProfileType: created.draft.publisherProfileType,
    visibility,
  });
  return created.draft.id;
}

/**
 * Discards an unpublished draft after the creator cancels. Only this draft's
 * persisted pointer is cleared, never a newer draft for the same format.
 */
export async function discardContentDraft(
  format: ContentContainerInput['format'],
  draftId: string,
): Promise<void> {
  publisherSelectionStore.clearDraft(format, draftId);
  await apiRequest(`/v1/content/drafts/${draftId}`, { method: 'DELETE' }).catch(
    () => undefined,
  );
}

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export type PublishContentInput = ContentContainerInput & {
  /** Draft created by `ensureContentDraft` before uploading media. */
  draftId?: string;
};

export type PublishContentResult = {
  post: { id: string; format: string; contentStatus: string };
} | null;

async function publishViaDraft(
  input: PublishContentInput,
): Promise<NonNullable<PublishContentResult>> {
  const { identity, draftId: givenDraftId, ...body } = input;
  const draftId = givenDraftId ?? (await ensureContentDraft(input));
  return publishDraftProtocol({
    update: () =>
      apiRequest<DraftResponse>(`/v1/content/drafts/${draftId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          mediaIds: body.mediaIds ?? [],
          thumbnailMediaId: body.thumbnailMediaId ?? null,
          visibility: body.visibility,
          metadata: {
            mediaType: body.mediaType,
            caption: body.caption,
            ...(body.headline !== undefined ? { headline: body.headline } : {}),
            hashtags: body.hashtags ?? [],
            taggedUserIds: body.taggedUserIds ?? [],
            location: body.location ?? null,
            ...(body.edit ? { edit: body.edit } : {}),
            ...(body.storyStyle ? { storyStyle: body.storyStyle } : {}),
            ...(body.clipSettings ? { clipSettings: body.clipSettings } : {}),
          },
        }),
      }),
    publish: () =>
      apiRequest<NonNullable<PublishContentResult>>(
        `/v1/content/drafts/${draftId}/publish`,
        {
          method: 'POST',
          body: JSON.stringify({ publisherProfileId: identity.id }),
        },
      ),
    acknowledged: () =>
      publisherSelectionStore.clearDraft(input.format, draftId),
    wait: sleep,
  });
}

/**
 * Draft-first publish: draft (owner + publisher) → attach media/metadata →
 * publish. On success every surface that can show the new post is
 * invalidated (feed, publishing profile + counts, "My Content").
 */
export function usePublishContentMutation() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (
      input: PublishContentInput,
    ): Promise<PublishContentResult> => {
      if (!isApiEnabled) return null;
      return publishViaDraft(input);
    },
    onSuccess: (_result, input) => {
      // Publication is acknowledged by the server. Feed refresh must not hold
      // the composer open or turn a successful publish into a failed retry.
      void invalidateAfterPublish(queryClient, {
        format: input.format,
        mediaType: input.mediaType,
        publisherProfileId: input.identity.id,
        publisherProfileType: identityProfileType(input.identity),
      }).catch(() => undefined);
    },
  });
}
