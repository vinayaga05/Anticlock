import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { studioImageBytes, studioVideoBytes, type StudioAsset } from '@anticlock/contracts/social-studio';
import { sql } from '../../db/client.js';
import { ApiError } from '../../lib/httpError.js';
import { detectMimeFromMagic } from '../../media/validateUpload.js';
import { assetFields, deliveryAsset } from '../assets.js';

const render = promisify(execFile);
const frameSize = 640;
const maxFrameBytes = 512 * 1024;
const timeout = 6_000;
const formats = { 'image/jpeg': 'jpeg_pipe', 'image/png': 'png_pipe', 'video/mp4': 'mov' } as const;
const scale = `max(1,trunc(iw*min(1,${frameSize}/max(iw,ih))))`;
const scaleHeight = `max(1,trunc(ih*min(1,${frameSize}/max(iw,ih))))`;

function invalidFrame() {
  return new ApiError(422, 'suggestion_media_invalid', 'Could not read this attachment. Try without it.');
}

function unavailableFrame() {
  return new ApiError(
    503,
    'suggestion_media_unavailable',
    'Could not prepare the attachment. Try without it.',
  );
}

async function readJpeg(path: string, mime: StudioAsset['mime'], seekMs: number) {
  const { stdout } = await render(
    'ffmpeg',
    [
      '-nostdin',
      '-v',
      'error',
      '-max_alloc',
      '268435456',
      '-filter_threads',
      '1',
      '-threads',
      '1',
      '-max_pixels',
      '40000000',
      '-protocol_whitelist',
      'file',
      '-f',
      formats[mime],
      ...(mime === 'video/mp4' ? ['-enable_drefs', '0', '-use_absolute_path', '0'] : []),
      ...(seekMs > 0 ? ['-ss', (seekMs / 1000).toFixed(3)] : []),
      '-i',
      path,
      '-map',
      '0:V:0',
      '-an',
      '-sn',
      '-dn',
      '-map_metadata',
      '-1',
      '-map_metadata:s:v',
      '-1',
      '-map_chapters',
      '-1',
      '-vf',
      `scale='${scale}':'${scaleHeight}',setsar=1,sidedata=mode=delete`,
      '-frames:v',
      '1',
      '-c:v',
      'mjpeg',
      '-pix_fmt',
      'yuvj444p',
      '-q:v',
      '6',
      '-threads',
      '1',
      '-f',
      'image2pipe',
      'pipe:1',
    ],
    { encoding: 'buffer', timeout, maxBuffer: maxFrameBytes, killSignal: 'SIGKILL' },
  );
  return stdout;
}

/** Derive one small still. Input bytes must already have come from authorized private storage. */
export async function renderSuggestionFrame(bytes: Buffer, asset: Pick<StudioAsset, 'mime' | 'durationMs'>) {
  if (
    !bytes.length ||
    bytes.length > (asset.mime === 'video/mp4' ? studioVideoBytes : studioImageBytes) ||
    detectMimeFromMagic(bytes) !== asset.mime ||
    !formats[asset.mime]
  ) {
    throw invalidFrame();
  }
  const seekMs = asset.mime === 'video/mp4' ? Math.floor((asset.durationMs ?? 0) / 2) : 0;
  if (!Number.isSafeInteger(seekMs) || seekMs < 0 || seekMs > 1_800_000) throw invalidFrame();
  let directory: string | undefined;
  try {
    // MP4 files can have an index at the end, so FFmpeg needs seekable input.
    directory = await mkdtemp(join(tmpdir(), 'studio-suggestion-media-'));
    const path = join(directory, 'source');
    await writeFile(path, bytes, { mode: 0o600 });
    let jpeg = await readJpeg(path, asset.mime, seekMs);
    // Very short clips or sparse frame rates can have no frame at the midpoint.
    if (!jpeg.length && seekMs > 0) jpeg = await readJpeg(path, asset.mime, 0);
    if (
      jpeg.length > maxFrameBytes ||
      detectMimeFromMagic(jpeg) !== 'image/jpeg' ||
      jpeg.at(-2) !== 0xff ||
      jpeg.at(-1) !== 0xd9
    )
      throw invalidFrame();
    return jpeg;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    // Never return FFmpeg stderr or a path to original media.
    const cause = error as NodeJS.ErrnoException & { killed?: boolean };
    if (cause.code === 'ENOENT' || cause.code === 'EACCES' || cause.code === 'ENOSPC' || cause.killed)
      throw unavailableFrame();
    throw invalidFrame();
  } finally {
    if (directory) {
      try {
        await rm(directory, { recursive: true, force: true });
      } catch {
        // Fail closed rather than proceeding to inference if the original could not be removed.
        throw unavailableFrame();
      }
    }
  }
}

export async function prepareSuggestionMedia(
  businessId: string,
  assetId: string,
): Promise<{ dataUrl: string }> {
  const [asset] = await sql<StudioAsset[]>`SELECT ${assetFields} FROM social_studio_assets
    WHERE business_id = ${businessId} AND id = ${assetId} AND ready`;
  if (!asset) throw new ApiError(404, 'suggestion_media_missing', 'Choose an available Studio attachment.');
  let original: Buffer;
  try {
    original = await (await deliveryAsset(businessId, asset)).bytes();
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw unavailableFrame();
  }
  const jpeg = await renderSuggestionFrame(original, asset);
  return { dataUrl: `data:image/jpeg;base64,${jpeg.toString('base64')}` };
}
