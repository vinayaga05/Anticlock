import { mkdir, open } from 'node:fs/promises';
import { homedir, hostname } from 'node:os';
import { join } from 'node:path';

const origin = process.env.KNOCK_AGENT_API_ORIGIN;
if (!origin || !URL.canParse(origin) || new URL(origin).origin !== origin || new URL(origin).protocol !== 'https:') {
  throw new Error('Set KNOCK_AGENT_API_ORIGIN to the HTTPS Knock API origin.');
}
if (!process.stdin.isTTY) throw new Error('Run pairing in an interactive terminal.');
process.stdout.write('Paste the one-time pairing code (input hidden): ');
const code = await new Promise<string>((resolve, reject) => {
  let value = '';
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.on('data', function onData(chunk: Buffer) {
    for (const char of chunk.toString('utf8')) {
      if (char === '\u0003') { process.stdin.setRawMode(false); reject(new Error('Canceled.')); return; }
      if (char === '\r' || char === '\n') { process.stdin.off('data', onData); process.stdin.setRawMode(false); process.stdin.pause(); resolve(value); return; }
      if (char === '\u007f') value = value.slice(0, -1);
      else if (/^[A-Za-z0-9_-]$/.test(char) && value.length < 43) value += char;
    }
  });
});
process.stdout.write('\n');
if (!/^[A-Za-z0-9_-]{43}$/.test(code)) throw new Error('Invalid pairing code.');
const directory = join(homedir(), '.config', 'knock-social-studio');
await mkdir(directory, { recursive: true, mode: 0o700 });
// Refuse to replace an existing credential, including a symbolic link.
const handle = await open(join(directory, 'device.json'), 'wx', 0o600);
try {
  const response = await fetch(origin + '/v1/studio-browser-agent/pair', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, name: hostname().slice(0, 80) }), redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error('Pairing failed or the code expired.');
  const result: unknown = await response.json();
  if (!result || typeof result !== 'object' || !('token' in result) || typeof result.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(result.token)) throw new Error('Invalid pairing response.');
  await handle.writeFile(JSON.stringify({ origin, ...result }));
  console.log('Device paired. Keep the device credential private.');
} catch (error) {
  await handle.close();
  const { unlink } = await import('node:fs/promises');
  await unlink(join(directory, 'device.json')).catch(() => undefined);
  throw error;
} finally { await handle.close().catch(() => undefined); }
