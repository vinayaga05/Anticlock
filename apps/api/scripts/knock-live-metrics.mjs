import { readFile } from 'node:fs/promises';
import { z } from 'zod';

const product = z.enum(['webrtc', 'hls', 'rtmp', 'recording']);
const nonnegative = z.number().finite().nonnegative();
const meteredMinutes = z.object({ webrtc: nonnegative, hls: nonnegative, rtmp: nonnegative, recording: nonnegative }).strict();
const attemptSchema = z.object({
  kind: z.enum(['join', 'reconnect']),
  firstFrameMs: nonnegative.nullable(),
  viewingDelayMs: nonnegative.optional(),
}).strict();
const captureSchema = z.object({
  delivery: z.enum(['webrtc', 'hls', 'mixed']),
  ratesUsdPer1000Minutes: z.record(product, nonnegative).optional().default({}),
  broadcasts: z.array(z.object({
    durationSeconds: z.number().finite().positive(),
    peakViewers: z.number().int().nonnegative(),
    usageMinutes: meteredMinutes.optional(),
    attempts: z.array(attemptSchema),
  }).strict()).nonempty(),
}).strict();

function percentiles(samples) {
  if (!samples.length) return { samples: 0, p50Ms: null, p95Ms: null };
  const sorted = samples.slice().sort((a, b) => a - b);
  const rank = fraction => sorted[Math.ceil(fraction * sorted.length) - 1];
  return { samples: sorted.length, p50Ms: rank(0.5), p95Ms: rank(0.95) };
}

function outcome(attempts, kind) {
  const measured = attempts.filter(attempt => attempt.kind === kind);
  const firstFrames = measured.flatMap(attempt => attempt.firstFrameMs === null ? [] : [attempt.firstFrameMs]);
  return {
    attempts: measured.length,
    successful: firstFrames.length,
    successRate: measured.length ? firstFrames.length / measured.length : null,
    firstFrame: percentiles(firstFrames),
  };
}

function costs(broadcasts, prices) {
  if (broadcasts.some(broadcast => !broadcast.usageMinutes)) return null;
  const used = broadcasts.flatMap(broadcast => Object.entries(broadcast.usageMinutes));
  if (used.some(([key, minutes]) => minutes > 0 && prices[key] === undefined)) return null;
  const totalUsd = used.reduce((sum, [key, minutes]) => sum + minutes * (prices[key] ?? 0) / 1000, 0);
  const broadcastHours = broadcasts.reduce((sum, broadcast) => sum + broadcast.durationSeconds, 0) / 3600;
  return { totalUsd, usdPerBroadcastHour: totalUsd / broadcastHours };
}

const path = process.argv[2];
if (!path || process.argv.length !== 3) {
  console.error('Usage: node apps/api/scripts/knock-live-metrics.mjs CAPTURE.json');
  process.exitCode = 1;
} else {
  try {
    const capture = captureSchema.parse(JSON.parse(await readFile(path, 'utf8')));
    const attempts = capture.broadcasts.flatMap(broadcast => broadcast.attempts);
    const delays = attempts.flatMap(attempt => attempt.firstFrameMs === null || attempt.viewingDelayMs === undefined ? [] : [attempt.viewingDelayMs]);
    const peakViewers = capture.broadcasts.reduce((peak, broadcast) => Math.max(peak, broadcast.peakViewers), 0);
    console.log(JSON.stringify({
      delivery: capture.delivery,
      broadcasts: capture.broadcasts.length,
      peakViewers,
      join: outcome(attempts, 'join'),
      reconnect: outcome(attempts, 'reconnect'),
      viewingDelay: percentiles(delays),
      estimatedVariableCost: costs(capture.broadcasts, capture.ratesUsdPer1000Minutes),
    }, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'Could not read the capture.');
    process.exitCode = 1;
  }
}
