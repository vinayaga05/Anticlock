import { NativeModules } from 'react-native';
import type {
  Channel,
  MessageResponse,
  QueryChannelAPIResponse,
} from 'stream-chat';
import type { GroupProfileRef } from '@anticlock/contracts';
import { getApiToken } from '@/shared/api/client';
import { storage } from '@/shared/services/storage';
import { encodeFile } from './groupDocuments';

const PAGE_SIZE = 50;
const MAX_EXPORT_LENGTH = 2 * 1024 * 1024;

function historyKey(viewer: GroupProfileRef, cid: string) {
  return `direct-history:${viewer.type}:${viewer.id}:${cid}`;
}

export function readStarredMessageIds(
  viewer: GroupProfileRef,
  cid: string,
): string[] {
  try {
    const ids: unknown = JSON.parse(
      storage.getString(`${historyKey(viewer, cid)}:stars`) ?? '[]',
    );
    return Array.isArray(ids)
      ? ids.filter((id): id is string => typeof id === 'string')
      : [];
  } catch {
    return [];
  }
}

export function setMessageStar(
  viewer: GroupProfileRef,
  cid: string,
  id: string,
  starred: boolean,
) {
  const ids = new Set(readStarredMessageIds(viewer, cid));
  if (starred) ids.add(id);
  else ids.delete(id);
  storage.set(`${historyKey(viewer, cid)}:stars`, JSON.stringify([...ids]));
}

/** Call only after Stream acknowledges clearing history for the signed-in member. */
export function markDirectHistoryCleared(
  viewer: GroupProfileRef,
  cid: string,
  clearedAt: number,
) {
  storage.set(`${historyKey(viewer, cid)}:cleared`, clearedAt);
  storage.remove(`${historyKey(viewer, cid)}:stars`);
}

export function readDirectHistoryCleared(
  viewer: GroupProfileRef,
  cid: string,
): number {
  return storage.getNumber(`${historyKey(viewer, cid)}:cleared`) ?? 0;
}

export type DirectHistoryPage = {
  messages: MessageResponse[];
  before?: string;
};

export async function loadDirectHistoryPage(
  channel: Channel,
  viewer: GroupProfileRef,
  before?: string,
): Promise<DirectHistoryPage> {
  const client = channel.getClient();
  const userId = client.userID;
  const token = getApiToken();
  if (!userId || !channel.id)
    throw new Error('This conversation is unavailable.');
  await client.wsPromise;
  if (client.userID !== userId || getApiToken() !== token)
    throw new Error('Your chat session changed.');

  // Use the same authenticated channel query as the timeline. Search and
  // getMessage results alone do not establish the viewer's history boundary.
  // A read-only request avoids inserting export/search pages into the live list.
  const { messages: returned, channel: metadata } =
    await client.post<QueryChannelAPIResponse>(
      `${client.baseURL}/channels/${encodeURIComponent(
        channel.type,
      )}/${encodeURIComponent(channel.id)}/query`,
      {
        state: true,
        watch: false,
        presence: false,
        messages: { limit: PAGE_SIZE, ...(before ? { id_lt: before } : {}) },
      },
    );
  if (
    client.userID !== userId ||
    getApiToken() !== token ||
    metadata.cid !== channel.cid
  ) {
    throw new Error('Your chat session changed.');
  }
  if (metadata.frozen) throw new Error('This conversation is unavailable.');

  const clearedAt = Math.max(
    readDirectHistoryCleared(viewer, channel.cid),
    Date.parse(metadata.truncated_at ?? '') || 0,
  );
  const messages = returned
    .slice()
    .sort(
      (first, second) =>
        Date.parse(first.created_at ?? '') -
        Date.parse(second.created_at ?? ''),
    );
  const reachedBoundary = messages.some(
    message => Date.parse(message.created_at ?? '') <= clearedAt,
  );
  const visible = messages.filter(
    message =>
      message.type === 'regular' &&
      !message.deleted_at &&
      !message.deleted_for_me &&
      !message.shadowed &&
      Date.parse(message.created_at ?? '') > clearedAt,
  );
  // Use the oldest message as cursor, even if it was filtered out.
  const cursor = messages[0]?.id;
  return {
    messages: visible.reverse(),
    before:
      messages.length >= PAGE_SIZE && !reachedBoundary && cursor !== before
        ? cursor
        : undefined,
  };
}

export function directMessageText(message: MessageResponse) {
  if (message.text?.trim()) return message.text.trim();
  const shareId = (message as MessageResponse & { knock_share_id?: string })
    .knock_share_id;
  if (message.attachments?.length || shareId) return 'Attachment';
  return 'Message';
}

export async function exportDirectChat(
  channel: Channel,
  title: string,
  viewer: GroupProfileRef,
  signal?: AbortSignal,
) {
  const documents = NativeModules.KnockGroupDocuments as
    | {
        stage: (
          filename: string,
          data: string,
        ) => Promise<{ id: string; uri: string }>;
        discard: (id: string) => Promise<void>;
      }
    | undefined;
  if (!documents) throw new Error('Update Knock to export chat history.');

  const client = channel.getClient();
  const userId = client.userID;
  const token = getApiToken();
  const canContinue = () =>
    !signal?.aborted &&
    Boolean(userId) &&
    client.userID === userId &&
    getApiToken() === token;
  const lines: string[] = [];
  const seen = new Set<string>();
  let before: string | undefined;
  let length = 0;
  do {
    if (!canContinue()) return;
    const page = await loadDirectHistoryPage(channel, viewer, before);
    for (const message of page.messages) {
      if (seen.has(message.id)) continue;
      seen.add(message.id);
      const time = new Date(message.created_at ?? '').toLocaleString();
      const author = message.user?.name ?? 'Member';
      const line = `[${time}] ${author}: ${directMessageText(message)}`;
      length += line.length + 1;
      if (length > MAX_EXPORT_LENGTH)
        throw new Error('This conversation is too large to export.');
      lines.push(line);
    }
    before = page.before;
  } while (before);
  if (!canContinue()) return;
  if (!lines.length) throw new Error('There are no messages to export.');

  const { errorCodes, isErrorWithCode, saveDocuments } =
    require('@react-native-documents/picker') as typeof import('@react-native-documents/picker');
  const fileName = 'Knock chat.txt';
  const text = [`Knock chat with ${title}`, '', ...lines.reverse()].join('\n');
  const blob = new Blob([text]);
  let data: string;
  try {
    data = await encodeFile(blob);
  } finally {
    (blob as Blob & { close?: () => void }).close?.();
  }
  if (!canContinue()) return;
  const file = await documents.stage(fileName, data);
  try {
    if (canContinue()) {
      await saveDocuments({
        sourceUris: [file.uri],
        fileName,
        mimeType: 'text/plain',
        copy: true,
      });
    }
  } catch (error) {
    if (!isErrorWithCode(error) || error.code !== errorCodes.OPERATION_CANCELED)
      throw error;
  } finally {
    await documents.discard(file.id).catch(() => undefined);
  }
}
