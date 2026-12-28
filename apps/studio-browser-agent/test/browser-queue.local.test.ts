import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { Hono } from 'hono';

const database=process.env.TEST_DATABASE_URL;
test('browser review, authenticated routes, PostgreSQL and runner handle Meta photos and private YouTube', {skip:!database}, async()=>{
  process.env.DATABASE_URL=database;
  process.env.SOCIAL_STUDIO_ENABLED='true'; process.env.SOCIAL_STUDIO_BROWSER_AGENT_ENABLED='true';
  process.env.SOCIAL_STUDIO_BROWSER_JOBS_ENABLED='true';
  process.env.SOCIAL_STUDIO_BROWSER_FACEBOOK_PHOTO_PERMISSION_VERIFIED='true';
  process.env.SOCIAL_STUDIO_BROWSER_INSTAGRAM_PHOTO_PERMISSION_VERIFIED='true';
  process.env.SOCIAL_STUDIO_BROWSER_YOUTUBE_VIDEO_PERMISSION_VERIFIED='true';
  process.env.MEDIA_STORAGE='r2'; process.env.R2_ACCOUNT_ID='fixture'; process.env.R2_ACCESS_KEY_ID='fixture';
  process.env.R2_SECRET_ACCESS_KEY='fixture'; process.env.R2_ENDPOINT='https://fixture.r2.cloudflarestorage.com';
  const {sql}=await import('../../api/src/db/client.js');
  const {signToken}=await import('../../api/src/lib/auth.js');
  const {socialStudioRoutes}=await import('../../api/src/routes/social-studio.js');
  const {studioBrowserAgentRoutes}=await import('../../api/src/routes/studio-browser-agent.js');
  const {runOneJob}=await import('../../studio-browser-agent/src/runner.js');
  const {createLocalMetaPhotoAdapter,createFacebookPhotoAdapter}=await import('../../studio-browser-agent/src/meta-adapters.js');
  const {createLocalFacebookNativeScheduleAdapter}=await import('../../studio-browser-agent/src/meta-adapters.js');
  const {createLocalYouTubePrivateAdapter}=await import('../../studio-browser-agent/src/youtube-adapter.js');
  const {HttpJobApi}=await import('../../studio-browser-agent/src/job-api.js');
  const app=new Hono(); app.route('/v1/social-studio',socialStudioRoutes); app.route('/v1/studio-browser-agent',studioBrowserAgentRoutes);
  const user=randomUUID(), business=randomUUID(), draft=randomUUID(), asset=randomUUID(), session=randomUUID(),videoDraft=randomUUID(),videoAsset=randomUUID();
  const bytes=await readFile(fileURLToPath(new URL('../../../assets/brand/knock-app-icon.jpg',import.meta.url)));
  const checksum=createHash('sha256').update(bytes).digest('hex');
  let server:ReturnType<typeof createServer> | undefined;
  try {
    await sql`INSERT INTO mobile_users(id,phone,display_name) VALUES (${user},${user},'Test')`;
    await sql`INSERT INTO mobile_auth_sessions(id,user_id,expires_at) VALUES (${session},${user},now()+interval '1 hour')`;
    await sql`INSERT INTO providers(id,mobile_user_id,name,status) VALUES (${business},${user},'Test','active')`;
    await sql`INSERT INTO provider_memberships(provider_id,mobile_user_id,role) VALUES (${business},${user},'owner')`;
    const token=await signToken({sub:user,sid:session,name:'Test',email:'',roles:[],kind:'mobile'});
    const pairing=await app.request(`/v1/social-studio/businesses/${business}/browser-pairing`,{method:'POST',headers:{authorization:`Bearer ${token}`}});
    assert.equal(pairing.status,200); const {code}=await pairing.json() as {code:string};
    const paired=await app.request('/v1/studio-browser-agent/pair',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code,name:'Test desktop'})});
    assert.equal(paired.status,200); const device=await paired.json() as {token:string};
    assert.equal((await app.request('/v1/studio-browser-agent/heartbeat',{method:'POST',headers:{authorization:`Bearer ${device.token}`,'content-type':'application/json'},body:JSON.stringify({resumeExisting:true})})).status,200);
    const content={title:'Example',text:'Test caption',plans:[{platform:'facebook',format:'Feed'},{platform:'instagram',format:'Post'}]};
    const assets=[{id:asset,mime:'image/jpeg',width:100,height:100,byteSize:bytes.length,durationMs:null}];
    await sql`INSERT INTO social_studio_drafts(business_id,id,version,content,created_by,updated_by) VALUES (${business},${draft},1,${JSON.stringify(content)}::jsonb,${user},${user})`;
    await sql`INSERT INTO social_studio_assets(id,business_id,uploaded_by,object_key,storage,checksum,mime,byte_size,width,height,ready)
      VALUES (${asset},${business},${user},${asset},'r2',${checksum},'image/jpeg',${bytes.length},100,100,true)`;
    await sql`INSERT INTO social_studio_draft_assets(business_id,draft_id,asset_id,position) VALUES (${business},${draft},${asset},0)`;
    const videoBytes=await readFile(fileURLToPath(new URL('../../../assets/canva-exports/yoga-flow.mp4',import.meta.url)));
    const videoChecksum=createHash('sha256').update(videoBytes).digest('hex');
    const videoContent={title:'Private test',text:'Video description',plans:[{platform:'youtube',format:'Video',visibility:'private',madeForKids:true,tags:'',category:''}]};
    const videoAssets=[{id:videoAsset,mime:'video/mp4',width:720,height:1280,byteSize:videoBytes.length,durationMs:6000}];
    await sql`INSERT INTO social_studio_drafts(business_id,id,version,content,created_by,updated_by) VALUES (${business},${videoDraft},1,${JSON.stringify(videoContent)}::jsonb,${user},${user})`;
    await sql`INSERT INTO social_studio_assets(id,business_id,uploaded_by,object_key,storage,checksum,mime,byte_size,width,height,duration_ms,ready)
      VALUES (${videoAsset},${business},${user},${videoAsset},'r2',${videoChecksum},'video/mp4',${videoBytes.length},720,1280,6000,true)`;
    await sql`INSERT INTO social_studio_draft_assets(business_id,draft_id,asset_id,position) VALUES (${business},${videoDraft},${videoAsset},0)`;
    const component=fileURLToPath(new URL('../../web/src/app/studio/BrowserQueue.tsx',import.meta.url));
    const built=await build({bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
      import React from 'react'; import {createRoot} from 'react-dom/client'; import {BrowserQueue} from ${JSON.stringify(component)};
      const content=${JSON.stringify(content)}, assets=${JSON.stringify(assets)};
      createRoot(document.getElementById('root')!).render(<BrowserQueue business=${JSON.stringify(business)} content={content} assets={assets}
        nativeFacebookEnabled={true} saveDraft={async()=>({id:${JSON.stringify(draft)},version:1,updatedAt:'',content,assets})} />);`}});
    const bundle=built.outputFiles[0]!.text;
    const builtVideo=await build({bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
      import React from 'react'; import {createRoot} from 'react-dom/client'; import {BrowserQueue} from ${JSON.stringify(component)};
      const content=${JSON.stringify(videoContent)}, assets=${JSON.stringify(videoAssets)};
      createRoot(document.getElementById('root')!).render(<BrowserQueue business=${JSON.stringify(business)} content={content} assets={assets}
        nativeFacebookEnabled={false} saveDraft={async()=>({id:${JSON.stringify(videoDraft)},version:1,updatedAt:'',content,assets})} />);`}});
    const videoBundle=builtVideo.outputFiles[0]!.text;
    const agentComponent=fileURLToPath(new URL('../../web/src/app/studio/BrowserAgent.tsx',import.meta.url));
    const builtAgent=await build({bundle:true,write:false,outdir:'fixture',format:'iife',platform:'browser',jsx:'automatic',stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
      import React from 'react';import {createRoot} from 'react-dom/client';import {BrowserAgent} from ${JSON.stringify(agentComponent)};
      createRoot(document.getElementById('root')!).render(<BrowserAgent business=${JSON.stringify(business)} canManage={true}/>);`}});
    const agentBundle=builtAgent.outputFiles.find((file)=>file.path.endsWith('.js'))!.text;
    server=createServer(async(req,res)=>{
      if(req.url === '/bundle.js') {res.writeHead(200,{'content-type':'text/javascript'}).end(bundle);return;}
      if(req.url === '/youtube.js') {res.writeHead(200,{'content-type':'text/javascript'}).end(videoBundle);return;}
      if(req.url === '/youtube') {res.writeHead(200,{'content-type':'text/html'}).end('<div id="root"></div><script src="/youtube.js"></script>');return;}
      if(req.url === '/agent.js') {res.writeHead(200,{'content-type':'text/javascript'}).end(agentBundle);return;}
      if(req.url === '/agent') {res.writeHead(200,{'content-type':'text/html'}).end('<div id="root"></div><script src="/agent.js"></script>');return;}
      if(req.url === `/api/studio/businesses/${business}/assets/${asset}`) {res.writeHead(200,{'content-type':'image/jpeg'}).end(bytes);return;}
      if(req.method === 'POST' && req.url === `/api/studio/businesses/${business}/browser-jobs`) {
        let body=''; for await(const chunk of req) body+=chunk;
        const response=await app.request(`/v1/social-studio/businesses/${business}/browser-jobs`,{method:'POST',headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},body});
        res.writeHead(response.status,{'content-type':'application/json'}).end(await response.text()); return;
      }
      if(req.url?.startsWith(`/api/studio/businesses/${business}/browser-`)) {
        let body='';for await(const chunk of req) body+=chunk;
        const response=await app.request('/v1/social-studio'+req.url.slice('/api/studio'.length),{method:req.method,headers:{authorization:`Bearer ${token}`,...(body?{'content-type':'application/json'}:{})},...(body?{body}:{})});
        res.writeHead(response.status,{'content-type':'application/json'}).end(await response.text());return;
      }
      res.writeHead(200,{'content-type':'text/html'}).end('<div id="root"></div><script src="/bundle.js"></script>');
    });
    await new Promise<void>((resolve,reject)=>server!.once('error',reject).listen(0,'127.0.0.1',resolve));
    const address=server.address(); assert.ok(address && typeof address !== 'string'); const url=`http://127.0.0.1:${address.port}/`;
    const browser=await chromium.launch({headless:true,...(process.env.KNOCK_TEST_BROWSER_PATH?{executablePath:process.env.KNOCK_TEST_BROWSER_PATH}:{})});
    try {
      const page=await browser.newPage(); await page.goto(url);
      await page.getByRole('checkbox',{name:'facebook · photo'}).check();
      await page.getByRole('checkbox',{name:'instagram · photo'}).check();
      await page.getByLabel('Exact Page, account or channel').nth(0).fill('Knock Page');
      await page.getByLabel('Exact Page, account or channel').nth(1).fill('@knockaccount');
      await page.getByLabel('Caption or description').nth(1).fill('Instagram caption');
      await page.getByRole('button',{name:'Confirm and queue selected jobs'}).dblclick();
      await page.getByText('Jobs queued.',{exact:false}).waitFor();
      const records=await sql`SELECT id,target,state FROM studio_browser_jobs WHERE business_id=${business} ORDER BY target->>'platform'`;
      const [count]=await sql`SELECT count(*)::int AS count FROM studio_browser_jobs WHERE business_id=${business}`;
      assert.equal(count.count,2);
      assert.deepEqual(records.map((record)=>record.target.account),['Knock Page','@knockaccount']);
      assert.ok(records.every((record)=>record.state === 'queued'));
      const shared=await sql`SELECT asset_id FROM studio_browser_job_assets WHERE business_id=${business}`;
      assert.equal(shared.length,2); assert.ok(shared.every((row)=>row.asset_id === asset));
      const metaContext=await browser.newContext();const composer=await metaContext.newPage(); await composer.goto(url+'knockaccount/');
      const fbContext=composer.context();let facebookIds=['100'];
      await fbContext.route('https://www.facebook.com/**',async(route)=>{
        const u=new URL(route.request().url());let html='';
        if (u.pathname==='/post/create') html=`<a href="/123/ad_center/">Ad Centre</a><img alt="Profile picture of Knock Page"><textarea aria-label="What's on your mind?"></textarea>
          <button>Post audience Public</button><button>Share to story Off</button><button id="attach">Add photos or videos or drag and drop</button><input id="media" type="file" hidden>
          <div id="uploaded" hidden>Uploaded media</div><button>Post</button><script>document.querySelector('#attach').onclick=()=>document.querySelector('#media').click();document.querySelector('#media').onchange=()=>document.querySelector('#uploaded').hidden=false;</script>`;
        else if (u.pathname==='/settings') html='<a href="/123/allactivity/">Activity log</a><p>No Instagram connected</p>';
        else if (u.pathname==='/profile.php') {
          const ids=facebookIds;
          html=`<main aria-label="Page profile content"><h2>Posts</h2>${ids.map((id)=>`<div><h3><a href="/profile.php?id=123">Knock Page</a></h3><a href="#time" aria-label="1 minute ago">Time</a><button aria-label="Actions for this post by Knock Page"></button><a href="/photo/?fbid=${id}"><img alt="Photo"></a></div>`).join('')}</main>`;
        } else if (u.pathname==='/photo/') html='<img alt="Photo"><button>Zoom In</button><h2><a href="/profile.php?id=123">Knock Page</a></h2><p>Test caption</p><h2>Comments</h2>';
        else return route.abort();
        await route.fulfill({contentType:'text/html',body:html});
      });
      const fbComposer=await fbContext.newPage(),fbSettings=await fbContext.newPage();
      await fbComposer.goto('https://www.facebook.com/post/create');await fbSettings.goto('https://www.facebook.com/settings?tab=linked_instagram');
      const routeFetch:typeof fetch=async(input,init)=>app.request(new URL(String(input)).pathname,init);
      const api=new HttpJobApi('https://knock.fixture',device.token,routeFetch);
      const original=globalThis.fetch; globalThis.fetch=async(input)=>{
        assert.ok(new URL(String(input)).hostname.endsWith('.fixture.r2.cloudflarestorage.com'));
        return new Response(bytes,{headers:{'content-type':'image/jpeg'}});
      };
      const observed:Record<string,string>={};
      try {
        const make=async(job:any)=>{
          const facebook=job.target.platform === 'facebook';
          const caption=facebook?"What's on your mind?":'Add a caption...';
          const html=`<a href="/knockaccount/" aria-label="knockaccount's profile picture">Profile</a><input type="checkbox" role="switch" aria-label="Also share to Facebook"><a href="#" id="post">Post</a><div id="stage"></div>
            <script>let stage=document.querySelector('#stage');document.querySelector('#post').onclick=e=>{e.preventDefault();stage.innerHTML='<h1>Create new post</h1><button id="select">Select From Computer</button><input id="media" type="file" hidden>';document.querySelector('#select').onclick=()=>document.querySelector('#media').click();document.querySelector('#media').onchange=()=>render('Crop');};
            function render(name){stage.innerHTML='<h1>'+name+'</h1><button id="next">Next</button>';document.querySelector('#next').onclick=()=>name==='Crop'?render('Edit'):final();}
            function final(){stage.innerHTML='<h1>Create new post</h1><img alt="Photo for tag placement"><textarea aria-label="Add a caption..."></textarea><button id="share">Share</button>';document.querySelector('#share').onclick=()=>{stage.innerHTML='<h1>Post shared</h1><h3>Your post has been shared.</h3>';};}</script>`;
          if (!facebook) await composer.setContent(html);
          const w=facebook ? createFacebookPhotoAdapter(fbComposer,job,fbSettings) : createLocalMetaPhotoAdapter(composer,job,url+'knockaccount/');
          return {...w,url:()=>facebook?'https://www.facebook.com/':'https://www.instagram.com/',submit:async()=>{
            observed[job.target.platform]=await (facebook?fbComposer:composer).getByRole('textbox',{name:caption,exact:true}).inputValue(); await w.submit();if (facebook) facebookIds=['101','100'];}};
        };
        await runOneJob(api,{'facebook:photo':make,'instagram:photo':make});
        await runOneJob(api,{'facebook:photo':make,'instagram:photo':make});
      } finally {globalThis.fetch=original;}
      const finished=await sql`SELECT target->>'platform' AS platform,state,published_url FROM studio_browser_jobs WHERE business_id=${business} ORDER BY platform`;
      assert.deepEqual(finished.map((row)=>[row.platform,row.state]),[['facebook','published'],['instagram','published']]);
      assert.equal(finished[0]!.published_url,'https://www.facebook.com/photo/?fbid=101');
      assert.deepEqual(observed,{facebook:'Test caption',instagram:'Instagram caption'});
      // Review and resume an already-uploaded draft through the actual Studio
      // control, authenticated route, pinned lease, runner and Facebook adapter.
      await page.reload();await page.getByRole('checkbox',{name:'facebook · photo'}).check();
      await page.getByLabel('Exact Page, account or channel').fill('Knock Page');
      await page.getByRole('button',{name:'Confirm and queue selected jobs'}).click();await page.getByText('Jobs queued.',{exact:false}).waitFor();
      const pending=await api.claim(['facebook:photo']);assert.ok(pending);
      await api.checkpoint(pending,'upload_started');await api.finish(pending,{state:'needs_verification'});
      assert.equal((await app.request('/v1/studio-browser-agent/heartbeat',{method:'POST',headers:{authorization:`Bearer ${device.token}`}})).status,200);
      const agentReview=await browser.newPage();await agentReview.goto(url+'agent');
      await agentReview.getByText('Start the updated agent on the original device to resume.').waitFor();
      assert.equal(await agentReview.getByRole('button',{name:'Review Facebook draft'}).isEnabled(),false);
      assert.equal((await app.request('/v1/studio-browser-agent/heartbeat',{method:'POST',headers:{authorization:`Bearer ${device.token}`,'content-type':'application/json'},body:JSON.stringify({resumeExisting:true})})).status,200);
      await agentReview.getByRole('button',{name:'Refresh agent status'}).click();
      await agentReview.getByRole('button',{name:'Review Facebook draft'}).click();
      await agentReview.getByRole('img',{name:'Photo to match in the Facebook draft'}).waitFor();
      await agentReview.getByRole('checkbox',{name:'I verified the open draft and its sharing settings.'}).check();
      await agentReview.getByRole('button',{name:'Resume draft'}).click();
      await agentReview.getByText('Waiting for the original device to resume the draft.').waitFor();
      const noDownloadApi={claim:api.claim.bind(api),media:async()=>{throw new Error('resume must not download');},renew:api.renew.bind(api),checkpoint:api.checkpoint.bind(api),finish:api.finish.bind(api)};
      await runOneJob(noDownloadApi,{'facebook:photo':async(job)=>{
        const workflow=createFacebookPhotoAdapter(fbComposer,job,fbSettings);
        return {...workflow,upload:async()=>{throw new Error('resume must not upload');},fill:async()=>{throw new Error('resume must not alter the draft');},submit:async()=>{await workflow.submit();facebookIds=['102','101','100'];}};
      }});
      const [resumedRow]=await sql`SELECT state,published_url FROM studio_browser_jobs WHERE id=${pending.id}`;
      assert.equal(resumedRow.state,'published');assert.equal(resumedRow.published_url,'https://www.facebook.com/photo/?fbid=102');
      const youtubeReview=await browser.newPage();await youtubeReview.goto(url+'youtube');
      await youtubeReview.getByRole('checkbox',{name:'youtube · video'}).check();
      await youtubeReview.getByLabel('Exact Page, account or channel').fill('probe');
      await youtubeReview.getByLabel('YouTube channel ID').fill('UC1NUWDamUD4IWFKbxkwKyzA');
      await youtubeReview.getByRole('button',{name:'Confirm and queue selected jobs'}).click();
      await youtubeReview.getByText('Jobs queued.',{exact:false}).waitFor();
      const youtubePage=await browser.newPage();await youtubePage.goto(url);
      await youtubePage.setContent(`<div id="entity-label-container"><div>Your channel</div><div id="entity-name">probe</div></div>
        <a aria-label="YouTube Studio dashboard" href="/channel/UC1NUWDamUD4IWFKbxkwKyzA">Dashboard</a><button id="create">Create</button><h3>Visibility</h3><img alt="Finished processing"><div id="stage" role="dialog"></div>
        <script>window.fixtureResult='published';let stage=document.querySelector('#stage');document.querySelector('#create').onclick=()=>{stage.innerHTML='<button id="text-item-0">Upload videos</button>';document.querySelector('#text-item-0').onclick=()=>{
        stage.innerHTML='<button id="select">Select files</button><input type="file" id="media" hidden>';document.querySelector('#select').onclick=()=>document.querySelector('#media').click();document.querySelector('#media').onchange=details;};};
        function details(){stage.innerHTML=\`<div role="tablist"><button role="tab" id="details">Details</button><button role="tab" id="visibility">Visibility</button></div><div id="details-body">
        <div role="textbox" contenteditable="true" aria-label="Add a title that describes your video (type @ to mention a channel)"></div><div role="textbox" contenteditable="true" aria-label="Tell viewers about your video (type @ to mention a channel)"></div>
        <label><input type="radio" name="kids">Yes, it's made for kids</label><label><input type="radio" name="kids">No, it's not made for kids</label></div><h1 id="step" hidden></h1>
        <div id="visibility-body" hidden><label><input type="radio" name="privacy">Private</label><a id="video-link" href="https://youtu.be/JL2pg0IogJU">Video link</a><button id="save">Save</button></div><button id="next">Next</button>\`;
        let index=0;const heading=document.querySelector('#step'),detail=document.querySelector('#details-body'),vis=document.querySelector('#visibility-body');
        document.querySelector('#next').onclick=()=>{detail.hidden=true;heading.hidden=false;heading.textContent=['Video elements','Checks','Visibility'][index++];if(index===3)vis.hidden=false;};
        document.querySelector('#details').onclick=()=>{detail.hidden=false;vis.hidden=true;heading.hidden=true;};document.querySelector('#visibility').onclick=()=>{detail.hidden=true;vis.hidden=false;heading.hidden=false;heading.textContent='Visibility';};
        document.querySelector('#save').onclick=()=>{stage.innerHTML=window.fixtureResult==='processing'?'<p>Your private video is still processing standard definition (SD).</p>':'<p>This video is only visible to you.</p>';};}</script>`);
      globalThis.fetch=async(input)=>{assert.ok(new URL(String(input)).hostname.endsWith('.fixture.r2.cloudflarestorage.com'));
        return new Response(videoBytes,{headers:{'content-type':'video/mp4'}});};
      try {await runOneJob(api,{'youtube:video':async(job)=>{const w=createLocalYouTubePrivateAdapter(youtubePage,job,url);
        return {...w,url:()=> 'https://studio.youtube.com/channel/UC1NUWDamUD4IWFKbxkwKyzA'};}});} finally {globalThis.fetch=original;}
      const [youtubeResult]=await sql`SELECT state,published_url FROM studio_browser_jobs WHERE business_id=${business} AND draft_id=${videoDraft}`;
      assert.equal(youtubeResult.state,'published');assert.equal(youtubeResult.published_url,'https://youtu.be/JL2pg0IogJU');
      // A second reviewed job exercises the live-observed private-processing
      // confirmation through UI, authenticated API, lease, runner and storage.
      await youtubeReview.reload();
      await youtubeReview.getByRole('checkbox',{name:'youtube · video'}).check();
      await youtubeReview.getByLabel('Exact Page, account or channel').fill('probe');
      await youtubeReview.getByLabel('YouTube channel ID').fill('UC1NUWDamUD4IWFKbxkwKyzA');
      await youtubeReview.getByRole('button',{name:'Confirm and queue selected jobs'}).click();
      await youtubeReview.getByText('Jobs queued.',{exact:false}).waitFor();
      await youtubePage.evaluate(()=>{(window as Window & {fixtureResult:string}).fixtureResult='processing';document.querySelector('#stage')!.innerHTML='';});
      globalThis.fetch=async(input)=>{assert.ok(new URL(String(input)).hostname.endsWith('.fixture.r2.cloudflarestorage.com'));
        return new Response(videoBytes,{headers:{'content-type':'video/mp4'}});};
      try {await runOneJob(api,{'youtube:video':async(job)=>{const w=createLocalYouTubePrivateAdapter(youtubePage,job,url);
        return {...w,url:()=> 'https://studio.youtube.com/channel/UC1NUWDamUD4IWFKbxkwKyzA'};}});} finally {globalThis.fetch=original;}
      const youtubeResults=await sql`SELECT state,published_url,processing_video_id FROM studio_browser_jobs WHERE business_id=${business} AND draft_id=${videoDraft} ORDER BY created_at`;
      assert.deepEqual(youtubeResults.map((row)=>[row.state,row.published_url,row.processing_video_id]),
        [['published','https://youtu.be/JL2pg0IogJU',null],['processing',null,'JL2pg0IogJU']]);
      // Exercise the opt-in Facebook native schedule from review through the
      // authenticated queue, real PostgreSQL, runner and simulated composer.
      const scheduleReview=await browser.newPage();await scheduleReview.goto(url);
      await scheduleReview.getByRole('checkbox',{name:'facebook · photo'}).check();
      await scheduleReview.getByLabel('Exact Page, account or channel').fill('Knock Page');
      await scheduleReview.getByLabel('Optional schedule in UTC').fill('2030-01-01T10:00');
      await scheduleReview.getByLabel('Scheduling method').selectOption('native');
      await scheduleReview.getByRole('checkbox',{name:'instagram · photo'}).check();
      await scheduleReview.getByLabel('Exact Page, account or channel').nth(1).fill('@knockaccount');
      await scheduleReview.getByRole('button',{name:'Confirm and queue selected jobs'}).click();
      await scheduleReview.getByText('Platform scheduling currently supports Facebook photos only.').waitFor();
      await scheduleReview.getByRole('checkbox',{name:'instagram · photo'}).uncheck();
      await scheduleReview.getByLabel('Facebook Page time zone').fill('Not/AZone');
      await scheduleReview.getByRole('button',{name:'Confirm and queue selected jobs'}).click();
      await scheduleReview.getByText('Enter a valid Facebook Page time zone, such as Asia/Kolkata.').waitFor();
      await scheduleReview.getByLabel('Facebook Page time zone').fill('Asia/Kolkata');
      await scheduleReview.getByText(/Facebook Page time:.*15:30/).waitFor();
      await scheduleReview.getByRole('button',{name:'Confirm and queue selected jobs'}).click();
      await scheduleReview.getByText('Jobs queued.',{exact:false}).waitFor();
      const [scheduledJob]=await sql`SELECT id,target,state FROM studio_browser_jobs WHERE business_id=${business} AND target->>'scheduleMode'='native'`;
      assert.equal(scheduledJob.state,'queued');assert.equal(scheduledJob.target.zone,'Asia/Kolkata');
      assert.equal(scheduledJob.target.scheduledAt,'2030-01-01T10:00:00.000Z');
      const scheduledComposer=await browser.newPage();await scheduledComposer.goto(url);
      await scheduledComposer.setContent(`<img alt="Profile picture of Knock Page"><textarea aria-label="What's on your mind?"></textarea>
        <button>Share to story Off</button><button id="attach">Add photos or videos or drag and drop</button><input id="media" type="file" hidden><div id="uploaded" hidden>Uploaded media</div>
        <button id="schedule">Schedule</button><div id="dialog" hidden><h2>Scheduling options</h2><label><input type="radio" name="when" checked>Schedule for later</label>
        <input role="combobox" aria-label="Open Date Picker" id="date"><input role="combobox" aria-label="Open Time Picker" id="time"><button id="done">Done</button><button id="close" aria-label="Close composer dialogue">Close</button></div><button id="submit" hidden>Schedule Post</button><div id="toast"></div>
        <script>document.querySelector('#attach').onclick=()=>document.querySelector('#media').click();document.querySelector('#media').onchange=()=>document.querySelector('#uploaded').hidden=false;
        let dialog=document.querySelector('#dialog'),schedule=document.querySelector('#schedule');schedule.onclick=()=>dialog.hidden=false;
        document.querySelector('#done').onclick=()=>{dialog.hidden=true;schedule.textContent='1 Jan at 15:30';document.querySelector('#submit').hidden=false;};
        document.querySelector('#close').onclick=()=>dialog.hidden=true;document.querySelector('#submit').onclick=()=>document.querySelector('#toast').textContent='Your post is scheduled.';</script>`);
      globalThis.fetch=async(input)=>{assert.ok(new URL(String(input)).hostname.endsWith('.fixture.r2.cloudflarestorage.com'));return new Response(bytes,{headers:{'content-type':'image/jpeg'}});};
      try {await runOneJob(api,{'facebook:photo':async(job)=>{
        const workflow=createLocalFacebookNativeScheduleAdapter(scheduledComposer,job,url,{timeZone:async()=> 'Asia/Calcutta',crossPostDisabled:async()=>true,confirmScheduled:async()=>true});
        return {...workflow,url:()=> 'https://www.facebook.com/post/create'};
      }});} finally {globalThis.fetch=original;}
      const [nativeResult]=await sql`SELECT state FROM studio_browser_jobs WHERE id=${scheduledJob.id}`;
      assert.equal(nativeResult.state,'scheduled');
    } finally {await browser.close();}
  } finally {
    if(server) await new Promise<void>((resolve)=>server!.close(()=>resolve()));
    await sql`DELETE FROM providers WHERE id=${business}`;
    await sql`DELETE FROM social_studio_assets WHERE id=${asset}`;
    await sql`DELETE FROM social_studio_assets WHERE id=${videoAsset}`;
    await sql`DELETE FROM mobile_users WHERE id=${user}`;
    await sql.end({timeout:5});
  }
});
