import type { Locator, Page } from 'playwright';
import type { BrowserWorkflow, VisibleSettings } from './executor.js';
import type { ClaimedJob } from './runner.js';
import { actionDecision } from './safety.js';
import { withFacebookNativeSchedule, type FacebookScheduleEvidence } from './facebook-native-schedule.js';
import { facebookInstagramConnection } from './facebook-schedule-evidence.js';
import { createFacebookPhotoConfirmation } from './facebook-photo-confirmation.js';

/**
 * Photo and Reel workflows for the observed Facebook Page and Instagram composers.
 * These adapters remain unregistered until cross-post and result verification
 * can be established for the connected accounts. Unknown controls fail closed.
 */
export function createMetaPhotoAdapter(page:Page, job:ClaimedJob):BrowserWorkflow {
  return makeMetaPhotoAdapter(page,job,(url)=>actionDecision({platform:job.target.platform,url,action:'inspect',
    permissionVerified:true,pairedDeviceActive:true,draftRevisionCurrent:true,accountMatches:true,crossPostDisabled:true}).allowed);
}

/** Test helper: all interactions are restricted to the exact loopback page. */
export function createLocalMetaPhotoAdapter(page:Page,job:ClaimedJob,url:string):BrowserWorkflow {
  const parsed=new URL(url);
  if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1' || parsed.username || parsed.password) throw new Error('Fixture must use loopback.');
  return makeMetaPhotoAdapter(page,job,(current)=>current === url);
}

export function withFacebookPhotoEvidence(base:BrowserWorkflow, connection:()=>Promise<'linked'|'unlinked'|'unknown'>):BrowserWorkflow {
  return {...base,inspect:async(stage)=>{
    const shown=await base.inspect(stage);
    const status=await connection();
    const disabled=shown.crossPostDisabled===false || status==='unknown' ? false : status==='unlinked' ? true : shown.crossPostDisabled;
    return {...shown,crossPostDisabled:stage==='submit' ? disabled===true : disabled};
  }};
}

/** The Page settings tab must belong to the same explicitly shared session. */
export function createFacebookPhotoAdapter(page:Page,job:ClaimedJob,linked:Page):BrowserWorkflow {
  if (job.target.platform !== 'facebook' || job.target.format !== 'photo' || job.target.scheduleMode === 'native' || page.context() !== linked.context())
    throw new Error('A Facebook photo and matching Page settings are required.');
  const base=withFacebookPhotoEvidence(createMetaPhotoAdapter(page,job),()=>facebookInstagramConnection(linked,page));
  const confirmation=createFacebookPhotoConfirmation(page,job);
  return {...base,submit:async()=>{
    await confirmation.beforeSubmit();
    try {
      const shown=await base.inspect('submit');
      if (shown.account!==job.target.account || shown.crossPostDisabled!==true) throw new Error('Facebook destination changed.');
      await base.submit();
    } catch (error) {await confirmation.discard();throw error;}
  },result:()=>confirmation.result()};
}

/** Native scheduling is not registered until live result and destination checks are verified. */
export function createFacebookNativeScheduleAdapter(page:Page,job:ClaimedJob,evidence:FacebookScheduleEvidence):BrowserWorkflow {
  const allowed=(url:string)=>actionDecision({platform:'facebook',url,action:'inspect',permissionVerified:true,
    pairedDeviceActive:true,draftRevisionCurrent:true,accountMatches:true,crossPostDisabled:true}).allowed;
  return withFacebookNativeSchedule(page,job,makeMetaPhotoAdapter(page,job,allowed,true),evidence,allowed);
}

export function createLocalFacebookNativeScheduleAdapter(page:Page,job:ClaimedJob,url:string,evidence:FacebookScheduleEvidence):BrowserWorkflow {
  const parsed=new URL(url);
  if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1' || parsed.username || parsed.password) throw new Error('Fixture must use loopback.');
  const allowed=(current:string)=>current === url;
  return withFacebookNativeSchedule(page,job,makeMetaPhotoAdapter(page,job,allowed,true),evidence,allowed);
}

function makeMetaPhotoAdapter(page:Page,job:ClaimedJob,allowed:(url:string)=>boolean,allowNative=false):BrowserWorkflow {
  if (!['facebook','instagram'].includes(job.target.platform) || !['photo','reel'].includes(job.target.format)) throw new Error('Only Meta photo posts and Reels are supported.');
  if (job.target.scheduleMode === 'native' && !allowNative) throw new Error('Native scheduling has not been verified.');
  const facebook=job.target.platform === 'facebook';
  const reel=job.target.format === 'reel';
  const account=job.target.account.replace(/^@/,'');
  const guard=()=>{if (!allowed(page.url())) throw new Error('Composer tab changed origin.');};
  const uniqueVisible=async(locator:Locator,timeout=2000)=>{guard(); const visible=locator.filter({visible:true});
    await visible.first().waitFor({state:'visible',timeout});guard();
    if (await visible.count() !== 1) throw new Error('Expected composer control is unavailable.');return visible;};
  const matches=async(locator:Locator)=>{guard();return await locator.filter({visible:true}).count() === 1;};
  const title=()=>page.getByRole('heading',{name:reel?'New reel':'Create new post',exact:true});
  let priorReelConfirmation=false;
  const metaAccount=()=>facebook
    ? page.getByRole('img',{name:`Profile picture of ${account}`,exact:true})
    : page.getByRole('link',{name:`${account}'s profile picture`,exact:true}).and(page.locator('a[href]'));
  const caption=()=>facebook
    ? page.getByRole('textbox',{name:reel?'Describe your reel...':/^What's on your mind(?:, .+)?\?$/,exact:reel})
    : page.getByRole('textbox',{name:'Add a caption...',exact:true});
  const crossPost=()=>page.getByRole('switch',{name:facebook?'Also post to Instagram':'Also share to Facebook',exact:true});
  const crossPostOff=async():Promise<boolean | null>=>{
    if (await matches(crossPost())) return !(await crossPost().isChecked());
    if (!facebook) {
      const icon=page.getByRole('img',{name:'Share to Facebook',exact:true});
      if (await matches(icon)) {
        const toggle=icon.locator('..').locator('..').locator('..').getByRole('switch');
        if (await matches(toggle)) return !(await toggle.isChecked());
      }
    }
    return null;
  };
  const inspect=async(stage:'upload'|'submit'):Promise<VisibleSettings>=>{
    if (facebook && stage === 'upload') {
      try {await uniqueVisible(page.getByRole('textbox',{name:/^What's on your mind(?:, .+)?\?$/}),15000);}
      catch {console.error('Facebook composer is not ready: the Page post text field is unavailable.');throw new Error('Facebook composer is not ready.');}
    }
    const accountControl=!facebook && stage === 'submit'
      ? page.getByRole('link',{name:`${account}'s profile picture`,exact:true}) : metaAccount();
    let accountMatches=await matches(accountControl);
    if (accountMatches && !facebook) {
      const href=stage === 'submit' ? page.url() : await (await uniqueVisible(accountControl)).getAttribute('href');
      try {
        const profile=new URL(href ?? '',page.url());
        accountMatches=profile.origin === new URL(page.url()).origin &&
          profile.pathname.toLowerCase() === `/${account.toLowerCase()}/` && !profile.search && !profile.hash;
      } catch { accountMatches=false; }
    }
    const cross=await crossPostOff();
    const storyOff=!facebook || await matches(page.getByRole('button',{name:'Share to story Off',exact:true}));
    const crossPostDisabled=storyOff ? cross : false;
    if (!facebook && stage === 'upload') await uniqueVisible(page.getByRole('link',{name:'Post',exact:true}));
    else if (!facebook) await uniqueVisible(title());
    if (stage === 'submit') {
      const editor=await uniqueVisible(caption());
      if (await editor.inputValue().catch(async()=>await editor.innerText()) !== job.target.caption) throw new Error('Caption changed.');
      if (facebook) {
        await uniqueVisible(page.getByText('Uploaded media',{exact:true}));
        if (job.checkpoint==='upload_started') await uniqueVisible(page.getByRole('button',{name:'Post audience Public',exact:true}));
        if (reel) {
          // Facebook can expose the Reel editor while its video remains at
          // "Uploading 95%". Do not submit an incompletely uploaded video.
          if (await page.getByText(/^Uploading\s+\d{1,3}%$/).filter({visible:true}).count() > 0)
            throw new Error('The Reel video is still uploading.');
          await uniqueVisible(page.getByText('Create reel',{exact:true}));
          if (!(await (await uniqueVisible(page.getByRole('checkbox',{name:'Reels',exact:true}))).isChecked()) ||
              await (await uniqueVisible(page.getByRole('checkbox',{name:'Feed',exact:true}))).isChecked() ||
              await (await uniqueVisible(page.getByRole('checkbox',{name:'Profile',exact:true}))).isChecked()) throw new Error('Reel destinations changed.');
        }
      } else if (!reel) await uniqueVisible(page.getByRole('img',{name:'Photo for tag placement',exact:true}));
    }
    return {platform:job.target.platform,account:accountMatches?job.target.account:'',format:job.target.format,crossPostDisabled,
      visibility:null,madeForKids:null,scheduledAt:null,zone:null};
  };
  return {
    url:()=>page.url(), inspect,
    upload:async(file)=>{
      let step='opening the composer';
      try {guard();
      if (!facebook) {await (await uniqueVisible(page.getByRole('link',{name:'Post',exact:true}))).click(); await uniqueVisible(page.getByRole('heading',{name:'Create new post',exact:true}),30000);}
      step='finding the file selector';
      const button=await uniqueVisible(page.getByRole('button',{name:facebook?'Add photos or videos or drag and drop':'Select From Computer',exact:true}),30000);
      step='opening the file chooser';
      const [chooser]=await Promise.all([page.waitForEvent('filechooser',{timeout:10000}),button.click()]);
      guard();step='attaching the media'; await chooser.setFiles(file);step='waiting for media controls';
      if (facebook) await page.getByText('Uploaded media',{exact:true}).waitFor({state:'visible',timeout:30000});
      else {
        const crop=page.getByRole('heading',{name:'Crop',exact:true});
        const warning=page.getByRole('heading',{name:'Video posts are now shared as reels',exact:true});
        if (reel) {
          await crop.or(warning).first().waitFor({state:'visible',timeout:30000});
          if (await matches(warning)) await (await uniqueVisible(page.getByRole('button',{name:'OK',exact:true}))).click();
        }
        await crop.waitFor({state:'visible',timeout:30000});
      }
      } catch (error) {console.error(`Meta upload stopped while ${step}.`);throw error;}
    },
    fill:async()=>{
      guard();
      if (!facebook) {
        for (const name of ['Crop','Edit']) {
          await uniqueVisible(page.getByRole('heading',{name,exact:true}));
          await (await uniqueVisible(page.getByRole('button',{name:'Next',exact:true}))).click();
        }
        await uniqueVisible(title());
      }
      await (await uniqueVisible(caption())).fill(job.target.caption);
    },
    submit:async()=>{
      guard();
      if (!facebook && reel) priorReelConfirmation=await page.getByRole('heading',{name:'Shared reel',exact:true}).filter({visible:true}).count()>0 ||
        await page.getByRole('heading',{name:'Your reel has been shared.',exact:true}).filter({visible:true}).count()>0;
      const button=await uniqueVisible(page.getByRole('button',{name:facebook?'Post':'Share',exact:true}));
      if (!(await button.isEnabled())) throw new Error('Submit is unavailable.');
      await button.click();
    },
    result:async()=>{
      guard();
      // Instagram's observed success view has both headings. Do not infer a
      // permalink from the prior profile or retry if this confirmation is absent.
      if (!facebook && !reel) {
        const confirmation=page.getByRole('heading',{name:'Post shared',exact:true});
        try { await confirmation.waitFor({state:'visible',timeout:90000}); } catch { return null; }
        guard();
        if (await matches(confirmation) && await matches(page.getByRole('heading',{name:'Your post has been shared.',exact:true}))) return {status:'published'};
      }
      if (!facebook && reel && !priorReelConfirmation) {
        const confirmation=page.getByRole('heading',{name:'Shared reel',exact:true});
        try {await confirmation.waitFor({state:'visible',timeout:90000});} catch {return null;}
        guard();
        if (await matches(confirmation) && await matches(page.getByRole('heading',{name:'Your reel has been shared.',exact:true}))) return {status:'published'};
      }
      // A matching Facebook feed item alone can be an older post; leave the
      // result ambiguous until an unambiguous confirmation is implemented.
      return null;
    },
  };
}
