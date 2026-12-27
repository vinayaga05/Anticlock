'use client';
import { useCallback, useEffect, useState } from 'react';
import { errorText, studioRequest } from './client';

type Device = { id: string; name: string; createdAt: string; lastSeenAt: string | null; resumeSupported:boolean };
type BrowserJob = { id:string; assetId:string | null; deviceId:string | null; target:{platform:string; account:string; format:string; caption:string; scheduledAt:string | null; scheduleMode?:string | null};
  state:string; checkpoint:'not_started' | 'upload_started' | 'submit_started'; detail:string | null; publishedUrl:string | null; updatedAt:string };
function jobProgress(job:BrowserJob):string {
  if (job.state === 'queued' && job.checkpoint==='upload_started') return 'Waiting for the original device to resume the reviewed draft. No new upload is planned.';
  if (job.state === 'queued') return job.target.scheduledAt && job.target.scheduleMode !== 'native' && Date.parse(job.target.scheduledAt)>Date.now()
    ? 'Waiting for the scheduled time and an eligible online agent.' : 'Waiting for an online agent that can handle this destination. Upload has not started.';
  if (job.state === 'leased') {
    if (job.checkpoint === 'submit_started') return 'The agent has started submitting the post. Waiting for the platform response.';
    if (job.checkpoint === 'upload_started') return 'The agent has started the upload and is preparing the post.';
    return 'The agent claimed the job and is checking the destination.';
  }
  if (job.state === 'needs_attention') return 'The agent stopped before upload. Check the destination, browser session and account before retrying.';
  if (job.state === 'needs_verification' && job.checkpoint==='upload_started') return 'Upload started, but no submit was recorded. Check the existing platform draft before resuming.';
  if (job.state === 'needs_verification') return 'The result is uncertain. Check the platform before retrying to avoid a duplicate.';
  if (job.state === 'processing') return 'The platform accepted the upload and is processing it.';
  if (job.state === 'scheduled') return 'The platform confirmed the schedule.';
  if (job.state === 'published') return 'The platform confirmed publication.';
  if (job.state === 'canceled') return 'The job was canceled.';
  return 'Waiting for a status update.';
}
export function BrowserAgent({ business, canManage }: { business: string; canManage: boolean }) {
  const [devices, setDevices] = useState<Device[]>([]);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [jobs, setJobs] = useState<BrowserJob[]>([]);
  const [jobsError, setJobsError] = useState('');
  const [reviewing,setReviewing]=useState<string | null>(null);
  const [reviewed,setReviewed]=useState(false);
  const path = `businesses/${business}`;
  const refresh = useCallback(async () => {
    const [deviceResult,jobResult] = await Promise.allSettled([
      canManage ? studioRequest<{ devices: Device[] }>(path + '/browser-devices') : Promise.resolve({devices:[]}),
      studioRequest<{ jobs: BrowserJob[] }>(path + '/browser-jobs'),
    ]);
    if (deviceResult.status === 'fulfilled') {setDevices(deviceResult.value.devices);setError('');} else setError(errorText(deviceResult.reason));
    if (jobResult.status === 'fulfilled') {setJobs(jobResult.value.jobs);setJobsError('');} else setJobsError(errorText(jobResult.reason));
  }, [path,canManage]);
  useEffect(() => { void refresh(); const timer=window.setInterval(()=>void refresh(),10000);return ()=>window.clearInterval(timer); }, [refresh]);
  async function pair() {
    setBusy(true);
    try { setCode((await studioRequest<{ code: string }>(path + '/browser-pairing', 'POST')).code); setError(''); }
    catch (cause) { setError(errorText(cause)); } finally { setBusy(false); }
  }
  async function unpair(id: string) {
    setBusy(true);
    try { await studioRequest(path + '/browser-devices/' + id + '/unpair', 'POST'); await refresh(); }
    catch (cause) { setError(errorText(cause)); } finally { setBusy(false); }
  }
  async function cancel(id: string) {
    setBusy(true);
    try { await studioRequest(path + '/browser-jobs/' + id + '/cancel','POST'); await refresh(); }
    catch (cause) { setJobsError(errorText(cause)); } finally {setBusy(false);}
  }
  async function resume(id:string) {
    if (!reviewed || reviewing!==id) return;
    setBusy(true);
    try {await studioRequest(path+'/browser-jobs/'+id+'/resume','POST',{reviewed:true});setReviewing(null);setReviewed(false);await refresh();}
    catch (cause) {setJobsError(errorText(cause));} finally {setBusy(false);}
  }
  return <section className="paper">
    <h2>Browser Agent</h2>
    <p>Pair a desktop device to this business. Browser publishing is still being implemented.</p>
    {error && <p role="alert">{error}</p>}
    {canManage ? <button className="secondary" disabled={busy} onClick={() => void pair()}>Create pairing code</button> : <p>Ask a business owner or admin to manage browser devices.</p>}{' '}
    <button className="quiet" disabled={busy} onClick={() => void refresh()}>Refresh status</button>
    {code && <div><p>Use this one-time code on your desktop within five minutes. Keep it private.</p><code>{code}</code><button className="quiet" onClick={() => setCode('')}>Hide code</button></div>}
    {devices.map((device) => <div key={device.id}><strong>{device.name}</strong>{' · '}
      {device.lastSeenAt && Date.now() - Date.parse(device.lastSeenAt) < 90_000 ? 'Online' : 'Offline'}{' '}
      <button className="quiet" disabled={busy} onClick={() => void unpair(device.id)}>Unpair</button></div>)}
    {canManage && !devices.length && !error && <p>No paired devices.</p>}
    <h3>Browser jobs</h3>
    {jobsError && <p role="alert">{jobsError}</p>}
    {jobs.map((job)=><div key={job.id}>
      <strong>{job.target.platform} · {job.target.account} · {job.target.format}</strong>{' — '}{job.state.replaceAll('_',' ')}
      {job.target.caption && <p>Caption: {job.target.caption.length>120 ? job.target.caption.slice(0,120)+'…' : job.target.caption}</p>}
      <p>{jobProgress(job)}</p>
      {job.updatedAt && <p>Last updated: {new Date(job.updatedAt).toLocaleString()}</p>}
      {job.target.scheduledAt && <p>{job.target.scheduleMode === 'native' ? 'Platform schedule' : 'Desktop schedule'}: {job.target.scheduledAt}</p>}
      {job.detail && <p>{job.detail}</p>}
      {job.publishedUrl && <p><a href={job.publishedUrl} target="_blank" rel="noopener noreferrer">View published post</a></p>}
      {canManage && job.state==='needs_verification' && job.checkpoint==='upload_started' && job.target.platform==='facebook' && job.target.format==='photo' && !job.target.scheduledAt && job.assetId && <div>
        {!devices.some((device)=>device.id===job.deviceId && device.resumeSupported) && <p>Start the updated browser agent on the original device to review and resume this draft.</p>}
        {reviewing!==job.id ? <button className="quiet" disabled={busy || !devices.some((device)=>device.id===job.deviceId && device.resumeSupported)} onClick={()=>{setReviewing(job.id);setReviewed(false);}}>Review existing Facebook draft</button> : <div>
          <p>On the original paired device, compare the open Facebook draft with this image, Page and caption. Confirm its audience is Public and sharing to story and Instagram is off. The agent will not upload again and will stop if it cannot verify these settings.</p>
          <img src={`/api/studio/${path}/assets/${job.assetId}`} alt="Reviewed photo for this job" style={{maxWidth:240,maxHeight:240,objectFit:'contain'}} />
          <p>Page: {job.target.account}</p><p>Caption: {job.target.caption}</p>
          <label><input type="checkbox" checked={reviewed} onChange={(event)=>setReviewed(event.target.checked)} /> The open Facebook draft has this exact photo and caption, and I have checked its sharing settings.</label>{' '}
          <button className="secondary" disabled={busy || !reviewed || !devices.some((device)=>device.id===job.deviceId && device.resumeSupported)} onClick={()=>void resume(job.id)}>Resume existing draft</button>{' '}
          <button className="quiet" disabled={busy} onClick={()=>{setReviewing(null);setReviewed(false);}}>Close review</button>
        </div>}
      </div>}
      {['queued','leased','needs_attention'].includes(job.state) && <button className="quiet" disabled={busy} onClick={()=>void cancel(job.id)}>Cancel job</button>}
    </div>)}
    {!jobs.length && !jobsError && <p>No browser jobs.</p>}
  </section>;
}
