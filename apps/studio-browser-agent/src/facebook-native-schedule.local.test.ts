import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { chromium } from 'playwright';
import { executeBrowserJob, type BrowserWorkflow } from './executor.js';
import { withFacebookNativeSchedule } from './facebook-native-schedule.js';
import type { ClaimedJob } from './runner.js';

test('Facebook schedule checks time, destination and a fresh confirmed result',async()=>{
  const server=createServer((_req,res)=>res.writeHead(200,{'content-type':'text/html'}).end('<title>Schedule fixture</title>'));
  await new Promise<void>((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  const address=server.address();assert.ok(address && typeof address !== 'string');const url=`http://127.0.0.1:${address.port}/`;
  const browser=await chromium.launch({headless:true,...(process.env.KNOCK_TEST_BROWSER_PATH?{executablePath:process.env.KNOCK_TEST_BROWSER_PATH}:{})});
  try {
    const page=await browser.newPage();await page.goto(url);
    const job:ClaimedJob={id:'fixture',lease:'fixture',snapshot:{},target:{platform:'facebook',format:'photo',account:'Knock Page',caption:'Test',title:'',
      visibility:null,madeForKids:null,scheduledAt:'2030-01-01T10:00:00.000Z',zone:'Asia/Kolkata',scheduleMode:'native'}};
    const reset=async()=>page.setContent(`<button id="schedule">Schedule</button><div id="dialog" hidden><h2>Scheduling options</h2>
      <label><input type="radio" name="when" checked>Schedule for later</label>
      <input role="combobox" aria-label="Open Date Picker" id="date"><input role="combobox" aria-label="Open Time Picker" id="time">
      <button id="done">Done</button><button id="close" aria-label="Close composer dialogue">Close</button></div>
      <button id="submit" hidden>Schedule Post</button><div id="toast"></div><script>
      let dialog=document.querySelector('#dialog'),schedule=document.querySelector('#schedule');schedule.onclick=()=>dialog.hidden=false;
      document.querySelector('#done').onclick=()=>{dialog.hidden=true;schedule.textContent='1 Jan at 15:30';document.querySelector('#submit').hidden=false;};
      document.querySelector('#close').onclick=()=>dialog.hidden=true;document.querySelector('#submit').onclick=()=>document.querySelector('#toast').textContent='Your post is scheduled.';
      </script>`);
    const calls:string[]=[];
    const base:BrowserWorkflow={url:()=> 'https://www.facebook.com/post/create',inspect:async()=>({...job.target,scheduledAt:null,zone:null,crossPostDisabled:null}),
      upload:async()=>{calls.push('upload');},fill:async()=>{calls.push('fill');},submit:async()=>{throw Error('unexpected');},result:async()=>null};
    let observedZone='Asia/Calcutta', crossPostOff=true, confirmed=true;
    const evidence={timeZone:async()=>observedZone,crossPostDisabled:async()=>crossPostOff,confirmScheduled:async()=>confirmed};
    const args={target:job.target,file:'fixture.jpg',permissionVerified:async()=>true,stillAuthorized:async()=>true,
      checkpoint:async(phase:string)=>{calls.push(phase);}};
    await reset();let workflow=withFacebookNativeSchedule(page,job,base,evidence,(current)=>current===url);
    assert.equal((await executeBrowserJob({...args,workflow})).status,'scheduled');
    assert.deepEqual(calls,['upload_started','upload','fill','submit_started']);
    calls.length=0;await reset();observedZone='UTC';workflow=withFacebookNativeSchedule(page,job,base,evidence,(current)=>current===url);
    assert.equal((await executeBrowserJob({...args,workflow})).status,'needs_attention');assert.deepEqual(calls,[]);
    observedZone='Asia/Calcutta';crossPostOff=false;await reset();workflow=withFacebookNativeSchedule(page,job,base,evidence,(current)=>current===url);
    assert.equal((await executeBrowserJob({...args,workflow})).status,'needs_attention');assert.deepEqual(calls,[]);
    crossPostOff=true;confirmed=false;await reset();workflow=withFacebookNativeSchedule(page,job,base,evidence,(current)=>current===url);
    assert.equal((await executeBrowserJob({...args,workflow})).status,'needs_verification');
  } finally {await browser.close();await new Promise<void>((resolve)=>server.close(()=>resolve()));}
});
