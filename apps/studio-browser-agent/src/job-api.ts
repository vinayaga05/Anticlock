import type { Action, ClaimedJob, JobApi } from './runner.js';

/** Device credentials stay in the Authorization header and are never logged. */
export class HttpJobApi implements JobApi {
  private readonly origin: string;
  constructor(origin: string, private readonly token: string, private readonly send: typeof fetch = fetch) {
    const url = new URL(origin);
    if (url.protocol !== 'https:' || url.origin !== origin || !/^[A-Za-z0-9_-]{43}$/.test(token)) throw new Error('Invalid device configuration.');
    this.origin = origin;
  }
  private async post(path: string, data: unknown): Promise<any> {
    const response = await this.send(this.origin + '/v1/studio-browser-agent' + path, {
      method: 'POST', headers: { authorization: 'Bearer ' + this.token, 'content-type': 'application/json' },
      body: JSON.stringify(data), redirect: 'error', signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error('Browser job request failed.');
    return response.json();
  }
  async claim(supported: Action[]): Promise<ClaimedJob | null> {
    const result = await this.post('/jobs/claim', { supported, resumeExisting:true });
    if (result?.job === null) return null;
    const job = result?.job;
    const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
    if (!job || !uuid.test(job.id) || !uuid.test(job.lease) || !job.target ||
      !['not_started','upload_started'].includes(job.checkpoint) ||
      (job.checkpoint==='upload_started' && (job.target.platform!=='facebook' || job.target.format!=='photo' || job.target.scheduledAt)) ||
      !supported.includes(`${job.target.platform}:${job.target.format}` as Action) ||
      typeof job.target.account !== 'string' || !job.target.account.trim() ||
      (job.target.platform === 'youtube' && !/^UC[A-Za-z0-9_-]{22}$/.test(job.target.accountId ?? '')) ||
      typeof job.target.caption !== 'string' || typeof job.target.title !== 'string' ||
      !(job.target.visibility === null || ['private','unlisted','public'].includes(job.target.visibility)) ||
      (job.target.platform === 'youtube' && job.target.visibility === null) ||
      !(job.target.madeForKids === null || typeof job.target.madeForKids === 'boolean') ||
      (job.target.platform === 'youtube' && job.target.format === 'video' && job.target.madeForKids === null) ||
      (job.target.platform === 'youtube' && job.target.format === 'video' && (!job.target.title.trim() || Array.from(job.target.title).length > 100)) ||
      (job.target.platform !== 'youtube' && job.target.madeForKids !== null) ||
      !(job.target.scheduledAt === null || typeof job.target.scheduledAt === 'string') ||
      !(job.target.zone === null || typeof job.target.zone === 'string') ||
      !(job.target.scheduleMode === undefined || job.target.scheduleMode === null || ['local','native'].includes(job.target.scheduleMode)) ||
      (Boolean(job.target.scheduleMode) && !job.target.scheduledAt) ||
      Boolean(job.target.scheduledAt) !== Boolean(job.target.zone)) throw new Error('Invalid job payload.');
    return job as ClaimedJob;
  }
  async media(job: ClaimedJob) {
    const result = await this.post('/jobs/media', { id: job.id, lease: job.lease });
    if (!result || typeof result.url !== 'string' || !['image/jpeg','image/png','video/mp4'].includes(result.mime) ||
        !Number.isSafeInteger(result.byteSize) || typeof result.checksum !== 'string') throw new Error('Invalid media response.');
    return result as Awaited<ReturnType<JobApi['media']>>;
  }
  async renew(job: ClaimedJob) { await this.post('/jobs/renew', { id:job.id, lease:job.lease }); }
  async checkpoint(job: ClaimedJob, checkpoint: 'upload_started' | 'submit_started') { await this.post('/jobs/checkpoint', { id:job.id, lease:job.lease, checkpoint }); }
  async finish(job: ClaimedJob, result: Parameters<JobApi['finish']>[1]) { await this.post('/jobs/finish', { id:job.id, lease:job.lease, ...result }); }
}
