import type { Page } from 'playwright';
import type { ClaimedJob } from './runner.js';
import type { FacebookScheduleEvidence } from './facebook-native-schedule.js';
import { nativeScheduleFields } from './native-schedule.js';

function official(page:Page,path:string,setting=false) {
  try {const url=new URL(page.url());return url.protocol==='https:' && url.hostname==='www.facebook.com' && !url.username && !url.password && !url.port &&
    url.pathname.replace(/\/$/,'')===path && (!setting || url.searchParams.get('tab')==='linked_instagram');} catch {return false;}
}
/** Identify one composer and one Page settings tab in the same shared session. */
export function selectFacebookPhotoTabs(pages:readonly Page[]) {
  const composers=pages.filter((page)=>official(page,'/post/create'));
  const settings=pages.filter((page)=>official(page,'/settings',true));
  if (composers.length!==1 || settings.length!==1) return null;
  const [composer]=composers,[linked]=settings;
  return composer && linked && composer.context()===linked.context() ? {composer,linked} : null;
}

export async function facebookInstagramConnection(linked:Page,composer?:Page):Promise<'linked'|'unlinked'|'unknown'> {
  if (!official(linked,'/settings',true)) return 'unknown';
  await linked.reload({waitUntil:'domcontentloaded'});
  if (!official(linked,'/settings',true)) return 'unknown';
  if (composer) {
    if (composer.context()!==linked.context() || !official(composer,'/post/create')) return 'unknown';
    const pageLink=composer.getByRole('link',{name:'Ad Centre',exact:true}).filter({visible:true});
    const logLink=linked.getByRole('link',{name:'Activity log',exact:true}).filter({visible:true});
    // Facebook renders these navigation links asynchronously after reload.
    try {await Promise.all([pageLink.first().waitFor({state:'visible',timeout:15000}),logLink.first().waitFor({state:'visible',timeout:15000})]);}
    catch {return 'unknown';}
    if (await pageLink.count()!==1 || await logLink.count()!==1) return 'unknown';
    const pageId=async(link:typeof pageLink,base:Page,section:string)=>{
      try {const url=new URL((await link.getAttribute('href')) ?? '',base.url());
        return url.origin==='https://www.facebook.com' ? url.pathname.match(new RegExp(`^/(\\d+)/${section}/?$`))?.[1] : undefined;
      } catch {return undefined;}
    };
    const page=await pageId(pageLink,composer,'ad_center');
    const settingsPage=await pageId(logLink,linked,'allactivity');
    if (!page || page!==settingsPage) return 'unknown';
  }
  const unlinked=linked.getByText('No Instagram connected',{exact:false}).filter({visible:true});
  const connected=linked.getByText('Connected Instagram',{exact:true}).filter({visible:true});
  try {await unlinked.or(connected).first().waitFor({state:'visible',timeout:15000});} catch {return 'unknown';}
  const [no,yes]=await Promise.all([unlinked.count(),connected.count()]);
  return no===1 && yes===0 ? 'unlinked' : yes===1 && no===0 ? 'linked' : 'unknown';
}
export async function facebookCrossPostDisabled(linked:Page,composer?:Page):Promise<boolean> {
  return (await facebookInstagramConnection(linked,composer))==='unlinked';
}
/** All three explicitly shared tabs must be unique and belong to one browser context. */
export function selectFacebookScheduleTabs(pages:readonly Page[]) {
  const pick=(path:string,setting=false)=>pages.filter((page)=>official(page,path,setting));
  const composers=pick('/post/create'),planners=pick('/professional_dashboard/content_calendar'),settings=pick('/settings',true);
  if (composers.length!==1 || planners.length!==1 || settings.length!==1) return null;
  const [composer]=composers,[planner]=planners,[linked]=settings;
  if (!composer || !planner || !linked || composer.context()!==planner.context() || composer.context()!==linked.context()) return null;
  return {composer,planner,linked};
}

/** Reads the current Page's planner and linked-account screens, then verifies its scheduled row. */
export function createFacebookScheduleEvidence(composer:Page,planner:Page,linked:Page,job:ClaimedJob):FacebookScheduleEvidence {
  if (composer.context()!==planner.context() || composer.context()!==linked.context()) throw new Error('Shared tabs must use one browser context.');
  const check=(page:Page,path:string,setting=false)=>{if (!official(page,path,setting)) throw new Error('Unexpected Facebook page.');};
  const zone=async()=>{
    check(planner,'/professional_dashboard/content_calendar');await planner.reload({waitUntil:'domcontentloaded'});check(planner,'/professional_dashboard/content_calendar');
    const label=planner.getByText(/^[^()]+\([A-Za-z0-9_+\-/]+\)$/, {exact:false}).filter({visible:true});
    await label.first().waitFor({state:'visible',timeout:15000});
    const texts=await label.allTextContents();const matches=texts.map((text)=>text.trim().match(/^[^()]+\(([A-Za-z0-9_+\-/]+)\)$/)?.[1]).filter((value):value is string=>Boolean(value));
    return matches.length===1 ? matches[0]! : null;
  };
  return {
    timeZone:zone,
    crossPostDisabled:async()=>{
      return facebookCrossPostDisabled(linked);
    },
    confirmScheduled:async()=>{
      if (!job.target.scheduledAt || !job.target.zone) return false;
      const observed=await zone();if (!observed) return false;
      const when=nativeScheduleFields(job.target.scheduledAt,job.target.zone,observed);
      check(composer,'/professional_dashboard/content_calendar');
      const library=composer.getByRole('link',{name:'Content Library',exact:true}).filter({visible:true});
      if (await library.count()!==1) return false;await library.click();
      check(composer,'/professional_dashboard/content/content_library');
      const scheduled=composer.getByRole('tab',{name:'Scheduled',exact:true}).filter({visible:true});
      await scheduled.first().waitFor({state:'visible',timeout:15000});if (await scheduled.count()!==1) return false;await scheduled.click();
      check(composer,'/professional_dashboard/content/content_library');
      const row=composer.getByRole('row').filter({has:composer.getByRole('heading',{name:job.target.caption,exact:true})}).filter({visible:true});
      try {await row.first().waitFor({state:'visible',timeout:15000});} catch {return false;}
      if (await row.count()!==1) return false;
      const state=row.getByText('Scheduled',{exact:true}),date=row.getByText(`${Number(when.date.slice(0,2))}${when.date.slice(2)}, ${when.time}`,{exact:true});
      return await state.count()===1 && await date.count()===1 && await state.isVisible() && await date.isVisible();
    },
  };
}
