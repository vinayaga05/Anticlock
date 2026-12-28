import type { Locator, Page } from 'playwright';
import type { BrowserWorkflow, VisibleSettings } from './executor.js';
import type { ClaimedJob } from './runner.js';
import { actionDecision } from './safety.js';

/** The initial verified workflow is restricted to private video uploads. */
export function createYouTubePrivateAdapter(page:Page,job:ClaimedJob):BrowserWorkflow {
  return makeAdapter(page,job,(url)=>actionDecision({platform:'youtube',url,action:'inspect',permissionVerified:true,
    pairedDeviceActive:true,draftRevisionCurrent:true,accountMatches:true,crossPostDisabled:true}).allowed);
}
export function createLocalYouTubePrivateAdapter(page:Page,job:ClaimedJob,url:string):BrowserWorkflow {
  const parsed=new URL(url);
  if (parsed.protocol !== 'http:' || parsed.hostname !== '127.0.0.1' || parsed.username || parsed.password) throw new Error('Fixture must use loopback.');
  return makeAdapter(page,job,(current)=>current === url);
}
function makeAdapter(page:Page,job:ClaimedJob,allowed:(url:string)=>boolean):BrowserWorkflow {
  if (job.target.platform !== 'youtube' || job.target.format !== 'video' || job.target.visibility !== 'private' ||
      !/^UC[A-Za-z0-9_-]{22}$/.test(job.target.accountId ?? '') || job.target.madeForKids === null || job.target.scheduleMode === 'native')
    throw new Error('Only reviewed private video uploads are supported.');
  const guard=()=>{if (!allowed(page.url())) throw new Error('YouTube tab changed origin.');};
  const unique=async(locator:Locator)=>{guard(); await locator.waitFor({state:'visible',timeout:30000});
    if (await locator.count() !== 1) throw new Error('YouTube control is ambiguous.');return locator;};
  const channel=async()=>{
    const node=await unique(page.locator('#entity-label-container #entity-name'));
    const name=(await node.innerText()).trim();
    // The channel link is part of the visible Studio navigation, not a URL
    // supplied by the page's content or job text.
    const link=await unique(page.getByRole('link',{name:'YouTube Studio dashboard',exact:true}));
    const href=await link.getAttribute('href');
    let channelId=''; try {channelId=new URL(href ?? '',page.url()).pathname.split('/')[2] ?? '';} catch {}
    return name === job.target.account && channelId === job.target.accountId;
  };
  const dialog=()=>page.getByRole('dialog').filter({visible:true});
  const title=()=>dialog().getByRole('textbox',{name:'Add a title that describes your video (type @ to mention a channel)',exact:true});
  const description=()=>dialog().getByRole('textbox',{name:'Tell viewers about your video (type @ to mention a channel)',exact:true});
  const kids=()=>dialog().getByRole('radio',{name:job.target.madeForKids ? /^Yes, it's made for kids/ : "No, it's not made for kids"});
  const tab=(name:string)=>dialog().getByRole('tab',{name,exact:true});
  let videoUrl:string | undefined;
  let priorSuccess=false;
  let priorProcessingConfirmation=false;
  let processing:'finished' | 'processing' | null=null;
  const inspect=async(stage:'upload'|'submit'):Promise<VisibleSettings>=>{
    const matched=await channel();
    // An old upload or processing dialog can cover the Create control. Stop
    // before the upload checkpoint instead of treating a blocked click as an
    // ambiguous upload that needs a manual duplicate check.
    if (stage === 'upload' && (await page.getByRole('dialog').filter({visible:true}).count() > 0 ||
      await page.getByText('Your private video is still processing standard definition (SD).',{exact:true}).filter({visible:true}).count() > 0))
      throw new Error('Close the previous YouTube dialog before starting another upload.');
    if (stage === 'submit') {
      await (await unique(tab('Details'))).click();
      const titleValue=await (await unique(title())).innerText();
      const descriptionValue=await (await unique(description())).innerText();
      if (titleValue !== job.target.title || descriptionValue !== job.target.caption || !(await (await unique(kids())).isChecked())) throw new Error('Video details changed.');
      await (await unique(tab('Visibility'))).click();
      if (!(await (await unique(dialog().getByRole('radio',{name:'Private',exact:true}))).isChecked())) throw new Error('Visibility changed.');
      const link=await unique(dialog().locator('#video-link'));
      const href=await link.getAttribute('href');
      if (href && /^https:\/\/youtu\.be\/[A-Za-z0-9_-]{11}$/.test(href)) videoUrl=href;
    }
    return {platform:'youtube',account:matched?job.target.account:'',accountId:job.target.accountId,format:'video',
      crossPostDisabled:true,visibility:stage === 'submit'?'private':null,madeForKids:stage === 'submit'?job.target.madeForKids:null,scheduledAt:null,zone:null};
  };
  return {
    url:()=>page.url(),inspect,
    upload:async(file)=>{
      await (await unique(page.getByRole('button',{name:'Create',exact:true}))).click();
      const upload=await unique(page.locator('#text-item-0'));
      if ((await upload.innerText()).trim() !== 'Upload videos') throw new Error('Upload menu changed.');
      await upload.click();
      const select=await unique(dialog().getByRole('button',{name:'Select files',exact:true}));
      const [chooser]=await Promise.all([page.waitForEvent('filechooser',{timeout:10000}),select.click()]);
      guard(); await chooser.setFiles(file); await unique(title());
    },
    fill:async()=>{
      await (await unique(title())).fill(job.target.title);
      await (await unique(description())).fill(job.target.caption);
      await (await unique(kids())).check();
      for (const name of ['Video elements','Checks','Visibility']) {
        await (await unique(dialog().getByRole('button',{name:'Next',exact:true}))).click();
        await unique(dialog().getByRole('heading',{name,exact:true}));
      }
      await (await unique(dialog().getByRole('radio',{name:'Private',exact:true}))).check();
    },
    submit:async()=>{
      guard(); const success=page.getByText('This video is only visible to you.',{exact:true});
      priorSuccess=await success.filter({visible:true}).count() > 0;
      priorProcessingConfirmation=await page.getByText('Your private video is still processing standard definition (SD).',{exact:true}).filter({visible:true}).count() > 0;
      const finished=page.getByRole('img',{name:'Finished processing',exact:true}).filter({visible:true});
      const pending=page.getByRole('img',{name:/^Processing/}).filter({visible:true});
      processing=await finished.count() === 1 ? 'finished' : await pending.count() === 1 ? 'processing' : null;
      const save=await unique(dialog().getByRole('button',{name:'Save',exact:true}));
      if (!(await save.isEnabled())) throw new Error('Save unavailable.');
      await save.click();
    },
    result:async()=>{
      guard(); if (!videoUrl) return null;
      const success=page.getByText('This video is only visible to you.',{exact:true}).filter({visible:true});
      const pending=page.getByText('Your private video is still processing standard definition (SD).',{exact:true}).filter({visible:true});
      try {await success.or(pending).first().waitFor({state:'visible',timeout:90000});}
      catch {return null;}
      guard(); if (!(await channel())) return null;
      const videoId=videoUrl.slice('https://youtu.be/'.length);
      if (!priorProcessingConfirmation && await pending.count() === 1) return {status:'processing',videoId};
      if (priorSuccess || await success.count() !== 1 || !processing) return null;
      return processing === 'processing' ? {status:'processing',videoId} : {status:'published',url:videoUrl};
    },
  };
}
