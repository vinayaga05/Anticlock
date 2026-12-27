import assert from 'node:assert/strict';
import test from 'node:test';
import { extensionEndpoint, resolveBravePaths } from './bridge.js';

test('uses the selected browser profile and safely encodes the Brave executable', () => {
  assert.equal(extensionEndpoint('chrome'), 'extension://chrome');
  const url = new URL(extensionEndpoint('brave', 'Profile 1', '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser', '/Users/test/Library/Application Support/BraveSoftware/Brave-Browser'));
  assert.equal(url.hostname, 'chrome');
  assert.equal(decodeURIComponent(url.pathname), '/Profile 1');
  assert.equal(url.searchParams.get('executablePath'), '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser');
  assert.equal(url.searchParams.get('userDataDir'), '/Users/test/Library/Application Support/BraveSoftware/Brave-Browser');
  assert.deepEqual(resolveBravePaths('darwin','/Users/test'),{executablePath:'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',userDataDir:'/Users/test/Library/Application Support/BraveSoftware/Brave-Browser'});
  assert.deepEqual(resolveBravePaths('darwin','/Users/test','/custom/brave','/custom/profile'),{executablePath:'/custom/brave',userDataDir:'/custom/profile'});
  assert.throws(() => resolveBravePaths('linux','/home/test'));
  assert.throws(() => extensionEndpoint('chrome', '../other'));
});
