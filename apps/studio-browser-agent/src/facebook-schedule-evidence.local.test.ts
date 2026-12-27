import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { executeBrowserJob } from './executor.js';
import { createFacebookNativeScheduleAdapter } from './meta-adapters.js';
import { createFacebookScheduleEvidence, facebookCrossPostDisabled, facebookInstagramConnection, selectFacebookPhotoTabs, selectFacebookScheduleTabs } from './facebook-schedule-evidence.js';
import type { ClaimedJob } from './runner.js';

test('native Facebook scheduling requires live Page evidence and a matching scheduled row',async()=>{
  const browser=await chromium.launch({headless:true,...(process.env.KNOCK_TEST_BROWSER_PATH?{executablePath:process.env.KNOCK_TEST_BROWSER_PATH}:{})});
  const context=await browser.newContext();let linked=false,plannerZone='Asia/Calcutta',settingsPageId='123';
  await context.route('**/*',async(route)=>{
    const url=new URL(route.request().url());let html='';
    if (url.hostname !== 'www.facebook.com') {await route.abort();return;}
    if (url.pathname === '/post/create') html=`<a href="/123/ad_center/">Ad Centre</a><img alt="Profile picture of Knock Page"><textarea aria-label="What's on your mind?"></textarea>
      <button>Share to story Off</button><button id="attach">Add photos or videos or drag and drop</button><input id="media" type="file" hidden><div id="uploaded" hidden>Uploaded media</div>
      <button id="schedule">Schedule</button><div id="dialog" hidden><h2>Scheduling options</h2><label><input type="radio" name="when" checked>Schedule for later</label>
      <input role="combobox" aria-label="Open Date Picker" id="date"><input role="combobox" aria-label="Open Time Picker" id="time">
      <button id="done">Done</button><button id="close" aria-label="Close composer dialogue">Close</button></div><button id="submit" hidden>Schedule Post</button>
      <script>document.querySelector('#attach').onclick=()=>document.querySelector('#media').click();document.querySelector('#media').onchange=()=>document.querySelector('#uploaded').hidden=false;
      let dialog=document.querySelector('#dialog'),schedule=document.querySelector('#schedule');schedule.onclick=()=>dialog.hidden=false;
      document.querySelector('#done').onclick=()=>{dialog.hidden=true;schedule.textContent='1 Jan at 15:30';document.querySelector('#submit').hidden=false;};
      document.querySelector('#close').onclick=()=>dialog.hidden=true;document.querySelector('#submit').onclick=()=>location.href='/professional_dashboard/content_calendar/?highlighted_story_id=test';</script>`;
    else if (url.pathname === '/professional_dashboard/content_calendar/') html=`<p>India Standard Time (${plannerZone})</p><a href="/professional_dashboard/content/content_library/">Content Library</a>${url.search?' <p>Your post is scheduled.</p>':''}`;
    else if (url.pathname === '/settings') html=`<div id="nav"></div>${linked?'<p>Connected Instagram</p>':'<p>No Instagram connected</p>'}<script>setTimeout(()=>document.querySelector('#nav').innerHTML='<a href="/${settingsPageId}/allactivity/">Activity log</a>',100)</script>`;
    else if (url.pathname === '/professional_dashboard/content/content_library/') html=`<div role="tab" onclick="location.search='?filter=SCHEDULED'">Scheduled</div><table><tr><td><h2>Scheduled fixture</h2><span>Scheduled</span></td><td>1 Jan 2030, 15:30</td></tr></table>`;
    else {await route.abort();return;}
    await route.fulfill({status:200,contentType:'text/html',body:html});
  });
  try {
    const composer=await context.newPage(),planner=await context.newPage(),settings=await context.newPage();
    await composer.goto('https://www.facebook.com/post/create');await planner.goto('https://www.facebook.com/professional_dashboard/content_calendar/');await settings.goto('https://www.facebook.com/settings?tab=linked_instagram');
    const tabs=selectFacebookScheduleTabs([composer,planner,settings]);assert.ok(tabs);
    assert.ok(selectFacebookPhotoTabs([composer,settings]));
    assert.equal(selectFacebookPhotoTabs([composer,composer,settings]),null);
    assert.equal(await facebookCrossPostDisabled(settings,composer),true);
    settingsPageId='456';assert.equal(await facebookCrossPostDisabled(settings,composer),false);settingsPageId='123';
    linked=true;assert.equal(await facebookInstagramConnection(settings,composer),'linked');linked=false;
    const job:ClaimedJob={id:'fixture',lease:'fixture',snapshot:{},target:{platform:'facebook',format:'photo',account:'Knock Page',caption:'Scheduled fixture',title:'',
      visibility:null,madeForKids:null,scheduledAt:'2030-01-01T10:00:00.000Z',zone:'Asia/Kolkata',scheduleMode:'native'}};
    const file=fileURLToPath(new URL('../../../assets/brand/knock-app-icon.jpg',import.meta.url)),phases:string[]=[];
    const evidence=createFacebookScheduleEvidence(composer,planner,settings,job);
    const workflow=createFacebookNativeScheduleAdapter(composer,job,evidence);
    const args={target:job.target,file,workflow,permissionVerified:async()=>true,stillAuthorized:async()=>true,checkpoint:async(p:string)=>{phases.push(p);}};
    assert.equal((await executeBrowserJob(args)).status,'scheduled');assert.deepEqual(phases,['upload_started','submit_started']);
    await composer.goto('https://www.facebook.com/post/create');phases.length=0;linked=true;
    assert.equal((await executeBrowserJob(args)).status,'needs_attention');assert.deepEqual(phases,[]);
    linked=false;plannerZone='UTC';await composer.goto('https://www.facebook.com/post/create');
    assert.equal((await executeBrowserJob(args)).status,'needs_attention');assert.deepEqual(phases,[]);
    assert.equal(selectFacebookScheduleTabs([composer,planner,settings,settings]),null);
  } finally {await context.close();await browser.close();}
});
