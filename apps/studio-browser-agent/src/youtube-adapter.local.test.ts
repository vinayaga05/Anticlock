import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { executeBrowserJob } from './executor.js';
import { createLocalYouTubePrivateAdapter } from './youtube-adapter.js';
import type { ClaimedJob } from './runner.js';

for (const processing of [false, true]) test(`private YouTube upload verifies ${processing ? 'processing' : 'published'} confirmation`,async()=>{
  const server=createServer((_req,res)=>res.writeHead(200,{'content-type':'text/html'}).end('<title>Fixture</title>'));
  await new Promise<void>((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  const address=server.address();assert.ok(address && typeof address !== 'string');const url=`http://127.0.0.1:${address.port}/`;
  const file=fileURLToPath(new URL('../../../assets/canva-exports/yoga-flow.mp4',import.meta.url));
  const browser=await chromium.launch({headless:true,...(process.env.KNOCK_TEST_BROWSER_PATH?{executablePath:process.env.KNOCK_TEST_BROWSER_PATH}:{})});
  try {
    const page=await browser.newPage();await page.goto(url);
    await page.setContent(`<div id="entity-label-container"><div>Your channel</div><div id="entity-name">probe</div></div>
      <a aria-label="YouTube Studio dashboard" href="/channel/UC1NUWDamUD4IWFKbxkwKyzA">Dashboard</a>
      <button id="create">Create</button><h3>Visibility</h3><img alt="Finished processing"><div id="stage" role="dialog"></div><output id="clicks">0</output>
      <script>let stage=document.querySelector('#stage');document.querySelector('#create').onclick=()=>{
        stage.innerHTML='<button id="text-item-0">Upload videos</button>';document.querySelector('#text-item-0').onclick=()=>{
          stage.innerHTML='<button id="select">Select files</button><input type="file" id="media" hidden>';
          document.querySelector('#select').onclick=()=>document.querySelector('#media').click();document.querySelector('#media').onchange=details;};};
        function details(){stage.innerHTML=\`<div role="tablist"><button role="tab" id="details">Details</button><button role="tab" id="visibility">Visibility</button></div>
          <div id="details-body"><div role="textbox" contenteditable="true" aria-label="Add a title that describes your video (type @ to mention a channel)"></div>
          <div role="textbox" contenteditable="true" aria-label="Tell viewers about your video (type @ to mention a channel)"></div>
          <label><input type="radio" name="kids">Yes, it's made for kids</label><label><input type="radio" name="kids">No, it's not made for kids</label></div>
          <h1 id="step" hidden></h1><div id="visibility-body" hidden><tp-yt-paper-radio-button role="radio" aria-checked="false" id="private-radio-button">Private</tp-yt-paper-radio-button>
          <a id="video-link" href="https://youtu.be/JL2pg0IogJU">Video link</a><button id="save">Save</button></div><button id="next">Next</button>\`;
          let index=0;const heading=document.querySelector('#step'),detail=document.querySelector('#details-body'),vis=document.querySelector('#visibility-body');
          document.querySelector('#next').onclick=()=>{detail.hidden=true;heading.hidden=false;heading.textContent=['Video elements','Checks','Visibility'][index++];if(index===3)vis.hidden=false;};
          document.querySelector('#details').onclick=()=>{detail.hidden=false;vis.hidden=true;heading.hidden=true;};
          document.querySelector('#visibility').onclick=()=>{detail.hidden=true;vis.hidden=false;heading.hidden=false;heading.textContent='Visibility';};
          document.querySelector('#private-radio-button').onclick=(event)=>event.currentTarget.setAttribute('aria-checked','true');
          document.querySelector('#save').onclick=()=>{document.querySelector('#clicks').value++;stage.innerHTML='${processing ? '<p>Your private video is still processing standard definition (SD).</p>' : '<p>This video is only visible to you.</p>'}';};}
      </script>`);
    const job:ClaimedJob={id:'fixture',lease:'fixture',snapshot:{},target:{platform:'youtube',format:'video',account:'probe',accountId:'UC1NUWDamUD4IWFKbxkwKyzA',
      caption:'Test description',title:'Private test',visibility:'private',madeForKids:true,scheduledAt:null,zone:null}};
    const workflow=createLocalYouTubePrivateAdapter(page,job,url),phases:string[]=[];
    const result=await executeBrowserJob({target:job.target,file,workflow:{...workflow,url:()=> 'https://studio.youtube.com/channel/UC1NUWDamUD4IWFKbxkwKyzA'},
      permissionVerified:async()=>true,stillAuthorized:async()=>true,checkpoint:async(phase)=>{phases.push(phase);}});
    assert.deepEqual(phases,['upload_started','submit_started']);
    assert.deepEqual(result,processing ? {status:'processing',videoId:'JL2pg0IogJU'} : {status:'published',url:'https://youtu.be/JL2pg0IogJU'});
    assert.equal(await page.locator('#clicks').textContent(),'1');
    const wrong={...job,target:{...job.target,accountId:'UC0000000000000000000000'}};
    const incorrect=createLocalYouTubePrivateAdapter(page,wrong,url);let checkpoints=0;
    const blocked=await executeBrowserJob({target:wrong.target,file,workflow:{...incorrect,url:()=> 'https://studio.youtube.com/channel/UC1NUWDamUD4IWFKbxkwKyzA'},
      permissionVerified:async()=>true,stillAuthorized:async()=>true,checkpoint:async()=>{checkpoints++;}});
    assert.equal(blocked.status,'needs_attention');assert.equal(checkpoints,0);
    await page.setContent(`<div id="entity-label-container"><div id="entity-name">probe</div></div>
      <a aria-label="YouTube Studio dashboard" href="/channel/UC1NUWDamUD4IWFKbxkwKyzA">Dashboard</a>
      <button>Create</button><div>Your private video is still processing standard definition (SD).</div>`);
    const previousDialog=createLocalYouTubePrivateAdapter(page,job,url);checkpoints=0;
    const blockedDialog=await executeBrowserJob({target:job.target,file,workflow:{...previousDialog,url:()=> 'https://studio.youtube.com/channel/UC1NUWDamUD4IWFKbxkwKyzA'},
      permissionVerified:async()=>true,stillAuthorized:async()=>true,checkpoint:async()=>{checkpoints++;}});
    assert.equal(blockedDialog.status,'needs_attention');assert.equal(checkpoints,0);
  } finally {await browser.close();await new Promise<void>((resolve)=>server.close(()=>resolve()));}
});
