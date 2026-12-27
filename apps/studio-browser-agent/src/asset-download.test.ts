import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { withDownloadedAsset } from './asset-download.js';

test('downloads only the approved bytes and removes the temporary file', async () => {
  const bytes=await readFile(fileURLToPath(new URL('../../../assets/brand/knock-app-icon.jpg',import.meta.url)));
  const asset={url:'https://example.r2.cloudflarestorage.com/private?signature=secret',mime:'image/jpeg' as const,byteSize:bytes.length,checksum:createHash('sha256').update(bytes).digest('hex')};
  const mock=async()=>new Response(bytes,{headers:{'content-type':'image/jpeg'}});
  let file='';
  await withDownloadedAsset(asset,async (path)=>{file=path;assert.deepEqual(await readFile(path),bytes);},mock as typeof fetch);
  await assert.rejects(()=>stat(file));
  await assert.rejects(()=>withDownloadedAsset({...asset,url:'https://example.r2.cloudflarestorage.com.evil.test/a'},async()=>{},mock as typeof fetch));
  await assert.rejects(()=>withDownloadedAsset({...asset,checksum:'0'.repeat(64)},async()=>{},mock as typeof fetch));
  let interrupted='';
  await assert.rejects(()=>withDownloadedAsset(asset,async (path)=>{interrupted=path;throw new Error('Disconnected');},mock as typeof fetch));
  await assert.rejects(()=>stat(interrupted));
  const oversized=async()=>new Response(Buffer.concat([bytes,Buffer.from([0])]),{headers:{'content-type':'image/jpeg'}});
  await assert.rejects(()=>withDownloadedAsset(asset,async()=>{},oversized as typeof fetch));
});
