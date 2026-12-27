import assert from 'node:assert/strict';
import test from 'node:test';
import { executeBrowserJob, type ApprovedTarget, type BrowserWorkflow } from './executor.js';

const target: ApprovedTarget = { platform:'youtube', account:'Knock', format:'video', visibility:'unlisted', madeForKids:false, scheduledAt:null, zone:null };
function fixture(changes: Partial<ApprovedTarget & { crossPostDisabled: boolean }> = {}) {
  const calls: string[] = [];
  const workflow: BrowserWorkflow = {
    url: () => 'https://studio.youtube.com/',
    inspect: async () => ({...target,crossPostDisabled:true,...changes}),
    upload: async () => { calls.push('upload'); }, fill: async () => { calls.push('fill'); },
    submit: async () => { calls.push('submit'); }, result: async () => ({status:'processing'}),
  };
  return { calls, workflow };
}
test('a reviewed unlisted video checkpoints before upload and submit', async () => {
  const { calls, workflow } = fixture();
  const result = await executeBrowserJob({target,file:'fixture.mp4',workflow,permissionVerified:async()=>true,stillAuthorized:async()=>true,
    checkpoint:async (phase)=>{calls.push(phase);}});
  assert.deepEqual(calls,['upload_started','upload','fill','submit_started','submit']);
  assert.equal(result.status,'processing');
});
test('wrong account, cross-posting and missing permission stop before upload', async () => {
  for (const change of [{account:'Wrong'}, {crossPostDisabled:false}]) {
    const {calls,workflow}=fixture(change);
    const result=await executeBrowserJob({target,file:'fixture.mp4',workflow,permissionVerified:async()=>true,stillAuthorized:async()=>true,checkpoint:async()=>{}});
    assert.equal(result.status,'needs_attention'); assert.deepEqual(calls,[]);
  }
  const {calls,workflow}=fixture();
  assert.equal((await executeBrowserJob({target,file:'fixture.mp4',workflow,permissionVerified:async()=>false,stillAuthorized:async()=>true,checkpoint:async()=>{}})).status,'needs_attention');
  assert.deepEqual(calls,[]);
});
test('a disconnect after submit is ambiguous and is not retried', async () => {
  const {calls,workflow}=fixture();
  workflow.submit=async()=>{calls.push('submit');throw new Error('disconnected');};
  const result=await executeBrowserJob({target,file:'fixture.mp4',workflow,permissionVerified:async()=>true,stillAuthorized:async()=>true,checkpoint:async()=>{}});
  assert.equal(result.status,'needs_verification'); assert.equal(calls.filter((call)=>call==='submit').length,1);
});
test('revocation after upload stops before filling or submitting', async () => {
  const {calls,workflow}=fixture(); let permitted=true;
  workflow.upload=async()=>{calls.push('upload');permitted=false;};
  const result=await executeBrowserJob({target,file:'fixture.mp4',workflow,permissionVerified:async()=>permitted,stillAuthorized:async()=>true,checkpoint:async()=>{}});
  assert.equal(result.status,'needs_verification'); assert.deepEqual(calls,['upload']);
});
test('final settings can appear after upload, but must match before submit', async () => {
  const {calls,workflow}=fixture();
  workflow.inspect=async (stage)=>({...target,visibility:stage === 'upload' ? null : 'unlisted',crossPostDisabled:true});
  const args={target,file:'fixture.mp4',workflow,permissionVerified:async()=>true,stillAuthorized:async()=>true,checkpoint:async()=>{}};
  assert.equal((await executeBrowserJob(args)).status,'processing');
  assert.deepEqual(calls,['upload','fill','submit']);
  calls.length=0;
  workflow.inspect=async()=>({...target,visibility:'public',crossPostDisabled:true});
  assert.equal((await executeBrowserJob(args)).status,'needs_verification');
  assert.deepEqual(calls,['upload','fill']);
});
test('retains a visible YouTube watch URL and drops an unrelated host', async () => {
  const {workflow}=fixture();
  workflow.result=async()=>({status:'published',url:'https://www.youtube.com/watch?v=AbCdEf12345'});
  const args={target,file:'fixture.mp4',workflow,permissionVerified:async()=>true,stillAuthorized:async()=>true,checkpoint:async()=>{}};
  assert.deepEqual(await executeBrowserJob(args),{status:'published',url:'https://www.youtube.com/watch?v=AbCdEf12345'});
  workflow.result=async()=>({status:'published',url:'https://evil.example/watch?v=AbCdEf12345'});
  assert.deepEqual(await executeBrowserJob(args),{status:'published'});
});
test('native and desktop scheduling check distinct final states', async () => {
  const scheduledAt='2030-01-01T10:00:00.000Z';
  const base={...target,scheduledAt,zone:'UTC'};
  const {workflow}=fixture();
  const args={file:'fixture.mp4',workflow,permissionVerified:async()=>true,stillAuthorized:async()=>true,checkpoint:async()=>{}};
  workflow.inspect=async()=>({...target,scheduledAt,zone:'UTC',crossPostDisabled:true});
  workflow.result=async()=>({status:'scheduled'});
  assert.equal((await executeBrowserJob({...args,target:{...base,scheduleMode:'native'}})).status,'scheduled');
  workflow.result=async()=>({status:'published'});
  assert.equal((await executeBrowserJob({...args,target:{...base,scheduleMode:'native'}})).status,'needs_verification');
  workflow.inspect=async()=>({...target,crossPostDisabled:true});
  assert.equal((await executeBrowserJob({...args,target:{...base,scheduleMode:'local'}})).status,'published');
});
test('native schedules validate timezone, DST ambiguity and the observed platform zone', async () => {
  const {calls,workflow}=fixture();
  const base={...target,scheduledAt:'2030-01-01T10:00:00.000Z',zone:'Asia/Kolkata',scheduleMode:'native' as const};
  const args={file:'fixture.mp4',workflow,permissionVerified:async()=>true,stillAuthorized:async()=>true,checkpoint:async()=>{}};
  workflow.inspect=async()=>({...base,zone:'Asia/Calcutta',crossPostDisabled:true});
  workflow.result=async()=>({status:'scheduled'});
  assert.equal((await executeBrowserJob({...args,target:base})).status,'scheduled');
  calls.length=0;
  workflow.inspect=async()=>({...base,zone:'UTC',crossPostDisabled:true});
  assert.equal((await executeBrowserJob({...args,target:base})).status,'needs_verification');
  assert.deepEqual(calls,['upload','fill']);
  calls.length=0;
  const ambiguous={...base,scheduledAt:'2030-11-03T05:30:00.000Z',zone:'America/New_York'};
  assert.equal((await executeBrowserJob({...args,target:ambiguous})).status,'needs_attention');
  assert.deepEqual(calls,[]);
});
