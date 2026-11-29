import assert from 'node:assert/strict';
import { it } from 'node:test';
import { readFile } from 'node:fs/promises';
import catalog from './catalog.json' with { type: 'json' };
it('every default catalog image exists on the server as an optimized WebP', async () => {
  const urls = new Set([...catalog.trees,...catalog.categories].map(row => row.imageUrl));
  for (const uri of urls) {
    assert.ok(uri?.startsWith('https://api.anticlock.online/v1/catalog/images/'));
    const filename = new URL(uri!).pathname.split('/').pop()!;
    assert.match(filename,/^[a-z0-9-]+-[a-f0-9]{10}\.webp$/);
    const bytes=await readFile(new URL(`../../assets/catalog/${filename}`,import.meta.url));
    assert.equal(bytes.toString('ascii',8,12),'WEBP');
    assert.ok(bytes.length<150_000,filename);
  }
});
