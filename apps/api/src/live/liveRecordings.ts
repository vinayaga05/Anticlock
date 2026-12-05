import { Readable } from 'node:stream';
import { and, asc, eq, inArray, isNotNull, lte, or } from 'drizzle-orm';
import { db } from '../db/client.js';
import { liveRecordings, type LiveRecordingDisposition } from '../db/liveProgrammingSchema.js';
import { liveSessions, type LiveProfile } from '../db/liveSchema.js';
import { ApiError } from '../lib/httpError.js';
import { createStorage } from '../media/MediaService.js';
import { R2ObjectStorageProvider } from '../media/R2ObjectStorageProvider.js';
import { resolveOwnedPublisher } from '../publishing/publisher.js';
import { liveProvider } from './liveProvider.js';
import { isLiveSessionEnabled, readLive, readLiveSettings } from './liveService.js';

const bucket = 'private-documents' as const;
const importMaxBytes = 512 * 1024 * 1024;
const processingWindowMs = 45 * 60_000;
const pendingStatuses = ['starting', 'recording', 'processing'] as const;
type Recording = typeof liveRecordings.$inferSelect;
const unavailable = () => new ApiError(404, 'live_recording_unavailable', 'This replay is unavailable.');
const storageName = () => process.env.KNOCK_LIVE_RECORDING_STORAGE?.trim();
const fileFor = (sessionId: string) => `knock-live-replays/${sessionId}/recording.mp4`;
let replayStorage: R2ObjectStorageProvider | undefined;

function privateStorage() {
  if (replayStorage) return replayStorage;
  const storage = createStorage();
  if (!(storage instanceof R2ObjectStorageProvider)) throw unavailable();
  return (replayStorage = storage);
}

export async function viewLiveRecording(sessionId: string, userId: string, profile?: LiveProfile) {
  const session = await readLive(userId, sessionId, profile);
  const [recording] = await db.select().from(liveRecordings).where(eq(liveRecordings.sessionId, sessionId));
  const canManage = Boolean((storageName() || recording) && session.hostUserId === userId && !session.practice);
  const mayPlay = recording?.status === 'ready' && (canManage || recording.disposition === 'published');
  return {
    status: recording && (canManage || pendingStatuses.some(status => status === recording.status) || recording.disposition === 'published')
      ? recording.status : 'disabled',
    disposition: canManage || recording?.disposition === 'published' ? recording?.disposition ?? null : null,
    playbackUrl: mayPlay && recording.storageKey ? await privateStorage().createDownloadUrl({
      bucket, key: recording.storageKey, accessLevel: 'private', expiresInSeconds: 300,
    }) : null,
    canManage,
  };
}

async function requireRecordingOwner(sessionId: string, userId: string) {
  const [session] = await db.select().from(liveSessions).where(and(
    eq(liveSessions.id, sessionId), eq(liveSessions.hostUserId, userId), eq(liveSessions.practice, false),
  ));
  if (!session || !isLiveSessionEnabled(session, await readLiveSettings())) throw unavailable();
  privateStorage();
  await resolveOwnedPublisher(userId, { id: session.hostProfileId, type: session.hostProfileType });
  return session;
}

export async function startLiveRecording(sessionId: string, userId: string) {
  await requireRecordingOwner(sessionId, userId);
  const destination = storageName();
  if (!destination) throw unavailable();
  await db.transaction(async tx => {
    const [session] = await tx.select().from(liveSessions).where(eq(liveSessions.id, sessionId)).for('update');
    if (session?.status !== 'live') throw new ApiError(409, 'live_recording_unavailable', 'Start your Live before recording.');
    await tx.insert(liveRecordings).values({ sessionId, status: 'starting' }).onConflictDoNothing();
  });
  // Preserve the intent if the provider accepted the request before a timeout.
  await db.transaction(async tx => {
    const [session] = await tx.select().from(liveSessions).where(eq(liveSessions.id, sessionId)).for('update');
    if (session?.status !== 'live') return;
    const [current] = await tx.select().from(liveRecordings).where(eq(liveRecordings.sessionId, sessionId));
    if (current?.status !== 'starting') return;
    await liveProvider.startRecording(sessionId, destination);
    await tx.update(liveRecordings).set({ status: 'recording', updatedAt: new Date() })
      .where(and(eq(liveRecordings.sessionId, sessionId), eq(liveRecordings.status, 'starting')));
  });
}

export async function chooseLiveRecording(sessionId: string, userId: string, choice: LiveRecordingDisposition | 'discarded') {
  const session = await requireRecordingOwner(sessionId, userId);
  if (session.status !== 'ended') throw new ApiError(409, 'live_recording_processing', 'You can manage the recording after Live ends.');
  const [changed] = await db.update(liveRecordings).set({
    ...(choice === 'discarded' ? { status: 'discarded' as const, disposition: 'pending' as const, nextAttemptAt: new Date() }
      : { disposition: choice }),
    updatedAt: new Date(),
  }).where(and(eq(liveRecordings.sessionId, sessionId),
    inArray(liveRecordings.status, choice === 'discarded' ? ['ready', 'failed', 'discarded'] : ['ready']),
  )).returning({ status: liveRecordings.status });
  if (!changed) throw new ApiError(409, 'live_recording_processing', 'Your recording is still processing.');
}

export async function nudgeLiveRecording(sessionId: string, failed: boolean, occurredAt: Date, executor: Pick<typeof db, 'update'> = db) {
  await executor.update(liveRecordings).set(failed ? { status: 'failed', updatedAt: new Date() } : { nextAttemptAt: new Date() })
    .where(and(eq(liveRecordings.sessionId, sessionId), lte(liveRecordings.createdAt, occurredAt),
      inArray(liveRecordings.status, [...pendingStatuses]),
    ));
}

function trustedR2Key(url: URL) {
  const account = process.env.R2_ACCOUNT_ID?.trim();
  const endpoint = process.env.R2_ENDPOINT?.trim() || (account ? `https://${account}.r2.cloudflarestorage.com` : '');
  if (!endpoint) return null;
  const configuredBucket = process.env.R2_BUCKET_PRIVATE?.trim() || 'anticlock-private-documents';
  const storageHost = new URL(endpoint).hostname;
  const prefix = process.env.KNOCK_LIVE_RECORDING_PREFIX?.trim() || 'knock-live-ingest/';
  const path = decodeURIComponent(url.pathname).slice(1);
  const source = url.hostname === storageHost && path.startsWith(`${configuredBucket}/`)
    ? path.slice(configuredBucket.length + 1)
    : url.hostname === `${configuredBucket}.${storageHost}` ? path : null;
  return source?.startsWith(prefix) && prefix.endsWith('/') && source.endsWith('.mp4')
    && !source.split('/').some(segment => segment === '..' || segment === '.') ? source : null;
}

async function importRecording(storage: R2ObjectStorageProvider, urlText: string, destination: string) {
  const existing = await storage.verifyObject({ bucket, key: destination });
  if (existing) return;
  const url = new URL(urlText);
  if (url.protocol !== 'https:' || url.port || url.username || url.password) throw new Error('Unsupported recording URL');
  const direct = trustedR2Key(url);
  if (direct) {
    const source = await storage.verifyObject({ bucket, key: direct });
    if (!source || !source.byteSize || source.byteSize > importMaxBytes) throw new Error('Recording staging object unavailable');
    await storage.finalizeUpload({ bucket, sourceKey: direct, destinationKey: destination, sourceEtag: source.etag });
    return;
  }
  const hosts = (process.env.KNOCK_LIVE_RECORDING_IMPORT_HOSTS ?? '').split(',').map(host => host.trim().toLowerCase());
  if (!hosts.includes(url.hostname)) throw new Error('Recording origin is not configured');
  const signal = AbortSignal.timeout(120_000);
  const response = await fetch(url, { redirect: 'error', signal });
  const byteSize = Number(response.headers.get('content-length'));
  if (!response.ok || !response.body || !Number.isSafeInteger(byteSize) || byteSize <= 0 || byteSize > importMaxBytes) {
    await response.body?.cancel();
    throw new Error('Recording is unavailable or exceeds the import limit');
  }
  await storage.putObjectStream({
    bucket, key: destination, body: Readable.fromWeb(response.body), contentType: 'video/mp4', byteSize, signal,
  });
}

async function reconcileRecording(recording: Recording, endedAt: Date | null) {
  const storage = privateStorage();
  if (recording.status === 'discarded') {
    if (recording.storageKey) await storage.deleteObject({ bucket, key: recording.storageKey });
    if (storageName() === 'stream-s3' && recording.providerSessionId && recording.providerFilename) {
      await liveProvider.deleteRecording(recording.sessionId, recording.providerSessionId, recording.providerFilename);
    }
    await db.update(liveRecordings).set({ storageKey: null, providerSessionId: null, providerFilename: null })
      .where(eq(liveRecordings.sessionId, recording.sessionId));
    return;
  }
  if (endedAt && endedAt.getTime() + processingWindowMs <= Date.now()) {
    await db.update(liveRecordings).set({ status: 'failed', updatedAt: new Date() }).where(and(
      eq(liveRecordings.sessionId, recording.sessionId), inArray(liveRecordings.status, [...pendingStatuses]),
    ));
    return;
  }
  const remote = await liveProvider.getRecording(recording.sessionId);
  if (!remote) return;
  const destination = fileFor(recording.sessionId);
  await importRecording(storage, remote.url, destination);
  const prefix = await storage.getObjectPrefix({ bucket, key: destination, byteLength: 12 });
  if (prefix.length !== 12 || prefix.toString('ascii', 4, 8) !== 'ftyp') {
    await storage.deleteObject({ bucket, key: destination });
    throw new Error('The recording is not an MP4 file');
  }
  await db.update(liveRecordings).set({
    status: 'ready', storageKey: destination, providerSessionId: remote.session_id,
    providerFilename: remote.filename, updatedAt: new Date(),
  }).where(and(eq(liveRecordings.sessionId, recording.sessionId), eq(liveRecordings.status, 'processing')));
}

export function startLiveRecordingJob() {
  if (!storageName()) return () => {};
  let running = false;
  const reconcile = async () => {
    const now = new Date();
    const jobs = await db.transaction(async tx => {
      const selected = await tx.select({ recording: liveRecordings, endedAt: liveSessions.endedAt }).from(liveRecordings)
        .innerJoin(liveSessions, eq(liveSessions.id, liveRecordings.sessionId)).where(and(
          lte(liveRecordings.nextAttemptAt, now),
          or(
            and(inArray(liveRecordings.status, [...pendingStatuses]), isNotNull(liveSessions.endedAt)),
            and(eq(liveRecordings.status, 'discarded'), or(isNotNull(liveRecordings.storageKey), isNotNull(liveRecordings.providerSessionId))),
          ),
        )).orderBy(asc(liveRecordings.nextAttemptAt)).limit(3).for('update', { of: liveRecordings, skipLocked: true });
      for (const { recording } of selected) {
        await tx.update(liveRecordings).set({
          status: recording.status === 'discarded' ? 'discarded' : 'processing',
          nextAttemptAt: new Date(now.getTime() + 180_000),
        }).where(eq(liveRecordings.sessionId, recording.sessionId));
      }
      return selected;
    });
    const results = await Promise.allSettled(jobs.map(({ recording, endedAt }) => reconcileRecording(recording, endedAt)));
    if (results.some(result => result.status === 'rejected')) console.warn('[Knock Live] Recording job will retry');
  };
  const tick = () => {
    if (running) return;
    running = true;
    void reconcile().catch(() => console.error('[Knock Live] Could not process recording jobs')).finally(() => { running = false; });
  };
  const timer = setInterval(tick, 15_000);
  timer.unref();
  tick();
  return () => clearInterval(timer);
}
