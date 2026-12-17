import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mediaFileResponse } from './mediaFileResponse.js';

const bytes = new Uint8Array([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
const headers = { 'Content-Type': 'video/mp4', 'Cache-Control': 'private, max-age=60' };
const response = (range?: string, method = 'GET', data = bytes) => mediaFileResponse(data,
  new Request('http://localhost/media.mp4', { method, headers: range ? { Range: range } : {} }), headers);

test('AVPlayer bytes=0-1 probe returns exactly two bytes and complete range headers', async () => {
  const result = response('bytes=0-1');
  assert.equal(result.status, 206);
  assert.equal(result.headers.get('accept-ranges'), 'bytes');
  assert.equal(result.headers.get('content-range'), 'bytes 0-1/10');
  assert.equal(result.headers.get('content-length'), '2');
  assert.equal(result.headers.get('content-type'), 'video/mp4');
  assert.equal(result.headers.get('cache-control'), headers['Cache-Control']);
  assert.deepEqual(new Uint8Array(await result.arrayBuffer()), bytes.subarray(0, 2));
});

test('open-ended, suffix and oversized end ranges return the available exact bytes', async () => {
  for (const [range, start, end] of [
    ['bytes=6-', 6, 9], ['bytes=-3', 7, 9], ['bytes=7-999', 7, 9], ['bytes=-99', 0, 9], ['bytes=9-9', 9, 9],
  ] as const) {
    const result = response(range);
    assert.equal(result.status, 206, range);
    assert.equal(result.headers.get('content-range'), `bytes ${start}-${end}/10`);
    assert.equal(result.headers.get('content-length'), String(end - start + 1));
    assert.deepEqual(new Uint8Array(await result.arrayBuffer()), bytes.subarray(start, end + 1));
  }
});

test('invalid, unsatisfiable and unsupported multiple ranges return an empty 416', async () => {
  for (const range of ['bytes=10-', 'bytes=5-3', 'bytes=-0', 'bytes=-', 'bytes=0-1,4-5', 'nonsense', 'bytes=999999999999999999999-']) {
    const result = response(range);
    assert.equal(result.status, 416, range);
    assert.equal(result.headers.get('content-range'), 'bytes */10');
    assert.equal(result.headers.get('content-length'), '0');
    assert.equal((await result.arrayBuffer()).byteLength, 0);
  }
  const empty = response('bytes=0-1', 'GET', new Uint8Array());
  assert.equal(empty.status, 416);
  assert.equal(empty.headers.get('content-range'), 'bytes */0');
});

test('normal GET and HEAD preserve representation/cache headers, with no HEAD body', async () => {
  const get = response();
  assert.equal(get.status, 200);
  assert.equal(get.headers.get('content-length'), '10');
  assert.equal(get.headers.get('content-range'), null);
  assert.deepEqual(new Uint8Array(await get.arrayBuffer()), bytes);
  for (const range of [undefined, 'bytes=0-1']) {
    const head = response(range, 'HEAD');
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('accept-ranges'), 'bytes');
    assert.equal(head.headers.get('content-length'), '10');
    assert.equal((await head.arrayBuffer()).byteLength, 0);
  }
  const conditional = mediaFileResponse(bytes, new Request('http://localhost/media.mp4', {
    headers: { Range: 'bytes=0-1', 'If-Range': '"unvalidated"' },
  }), headers);
  assert.equal(conditional.status, 200);
});

test('ranged delivery only reads requested bytes and skips storage for HEAD or 416',async()=>{
  const { storedMediaResponse }=await import('./mediaFileResponse.js');
  const reads:unknown[]=[];
  const serve=(range:string,method='GET')=>storedMediaResponse(10,new Request('http://localhost/file',{method,headers:{range}}),headers,
    async r=>{reads.push(r);return Buffer.from(bytes.slice(r?.start,r ? r.end+1:undefined));});
  assert.equal((await serve('bytes=10-')).status,416);
  assert.equal((await serve('bytes=2-3','HEAD')).status,200);
  assert.deepEqual(reads,[]);
  assert.deepEqual([...new Uint8Array(await (await serve('bytes=-2')).arrayBuffer())],[8,9]);
  assert.deepEqual(reads,[{start:8,end:9}]);
});
