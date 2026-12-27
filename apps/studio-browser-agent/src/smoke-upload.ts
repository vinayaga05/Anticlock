import { createHash, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { connectSharedTabs, type BrowserChoice } from './bridge.js';

// This diagnostic serves only a local test page; it never opens a social site.
const [choice, file, profile] = process.argv.slice(2);
if ((choice !== 'chrome' && choice !== 'brave') || !file) {
  throw new Error('Usage: smoke-upload <chrome|brave> <local-mp4> [profile]');
}
const size = (await stat(file)).size;
if (size < 1 || size > 32 * 1024 * 1024 || !file.toLowerCase().endsWith('.mp4')) {
  throw new Error('Choose an MP4 fixture between 1 byte and 32 MiB.');
}
const hash = createHash('sha256');
for await (const chunk of createReadStream(file)) hash.update(chunk);
const expected = hash.digest('hex');
const path = '/' + randomUUID();
let pageOpened: (() => void) | undefined;
const ready = new Promise<void>((resolve) => { pageOpened = resolve; });
const server = createServer((req, res) => {
  if (req.url !== path || req.method !== 'GET') { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" });
  res.end('<!doctype html><title>Knock local upload test</title><h1>Knock local upload test</h1><label>Fixture video <input type="file" accept="video/mp4"></label>');
  pageOpened?.();
});
await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
const address = server.address();
if (!address || typeof address === 'string') throw new Error('Local test server unavailable.');
const testUrl = `http://127.0.0.1:${address.port}${path}`;
console.log(`Open this local test page in ${choice}. The extension prompt will open after the page loads:\n${testUrl}`);
try {
  await Promise.race([ready, new Promise<never>((_, reject) => {
    const timer = setTimeout(() => reject(new Error('Local test page was not opened.')), 300_000);
    timer.unref();
  })]);
  console.log('The test page is open. Select it in the Playwright extension connection prompt.');
  const browser = await connectSharedTabs(choice as BrowserChoice, profile, choice === 'brave' ? process.env.KNOCK_BRAVE_EXECUTABLE : undefined, choice === 'brave' ? process.env.KNOCK_BRAVE_USER_DATA_DIR : undefined);
  try {
    const matches = browser.contexts().flatMap((context) => context.pages()).filter((page) => page.url() === testUrl);
    if (matches.length !== 1) throw new Error('Share exactly the local test tab and retry.');
    const input = matches[0]!.getByLabel('Fixture video');
    await input.setInputFiles(file, { timeout: 30000 });
    const result = await input.evaluate(async (element) => {
      const selected = (element as HTMLInputElement).files?.[0];
      if (!selected) return null;
      const bytes = await selected.arrayBuffer();
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      return { size: selected.size, hash: Array.from(new Uint8Array(digest), (v) => v.toString(16).padStart(2, '0')).join('') };
    });
    if (!result || result.size !== size || result.hash !== expected) throw new Error('Fixture bytes did not match.');
    console.log(`Upload bridge verified: ${size} bytes matched SHA-256.`);
  } finally {
    await browser.close();
  }
} catch (error) {
  const message = error instanceof Error ? error.message : '';
  if (message.includes('Share exactly the local test tab')) console.error('The extension connected, but the current local test tab was not shared.');
  else if (/file access|file URLs|permission|not allowed/i.test(message)) console.error('The extension could not attach the local file. Check extension file access or use manual file selection.');
  else if (/Timeout|timed out/i.test(message)) console.error('The test timed out while waiting for the extension or file input.');
  else console.error('Upload test could not complete. Check extension tab sharing and file access, or use manual file selection.');
  process.exitCode = 1;
} finally {
  server.close();
}
