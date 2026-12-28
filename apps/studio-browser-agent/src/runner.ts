import { withDownloadedAsset } from './asset-download.js';
import { executeBrowserJob, type ApprovedTarget, type BrowserWorkflow, type ExecutionResult } from './executor.js';

export type Action = 'facebook:photo' | 'facebook:video' | 'facebook:reel' | 'instagram:photo' | 'instagram:reel' | 'youtube:video' | 'youtube:community';
export type ClaimedJob = { id: string; lease: string; checkpoint?: 'not_started' | 'upload_started'; target: ApprovedTarget & { caption: string; title: string }; snapshot: unknown };
export interface JobApi {
  claim(supported: Action[]): Promise<ClaimedJob | null>;
  media(job: ClaimedJob): Promise<{ url: string; mime: 'image/jpeg' | 'image/png' | 'video/mp4'; byteSize: number; checksum: string }>;
  renew(job: ClaimedJob): Promise<void>;
  checkpoint(job: ClaimedJob, phase: 'upload_started' | 'submit_started'): Promise<void>;
  finish(job: ClaimedJob, result: { state: 'published' | 'scheduled' | 'processing' | 'needs_attention' | 'needs_verification'; url?: string; videoId?: string }): Promise<void>;
}
export type Adapter = (job: ClaimedJob) => Promise<BrowserWorkflow | null>;

function finishResult(result: ExecutionResult): Parameters<JobApi['finish']>[1] {
  if (result.status === 'published' && result.url) return { state: result.status, url: result.url };
  if (result.status === 'processing' && result.videoId) return { state: result.status, videoId: result.videoId };
  return { state: result.status };
}

/** One claim at a time; a runner with no verified adapters never claims work. */
export async function runOneJob(api: JobApi, adapters: Partial<Record<Action, Adapter>>): Promise<boolean> {
  const supported = Object.keys(adapters) as Action[];
  if (!supported.length) return false;
  const job = await api.claim(supported);
  if (!job) return false;
  const key = `${job.target.platform}:${job.target.format}` as Action;
  const factory = adapters[key];
  if (!factory) { await api.finish(job, { state: 'needs_attention' }); return true; }
  let started = job.checkpoint === 'upload_started';
  let leaseLost = false;
  let stage: 'selecting a shared tab' | 'requesting media' | 'downloading media' | 'running the browser workflow' = 'selecting a shared tab';
  const renewTimer = setInterval(() => { void api.renew(job).catch(() => { leaseLost = true; }); }, 30_000);
  renewTimer.unref();
  try {
    const workflow = await factory(job);
    if (!workflow) { console.error('Browser job needs attention: the reviewed tab was not shared.'); await api.finish(job, { state: started ? 'needs_verification' : 'needs_attention' }); return true; }
    const execute=(file:string)=>executeBrowserJob({
      target: job.target, file, workflow, resumeExisting:job.checkpoint==='upload_started',
      permissionVerified: async () => { if (leaseLost) return false; await api.renew(job); return !leaseLost; },
      stillAuthorized: async () => { if (leaseLost) return false; await api.renew(job); return !leaseLost; },
      checkpoint: async (phase) => { if (leaseLost) throw new Error('Lease lost.'); await api.checkpoint(job, phase); started = true; },
    });
    if (job.checkpoint==='upload_started') {
      stage='running the browser workflow';
      const result=await execute('');
      await api.finish(job, finishResult(result));
      return true;
    }
    stage = 'requesting media';
    const asset = await api.media(job);
    stage = 'downloading media';
    const result = await withDownloadedAsset(asset, async (file) => { stage = 'running the browser workflow'; return execute(file); });
    if (result.status === 'needs_attention' || result.status === 'needs_verification') console.error(`Browser job ${result.status.replace('_', ' ')}: ${result.reason}`);
    await api.finish(job, finishResult(result));
  } catch {
    console.error(`Browser job stopped while ${stage}.`);
    // If the request failed around a checkpoint, the server's lease recovery is
    // authoritative; never issue another upload or submit in this attempt.
    if (!started) await api.finish(job, { state: 'needs_attention' }).catch(() => undefined);
    else if (job.checkpoint==='upload_started') await api.finish(job,{state:'needs_verification'}).catch(()=>undefined);
  } finally { clearInterval(renewTimer); }
  return true;
}
