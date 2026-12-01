import { and, eq, isNull, lt, sql } from 'drizzle-orm';
import type { GroupAttachment } from '@anticlock/contracts';
import { db } from '../db/client.js';
import { groupAttachments } from '../db/schema.js';
import { ApiError } from '../lib/httpError.js';
import { detectMimeFromMagic } from '../media/validateUpload.js';
import type { GroupViewer } from './GroupChatService.js';

export const MAX_GROUP_UPLOAD_BYTES = 12 * 1024 * 1024;
export const GROUP_UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;

function expiredUploads() {
  return and(isNull(groupAttachments.groupId), lt(groupAttachments.createdAt, new Date(Date.now() - GROUP_UPLOAD_TTL_MS)));
}

function mediaType(bytes: Buffer, declared: string): Pick<GroupAttachment, 'kind' | 'mimeType'> {
  const detected = detectMimeFromMagic(bytes);
  if (detected?.startsWith('image/')) return { kind: 'image', mimeType: detected };
  if (detected === 'video/mp4') {
    if (declared === 'audio/mp4' || declared === 'audio/m4a' || declared === 'audio/x-m4a') return { kind: 'audio', mimeType: 'audio/mp4' };
    return { kind: 'video', mimeType: declared === 'video/quicktime' ? declared : detected };
  }
  if (declared === 'audio/mpeg' && (bytes.subarray(0, 3).toString() === 'ID3' || (bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0))) {
    return { kind: 'audio', mimeType: 'audio/mpeg' };
  }
  if ((declared === 'video/webm' || declared === 'audio/webm') && bytes.subarray(0, 4).toString('hex') === '1a45dfa3') {
    return { kind: declared === 'video/webm' ? 'video' : 'audio', mimeType: declared };
  }
  return { kind: 'file', mimeType: detected ?? 'application/octet-stream' };
}

export async function stageGroupUpload(viewer: GroupViewer, file: File): Promise<GroupAttachment> {
  if (!file.size || file.size > MAX_GROUP_UPLOAD_BYTES) {
    throw new ApiError(400, 'group_attachment_size', 'Choose a non-empty file that is 12 MB or smaller.');
  }
  const bytes = Buffer.from(await file.arrayBuffer());
  const { kind, mimeType } = mediaType(bytes, file.type.toLowerCase());
  const name = file.name.replace(/[\x00-\x1f\x7f\\/]/g, '_').trim().slice(0, 180) || 'Attachment';

  return db.transaction(async tx => {
    const key = `group-uploads:${viewer.userId}`;
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
    const stagedByViewer = and(eq(groupAttachments.ownerUserId, viewer.userId), isNull(groupAttachments.groupId), isNull(groupAttachments.directShareId));
    await tx.delete(groupAttachments).where(and(stagedByViewer, expiredUploads(), isNull(groupAttachments.clientUploadId)));
    const [staged] = await tx.select({ count: sql<number>`count(*)::int` }).from(groupAttachments).where(stagedByViewer);
    if (staged!.count >= 24) throw new ApiError(429, 'group_attachment_limit', 'Too many unfinished uploads. Send your drafts or try again later.');
    const [attachment] = await tx.insert(groupAttachments).values({
      ownerUserId: viewer.userId, ownerProfileId: viewer.ref.id, ownerProfileType: viewer.ref.type, bytes, kind, mimeType, name, size: bytes.length,
    }).returning({
      id: groupAttachments.id, kind: groupAttachments.kind, mimeType: groupAttachments.mimeType, name: groupAttachments.name, size: groupAttachments.size,
    });
    return attachment!;
  });
}
