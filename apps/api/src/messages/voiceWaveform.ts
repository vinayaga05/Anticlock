import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { CHAT_VOICE_WAVEFORM_BARS } from '@anticlock/contracts';

const runFFmpeg = promisify(execFile);
const sampleRate = 4_000;
const maxVoiceSeconds = 5 * 60;
const maxSamples = sampleRate * maxVoiceSeconds;

/** A small loudness envelope for a voice note. Unsupported recordings still play. */
export async function deriveVoiceWaveform(audio: Buffer): Promise<number[] | null> {
  let directory: string | undefined;
  try {
    directory = await mkdtemp(join(tmpdir(), 'knock-voice-'));
    const input = join(directory, 'voice');
    await writeFile(input, audio, { mode: 0o600 });
    const { stdout } = await runFFmpeg('ffmpeg', [
      '-nostdin', '-v', 'error', '-protocol_whitelist', 'file,pipe',
      '-threads', '1', '-filter_threads', '1', '-i', input,
      '-map', '0:a:0', '-vn', '-sn', '-dn', '-ac', '1', '-ar', String(sampleRate),
      '-t', String(maxVoiceSeconds + 1), '-f', 's16le', 'pipe:1',
    ], { encoding: 'buffer', timeout: 12_000, maxBuffer: (maxSamples + sampleRate) * 2 + 4_096 });
    const samples = Math.floor(stdout.length / 2);
    if (!samples || samples > maxSamples) return null;

    const bars = Math.min(samples, CHAT_VOICE_WAVEFORM_BARS);
    const energy: number[] = [];
    for (let bar = 0; bar < bars; bar++) {
      const start = Math.floor(samples * bar / bars);
      const end = Math.floor(samples * (bar + 1) / bars);
      let sum = 0;
      for (let sample = start; sample < end; sample++) {
        const amplitude = stdout.readInt16LE(sample * 2);
        sum += amplitude * amplitude;
      }
      energy.push(Math.sqrt(sum / (end - start)));
    }
    const peak = Math.max(...energy);
    return energy.map(value => peak ? Math.round(100 * value / peak) : 0);
  } catch {
    return null;
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}
