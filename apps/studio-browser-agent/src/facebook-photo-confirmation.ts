import type { Page } from 'playwright';
import type { ClaimedJob } from './runner.js';

type FeedSnapshot = { ids:Set<string>; first:string; firstRecent:boolean };
const official='https://www.facebook.com';
const clean=(value:string)=>value.replace(/\s+/g,'');

/** Read only: establish a loaded feed baseline before the publish click. */
export async function facebookPhotoFeed(page:Page, pageId:string, account:string):Promise<FeedSnapshot | null> {
  const current=new URL(page.url());
  if (current.origin!==official || current.pathname!=='/profile.php' || current.searchParams.get('id')!==pageId) return null;
  const main=page.getByRole('main',{name:'Page profile content'});
  try {await main.getByRole('heading',{name:'Posts',exact:true}).waitFor({state:'visible',timeout:15000});} catch {return null;}
  const actions=main.getByRole('button',{name:`Actions for this post by ${account}`,exact:true}).filter({visible:true});
  try {await actions.first().waitFor({state:'visible',timeout:15000});} catch {return null;}
  const ids:string[]=[];let firstRecent=false;
  for (let i=0;i<await actions.count();i++) {
    const card=actions.nth(i).locator("xpath=ancestor::div[.//a[contains(@href,'/photo/')]][1]");
    if (await card.count()!==1 || await card.getByRole('button',{name:/^Actions for this post by /}).count()!==1) return null;
    const author=card.getByRole('heading',{level:3}).getByRole('link',{name:account,exact:true});
    if (await author.count()!==1) return null;
    const authorUrl=new URL((await author.getAttribute('href')) ?? '',page.url());
    if (authorUrl.origin!==official || authorUrl.pathname!=='/profile.php' || authorUrl.searchParams.get('id')!==pageId) return null;
    const images=card.locator('a[href*="/photo/"]').filter({visible:true});
    const found=new Set<string>();
    for (let j=0;j<await images.count();j++) {
      const u=new URL((await images.nth(j).getAttribute('href')) ?? '',page.url());
      const id=u.searchParams.get('fbid');
      if (u.origin===official && u.pathname.replace(/\/$/,'')==='/photo' && id && /^\d+$/.test(id)) found.add(id);
    }
    if (found.size!==1) return null;
    ids.push([...found][0]!);
    if (i===0) {
      const recent=card.getByRole('link',{name:/^(?:just now|a few seconds ago|\d{1,2} seconds? ago|[12] minutes? ago)$/i}).filter({visible:true});
      firstRecent=await recent.count()===1;
    }
  }
  if (!ids.length || new Set(ids).size!==ids.length) return null;
  return {ids:new Set(ids),first:ids[0]!,firstRecent};
}

/** A new top photo must be absent from a stable pre-submit snapshot and match the visible Page and caption. */
export function createFacebookPhotoConfirmation(composer:Page,job:ClaimedJob, waitMs=60_000) {
  let evidence:Page | null=null, baseline:FeedSnapshot | null=null, pageId='';
  const profile=()=>`${official}/profile.php?id=${pageId}`;
  return {
    async beforeSubmit() {
      try {
        const ad=composer.getByRole('link',{name:'Ad Centre',exact:true}).filter({visible:true});
        if (await ad.count()!==1) return;
        const u=new URL((await ad.getAttribute('href')) ?? '',composer.url());
        if (u.origin!==official) return;
        pageId=u.pathname.match(/^\/(\d+)\/ad_center\/?$/)?.[1] ?? '';
        if (!pageId) return;
        evidence=await composer.context().newPage();
        await evidence.goto(profile(),{waitUntil:'domcontentloaded',timeout:15000});
        const first=await facebookPhotoFeed(evidence,pageId,job.target.account);
        if (!first) return;
        await evidence.waitForTimeout(1000);
        const second=await facebookPhotoFeed(evidence,pageId,job.target.account);
        if (second && first.first===second.first && first.ids.size===second.ids.size && [...first.ids].every((id)=>second.ids.has(id))) baseline=second;
      } catch { baseline=null; }
    },
    async discard() {await evidence?.close().catch(()=>undefined);evidence=null;},
    async result():Promise<{status:'published';url:string}|null> {
      if (!evidence || !baseline || !pageId) {await evidence?.close().catch(()=>undefined);return null;}
      try {
        const deadline=Date.now()+waitMs;
        do {
          await evidence.reload({waitUntil:'domcontentloaded',timeout:15000});
          const feed=await facebookPhotoFeed(evidence,pageId,job.target.account);
          const added=feed ? [...feed.ids].filter((id)=>!baseline!.ids.has(id)) : [];
          if (feed && feed.firstRecent && added.length===1 && added[0]===feed.first) {
            const url=`${official}/photo/?fbid=${added[0]}`;
            await evidence.goto(url,{waitUntil:'domcontentloaded',timeout:15000});
            const final=new URL(evidence.url());
            if (final.origin!==official || final.pathname.replace(/\/$/,'')!=='/photo' || final.searchParams.get('fbid')!==added[0]) return null;
            const heading=evidence.getByRole('heading',{name:job.target.account,exact:true}).filter({visible:true});
            try {await heading.first().waitFor({state:'visible',timeout:15000});} catch {return null;}
            if (await heading.count()!==1) return null;
            const author=heading.getByRole('link',{name:job.target.account,exact:true});
            if (await author.count()!==1) return null;
            const authorUrl=new URL((await author.getAttribute('href')) ?? '',evidence.url());
            if (authorUrl.origin!==official || authorUrl.pathname!=='/profile.php' || authorUrl.searchParams.get('id')!==pageId) return null;
            if (await evidence.getByRole('button',{name:'Zoom In',exact:true}).filter({visible:true}).count()!==1 ||
                await evidence.getByRole('img').filter({visible:true}).count()<1) return null;
            // Limit caption evidence to the post itself; a matching comment
            // or unrelated text elsewhere on the page is not confirmation.
            const postText=await heading.evaluate((element)=>{
              const comments=[...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role="heading"]')]
                .filter((node)=>node.textContent?.trim()==='Comments' && node.getClientRects().length>0);
              if (comments.length!==1 || !(element.compareDocumentPosition(comments[0]!) & Node.DOCUMENT_POSITION_FOLLOWING)) return '';
              const range=document.createRange();range.setStartAfter(element);range.setEndBefore(comments[0]!);return range.toString();
            });
            if (!job.target.caption.trim() || !clean(postText).includes(clean(job.target.caption))) return null;
            return {status:'published',url};
          }
          if (Date.now()>=deadline) break;
          await evidence.waitForTimeout(2000);
        } while (Date.now()<deadline);
        return null;
      } catch {return null;} finally {await evidence.close().catch(()=>undefined);}
    },
  };
}
