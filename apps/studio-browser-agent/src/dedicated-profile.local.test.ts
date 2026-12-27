import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { launchIsolatedProfile } from './bridge.js';

test('dedicated browser profile persists its own session across restarts',async()=>{
  const executable=process.env.KNOCK_TEST_BROWSER_PATH;
  if (!executable) throw new Error('Set KNOCK_TEST_BROWSER_PATH to the installed test browser.');
  const root=await mkdtemp(join(tmpdir(),'knock-profile-test-'));
  const profile=join(root,'profile');
  try {
    const first=await launchIsolatedProfile(profile,executable,true);
    await first.addCookies([{name:'knock_test',value:'fixture',url:'https://example.com',expires:Math.floor(Date.now()/1000)+3600}]);
    await first.close();
    assert.equal((await stat(profile)).mode & 0o077,0);
    const second=await launchIsolatedProfile(profile,executable,true);
    try {assert.equal((await second.cookies('https://example.com')).find((cookie)=>cookie.name==='knock_test')?.value,'fixture');}
    finally {await second.close();}
  } finally {await rm(root,{recursive:true,force:true});}
});
