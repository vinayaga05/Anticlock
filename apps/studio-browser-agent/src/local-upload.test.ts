import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';

test('a local browser attaches the original image and video bytes', async () => {
  const server = createServer((_req, res) => res.writeHead(200, { 'Content-Type': 'text/html' }).end('<label>Media <input type="file"></label>'));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  try {
    const browser = await chromium.launch({ headless: true, ...(process.env.KNOCK_TEST_BROWSER_PATH ? { executablePath: process.env.KNOCK_TEST_BROWSER_PATH } : process.env.KNOCK_TEST_BROWSER === 'chrome' ? { channel: 'chrome' } : {}) });
    try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${address.port}`);
    for (const relative of ['../../../assets/brand/knock-app-icon.jpg', '../../../assets/canva-exports/yoga-flow.mp4']) {
      const file = fileURLToPath(new URL(relative, import.meta.url));
      const bytes = await readFile(file);
      await page.getByLabel('Media').setInputFiles(file);
      const result = await page.getByLabel('Media').evaluate(async (element) => {
        const file = (element as HTMLInputElement).files?.[0];
        if (!file) return null;
        const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
        return { size: file.size, hash: Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('') };
      });
      assert.deepEqual(result, { size: bytes.length, hash: createHash('sha256').update(bytes).digest('hex') });
    }
    } finally { await browser.close(); }
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
