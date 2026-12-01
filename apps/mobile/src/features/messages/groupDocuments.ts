import { NativeModules } from 'react-native';
import { MAX_CHAT_ATTACHMENT_BYTES, type GroupAttachment } from '@anticlock/contracts';
import type { ImageURISource } from 'react-native';
import { getApiToken } from '@/shared/api/client';
import { groupMediaSource, type GroupViewer } from './groupChatClient';

type TempDocuments = {
  stage: (
    filename: string,
    data: string,
  ) => Promise<{ id: string; uri: string }>;
  discard: (id: string) => Promise<void>;
};

function encodeFile(blob: Blob): Promise<string> {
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
  return saveChatDocument(groupMediaSource(viewer, id, attachment.id), attachment, signal);
}

export async function saveChatDocument(
  source: ImageURISource | undefined,
  attachment: Pick<GroupAttachment, 'name' | 'mimeType' | 'size'>,
  signal: AbortSignal,
) {
  const documents: TempDocuments | undefined =
    NativeModules.KnockGroupDocuments;
  if (!documents) throw new Error('Update Knock to save documents.');
  const token = getApiToken();
  if (!source?.uri) throw new Error('Sign in to save this document.');
  const response = await fetch(source.uri, { headers: source.headers, signal });
  if (!response.ok) throw new Error('This document is no longer available.');
  const blob = await response.blob();
  let staged: Awaited<ReturnType<TempDocuments['stage']>> | undefined;
  const discard = () =>
    staged ? documents.discard(staged.id).catch(() => undefined) : undefined;
  const onAbort = () => {
    void discard();
  };
  signal.addEventListener('abort', onAbort, { once: true });
  try {
    if (blob.size !== attachment.size || blob.size > MAX_CHAT_ATTACHMENT_BYTES)
      throw new Error('Could not read this document.');
    const data = await encodeFile(blob);
    if (signal.aborted || getApiToken() !== token) return;
    staged = await documents.stage(attachment.name, data);
    if (signal.aborted || getApiToken() !== token) return;
    const picker = await import('@react-native-documents/picker');
    if (signal.aborted || getApiToken() !== token) return;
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
  } finally {
    signal.removeEventListener('abort', onAbort);
    (blob as Blob & { close?: () => void }).close?.();
    await discard();
  }
}
