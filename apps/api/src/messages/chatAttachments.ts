import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { and, asc, eq, gt, inArray, isNull, lt, sql } from 'drizzle-orm';
import { MAX_CHAT_ATTACHMENT_BYTES, type ChatAttachment, type ChatUploadSessionRequest, type GroupProfileRef } from '@anticlock/contracts';
import { db } from '../db/client.js';
import { groupAttachments } from '../db/groupChatSchema.js';
import { ApiError } from '../lib/httpError.js';
import { mediaFileRange, mediaFileResponse } from '../lib/mediaFileResponse.js';
import { createStorage } from '../media/MediaService.js';
import { detectMimeFromMagic } from '../media/validateUpload.js';
import { deriveVoiceWaveform } from './voiceWaveform.js';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
type AttachmentRow = typeof groupAttachments.$inferSelect;
type Owner = { userId: string; ref: GroupProfileRef };
const privateBucket = 'private-documents';
const uploadLifetimeMs = 24 * 60 * 60 * 1000;
const originalKey = (id: string) => `chat/${id}/original`;
const thumbnailKey = (id: string) => `chat/${id}/thumbnail.jpg`;
const storage = createStorage();
const runFFmpeg = promisify(execFile);

function uploadUnavailable() {
  return new ApiError(404, 'chat_upload_unavailable', 'This upload is no longer available.');
}

const unbound = and(isNull(groupAttachments.groupId), isNull(groupAttachments.directShareId));
const fresh = () => gt(groupAttachments.createdAt, new Date(Date.now() - uploadLifetimeMs));
const ownedBy = (owner: Owner) => and(
  eq(groupAttachments.ownerUserId, owner.userId),
  eq(groupAttachments.ownerProfileId, owner.ref.id),
  eq(groupAttachments.ownerProfileType, owner.ref.type),
);

export const chatAttachmentFields = {
  id: groupAttachments.id, kind: groupAttachments.kind, name: groupAttachments.name,
  mimeType: groupAttachments.mimeType, size: groupAttachments.size, caption: groupAttachments.caption,
  durationMs: groupAttachments.durationMs,
  waveform: groupAttachments.waveform,
  hasThumbnail: sql<boolean>`${groupAttachments.thumbnailKey} IS NOT NULL`,
};

export function chatAttachmentRecord(row: AttachmentRow): ChatAttachment {
  const { id, kind, name, mimeType, size, caption, durationMs, thumbnailKey, waveform } = row;
  return { id, kind, name, mimeType, size, caption, durationMs, hasThumbnail: Boolean(thumbnailKey), ...(waveform ? { waveform } : {}) };
}

export async function createChatUpload(owner: Owner, input: ChatUploadSessionRequest) {
  return db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`group-uploads:${owner.userId}`}, 0))`);
    const [existing] = await tx.select().from(groupAttachments).where(and(
      eq(groupAttachments.ownerUserId, owner.userId), eq(groupAttachments.clientUploadId, input.uploadId),
    ));
    if (existing) {
      if (existing.ownerProfileId !== owner.ref.id || existing.ownerProfileType !== owner.ref.type) throw uploadUnavailable();
      if (existing.createdAt.getTime() <= Date.now() - uploadLifetimeMs) throw uploadUnavailable();
      return { id: existing.id, attachment: existing.uploadStatus === 'ready' ? chatAttachmentRecord(existing) : null };
    }
    const [count] = await tx.select({ count: sql<number>`count(*)::int` }).from(groupAttachments)
      .where(and(eq(groupAttachments.ownerUserId, owner.userId), unbound, fresh()));
    if ((count?.count ?? 0) >= 48) throw new ApiError(429, 'chat_upload_limit', 'Send your staged attachments or try again later.');
    const [row] = await tx.insert(groupAttachments).values({
      id: randomUUID(), ownerUserId: owner.userId, ownerProfileId: owner.ref.id, ownerProfileType: owner.ref.type,
      clientUploadId: input.uploadId, uploadStatus: 'pending',
      name: input.name.replace(/[\x00-\x1f\x7f\\/]/g, '_').trim().slice(0, 180) || 'Attachment',
      mimeType: input.mimeType.toLowerCase(), kind: input.kind ?? 'file',
      expectedSize: input.size, size: input.size ?? 1, durationMs: input.durationMs,
    }).returning({ id: groupAttachments.id });
    return { id: row!.id, attachment: null };
  });
}

function fileType(data: Buffer, declared: string, requested: ChatAttachment['kind']) {
  const detected = detectMimeFromMagic(data);
  const signature = data.toString('ascii', 0, 4);
  const wave = signature === 'RIFF' && data.toString('ascii', 8, 12) === 'WAVE';
  const mp3 = data.toString('ascii', 0, 3) === 'ID3' || (data[0] === 0xff && ((data[1] ?? 0) & 0xe0) === 0xe0);
  const webm = data.subarray(0, 4).toString('hex') === '1a45dfa3';
  const mp4Audio = detected === 'video/mp4' && (declared.startsWith('audio/') || requested === 'voice_note');
  const audio = mp4Audio ? 'audio/mp4'
    : wave ? 'audio/wav'
    : signature === 'OggS' ? 'audio/ogg'
    : signature === 'fLaC' ? 'audio/flac'
    : webm && declared === 'audio/webm' ? 'audio/webm'
    : mp3 && declared === 'audio/aac' ? 'audio/aac'
    : mp3 && declared.startsWith('audio/') ? 'audio/mpeg' : null;
  const media = audio ? { kind: requested === 'voice_note' ? 'voice_note' as const : 'audio' as const, mimeType: audio }
    : detected?.startsWith('image/') ? { kind: 'image' as const, mimeType: detected }
    : detected === 'video/mp4' || webm ? { kind: 'video' as const, mimeType: webm ? 'video/webm' : declared === 'video/quicktime' ? declared : 'video/mp4' }
    : { kind: 'file' as const, mimeType: detected === 'application/pdf' ? detected : 'application/octet-stream' };
  if (requested !== 'file' && media.kind !== requested) {
    throw new ApiError(400, 'chat_attachment_type', 'The selected file does not match its media type.');
  }
  return media;
}

async function makeThumbnail(data: Buffer, kind: ChatAttachment['kind']) {
  if (kind !== 'image' && kind !== 'video') return null;
  const directory = await mkdtemp(join(tmpdir(), 'knock-chat-'));
  const input = join(directory, 'upload');
  const output = join(directory, 'thumbnail.jpg');
  try {
    await writeFile(input, data, { mode: 0o600 });
    await runFFmpeg('ffmpeg', [
      '-nostdin', '-v', 'error', '-protocol_whitelist', 'file,pipe',
      '-threads', '1', '-max_pixels', '40000000', '-i', input,
      '-frames:v', '1', '-vf', 'scale=480:480:force_original_aspect_ratio=decrease',
      '-threads', '1', '-q:v', '4', output,
    ], { timeout: 12_000, maxBuffer: 128 * 1024 });
    return await readFile(output);
  } catch {
    // The original stays usable for formats the media worker cannot preview.
    return null;
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

export async function completeChatUpload(owner: Owner, id: string, file: File) {
  if (!file.size || file.size > MAX_CHAT_ATTACHMENT_BYTES) throw new ApiError(400, 'chat_attachment_size', 'Choose a non-empty file up to 40 MB.');
  return db.transaction(async tx => {
    const [row] = await tx.select().from(groupAttachments).where(and(eq(groupAttachments.id, id), ownedBy(owner), fresh())).for('update');
    if (!row || !row.clientUploadId) throw uploadUnavailable();
    if (row.uploadStatus === 'ready') return chatAttachmentRecord(row);
    if (row.expectedSize !== null && row.expectedSize !== file.size) {
      throw new ApiError(400, 'chat_attachment_size', 'This file changed. Select it again.');
    }
    const data = Buffer.from(await file.arrayBuffer());
    const media = fileType(data, row.mimeType, row.kind);
    const thumbnail = await makeThumbnail(data, media.kind);
    const waveform = media.kind === 'voice_note' ? await deriveVoiceWaveform(data) : null;
    const key = originalKey(id);
    await storage.putObject({ bucket: privateBucket, key, body: data, contentType: media.mimeType });
    const previewKey = thumbnail ? thumbnailKey(id) : null;
    if (thumbnail && previewKey) await storage.putObject({ bucket: privateBucket, key: previewKey, body: thumbnail, contentType: 'image/jpeg' });
    const [ready] = await tx.update(groupAttachments).set({
      ...media, uploadStatus: 'ready', objectKey: key, thumbnailKey: previewKey, size: data.byteLength, waveform,
    }).where(eq(groupAttachments.id, id)).returning();
    return chatAttachmentRecord(ready!);
  });
}

export async function bindChatAttachments(
  tx: Transaction, owner: Owner, ids: string[], captions: Record<string, string> | undefined,
  target: { groupId: string; messageId: string | null } | { directShareId: string },
) {
  const attached: ChatAttachment[] = [];
  for (const id of [...ids].sort()) {
    const [row] = await tx.update(groupAttachments).set({
      ...target, position: ids.indexOf(id), caption: captions?.[id] || null,
    }).where(and(
      eq(groupAttachments.id, id), ownedBy(owner), unbound, fresh(), eq(groupAttachments.uploadStatus, 'ready'),
      'groupId' in target && target.messageId === null
        ? and(eq(groupAttachments.kind, 'image'), lt(groupAttachments.size, 5 * 1024 * 1024 + 1)) : undefined,
    )).returning();
    if (!row) throw new ApiError(400, 'group_attachment_unavailable', 'Choose the attachment again.');
    attached.push(chatAttachmentRecord(row));
  }
  return attached;
}

export async function chatAttachmentResponse(row: AttachmentRow, request: Request, thumbnail: boolean) {
  if (thumbnail && !row.thumbnailKey) throw uploadUnavailable();
  const headers = {
    'Content-Type': thumbnail ? 'image/jpeg' : row.kind === 'file' ? 'application/octet-stream' : row.mimeType,
    'Content-Disposition': row.kind === 'file' && !thumbnail ? 'attachment' : 'inline',
    'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'private, no-store',
  };
  if (!thumbnail && row.objectKey) {
    const { range, ...init } = mediaFileRange(row.size, request, headers);
    if (request.method === 'HEAD' || init.status === 416) return new Response(null, init);
    const bytes = await storage.getObjectBuffer({ bucket: privateBucket, key: row.objectKey, range });
    return new Response(bytes, init);
  }
  const bytes = thumbnail && row.thumbnailKey
    ? await storage.getObjectBuffer({ bucket: privateBucket, key: row.thumbnailKey }) : row.bytes;
  if (!bytes) throw uploadUnavailable();
  return mediaFileResponse(bytes, request, headers);
}

export function startChatUploadCleanupJob() {
  const cleanup = () => db.transaction(async tx => {
    const stale = and(unbound, lt(groupAttachments.createdAt, new Date(Date.now() - uploadLifetimeMs)));
    const rows = await tx.select({ id: groupAttachments.id, clientUploadId: groupAttachments.clientUploadId })
      .from(groupAttachments).where(stale).orderBy(asc(groupAttachments.createdAt)).limit(30).for('update', { skipLocked: true });
    for (const row of rows) {
      if (row.clientUploadId) {
        await storage.deleteObject({ bucket: privateBucket, key: originalKey(row.id) });
        await storage.deleteObject({ bucket: privateBucket, key: thumbnailKey(row.id) });
      }
    }
    if (rows.length) await tx.delete(groupAttachments).where(inArray(groupAttachments.id, rows.map(row => row.id)));
  }).catch(() => console.error('[Chat sharing] Could not clean up expired uploads'));
  const timer = setInterval(() => void cleanup(), 15 * 60 * 1000);
  timer.unref();
  void cleanup();
}
