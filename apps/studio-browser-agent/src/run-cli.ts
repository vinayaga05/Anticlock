import { readFile, lstat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { connectSharedTabs, launchDedicatedBrave } from './bridge.js';
import { HttpJobApi } from './job-api.js';
import { runOneJob, type Action, type Adapter } from './runner.js';
import { createYouTubePrivateAdapter } from './youtube-adapter.js';
import { selectYouTubeTab } from './youtube-selection.js';
import { selectInstagramTab } from './instagram-selection.js';
import { createFacebookNativeScheduleAdapter, createFacebookPhotoAdapter, createMetaPhotoAdapter } from './meta-adapters.js';
import { createFacebookScheduleEvidence, selectFacebookPhotoTabs, selectFacebookScheduleTabs } from './facebook-schedule-evidence.js';
import { pollAgent } from './poll-agent.js';

const [choice, option, ...extra] = process.argv.slice(2);
if (choice !== 'chrome' && choice !== 'brave' && choice !== 'brave-dedicated') throw new Error('Choose chrome, brave, or brave-dedicated.');
const monitor = choice === 'brave-dedicated' && option === '--monitor';
if (extra.length || (option && !monitor && (choice === 'brave-dedicated' || option.startsWith('--')))) {
  throw new Error('Use start chrome|brave [profile] or start brave-dedicated [--monitor].');
}
const file = join(homedir(), '.config', 'knock-social-studio', 'device.json');
const info = await lstat(file);
if (!info.isFile() || info.isSymbolicLink() || (info.mode & 0o077) !== 0) throw new Error('Device credential must be a private regular file.');
const device = JSON.parse(await readFile(file, 'utf8')) as { origin?: unknown; token?: unknown };
if (typeof device.origin !== 'string' || !URL.canParse(device.origin) || new URL(device.origin).origin !== device.origin ||
    new URL(device.origin).protocol !== 'https:' || typeof device.token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(device.token)) {
  throw new Error('Invalid device credential. Pair this device again.');
}
const origin = device.origin, token = device.token;
const api = new HttpJobApi(origin, token);
const adapters: Partial<Record<Action, Adapter>> = {};
async function heartbeat() {
  const response = await fetch(origin + '/v1/studio-browser-agent/heartbeat', {
    method: 'POST', headers: { authorization: 'Bearer ' + token,'content-type':'application/json' },
    body: JSON.stringify({ resumeExisting: !monitor }), redirect: 'error', signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error('Device is offline or no longer authorized.');
}
const dedicated = choice === 'brave-dedicated' ? await launchDedicatedBrave(process.env.KNOCK_BRAVE_EXECUTABLE) : null;
if (!dedicated) console.log('Choose the tabs to share in the Playwright extension.');
const browser = dedicated ? null : await connectSharedTabs(choice as 'chrome' | 'brave', option, choice === 'brave' ? process.env.KNOCK_BRAVE_EXECUTABLE : undefined,
  choice === 'brave' ? process.env.KNOCK_BRAVE_USER_DATA_DIR : undefined);
const contexts=()=>dedicated ? [dedicated] : browser!.contexts();
if (dedicated && !monitor) {
  // These are navigation entry points only. The adapter verifies the Page,
  // the current session, and all destination settings before acting.
  const destinations=['https://www.facebook.com/post/create','https://www.facebook.com/settings?tab=linked_instagram'];
  const handle=process.env.KNOCK_AGENT_INSTAGRAM_HANDLE?.replace(/^@/,'');
  if (handle) {
    if (!/^[A-Za-z0-9._]{1,30}$/.test(handle)) throw new Error('Invalid Instagram handle.');
    destinations.push(`https://www.instagram.com/${handle}/`);
  }
  for (const url of destinations) {
    if (dedicated.pages().some((page)=>page.url()===url)) continue;
    const page=await dedicated.newPage();
    await page.goto(url,{waitUntil:'domcontentloaded'}).catch(()=>undefined);
  }
  console.log('Dedicated Brave profile opened. Sign in directly and keep the Facebook composer and linked Instagram settings tabs open.');
}
if (!monitor && process.env.KNOCK_AGENT_ENABLE_INSTAGRAM_REEL_TEST === 'true') {
  const instagramTabs=contexts().flatMap((context)=>context.pages()).flatMap((page)=>{
    try {const url=new URL(page.url());return url.hostname === 'www.instagram.com' ? [url.pathname] : [];} catch {return [];}
  });
  console.log(`Shared Instagram tabs: ${instagramTabs.length ? instagramTabs.join(', ') : 'none'}`);
}
// Only shared, recognizable tabs are advertised; the server separately gates
// each destination and the executor rechecks account and cross-post settings.
const sharedPages=()=>contexts().flatMap((context)=>context.pages());
let previousStatus='';
function refreshAdapters() {
delete adapters['instagram:photo']; delete adapters['instagram:reel']; delete adapters['facebook:photo']; delete adapters['youtube:video'];
if (sharedPages().some((page)=>{try {return new URL(page.url()).hostname === 'studio.youtube.com';} catch {return false;}})) {
  adapters['youtube:video'] = async (job) => {
    if (job.target.visibility !== 'private' || job.target.scheduleMode === 'native' || !job.target.accountId) return null;
    const page=selectYouTubeTab(sharedPages(),job.target.accountId);
    return page ? createYouTubePrivateAdapter(page,job) : null;
  };
}
if (sharedPages().some((page)=>{try {return new URL(page.url()).hostname === 'www.instagram.com';} catch {return false;}})) {
  adapters['instagram:photo'] = async (job) => {
    if (job.target.scheduleMode === 'native') return null;
    const page=selectInstagramTab(sharedPages(),job.target.account);
    return page ? createMetaPhotoAdapter(page,job) : null;
  };
}
// The live Reel test is opt-in and still requires the server's separate
// permission flag. The adapter rechecks the account and cross-post controls.
if (process.env.KNOCK_AGENT_ENABLE_INSTAGRAM_REEL_TEST === 'true') {
  adapters['instagram:reel'] = async (job) => {
    if (job.target.scheduleMode === 'native') return null;
    const page = selectInstagramTab(sharedPages(), job.target.account);
    return page ? createMetaPhotoAdapter(page, job) : null;
  };
}
// Native Facebook scheduling stays opt-in and server-gated until it has been
// verified end to end against the selected Page and its current settings.
if (selectFacebookPhotoTabs(sharedPages())) {
  adapters['facebook:photo'] = async (job) => {
    if (job.target.scheduleMode === 'native') {
      if (process.env.KNOCK_AGENT_ENABLE_FACEBOOK_NATIVE_TEST !== 'true') return null;
      const tabs=selectFacebookScheduleTabs(sharedPages());
      return tabs ? createFacebookNativeScheduleAdapter(tabs.composer,job,
        createFacebookScheduleEvidence(tabs.composer,tabs.planner,tabs.linked,job)) : null;
    }
    const tabs=selectFacebookPhotoTabs(sharedPages());
    return tabs ? createFacebookPhotoAdapter(tabs.composer,job,tabs.linked) : null;
  };
}
const pages=sharedPages();
const fbComposer=pages.filter((page)=>{try {const u=new URL(page.url());return u.hostname==='www.facebook.com' && u.pathname.replace(/\/$/,'')==='/post/create';} catch {return false;}}).length;
const fbSettings=pages.filter((page)=>{try {const u=new URL(page.url());return u.hostname==='www.facebook.com' && u.pathname.replace(/\/$/,'')==='/settings' && u.searchParams.get('tab')==='linked_instagram';} catch {return false;}}).length;
const status=`Facebook composer tabs: ${fbComposer}; linked Instagram settings tabs: ${fbSettings}.`;
if (status!==previousStatus) {console.log(status);previousStatus=status;}
}
try {
  let stopped = false;
  if (dedicated) dedicated.on('close',()=>{stopped=true;}); else browser!.on('disconnected', () => { stopped = true; });
  await pollAgent({
    heartbeat,
    stopped: () => stopped,
    wait: () => new Promise((resolve) => setTimeout(resolve, 30_000)),
    runJobs: monitor ? undefined : async () => {
      refreshAdapters();
      await runOneJob(api, adapters);
    },
    connectionChanged: (online) => {
      if (online) console.log(monitor ? 'Browser agent online. Publishing paused.' : 'Browser agent connected to Knock.');
      else console.log('Knock connection unavailable. Publishing paused and the browser remains open.');
    },
  });
} finally { if (dedicated) await dedicated.close().catch(()=>undefined); else await browser!.close().catch(() => undefined); }
