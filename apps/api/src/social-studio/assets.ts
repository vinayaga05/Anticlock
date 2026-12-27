import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { studioVideoBytes, type StudioAsset } from '@anticlock/contracts/social-studio';
import { sql } from '../db/client.js';
import { ApiError } from '../lib/httpError.js';
import { storedMediaResponse } from '../lib/mediaFileResponse.js';
import { createStorage } from '../media/MediaService.js';
import { validateAvatarUpload } from '../media/validateAvatarUpload.js';
import { detectMimeFromMagic, sha256 } from '../media/validateUpload.js';

const bucket = 'private-documents';
const probe = promisify(execFile);
let storage: ReturnType<typeof createStorage> | undefined;

function privateStorage() {
  const provider = (storage ??= createStorage());
  if (
    provider.name !== 'r2' &&
    (process.env.NODE_ENV === 'production' || process.env.MEDIA_STORAGE === 'r2')
  ) {
    throw new ApiError(503, 'storage_unavailable', 'Private storage is unavailable. Please try again later.');
  }
  return provider;
}

export function studioCanSignMedia() {
  try {
    return privateStorage().name === 'r2';
  } catch {
    return false;
  }
}

export async function inspectOriginal(bytes: Buffer, mime: string) {
  if (mime === 'image/jpeg' || mime === 'image/png') {
    const image = validateAvatarUpload(bytes, mime);
    return { width: image.width, height: image.height, durationMs: null, checksum: image.checksumSha256 };
  }
  if (mime !== 'video/mp4' || bytes.length > studioVideoBytes || detectMimeFromMagic(bytes) !== mime) {
    throw new ApiError(400, 'invalid_media', 'Choose a JPEG, PNG or MP4 within the upload limit.');
  }
  // A seekable file also handles MP4s whose metadata follows the video samples.
  const dir = await mkdtemp(join(tmpdir(), 'studio-probe-'));
  try {
    const file = join(dir, 'original.mp4');
    await writeFile(file, bytes, { mode: 0o600 });
    const { stdout } = await probe(
      'ffprobe',
      [
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-f',
        'mov',
        '-select_streams',
        'V:0',
        '-show_entries',
        'stream=codec_name,width,height,duration:stream_side_data=rotation',
        '-of',
        'json',
        file,
      ],
      { timeout: 10000, maxBuffer: 64 * 1024 },
    );
    const video = JSON.parse(stdout).streams?.[0];
    const { width, height } = video;
    const durationMs = Math.round(Number(video.duration) * 1000);
    if (
      video.codec_name !== 'h264' ||
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 1 ||
      height < 1 ||
      Math.max(width, height) > 4096 ||
      !Number.isSafeInteger(durationMs) ||
      durationMs < 1 ||
      durationMs > 3600000
    )
      throw new Error();
    const rotated = Math.abs(video.side_data_list?.[0]?.rotation ?? 0) % 180 === 90;
    return {
      width: rotated ? height : width,
      height: rotated ? width : height,
      durationMs,
      checksum: sha256(bytes),
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new ApiError(503, 'probe_unavailable', 'Video inspection is unavailable.');
    }
    throw new ApiError(
      400,
      'invalid_video',
      'Use a readable H.264 MP4 up to 4096 pixels per side and one hour long.',
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export const assetFields = sql`id, mime, width, height, byte_size AS "byteSize", duration_ms AS "durationMs"`;

export async function uploadOriginal(business: string, user: string, mime: string, bytes: Buffer) {
  const { width, height, durationMs, checksum } = await inspectOriginal(bytes, mime);
  const provider = privateStorage();
  const id = randomUUID();
  const key = `studio/${business}/${id}/original`;
  // Reuse a recent upload within this business only. Refresh the orphan deadline
  // when an editor picks an older file that is no longer attached.
  const [existing] = await sql<StudioAsset[]>`
    UPDATE social_studio_assets SET touched_at = now()
    WHERE id = (SELECT id FROM social_studio_assets
      WHERE business_id = ${business} AND checksum = ${checksum} AND storage = ${provider.name} AND ready
      ORDER BY created_at LIMIT 1) AND ready AND business_id = ${business}
    RETURNING ${assetFields}`;
  if (existing) return existing;
  await sql`INSERT INTO social_studio_assets
    (id,business_id,uploaded_by,object_key,storage,checksum,mime,byte_size,width,height,duration_ms)
    VALUES (${id},${business},${user},${key},${provider.name},${checksum},${mime},${bytes.length},${width},${height},${durationMs})`;
  await provider.putObject({
    bucket,
    key,
    body: bytes,
    contentType: mime,
    signal: AbortSignal.timeout(60000),
  });
  const [asset] = await sql<StudioAsset[]>`UPDATE social_studio_assets SET ready = true
    WHERE business_id = ${business} AND id = ${id} RETURNING ${assetFields}`;
  if (!asset) throw new ApiError(409, 'upload_expired', 'Upload expired. Choose the file again.');
  return asset;
}

export async function readOriginal(business: string, id: string, request: Request) {
  const [asset] = await sql`SELECT mime, byte_size, object_key, storage FROM social_studio_assets
    WHERE business_id = ${business} AND id = ${id} AND ready`;
  if (!asset) throw new ApiError(404, 'not_found', 'Media unavailable.');
  const provider = privateStorage();
  if (provider.name !== asset.storage)
    throw new ApiError(503, 'storage_unavailable', 'Private storage unavailable.');
  return storedMediaResponse(
    asset.byte_size,
    request,
    {
      'Content-Type': asset.mime,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
    (range) => provider.getObjectBuffer({ bucket, key: asset.object_key, range }),
  );
}

export async function cleanupStudioAssets(business?: string) {
  const provider = privateStorage();
  // Take the same asset locks as draft saves, then recheck references with a
  // fresh snapshot. A failed object deletion remains durable for the next pass.
  const expired = await sql.begin<{ id: string; object_key: string }[]>(async (tx) => {
    const candidates = await tx`SELECT id FROM social_studio_assets a
      WHERE storage = ${provider.name}
        ${business ? tx`AND business_id = ${business}` : tx``}
        AND ((business_id IS NULL AND ready) OR touched_at < now() - interval '24 hours')
        AND NOT EXISTS (SELECT 1 FROM social_studio_draft_assets WHERE asset_id = a.id)
        AND NOT EXISTS (SELECT 1 FROM social_studio_revision_assets WHERE asset_id = a.id)
        AND NOT EXISTS (SELECT 1 FROM studio_browser_job_assets WHERE asset_id = a.id)
      ORDER BY touched_at LIMIT 50 FOR UPDATE SKIP LOCKED`;
    if (!candidates.length) return [];
    return tx<{ id: string; object_key: string }[]>`UPDATE social_studio_assets a SET ready = false
      WHERE id IN ${tx(candidates.map((row) => row.id))}
        AND NOT EXISTS (SELECT 1 FROM social_studio_draft_assets WHERE asset_id = a.id)
        AND NOT EXISTS (SELECT 1 FROM social_studio_revision_assets WHERE asset_id = a.id)
        AND NOT EXISTS (SELECT 1 FROM studio_browser_job_assets WHERE asset_id = a.id)
      RETURNING id, object_key`;
  });
  for (const item of expired) {
    try {
      await provider.deleteObject({ bucket, key: item.object_key });
      await sql`DELETE FROM social_studio_assets WHERE id = ${item.id} AND NOT ready`;
    } catch {
      console.warn(JSON.stringify({ metric: 'studio_asset_delete_failed' }));
    }
  }
}

export function startStudioCleanup() {
  if (process.env.SOCIAL_STUDIO_ENABLED !== 'true') return;
  const run = async () => {
    try {
      await cleanupStudioAssets();
    } catch {
      console.warn(JSON.stringify({ metric: 'studio_cleanup_failed' }));
    }
    setTimeout(run, 15 * 60_000).unref();
  };
  void run();
}

// Only frozen business assets may be read by the delivery adapters.
export async function deliveryAsset(business: string, asset: StudioAsset) {
  const [row] = await sql`SELECT storage,object_key,checksum FROM social_studio_assets
    WHERE business_id=${business} AND id=${asset.id} AND ready AND mime=${asset.mime} AND byte_size=${asset.byteSize}`;
  const store = privateStorage();
  if (!row || row.storage !== store.name) throw new ApiError(409, 'media_missing', 'Media is unavailable.');
  const input = { bucket, key: row.object_key } as const;
  return {
    checksum: String(row.checksum),
    async bytes() {
      const bytes = await store.getObjectBuffer(input);
      if (bytes.length !== asset.byteSize || sha256(bytes) !== row.checksum)
        throw new ApiError(409, 'media_changed', 'Original media changed.');
      return bytes;
    },
    async url(expiresInSeconds = 3600) {
      if (!Number.isInteger(expiresInSeconds) || expiresInSeconds < 1 || expiresInSeconds > 3600)
        throw new ApiError(400, 'invalid_expiry', 'Invalid media URL expiry.');
      if (store.name !== 'r2')
        throw new ApiError(409, 'private_r2', 'Instagram needs private R2 media storage.');
      const url = await store.createDownloadUrl({ ...input, accessLevel: 'private', expiresInSeconds });
      if (!url || new URL(url).protocol !== 'https:')
        throw new ApiError(503, 'media_url', 'Unable to prepare private media.');
      return url;
    },
  };
}

// A separate FFmpeg process makes an optional padded JPEG for preview. The
// original stays private and unchanged, and the user still has to save and approve.
export async function squareCopy(business: string, user: string, id: string) {
  const [asset] = await sql<StudioAsset[]>`SELECT ${assetFields} FROM social_studio_assets
    WHERE business_id=${business} AND id=${id} AND ready AND mime IN ('image/jpeg','image/png')`;
  if (!asset) throw new ApiError(404, 'photo_missing', 'Select a photo first.');
  const bytes = await (await deliveryAsset(business, asset)).bytes();
  const dir = await mkdtemp(join(tmpdir(), 'studio-square-'));
  try {
    const file = join(dir, 'photo');
    await writeFile(file, bytes, { mode: 0o600 });
    const { stdout } = await probe(
      'ffmpeg',
      [
        '-nostdin',
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-f',
        asset.mime === 'image/png' ? 'png_pipe' : 'jpeg_pipe',
        '-i',
        file,
        '-vf',
        'scale=1080:1080:force_original_aspect_ratio=decrease,pad=1080:1080:(ow-iw)/2:(oh-ih)/2:white,setsar=1',
        '-frames:v',
        '1',
        '-q:v',
        '2',
        '-c:v',
        'mjpeg',
        '-f',
        'image2pipe',
        'pipe:1',
      ],
      { encoding: 'buffer', timeout: 15000, maxBuffer: 5 * 1024 * 1024 },
    );
    return await uploadOriginal(business, user, 'image/jpeg', stdout);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
