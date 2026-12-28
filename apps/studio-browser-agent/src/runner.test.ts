import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runOneJob, type ClaimedJob, type JobApi } from './runner.js';
import type { BrowserWorkflow } from './executor.js';

const bytes = Buffer.from([0,0,0,16,102,116,121,112,105,115,111,109,0,0,0,0]);
const job: ClaimedJob = {
  id:'job', lease:'lease', snapshot:{},
  target:{platform:'youtube',account:'Knock',format:'video',visibility:'unlisted',madeForKids:false,
    scheduledAt:null,zone:null,caption:'Description',title:'Title'},
};

test('runner downloads the approved bytes, checkpoints, and records a verified result once', async () => {
  const calls: string[] = [];
  let localPath = '';
  const api: JobApi = {
    claim:async (actions)=>{assert.deepEqual(actions,['youtube:video']); calls.push('claim'); return job;},
    media:async()=>({url:'https://example.r2.cloudflarestorage.com/video',mime:'video/mp4',byteSize:bytes.length,
      checksum:createHash('sha256').update(bytes).digest('hex')}),
    renew:async()=>{}, checkpoint:async (_job,phase)=>{calls.push(phase);},
    finish:async (_job,result)=>{
      calls.push(result.state);
      assert.deepEqual(result,{state:'processing',videoId:'JL2pg0IogJU'});
    },
  };
  const workflow: BrowserWorkflow = {
    url:()=> 'https://studio.youtube.com/',
    inspect:async()=>({...job.target,crossPostDisabled:true}),
    upload:async (path)=>{localPath=path; assert.deepEqual(await readFile(path),bytes); calls.push('upload');},
    fill:async()=>{calls.push('fill');}, submit:async()=>{calls.push('submit');},
    result:async()=>({status:'processing',videoId:'JL2pg0IogJU'}),
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async()=>new Response(bytes,{headers:{'content-type':'video/mp4'}});
  try {
    assert.equal(await runOneJob(api,{'youtube:video':async()=>workflow}),true);
  } finally { globalThis.fetch=originalFetch; }
  assert.deepEqual(calls,['claim','upload_started','upload','fill','submit_started','submit','processing']);
  await assert.rejects(readFile(localPath),{code:'ENOENT'});
});

test('runner without verified adapters never claims jobs', async () => {
  const api = {claim:async()=>{throw new Error('must not claim');}} as unknown as JobApi;
  assert.equal(await runOneJob(api,{}),false);
});

test('runner records an ambiguous submit without clicking twice', async () => {
  let submits = 0;
  let finishState = '';
  const api: JobApi = {
    claim:async()=>job,
    media:async()=>({url:'https://example.r2.cloudflarestorage.com/video',mime:'video/mp4',byteSize:bytes.length,
      checksum:createHash('sha256').update(bytes).digest('hex')}),
    renew:async()=>{}, checkpoint:async()=>{}, finish:async (_job,result)=>{finishState=result.state;},
  };
  const workflow: BrowserWorkflow = {
    url:()=> 'https://studio.youtube.com/', inspect:async()=>({...job.target,crossPostDisabled:true}),
    upload:async()=>{}, fill:async()=>{}, submit:async()=>{submits++; throw new Error('connection lost');},
    result:async()=>null,
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async()=>new Response(bytes,{headers:{'content-type':'video/mp4'}});
  try { await runOneJob(api,{'youtube:video':async()=>workflow}); } finally { globalThis.fetch=originalFetch; }
  assert.equal(submits,1);
  assert.equal(finishState,'needs_verification');
});

test('reviewed Facebook draft resumes without downloading or uploading and still checks sharing',async()=>{
  const resumed:ClaimedJob={...job,checkpoint:'upload_started',target:{...job.target,platform:'facebook',format:'photo',account:'Knock fb',visibility:null,madeForKids:null,caption:'sun rising'}};
  const calls:string[]=[];let crossPostDisabled:boolean|null=false;
  const api:JobApi={claim:async()=>resumed,media:async()=>{throw new Error('must not download');},renew:async()=>{},
    checkpoint:async(_job,phase)=>{calls.push(phase);},finish:async(_job,result)=>{calls.push(result.state);}};
  const workflow:BrowserWorkflow={url:()=> 'https://www.facebook.com/post/create',
    inspect:async()=>({...resumed.target,crossPostDisabled}),upload:async()=>{calls.push('upload');},fill:async()=>{calls.push('fill');},
    submit:async()=>{calls.push('submit');},result:async()=>({status:'published'})};
  for (const value of [false,null]) {
    crossPostDisabled=value;await runOneJob(api,{'facebook:photo':async()=>workflow});
    assert.deepEqual(calls,['needs_verification'],'unknown or enabled cross-posting must not submit');calls.length=0;
  }
  crossPostDisabled=true;
  await runOneJob(api,{'facebook:photo':async()=>workflow});
  assert.deepEqual(calls,['submit_started','submit','published']);
});
