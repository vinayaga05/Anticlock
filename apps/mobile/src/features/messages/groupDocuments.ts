import { NativeModules, PermissionsAndroid, Platform } from 'react-native';
import {
  MAX_CHAT_ATTACHMENT_BYTES,
  type GroupAttachment,
} from '@anticlock/contracts';
import type { ImageURISource } from 'react-native';
import { getApiToken } from '@/shared/api/client';
import { groupMediaSource, type GroupViewer } from './groupChatClient';

type TempDocuments = {
  stage: (
    filename: string,
    data: string,
  ) => Promise<{ id: string; uri: string }>;
  discard: (id: string) => Promise<void>;
  saveToPhotos?: (id: string, mimeType: string) => Promise<void>;
  freeTempStorage?: () => Promise<number>;
};

export function encodeFile(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read this document.'));
    reader.onload = () => {
      const data = reader.result;
      const separator = typeof data === 'string' ? data.indexOf(',') : -1;
      if (typeof data !== 'string' || separator < 0)
        reject(new Error('Could not read this document.'));
      else resolve(data.slice(separator + 1));
    };
    reader.readAsDataURL(blob);
  });
}

export async function saveGroupDocument(
  viewer: GroupViewer,
  id: string,
  attachment: GroupAttachment,
  signal: AbortSignal,
) {
  return saveChatDocument(
    groupMediaSource(viewer, id, attachment.id),
    attachment,
    signal,
  );
}

export async function saveChatDocument(
  source: ImageURISource | undefined,
  attachment: Pick<GroupAttachment, 'name' | 'mimeType' | 'size'>,
  signal: AbortSignal,
) {
  const documents: TempDocuments | undefined =
    NativeModules.KnockGroupDocuments;
  if (!documents) throw new Error('Update Knock to save documents.');
  if (!source?.uri) throw new Error('Sign in to save this document.');
  await withStagedAttachment(
    documents,
    source,
    attachment,
    signal,
    'document',
    async (staged, canContinue) => {
      const picker = await import('@react-native-documents/picker');
      if (!canContinue()) return;
      try {
        await picker.saveDocuments({
          sourceUris: [staged.uri],
          fileName: attachment.name,
          mimeType: attachment.mimeType,
          copy: true,
        });
      } catch (error) {
        if (
          !picker.isErrorWithCode(error) ||
          error.code !== picker.errorCodes.OPERATION_CANCELED
        )
          throw error;
      }
    },
  );
}

export async function saveChatMediaToPhotos(
  source: ImageURISource | undefined,
  attachment: {
    name: string;
    size?: number;
    mimeType?: string;
    kind: 'image' | 'video';
  },
  signal: AbortSignal,
) {
  const documents: TempDocuments | undefined =
    NativeModules.KnockGroupDocuments;
  if (!documents?.saveToPhotos)
    throw new Error('Update Knock to save media to Photos.');
  if (!source?.uri) throw new Error('This media is no longer available.');
  return withStagedAttachment(
    documents,
    source,
    attachment,
    signal,
    'media',
    async (staged, canContinue, responseType) => {
      const mimeType = [attachment.mimeType, responseType].find(type =>
        type?.startsWith(`${attachment.kind}/`),
      );
      if (!mimeType) throw new Error('This format cannot be saved to Photos.');
      if (Platform.OS === 'android' && Number(Platform.Version) < 29) {
        const permission = await PermissionsAndroid.request(
          PermissionsAndroid.PERMISSIONS.WRITE_EXTERNAL_STORAGE,
        );
        if (permission !== PermissionsAndroid.RESULTS.GRANTED) {
          throw new Error('Allow storage access in Settings to save media.');
        }
      }
      if (!canContinue()) return;
      await documents.saveToPhotos!(staged.id, mimeType);
      return true;
    },
  );
}

export async function freeChatTempStorage() {
  const documents: TempDocuments | undefined =
    NativeModules.KnockGroupDocuments;
  if (!documents?.freeTempStorage)
    throw new Error('Update Knock to clear temporary chat files.');
  return documents.freeTempStorage();
}

async function withStagedAttachment<Result>(
  documents: TempDocuments,
  source: ImageURISource,
  attachment: { name: string; size?: number },
  signal: AbortSignal,
  kind: 'document' | 'media',
  operation: (
    staged: Awaited<ReturnType<TempDocuments['stage']>>,
    canContinue: () => boolean,
    responseType: string,
  ) => Promise<Result>,
): Promise<Result | undefined> {
  const token = getApiToken();
  const canContinue = () => !signal.aborted && getApiToken() === token;
  const response = await fetch(source.uri!, {
    headers: source.headers,
    signal,
  });
  if (!response.ok) throw new Error(`This ${kind} is no longer available.`);
  const contentLength = Number(response.headers.get('content-length'));
  if (contentLength > MAX_CHAT_ATTACHMENT_BYTES)
    throw new Error(`Could not read this ${kind}.`);
  const blob = await response.blob();
  let staged: Awaited<ReturnType<TempDocuments['stage']>> | undefined;
  const discard = () =>
    staged ? documents.discard(staged.id).catch(() => undefined) : undefined;
  const onAbort = () => {
    void discard();
  };
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    if (
      !blob.size ||
      blob.size > MAX_CHAT_ATTACHMENT_BYTES ||
      (attachment.size !== undefined && blob.size !== attachment.size)
    ) {
      throw new Error(`Could not read this ${kind}.`);
    }
    if (!canContinue()) return;
    const data = await encodeFile(blob);
    if (!canContinue()) return;
    staged = await documents.stage(attachment.name, data);
    if (!canContinue()) return;
    const responseType = (response.headers.get('content-type') || blob.type)
      .split(';')[0]
      .trim()
      .toLowerCase();
    return await operation(staged, canContinue, responseType);
  } finally {
    signal.removeEventListener('abort', onAbort);
    (blob as Blob & { close?: () => void }).close?.();
    await discard();
  }
}
