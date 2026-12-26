import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { imageSize } from 'image-size';

const ffmpeg = spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status === 0;
const database = process.env.TEST_DATABASE_URL;
if (database) process.env.DATABASE_URL = database;

function fixtureImage(format: 'png' | 'mjpeg') {
  return execFileSync('ffmpeg', [
    '-v',
    'error',
    '-f',
    'lavfi',
    '-i',
    'color=green:s=960x480:d=1',
    '-frames:v',
    '1',
    '-c:v',
    format,
    '-threads',
    '1',
    '-f',
    'image2pipe',
    'pipe:1',
  ]);
}

test('a selected image becomes one small JPEG with source metadata removed', { skip: !ffmpeg }, async () => {
  const { renderSuggestionFrame } = await import('./media.js');
  const original = fixtureImage('mjpeg');
  const privateNote = Buffer.from('fixture-private-description');
  const segmentLength = Buffer.alloc(2);
  segmentLength.writeUInt16BE(privateNote.length + 2);
  const tagged = Buffer.concat([
    original.subarray(0, 2),
    Buffer.from([0xff, 0xfe]),
    segmentLength,
    privateNote,
    original.subarray(2),
  ]);
  const transformed = await renderSuggestionFrame(tagged, { mime: 'image/jpeg', durationMs: null });
  assert.notDeepEqual(transformed, tagged);
  assert.ok(!transformed.includes(privateNote));
  const { width, height, type } = imageSize(transformed);
  assert.deepEqual({ width, height, type }, { width: 640, height: 320, type: 'jpg' });
  assert.ok(transformed.length <= 512 * 1024);
});

test(
  'a selected MP4 produces a midpoint still and removes temporary source files',
  { skip: !ffmpeg },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'studio-suggestion-fixture-'));
    const previous = process.env.TMPDIR;
    process.env.TMPDIR = root;
    t.after(async () => {
      if (previous === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = previous;
      await rm(root, { recursive: true, force: true });
    });
    const source = join(root, 'fixture.mp4');
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=red:s=320x180:r=10:d=1',
      '-f',
      'lavfi',
      '-i',
      'color=blue:s=320x180:r=10:d=2',
      '-f',
      'lavfi',
      '-i',
      'anullsrc=r=8000:cl=mono',
      '-filter_complex',
      '[0:v][1:v]concat=n=2:v=1:a=0[v]',
      '-map',
      '[v]',
      '-map',
      '2:a',
      '-shortest',
      '-c:v',
      'libx264',
      '-threads',
      '1',
      '-c:a',
      'aac',
      source,
    ]);
    const { renderSuggestionFrame } = await import('./media.js');
    const jpeg = await renderSuggestionFrame(await readFile(source), {
      mime: 'video/mp4',
      durationMs: 3_000,
    });
    const firstPixel = execFileSync(
      'ffmpeg',
      [
        '-v',
        'error',
        '-i',
        'pipe:0',
        '-frames:v',
        '1',
        '-vf',
        'scale=1:1,format=rgb24',
        '-threads',
        '1',
        '-f',
        'rawvideo',
        'pipe:1',
      ],
      { input: jpeg },
    );
    assert.ok(firstPixel[2] > 150 && firstPixel[0] < 80, 'the midpoint is in the blue second scene');
    assert.deepEqual(await readdir(root), ['fixture.mp4']);

    const truncated = Buffer.from('89504e470d0a1a0a0000000049454e44', 'hex');
    await assert.rejects(renderSuggestionFrame(truncated, { mime: 'image/png', durationMs: null }), {
      code: 'suggestion_media_invalid',
    });
    assert.deepEqual(await readdir(root), ['fixture.mp4']);
  },
);

test(
  'only a ready original from the selected business is eligible, and its checksum is verified',
  { skip: !ffmpeg || !database, timeout: 20_000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'studio-suggestion-storage-'));
    const storage = process.env.MEDIA_STORAGE;
    const localDir = process.env.MEDIA_LOCAL_DIR;
    process.env.MEDIA_STORAGE = 'local';
    process.env.MEDIA_LOCAL_DIR = root;
    const { sql } = await import('../../db/client.js');
    const { uploadOriginal } = await import('../assets.js');
    const { prepareSuggestionMedia } = await import('./media.js');
    const owner = randomUUID();
    const business = randomUUID();
    const other = randomUUID();
    t.after(async () => {
      if (storage === undefined) delete process.env.MEDIA_STORAGE;
      else process.env.MEDIA_STORAGE = storage;
      if (localDir === undefined) delete process.env.MEDIA_LOCAL_DIR;
      else process.env.MEDIA_LOCAL_DIR = localDir;
      try {
        await sql`DELETE FROM social_studio_assets WHERE business_id IN (${business},${other})`;
        await sql`DELETE FROM providers WHERE id IN (${business},${other})`;
        await sql`DELETE FROM mobile_users WHERE id = ${owner}`;
      } finally {
        await sql.end();
        await rm(root, { recursive: true, force: true });
      }
    });
    await sql`INSERT INTO mobile_users(id,phone,display_name) VALUES (${owner},${owner},'Fixture owner')`;
    await sql`INSERT INTO providers(id,mobile_user_id,name)
      VALUES (${business},${owner},'Fixture business'),(${other},${owner},'Other fixture business')`;
    const original = fixtureImage('png');
    const asset = await uploadOriginal(business, owner, 'image/png', original);
    const file = join(root, 'private-documents', 'studio', business, asset.id, 'original');
    const result = await prepareSuggestionMedia(business, asset.id);
    assert.deepEqual(Object.keys(result), ['dataUrl']);
    assert.match(result.dataUrl, /^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/);
    assert.deepEqual(await readFile(file), original);
    await assert.rejects(prepareSuggestionMedia(other, asset.id), {
      status: 404,
      code: 'suggestion_media_missing',
    });
    await sql`UPDATE social_studio_assets SET ready = false WHERE id = ${asset.id}`;
    await assert.rejects(prepareSuggestionMedia(business, asset.id), {
      status: 404,
      code: 'suggestion_media_missing',
    });
    await sql`UPDATE social_studio_assets SET ready = true WHERE id = ${asset.id}`;
    const tampered = Buffer.from(original);
    tampered[tampered.length - 1] ^= 1;
    await writeFile(file, tampered);
    await assert.rejects(prepareSuggestionMedia(business, asset.id), { status: 409, code: 'media_changed' });
  },
);
