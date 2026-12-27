import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { exerciseLocalComposers } from './adapters-fixture.js';
import { createLocalFixtureAdapter } from './adapters.js';
import { runOneJob, type ClaimedJob, type JobApi } from './runner.js';
import { executeBrowserJob } from './executor.js';

test('local composer formats and job runner attach the approved media and verify settings', async () => {
  const server=createServer((_req,res)=>res.writeHead(200,{'Content-Type':'text/html'}).end('<title>Local composer test</title>'));
  await new Promise<void>((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  const address=server.address(); assert.ok(address && typeof address !== 'string');
  const url=`http://127.0.0.1:${address.port}/`;
  try {
    const browser=await chromium.launch({headless:true,...(process.env.KNOCK_TEST_BROWSER_PATH ? {executablePath:process.env.KNOCK_TEST_BROWSER_PATH} : {})});
    try {
      const page=await browser.newPage(); await page.goto(url);
      await exerciseLocalComposers(page,url,
        fileURLToPath(new URL('../../../assets/brand/knock-app-icon.jpg',import.meta.url)),
        fileURLToPath(new URL('../../../assets/canva-exports/yoga-flow.mp4',import.meta.url)));
      // Exercise the real runner and executor against a loopback composer. Only
      // the job API, download transport and platform-origin decision are simulated.
      await page.setContent(`<label>Page<input value="Knock"></label><label>Post type<input value="photo"></label>
        <label>Also post to Instagram<input type="checkbox"></label><label>Add photos or video<input type="file"></label>
        <label>Post text<textarea></textarea></label><button>Publish</button><div role="status" hidden></div>
        <script>document.querySelector('button').onclick=()=>{let s=document.querySelector('[role=status]');s.hidden=false;s.textContent='Published'}</script>`);
      const job: ClaimedJob={id:'test',lease:'lease',snapshot:{},target:{platform:'facebook',format:'photo',account:'Knock',
        caption:'Controlled test',title:'',visibility:null,madeForKids:null,scheduledAt:null,zone:null}};
      const bytes=await readFile(fileURLToPath(new URL('../../../assets/brand/knock-app-icon.jpg',import.meta.url)));
      const events:string[]=[];
      const api:JobApi={claim:async()=>job,media:async()=>({url:'https://fixture.r2.cloudflarestorage.com/media',mime:'image/jpeg',
        byteSize:bytes.length,checksum:createHash('sha256').update(bytes).digest('hex')}),renew:async()=>{},
        checkpoint:async (_job,phase)=>{events.push(phase);},finish:async (_job,result)=>{events.push(result.state);}};
      const workflow=createLocalFixtureAdapter(page,job,url);
      const fetchBefore=globalThis.fetch;
      globalThis.fetch=async()=>new Response(bytes,{headers:{'content-type':'image/jpeg'}});
      try {
        await runOneJob(api,{'facebook:photo':async()=>({...workflow,url:()=> 'https://www.facebook.com/'})});
      } finally {globalThis.fetch=fetchBefore;}
      assert.deepEqual(events,['upload_started','submit_started','published']);
      assert.equal(await page.getByLabel('Post text').inputValue(),'Controlled test');
      // Facebook's observed Page composer does not expose the fixture's
      // account/format controls and warns that videos become Reels. It must
      // fail before attaching anything rather than assume the reviewed format.
      await page.setContent(`<h1>Create Post</h1><img alt="Profile picture of Knock Application">
        <textarea aria-label="What's on your mind?"></textarea><button>Add photos or videos or drag and drop</button>
        <input type="file" aria-label="Media"><p>All videos will now be posted as reels</p><button>Post</button>`);
      const videoJob:ClaimedJob={...job,target:{...job.target,format:'video'}};
      const current=createLocalFixtureAdapter(page,videoJob,url);
      const video=fileURLToPath(new URL('../../../assets/canva-exports/yoga-flow.mp4',import.meta.url));
      const stopped=await executeBrowserJob({target:videoJob.target,file:video,workflow:{...current,url:()=> 'https://www.facebook.com/post/create'},
        permissionVerified:async()=>true,stillAuthorized:async()=>true,checkpoint:async()=>{throw new Error('must not start');}});
      assert.equal(stopped.status,'needs_attention');
      assert.equal(await page.getByLabel('Media').evaluate((el)=>(el as HTMLInputElement).files?.length),0);
    } finally {await browser.close();}
  } finally {await new Promise<void>((resolve)=>server.close(()=>resolve()));}
});
