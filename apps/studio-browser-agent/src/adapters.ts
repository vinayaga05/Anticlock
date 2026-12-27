import type { Page } from 'playwright';
import type { BrowserWorkflow, VisibleSettings, VerifiedResult } from './executor.js';
import type { ClaimedJob } from './runner.js';
import { actionDecision } from './safety.js';
import { createMetaPhotoAdapter } from './meta-adapters.js';
import { createYouTubePrivateAdapter } from './youtube-adapter.js';

/**
 * Conservative composer adapters. These locators are provisional and must be
 * checked against the permitted platform UI before registration. A missing or
 * ambiguous control throws, leaving the job for a person to review.
 */
type Composer = {
  account: string; format: string; media: string; caption: string;
  submit: string; crossPost?: string; title?: string;
};
const composers: Record<ClaimedJob['target']['platform'], Composer> = {
  facebook: { account:'Page', format:'Post type', media:'Add photos or video', caption:'Post text',
    crossPost:'Also post to Instagram', submit:'Publish' },
  instagram: { account:'Instagram account', format:'Post type', media:'Select from computer', caption:'Caption',
    crossPost:'Also share to Facebook', submit:'Share' },
  youtube: { account:'Channel', format:'Post type', media:'Select files', caption:'Description', title:'Title', submit:'Publish' },
};

type UrlGuard = (url: string) => boolean;
function officialGuard(job: ClaimedJob): UrlGuard {
  return (url) => actionDecision({ platform:job.target.platform, url, action:'inspect', permissionVerified:true,
    pairedDeviceActive:true, draftRevisionCurrent:true, accountMatches:true, crossPostDisabled:true }).allowed;
}

/** Production adapter: only the official platform host is permitted. */
export function createComposerAdapter(page: Page, job: ClaimedJob): BrowserWorkflow {
  if (job.target.platform === 'facebook' || job.target.platform === 'instagram') return createMetaPhotoAdapter(page,job);
  return createYouTubePrivateAdapter(page,job);
}

/** Controlled local test fixture; it can never interact with a remote origin. */
export function createLocalFixtureAdapter(page: Page, job: ClaimedJob, localUrl: string): BrowserWorkflow {
  const url = new URL(localUrl);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.username || url.password)
    throw new Error('Fixture must use a loopback URL.');
  return makeComposerAdapter(page, job, (current) => current === localUrl);
}

function makeComposerAdapter(page: Page, job: ClaimedJob, allowed: UrlGuard): BrowserWorkflow {
  const controls = composers[job.target.platform];
  const guard = () => { if (!allowed(page.url())) throw new Error('Composer tab changed origin.'); };
  const field = (label: string) => page.getByLabel(label, { exact:true });
  const one = async (label: string) => {
    guard();
    const locator = field(label);
    if (await locator.count() !== 1 || !(await locator.isVisible())) throw new Error(`Composer control ${label} is missing or ambiguous.`);
    return locator;
  };
  const value = async (label: string) => (await one(label)).inputValue();
  const optionalValue = async (label: string) => {
    const locator = field(label); guard();
    if (await locator.count() === 0) return null;
    return (await one(label)).inputValue() || null;
  };
  const inspect = async (stage: 'upload' | 'submit'): Promise<VisibleSettings> => {
    const account = await value(controls.account);
    const format = await value(controls.format);
    const crossPostDisabled = controls.crossPost ? !(await (await one(controls.crossPost)).isChecked()) : true;
    let visibility: string | null = null, madeForKids: boolean | null = null;
    let scheduledAt: string | null = null, zone: string | null = null;
    if (stage === 'submit') {
      if (await value(controls.caption) !== job.target.caption) throw new Error('Caption differs from the reviewed draft.');
      if (controls.title && job.target.format === 'video' && await value(controls.title) !== job.target.title) throw new Error('Title differs from the reviewed draft.');
      if (job.target.platform === 'youtube') {
        visibility = await value('Visibility');
        if (job.target.format === 'video') {
          const audience = await value('Audience');
          if (audience !== 'yes' && audience !== 'no') throw new Error('Audience must be explicit.');
          madeForKids = audience === 'yes';
        }
      }
      scheduledAt = await optionalValue('Scheduled at');
      zone = await optionalValue('Time zone');
    }
    return {platform:job.target.platform, account, format, crossPostDisabled, visibility, madeForKids, scheduledAt, zone};
  };
  return {
    url:()=>page.url(), inspect,
    upload:async (path)=>{ await (await one(controls.media)).setInputFiles(path); },
    fill:async()=>{
      await (await one(controls.caption)).fill(job.target.caption);
      if (controls.title && job.target.format === 'video') await (await one(controls.title)).fill(job.target.title);
      if (job.target.platform === 'youtube') {
        if (!job.target.visibility) throw new Error('Visibility must be reviewed.');
        await (await one('Visibility')).selectOption(job.target.visibility);
        if (job.target.format === 'video') {
          if (job.target.madeForKids === null) throw new Error('Audience must be reviewed.');
          await (await one('Audience')).selectOption(job.target.madeForKids ? 'yes' : 'no');
        }
      }
      if (job.target.scheduleMode === 'native' && job.target.scheduledAt) {
        if (!job.target.zone) throw new Error('Time zone must be reviewed.');
        await (await one('Scheduled at')).fill(job.target.scheduledAt);
        await (await one('Time zone')).fill(job.target.zone);
      }
    },
    submit:async()=>{
      guard();
      const button=page.getByRole('button',{name:job.target.scheduleMode === 'native' ? 'Schedule' : controls.submit,exact:true});
      if (await button.count() !== 1 || !(await button.isVisible()) || !(await button.isEnabled())) throw new Error('Publish control unavailable.');
      await button.click();
    },
    result:async():Promise<VerifiedResult | null>=>{
      guard();
      const status=page.getByRole('status');
      if (await status.count() !== 1 || !(await status.isVisible())) return null;
      const text=(await status.innerText()).trim();
      const state = text === 'Published' ? 'published' : text === 'Scheduled' ? 'scheduled' : text === 'Processing' ? 'processing' : null;
      if (!state || (state === 'scheduled') !== (job.target.scheduleMode === 'native')) return null;
      const link=status.getByRole('link');
      const href=await link.count() === 1 ? await link.getAttribute('href') : null;
      return {status:state,...(href ? {url:href} : {})};
    },
  };
}
