import { createHash } from 'node:crypto';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

type Asset = { url: string; mime: 'image/jpeg' | 'image/png' | 'video/mp4'; byteSize: number; checksum: string };
const extensions = { 'image/jpeg':'jpg', 'image/png':'png', 'video/mp4':'mp4' } as const;
function validMagic(mime: Asset['mime'], bytes: Buffer) {
  if (mime === 'image/jpeg') return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === 'image/png') return bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]));
  return bytes.length >= 12 && bytes.toString('ascii', 4, 8) === 'ftyp';
}

/** Fetch only the leased R2 asset and remove its private temporary file after use. */
export async function withDownloadedAsset<T>(asset: Asset, use: (path: string) => Promise<T>, fetcher: typeof fetch = fetch): Promise<T> {
  const url = new URL(asset.url);
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !/^(?:[a-z0-9-]+\.)+r2\.cloudflarestorage\.com$/.test(url.hostname)) throw new Error('Untrusted asset origin.');
  if (!Object.hasOwn(extensions, asset.mime) || !Number.isSafeInteger(asset.byteSize) || asset.byteSize < 1 ||
      asset.byteSize > (asset.mime === 'video/mp4' ? 32 : 5) * 1024 * 1024 || !/^[a-f0-9]{64}$/.test(asset.checksum)) throw new Error('Invalid asset metadata.');
  const dir = await mkdtemp(join(tmpdir(), 'knock-browser-job-'));
  const path = join(dir, 'asset.' + extensions[asset.mime]);
  try {
    const response = await fetcher(url, { redirect: 'error', signal: AbortSignal.timeout(120_000) });
    if (!response.ok || !response.body || response.headers.get('content-type')?.split(';')[0] !== asset.mime) throw new Error('Asset download failed.');
    const file = await open(path, 'wx', 0o600);
    const hash = createHash('sha256'); let size = 0; let prefix = Buffer.alloc(0);
    try {
      for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
        size += chunk.byteLength;
        if (size > asset.byteSize) throw new Error('Asset size mismatch.');
        const bytes = Buffer.from(chunk);
        if (prefix.length < 16) prefix = Buffer.concat([prefix, bytes.subarray(0, 16 - prefix.length)]);
        hash.update(bytes);
        await file.writeFile(bytes);
      }
    } finally { await file.close(); }
    if (size !== asset.byteSize || hash.digest('hex') !== asset.checksum || !validMagic(asset.mime, prefix)) throw new Error('Asset verification failed.');
    return await use(path);
  } finally { await rm(dir, { recursive: true, force: true }); }
}
