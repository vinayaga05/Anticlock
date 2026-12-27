import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { Page } from 'playwright';
import { createLocalFixtureAdapter } from './adapters.js';
import type { ClaimedJob } from './runner.js';

/** Controlled local fixture, never served by the production agent. */
export async function exerciseLocalComposers(page: Page, origin: string, image: string, video: string) {
  assert.equal(new URL(origin).hostname, '127.0.0.1');
  const cases = [
    {platform:'facebook',format:'photo',account:'Facebook Page',accountLabel:'Page',media:'Add photos or video',caption:'Post text',cross:'Also post to Instagram',button:'Publish',file:image},
    {platform:'facebook',format:'video',account:'Facebook Page',accountLabel:'Page',media:'Add photos or video',caption:'Post text',cross:'Also post to Instagram',button:'Publish',file:video},
    {platform:'instagram',format:'photo',account:'Instagram Account',accountLabel:'Instagram account',media:'Select from computer',caption:'Caption',cross:'Also share to Facebook',button:'Share',file:image},
    {platform:'instagram',format:'reel',account:'Instagram Account',accountLabel:'Instagram account',media:'Select from computer',caption:'Caption',cross:'Also share to Facebook',button:'Share',file:video},
    {platform:'youtube',format:'video',account:'YouTube Channel',accountLabel:'Channel',media:'Select files',caption:'Description',cross:'',button:'Publish',file:video},
    {platform:'youtube',format:'video',account:'YouTube Channel',accountLabel:'Channel',media:'Select files',caption:'Description',cross:'',button:'Publish',file:video,scheduled:true},
    {platform:'youtube',format:'community',account:'YouTube Channel',accountLabel:'Channel',media:'Select files',caption:'Description',cross:'',button:'Publish',file:image},
  ] as const;
  for (const c of cases) {
    const youtube=c.platform === 'youtube';
    const scheduled='scheduled' in c && c.scheduled;
    const job: ClaimedJob={id:'local-test',lease:'local-test',snapshot:{},target:{platform:c.platform,format:c.format,account:c.account,
      caption:`Caption for ${c.platform}`,title:'Example title',visibility:youtube?'unlisted':null,madeForKids:youtube && c.format === 'video'?false:null,
      scheduledAt:scheduled?'2030-01-01T10:00:00.000Z':null,zone:scheduled?'Asia/Kolkata':null,scheduleMode:scheduled?'native':null}};
    await page.setContent(`<!doctype html><title>Knock local composer test</title>
      <label>${c.accountLabel}<input value="${c.account}"></label><label>Post type<input value="${c.format}"></label>
      ${c.cross ? `<label>${c.cross}<input type="checkbox"></label>` : ''}
      <label>${c.media}<input type="file"></label><label>${c.caption}<textarea></textarea></label>
      ${youtube ? '<label>Title<input></label><label for="visibility">Visibility</label><select id="visibility"><option value="private">Private</option><option value="unlisted">Unlisted</option></select><label for="audience">Audience</label><select id="audience"><option value="yes">Yes</option><option value="no">No</option></select>' : ''}
      ${scheduled ? '<label>Scheduled at<input></label><label>Time zone<input></label>' : ''}
      <button>${scheduled ? 'Schedule' : c.button}</button><div role="status" hidden></div>
      <script>document.querySelector('button').onclick=()=>{let s=document.querySelector('[role=status]');s.hidden=false;s.textContent='${scheduled ? 'Scheduled' : 'Published'}';}</script>`);
    const workflow=createLocalFixtureAdapter(page,job,origin);
    const settings=await workflow.inspect('upload');
    assert.equal(settings.account,c.account); assert.equal(settings.format,c.format); assert.equal(settings.crossPostDisabled,true);
    await workflow.upload(c.file);
    const digest=await page.getByLabel(c.media,{exact:true}).evaluate(async (element)=>{
      const file=(element as HTMLInputElement).files?.[0]; if (!file) throw new Error('No file attached.');
      return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await file.arrayBuffer())),(b)=>b.toString(16).padStart(2,'0')).join('');
    });
    assert.equal(digest,createHash('sha256').update(await readFile(c.file)).digest('hex'));
    await workflow.fill();
    const final=await workflow.inspect('submit');
    assert.equal(final.visibility,job.target.visibility); assert.equal(final.madeForKids,job.target.madeForKids);
    assert.equal(final.scheduledAt,job.target.scheduledAt); assert.equal(final.zone,job.target.zone);
    await workflow.submit(); assert.equal((await workflow.result())?.status,scheduled?'scheduled':'published');
    if (c.cross) {
      await page.getByLabel(c.cross,{exact:true}).check();
      assert.equal((await workflow.inspect('upload')).crossPostDisabled,false);
    }
  }
}
