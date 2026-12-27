import { useRef, useState } from 'react';
import { studioPreview, type StudioAsset, type StudioContent, type StudioDraft } from '@anticlock/contracts/social-studio';
import { errorText, studioRequest } from './client';

type Destination = {
  id: string; platform: 'facebook' | 'instagram' | 'youtube'; format: 'photo' | 'video' | 'reel';
  selected: boolean; account: string; accountId:string; caption: string; title: string;
  visibility: 'private' | 'unlisted' | 'public' | null; madeForKids: boolean | null;
};
type Intent = { id:string; draftId:string; version:number; confirmed:true; target: {
  platform:Destination['platform']; format:Destination['format']; account:string; accountId:string | null; caption:string; title:string;
  visibility:Destination['visibility']; madeForKids:boolean | null; scheduledAt:string | null; zone:string | null;
  scheduleMode:'local' | 'native' | null;
} };

/** Queue review is independent of provider API account connections. */
export function BrowserQueue({business,content,assets,saveDraft,nativeFacebookEnabled=process.env.NEXT_PUBLIC_STUDIO_FACEBOOK_NATIVE_SCHEDULING === 'true'}: {
  business:string; content:StudioContent; assets:StudioAsset[]; saveDraft:()=>Promise<StudioDraft | undefined>; nativeFacebookEnabled?:boolean;
}) {
  const [rows,setRows]=useState<Destination[]>(()=>content.plans.flatMap((plan): Destination[] => {
    if (plan.platform !== 'facebook' && plan.platform !== 'instagram' && plan.platform !== 'youtube') return [];
    const preview=studioPreview(content,plan,assets);
    const video=assets.length === 1 && assets[0].mime === 'video/mp4';
    if (plan.platform === 'facebook' && plan.format === 'Feed' && video) return [];
    const format=plan.platform === 'youtube' ? 'video' : plan.format === 'Reel' ? 'reel' : video ? 'video' : 'photo';
    if ((plan.platform === 'instagram' && format === 'video') || (plan.platform === 'youtube' && !video) || (format === 'reel' && !video)) return [];
    return [{id:crypto.randomUUID(),platform:plan.platform,format,selected:false,account:'',accountId:'',caption:preview.text,title:preview.title,
      visibility:plan.platform === 'youtube' ? plan.visibility : null,madeForKids:plan.platform === 'youtube' ? plan.madeForKids : null}];
  }));
  const [when,setWhen]=useState('');
  const [scheduleMode,setScheduleMode]=useState<'local' | 'native'>('local');
  const [pageZone,setPageZone]=useState('');
  const [message,setMessage]=useState('');
  const [results,setResults]=useState<Record<string,string>>({});
  const [locked,setLocked]=useState(false);
  const [busy,setBusy]=useState(false);
  const active=useRef(false);
  const intents=useRef<Intent[] | undefined>(undefined);
  const finished=useRef(new Set<string>());
  function update(id:string, patch:Partial<Destination>) {setRows((all)=>all.map((row)=>row.id === id ? {...row,...patch} : row));}
  async function queue() {
    if (active.current) return;
    const selected=rows.filter((row)=>row.selected);
    if (!selected.length || selected.some((row)=>!row.account.trim())) {setMessage('Select a destination and enter its exact Page, account, or channel name.');return;}
    if (assets.length !== 1) {setMessage('Choose exactly one image or video for browser publishing.');return;}
    if (selected.some((row)=>row.platform === 'youtube' && (row.madeForKids === null || !row.title.trim() || !/^UC[A-Za-z0-9_-]{22}$/.test(row.accountId.trim())))) {setMessage('Set the YouTube channel ID, title and audience before continuing.');return;}
    const date=when ? new Date(when + ':00Z') : null;
    if (!intents.current && when && (!date || !Number.isFinite(date.getTime()) || date.getTime() <= Date.now())) {setMessage('Choose a future UTC date and time.');return;}
    if (!intents.current && when && scheduleMode === 'native') {
      if (!nativeFacebookEnabled || selected.some((row)=>row.platform !== 'facebook' || row.format !== 'photo')) {setMessage('Platform scheduling currently supports Facebook photos only.');return;}
      try {new Intl.DateTimeFormat('en-US',{timeZone:pageZone.trim()}).format(date!);}
      catch {setMessage('Enter a valid Facebook Page time zone, such as Asia/Kolkata.');return;}
      if (!pageZone.trim()) {setMessage('Enter the Facebook Page time zone.');return;}
    }
    active.current=true; setBusy(true); setMessage('');
    try {
      if (!intents.current) {
        const saved=await saveDraft();
        if (!saved) {setMessage('Save the draft before queueing.');return;}
        intents.current=selected.map((row)=>({id:row.id,draftId:saved.id,version:saved.version,confirmed:true,target:{
          platform:row.platform,format:row.format,account:row.account.trim(),accountId:row.platform === 'youtube'?row.accountId.trim():null,caption:row.caption,title:row.title,
          visibility:row.visibility,madeForKids:row.madeForKids,scheduledAt:date?.toISOString() ?? null,
          zone:date?(scheduleMode === 'native'?pageZone.trim():'UTC'):null,scheduleMode:date?scheduleMode:null}}));
        setLocked(true);
      }
      const pending=intents.current.filter((intent)=>!finished.current.has(intent.id));
      const responses=await Promise.allSettled(pending.map((intent)=>studioRequest(`businesses/${business}/browser-jobs`,'POST',intent)));
      const next:Record<string,string>={};
      responses.forEach((result,index)=>{
        const intent=pending[index]!;
        if (result.status === 'fulfilled') {finished.current.add(intent.id); next[intent.id]='Queued';}
        else next[intent.id]=errorText(result.reason);
      });
      setResults((prior)=>({...prior,...next}));
      setMessage(finished.current.size === intents.current.length ? 'Jobs queued. Follow their status in Browser Agent.' : 'Some jobs could not be queued. Retry keeps the same publish intent.');
    } finally {active.current=false;setBusy(false);}
  }
  return <section>
    <h3>Review browser jobs</h3>
    <p>Automation is available only for permitted, verified workflows. Until an adapter is enabled, a queued job will wait.</p>
    {!rows.length && <p>Choose a supported platform preview and matching media first.</p>}
    <fieldset disabled={locked || busy}>
      {rows.map((row)=><section key={row.id}>
        <label><input type="checkbox" checked={row.selected} onChange={(e)=>update(row.id,{selected:e.target.checked})} /> {row.platform} · {row.format}</label>
        {row.selected && <>
          <label>Exact Page, account or channel <input value={row.account} onChange={(e)=>update(row.id,{account:e.target.value})} /></label>
          <label>Caption or description <textarea value={row.caption} onChange={(e)=>update(row.id,{caption:e.target.value})} /></label>
          {row.platform === 'youtube' && <>
            <label>YouTube channel ID <input value={row.accountId} onChange={(e)=>update(row.id,{accountId:e.target.value})} placeholder="Starts with UC" /></label>
            <label>Video title <input value={row.title} onChange={(e)=>update(row.id,{title:e.target.value})} /></label>
            <label>Visibility <select value={row.visibility ?? ''} onChange={(e)=>update(row.id,{visibility:e.target.value as Destination['visibility']})}><option value="private">Private</option><option value="unlisted">Unlisted</option><option value="public">Public</option></select></label>
            <label>Made for kids <select value={row.madeForKids === null ? '' : String(row.madeForKids)} onChange={(e)=>update(row.id,{madeForKids:e.target.value === '' ? null : e.target.value === 'true'})}><option value="">Choose</option><option value="true">Yes</option><option value="false">No</option></select></label>
          </>}
        </>}
        {results[row.id] && <p role="status">{results[row.id]}</p>}
      </section>)}
      <label>Optional schedule in UTC <input type="datetime-local" value={when} onChange={(e)=>setWhen(e.target.value)} /></label>
      {when && <>
        {nativeFacebookEnabled && <label>Scheduling method <select value={scheduleMode} onChange={(e)=>setScheduleMode(e.target.value as 'local' | 'native')}><option value="local">Publish from desktop at scheduled time</option><option value="native">Schedule on Facebook (photos only)</option></select></label>}
        {scheduleMode === 'local' ? <p>The paired desktop must be online at the scheduled time.</p> : <>
          <label>Facebook Page time zone <input value={pageZone} onChange={(e)=>setPageZone(e.target.value)} placeholder="Asia/Kolkata" /></label>
          <p>Use the time zone shown in your Facebook Page planner. The agent must be online to schedule the post and will verify the Page settings before submitting.</p>
          {(() => {try {const date=new Date(when+':00Z');if (!pageZone.trim() || !Number.isFinite(date.getTime())) return null;return <p>Facebook Page time: {new Intl.DateTimeFormat('en-GB',{dateStyle:'full',timeStyle:'short',timeZone:pageZone.trim()}).format(date)} ({pageZone.trim()})</p>;} catch {return null;}})()}
        </>}
      </>}
    </fieldset>
    <button type="button" disabled={busy || !rows.length || (locked && finished.current.size === intents.current?.length)} onClick={()=>void queue()}>{locked?'Retry failed jobs':'Confirm and queue selected jobs'}</button>
    {message && <p role="status">{message}</p>}
  </section>;
}
