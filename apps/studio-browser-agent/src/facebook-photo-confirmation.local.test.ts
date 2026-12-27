import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';
import { createFacebookPhotoConfirmation } from './facebook-photo-confirmation.js';
import type { ClaimedJob } from './runner.js';

test('Facebook confirmation accepts one new matching photo and rejects stale or ambiguous results',async()=>{
  const browser=await chromium.launch({headless:true,...(process.env.KNOCK_TEST_BROWSER_PATH?{executablePath:process.env.KNOCK_TEST_BROWSER_PATH}:{})});
  const context=await browser.newContext();
  let ids=['100'],caption='Approved caption',authorId='123',profileAccount='Knock Page',recent='1 minute ago';
  await context.route('**/*',async(route)=>{
    const url=new URL(route.request().url());
    if (url.origin!=='https://www.facebook.com') return route.abort();
    if (url.pathname==='/post/create') return route.fulfill({contentType:'text/html',body:'<a href="/123/ad_center/">Ad Centre</a>'});
    if (url.pathname==='/profile.php') {
      const cards=ids.map((id)=>`<div><h3><a href="/profile.php?id=123">Knock Page</a></h3><a href="#time" aria-label="${recent}">Time</a><button aria-label="Actions for this post by Knock Page"></button><a href="/photo/?fbid=${id}"><img alt="Photo"></a></div>`).join('');
      return route.fulfill({contentType:'text/html',body:`<main aria-label="Page profile content"><h2>Posts</h2>${cards}</main>`});
    }
    if (url.pathname==='/photo/') return route.fulfill({contentType:'text/html',body:`<img alt="Photo"><button>Zoom In</button><h2><a href="/profile.php?id=${authorId}">${profileAccount}</a></h2><p>${caption}</p><h2>Comments</h2><p>Approved caption</p>`});
    return route.abort();
  });
  try {
    const composer=await context.newPage();await composer.goto('https://www.facebook.com/post/create');
    const job:ClaimedJob={id:'fixture',lease:'fixture',snapshot:{},target:{platform:'facebook',format:'photo',account:'Knock Page',caption:'Approved caption',title:'',visibility:null,madeForKids:null,scheduledAt:null,zone:null}};
    const confirm=async(next:string[],details?:()=>void)=>{
      ids=['100'];caption='Approved caption';authorId='123';profileAccount='Knock Page';recent='1 minute ago';
      const evidence=createFacebookPhotoConfirmation(composer,job,20);
      await evidence.beforeSubmit();ids=next;details?.();return evidence.result();
    };
    assert.deepEqual(await confirm(['101','100']),{status:'published',url:'https://www.facebook.com/photo/?fbid=101'});
    assert.equal(await confirm(['100']),null,'an older matching post must not confirm the submission');
    assert.equal(await confirm(['102','101','100']),null,'multiple new candidates are ambiguous');
    assert.equal(await confirm(['101','100'],()=>{caption='Different caption';}),null);
    assert.equal(await confirm(['101','100'],()=>{authorId='456';}),null);
    assert.equal(await confirm(['101','100'],()=>{recent='21 minutes ago';}),null);
  } finally {await context.close();await browser.close();}
});
