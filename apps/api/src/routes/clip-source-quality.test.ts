import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { CreateContentUploadRequestSchema } from '@anticlock/contracts';
import { detectMimeFromMagic, sha256, validateUploadedBytes } from '../media/validateUpload.js';

const mov = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypqt  '), Buffer.alloc(200, 37)]);
it('accepts the original MOV container and keeps its checksum', () => {
  assert.equal(detectMimeFromMagic(mov), 'video/quicktime');
  assert.equal(validateUploadedBytes({ kind: 'video', expectedMime: 'video/quicktime', maxBytes: 1000, body: mov }).checksumSha256, sha256(mov));
  assert.equal(CreateContentUploadRequestSchema.safeParse({ kind: 'video', filename: '4k.mov', contentType: 'video/quicktime', byteSize: mov.length, durationMs: 5000, width: 3840, height: 2160 }).success, true);
});

const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
describe('original Clip source and separate compatible video (integration)', { skip: !testDatabaseUrl }, () => {
  let service: import('../media/MediaService.js').MediaService;
  let sql: typeof import('../db/client.js').sql;
  let directory: string;
  const owner = randomUUID();
  before(async () => {
    process.env.DATABASE_URL = testDatabaseUrl;
    process.env.MEDIA_STORAGE = 'local';
    directory = await mkdtemp(path.join(tmpdir(), 'clips-source-quality-'));
    process.env.MEDIA_LOCAL_DIR = directory;
    process.env.API_PUBLIC_URL = 'http://localhost:4000';
    // Even a legacy deployment setting must not discard new originals.
    process.env.CONTENT_VIDEO_PROVIDER = 'stream';
    const { MediaService } = await import('../media/MediaService.js');
    sql = (await import('../db/client.js')).sql;
    service = new MediaService();
  });
  after(async () => { await sql?.end(); if (directory) await rm(directory, { recursive: true, force: true }); });

  async function upload(bytes: Buffer, contentType: string, sourceMediaId?: string, visibility: 'public' | 'only_me' = 'public') {
    const target = await service.createMobileContentUploadSession(owner, { kind: 'video', filename: contentType === 'video/mp4' ? 'compatible.mp4' : 'original.mov', contentType,
      byteSize: bytes.length, durationMs: 5000, width: 3840, height: 2160, visibility, sourceMediaId });
    assert.equal(target.provider, 'local');
    await service.putMobileContentLocalContent(owner, target.sessionId, bytes);
    await service.completeMobileContentUpload(owner, target.sessionId, sha256(bytes));
    return target.mediaId;
  }

  it('promotes the original bytes unchanged and returns them ahead of a separate rendition', async () => {
    const originalId = await upload(mov, 'video/quicktime');
    const rows = await sql`SELECT storage_key, checksum_sha256, width, height FROM media_assets WHERE id = ${originalId}`;
    assert.equal(rows[0]!.checksum_sha256, sha256(mov));
    assert.equal(rows[0]!.width, 3840);
    assert.equal(rows[0]!.height, 2160);
    const object = await readFile(path.join(directory, 'public-media', rows[0]!.storage_key));
    assert.deepEqual(object, mov);
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(200, 42)]);
    const compatibleId = await upload(mp4, 'video/mp4', originalId);
    const source = await service.getContentMediaForAuthorizedViewer(originalId);
    assert.ok(source?.url.endsWith('original.mov'));
    assert.equal(source.originalUrl, source.url);
    assert.ok(source.compatibleUrl?.includes(compatibleId));
    assert.notEqual(source.compatibleUrl, source.originalUrl);
    await assert.rejects(() => service.createMobileContentUploadSession(randomUUID(), { kind: 'video', filename: 'compatible.mp4', contentType: 'video/mp4',
      byteSize: mp4.length, durationMs: 5000, visibility: 'public', sourceMediaId: originalId }), /own ready source/);
    await assert.rejects(() => upload(mp4, 'video/mp4', originalId, 'only_me'), /same visibility/);
  });
});
