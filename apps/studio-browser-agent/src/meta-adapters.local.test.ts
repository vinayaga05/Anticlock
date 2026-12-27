import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { createLocalMetaPhotoAdapter, withFacebookPhotoEvidence } from './meta-adapters.js';
import { executeBrowserJob } from './executor.js';
import type { ClaimedJob } from './runner.js';

test('observed Meta photo controls cannot submit without explicit cross-post evidence',async()=>{
  const server=createServer((_req,res)=>res.writeHead(200,{'content-type':'text/html'}).end('<title>Fixture</title>'));
  await new Promise<void>((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  const address=server.address(); assert.ok(address && typeof address !== 'string'); const url=`http://127.0.0.1:${address.port}/acallmehere/`;
  const file=fileURLToPath(new URL('../../../assets/brand/knock-app-icon.jpg',import.meta.url));
  const browser=await chromium.launch({headless:true,...(process.env.KNOCK_TEST_BROWSER_PATH?{executablePath:process.env.KNOCK_TEST_BROWSER_PATH}:{})});
  try {
    const page=await browser.newPage(); await page.goto(url);
    const base:ClaimedJob={id:'fixture',lease:'fixture',snapshot:{},target:{platform:'facebook',format:'photo',account:'Knock Application',
      caption:'Test',title:'',visibility:null,madeForKids:null,scheduledAt:null,zone:null}};
    await page.setContent(`<img alt="Profile picture of Knock Application"><textarea aria-label="What's on your mind?"></textarea>
      <button>Share to story Off</button><button>Add photos or videos or drag and drop</button>`);
    const fb=createLocalMetaPhotoAdapter(page,base,url);
    assert.equal((await fb.inspect('upload')).account,'Knock Application');
    assert.equal((await fb.inspect('upload')).crossPostDisabled,null);
    assert.equal((await withFacebookPhotoEvidence(fb,async()=>'unknown').inspect('upload')).crossPostDisabled,false);
    assert.equal((await withFacebookPhotoEvidence(fb,async()=>'unlinked').inspect('upload')).crossPostDisabled,true);
    assert.equal((await withFacebookPhotoEvidence(fb,async()=>'linked').inspect('upload')).crossPostDisabled,null);
    const connected=withFacebookPhotoEvidence({...fb,inspect:async()=>({...await fb.inspect('upload'),crossPostDisabled:null})},async()=>'linked');
    assert.equal((await connected.inspect('submit')).crossPostDisabled,false,'unknown cross-post setting cannot submit to a linked account');
    const off=withFacebookPhotoEvidence({...fb,inspect:async()=>({...await fb.inspect('upload'),crossPostDisabled:true})},async()=>'linked');
    assert.equal((await off.inspect('submit')).crossPostDisabled,true,'an explicit off switch permits submission');
    let checkpoints=0;
    const result=await executeBrowserJob({target:base.target,file,workflow:{...fb,url:()=> 'https://www.facebook.com/post/create',upload:async()=>{},fill:async()=>{}},
      permissionVerified:async()=>true,stillAuthorized:async()=>true,checkpoint:async()=>{checkpoints++;}});
    assert.equal(result.status,'needs_verification'); assert.equal(checkpoints,1);
    await page.setContent(`<a href="/acallmehere/" aria-label="acallmehere's profile picture">Profile</a><a href="#">Post</a>`);
    const insta:ClaimedJob={...base,target:{...base.target,platform:'instagram',account:'@acallmehere'}};
    const ig=createLocalMetaPhotoAdapter(page,insta,url);
    assert.equal((await ig.inspect('upload')).account,'@acallmehere');
    assert.equal((await ig.inspect('upload')).crossPostDisabled,null);
    const blocked=await executeBrowserJob({target:insta.target,file,workflow:{...ig,url:()=> 'https://www.instagram.com/acallmehere/',upload:async()=>{},fill:async()=>{}},
      permissionVerified:async()=>true,stillAuthorized:async()=>true,checkpoint:async()=>{checkpoints++;}});
    assert.equal(blocked.status,'needs_verification'); assert.equal(checkpoints,2);
    await page.setContent(`<a href="/acallmehere/" aria-label="acallmehere's profile picture">Profile</a><a href="#">Post</a>
      <div><div><div><svg role="img" aria-label="Share to Facebook"></svg></div></div><input type="checkbox" role="switch"></div>`);
    assert.equal((await ig.inspect('upload')).crossPostDisabled,true);
    await page.getByRole('switch').check();
    assert.equal((await ig.inspect('upload')).crossPostDisabled,false);
  } finally {await browser.close(); await new Promise<void>((resolve)=>server.close(()=>resolve()));}
});

test('Facebook photo flow uses the observed file chooser and never claims an unverified result',async()=>{
  const server=createServer((_req,res)=>res.writeHead(200,{'content-type':'text/html'}).end('<title>Fixture</title>'));
  await new Promise<void>((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  const address=server.address(); assert.ok(address && typeof address !== 'string'); const url=`http://127.0.0.1:${address.port}/acallmehere/`;
  const file=fileURLToPath(new URL('../../../assets/brand/knock-app-icon.jpg',import.meta.url));
  const browser=await chromium.launch({headless:true,...(process.env.KNOCK_TEST_BROWSER_PATH?{executablePath:process.env.KNOCK_TEST_BROWSER_PATH}:{})});
  try {
    const page=await browser.newPage(); await page.goto(url);
    // The explicit Instagram switch is hypothetical: it was not exposed in the live test.
    await page.setContent(`<img alt="Profile picture of Knock Application"><textarea aria-label="What's on your mind?"></textarea>
      <input type="checkbox" role="switch" aria-label="Also post to Instagram"><button>Share to story Off</button>
      <button id="attach">Add photos or videos or drag and drop</button><input id="media" type="file" hidden>
      <div id="uploaded" hidden>Uploaded media</div><button id="post">Post</button><output id="clicks">0</output>
      <script>document.querySelector('#attach').onclick=()=>document.querySelector('#media').click();
        document.querySelector('#media').onchange=()=>document.querySelector('#uploaded').hidden=false;
        document.querySelector('#post').onclick=()=>document.querySelector('#clicks').value++;</script>`);
    const job:ClaimedJob={id:'fixture',lease:'fixture',snapshot:{},target:{platform:'facebook',format:'photo',account:'Knock Application',caption:'Approved',title:'',
      visibility:null,madeForKids:null,scheduledAt:null,zone:null}};
    const workflow=createLocalMetaPhotoAdapter(page,job,url); const phases:string[]=[];
    const result=await executeBrowserJob({target:job.target,file,workflow:{...workflow,url:()=> 'https://www.facebook.com/post/create'},
      permissionVerified:async()=>true,stillAuthorized:async()=>true,checkpoint:async(phase)=>{phases.push(phase);}});
    assert.deepEqual(phases,['upload_started','submit_started']);
    assert.equal(result.status,'needs_verification');
    assert.equal(await page.locator('#clicks').textContent(),'1');
    const phasesAfterChange:string[]=[];
    const changed={...workflow,url:()=> 'https://www.facebook.com/post/create',fill:async()=>{
      await workflow.fill(); await page.getByRole('switch',{name:'Also post to Instagram'}).check();}};
    const stopped=await executeBrowserJob({target:job.target,file,workflow:changed,permissionVerified:async()=>true,stillAuthorized:async()=>true,
      checkpoint:async(phase)=>{phasesAfterChange.push(phase);}});
    assert.equal(stopped.status,'needs_verification');
    assert.deepEqual(phasesAfterChange,['upload_started']);
    assert.equal(await page.locator('#clicks').textContent(),'1');
  } finally {await browser.close(); await new Promise<void>((resolve)=>server.close(()=>resolve()));}
});

test('Instagram photo flow passes through crop and edit when cross-posting is explicitly off',async()=>{
  const server=createServer((_req,res)=>res.writeHead(200,{'content-type':'text/html'}).end('<title>Fixture</title>'));
  await new Promise<void>((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  const address=server.address(); assert.ok(address && typeof address !== 'string'); const url=`http://127.0.0.1:${address.port}/acallmehere/`;
  const file=fileURLToPath(new URL('../../../assets/brand/knock-app-icon.jpg',import.meta.url));
  const browser=await chromium.launch({headless:true,...(process.env.KNOCK_TEST_BROWSER_PATH?{executablePath:process.env.KNOCK_TEST_BROWSER_PATH}:{})});
  try {
    const page=await browser.newPage(); await page.goto(url);
    // The switch is hypothetical. It was not exposed by the observed account.
    await page.setContent(`<a href="/acallmehere/" aria-label="acallmehere's profile picture">Profile</a>
      <input type="checkbox" role="switch" aria-label="Also share to Facebook"><a href="#" id="post">Post</a><div id="stage"></div><output id="clicks">0</output>
      <script>
        let stage=document.querySelector('#stage');
        document.querySelector('#post').onclick=e=>{e.preventDefault();stage.innerHTML='<h1>Create new post</h1><button id="select">Select From Computer</button><input id="media" type="file" hidden>';
          document.querySelector('#select').onclick=()=>document.querySelector('#media').click();
          document.querySelector('#media').onchange=()=>render('Crop');};
        function render(name){stage.innerHTML='<h1>'+name+'</h1><button id="next">Next</button>';
          document.querySelector('#next').onclick=()=>name==='Crop'?render('Edit'):final();}
        function final(){stage.innerHTML='<h1>Create new post</h1><img alt="Photo for tag placement"><textarea aria-label="Add a caption..."></textarea><button id="share">Share</button>';
          document.querySelector('#share').onclick=()=>{document.querySelector('#clicks').value++; stage.innerHTML='<h1>Post shared</h1><h3>Your post has been shared.</h3>';};}
      </script>`);
    const job:ClaimedJob={id:'fixture',lease:'fixture',snapshot:{},target:{platform:'instagram',format:'photo',account:'@acallmehere',caption:'Approved',title:'',
      visibility:null,madeForKids:null,scheduledAt:null,zone:null}};
    const workflow=createLocalMetaPhotoAdapter(page,job,url), phases:string[]=[];
    const result=await executeBrowserJob({target:job.target,file,workflow:{...workflow,url:()=> 'https://www.instagram.com/acallmehere/'},
      permissionVerified:async()=>true,stillAuthorized:async()=>true,checkpoint:async(phase)=>{phases.push(phase);}});
    assert.deepEqual(phases,['upload_started','submit_started']);
    assert.equal(await page.locator('#clicks').textContent(),'1');
    assert.equal(result.status,'published');
    await page.setContent('<h1>Post shared</h1><p>Confirmation details unavailable</p>');
    assert.equal(await workflow.result(),null,'one heading alone is not a verified confirmation');
  } finally {await browser.close(); await new Promise<void>((resolve)=>server.close(()=>resolve()));}
});

test('observed Reel flows verify destinations before one submission',async()=>{
  const server=createServer((_req,res)=>res.writeHead(200,{'content-type':'text/html'}).end('<title>Fixture</title>'));
  await new Promise<void>((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  const address=server.address(); assert.ok(address && typeof address !== 'string'); const url=`http://127.0.0.1:${address.port}/acallmehere/`;
  const file=fileURLToPath(new URL('../../../assets/canva-exports/yoga-flow.mp4',import.meta.url));
  const browser=await chromium.launch({headless:true,...(process.env.KNOCK_TEST_BROWSER_PATH?{executablePath:process.env.KNOCK_TEST_BROWSER_PATH}:{})});
  try {
    const page=await browser.newPage(); await page.goto(url);
    const base:ClaimedJob={id:'fixture',lease:'fixture',snapshot:{},target:{platform:'facebook',format:'reel',account:'Knock Application',caption:'Reel test',title:'',
      visibility:null,madeForKids:null,scheduledAt:null,zone:null}};
    // Instagram switch is hypothetical; the live Facebook composer did not expose it.
    await page.setContent(`<img alt="Profile picture of Knock Application"><textarea id="caption" aria-label="What's on your mind, Knock Application?"></textarea>
      <input type="checkbox" role="switch" aria-label="Also post to Instagram"><button>Share to story Off</button>
      <button id="attach">Add photos or videos or drag and drop</button><input id="media" type="file" hidden><div id="reel" hidden>
      <span>Create reel</span><span>Uploaded media</span><label><input type="checkbox" checked>Reels</label>
      <label><input type="checkbox">Feed</label><label><input type="checkbox">Profile</label></div><button id="post">Post</button><output id="clicks">0</output>
      <script>document.querySelector('#attach').onclick=()=>document.querySelector('#media').click();document.querySelector('#media').onchange=()=>{
        document.querySelector('#reel').hidden=false;document.querySelector('#caption').setAttribute('aria-label','Describe your reel...');};
        document.querySelector('#post').onclick=()=>document.querySelector('#clicks').value++;</script>`);
    const fb=createLocalMetaPhotoAdapter(page,base,url), phases:string[]=[];
    const result=await executeBrowserJob({target:base.target,file,workflow:{...fb,url:()=> 'https://www.facebook.com/post/create'},
      permissionVerified:async()=>true,stillAuthorized:async()=>true,checkpoint:async(phase)=>{phases.push(phase);}});
    assert.deepEqual(phases,['upload_started','submit_started']); assert.equal(result.status,'needs_verification');
    assert.equal(await page.locator('#clicks').textContent(),'1');
    await page.locator('#reel').evaluate((node)=>node.insertAdjacentHTML('beforeend','<span>Uploading 95%</span>'));
    await assert.rejects(()=>fb.inspect('submit'),/still uploading/);
    assert.equal(await page.locator('#clicks').textContent(),'1','upload in progress must not be submitted');
    await page.setContent(`<a id="profile-link" href="/acallmehere/" aria-label="acallmehere's profile picture">Profile</a><span id="profile-duplicate" role="link" aria-label="acallmehere's profile picture">Duplicate control</span><a href="#" id="post">Post</a><div id="stage"></div><output id="clicks">0</output>
      <script>let stage=document.querySelector('#stage'); document.querySelector('#post').onclick=e=>{e.preventDefault();setTimeout(()=>{
        stage.innerHTML='<h1>Create new post</h1><button id="select">Select From Computer</button><input id="media" type="file" hidden>';document.querySelector('#select').onclick=()=>document.querySelector('#media').click();
        document.querySelector('#media').onchange=()=>{stage.innerHTML='<h1>Video posts are now shared as reels</h1><button id="ok">OK</button>';document.querySelector('#ok').onclick=()=>render('Crop');};},150);};
        function render(name){stage.innerHTML='<h1>'+name+'</h1><button id="next">Next</button>';document.querySelector('#next').onclick=()=>name==='Crop'?render('Edit'):final();}
        function final(){document.querySelector('#profile-link').remove();document.querySelector('#profile-duplicate').remove();stage.innerHTML='<h1>New reel</h1><div><div><div><svg role="img" aria-label="Share to Facebook"></svg></div></div><input type="checkbox" role="switch"></div><textarea aria-label="Add a caption..."></textarea><button id="share">Share</button>';let profile=document.createElement('span');profile.setAttribute('role','link');profile.setAttribute('aria-label',"acallmehere's profile picture");profile.textContent='Profile';stage.append(profile);document.querySelector('#share').onclick=()=>{document.querySelector('#clicks').value++;stage.innerHTML='<h1>Shared reel</h1><h3>Your reel has been shared.</h3>';};}</script>`);
    const job:ClaimedJob={...base,target:{...base.target,platform:'instagram',account:'@acallmehere'}};
    const ig=createLocalMetaPhotoAdapter(page,job,url), igPhases:string[]=[];
    const igResult=await executeBrowserJob({target:job.target,file,workflow:{...ig,url:()=> 'https://www.instagram.com/acallmehere/'},
      permissionVerified:async()=>true,stillAuthorized:async()=>true,checkpoint:async(phase)=>{igPhases.push(phase);}});
    assert.deepEqual(igPhases,['upload_started','submit_started']); assert.equal(igResult.status,'published');
    assert.equal(await page.locator('#clicks').textContent(),'1');
    await page.setContent('<h1>Shared reel</h1><p>Confirmation details unavailable</p>');
    assert.equal(await ig.result(),null,'one heading alone is not a verified Reel confirmation');
  } finally {await browser.close(); await new Promise<void>((resolve)=>server.close(()=>resolve()));}
});
