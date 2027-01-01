import 'dotenv/config';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import {
  R2ObjectStorageProvider,
  r2PublicDeliveryUrl,
} from '../src/media/R2ObjectStorageProvider.js';

type ArtworkManifest = {
  artwork: string;
  width: number;
  height: number;
  locations: Array<{
    id: string;
    landmark: string;
    reference: string;
    thumbnailUrl: string | null;
  }>;
};

const directory = new URL('../../mobile/assets/location-artwork/', import.meta.url);
const manifestFile = new URL('manifest.json', directory);
const prefix = 'catalog/location-artwork';
const bucket = 'public-media';
const contentType = 'image/webp';
const digest = (body: Buffer) => createHash('sha256').update(body).digest('hex');

async function publish() {
  const manifest = JSON.parse(await readFile(manifestFile, 'utf8')) as ArtworkManifest;
  if (!r2PublicDeliveryUrl(prefix)?.startsWith('https://')) {
    throw new Error('Configure the existing HTTPS R2 delivery host before publishing catalog artwork.');
  }
  const storage = new R2ObjectStorageProvider();
  for (const location of manifest.locations) {
    if (!/^(tn|py)-[a-z-]+$/.test(location.id)) throw new Error('Invalid catalog location ID.');
    const body = await readFile(new URL(`${location.id}.webp`, directory));
    const hash = digest(body);
    const key = `${prefix}/${location.id}.${hash.slice(0, 12)}.webp`;
    const remote = await storage.verifyObject({ bucket, key });
    if (!remote) {
      await storage.putObject({ bucket, key, body, contentType, cacheControl: 'public, max-age=31536000, immutable' });
    } else if (remote.byteSize !== body.length || remote.contentType !== contentType) {
      throw new Error(`Unexpected object metadata for ${location.id}.`);
    }
    const delivery = r2PublicDeliveryUrl(key)!;
    const response = await fetch(delivery, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== contentType ||
      digest(Buffer.from(await response.arrayBuffer())) !== hash) {
      throw new Error(`R2 delivery verification failed for ${location.id} (HTTP ${response.status}).`);
    }
    location.thumbnailUrl = delivery;
    console.log(`Verified ${location.id} · ${body.length} bytes`);
  }
  await writeFile(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
}

void publish().catch(error => {
  console.error(error instanceof Error ? error.message : 'Location artwork publication failed.');
  process.exitCode = 1;
});
