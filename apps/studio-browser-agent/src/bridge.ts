import { chromium, type Browser, type BrowserContext } from 'playwright';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { mkdir, lstat } from 'node:fs/promises';

export type BrowserChoice = 'chrome' | 'brave';

/** Use the standard macOS installation unless the user supplies a path. */
export function resolveBravePaths(platform:string, home:string, executablePath?:string, userDataDir?:string) {
  const executable=executablePath || (platform === 'darwin' ? '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser' : undefined);
  const data=userDataDir || (platform === 'darwin' ? join(home,'Library/Application Support/BraveSoftware/Brave-Browser') : undefined);
  if (!executable || !data) throw new Error('Set KNOCK_BRAVE_EXECUTABLE and KNOCK_BRAVE_USER_DATA_DIR for the selected Brave installation.');
  return {executablePath:executable,userDataDir:data};
}

/** The extension, not this process, asks which existing tabs may be shared. */
export function extensionEndpoint(browser: BrowserChoice, profile?: string, executablePath?: string, userDataDir?: string) {
  if (profile && (!/^[\w .-]{1,80}$/.test(profile) || profile === '.' || profile === '..')) {
    throw new Error('Invalid browser profile directory.');
  }
  if (browser === 'brave') ({executablePath,userDataDir}=resolveBravePaths(process.platform,homedir(),executablePath,userDataDir));
  const url = new URL('extension://chrome');
  if (profile) url.pathname = '/' + profile;
  if (executablePath) url.searchParams.set('executablePath', executablePath);
  if (userDataDir) url.searchParams.set('userDataDir', userDataDir);
  return url.toString();
}

export async function connectSharedTabs(browser: BrowserChoice, profile?: string, executablePath?: string, userDataDir?: string): Promise<Browser> {
  return chromium.connectOverCDP(extensionEndpoint(browser, profile, executablePath, userDataDir), {
    timeout: 300_000,
    noDefaults: true,
    headers: { 'x-playwright-extension-client-name': 'Knock Social Studio' },
  });
}

/** An isolated agent-owned profile; never point automation at a personal profile. */
export async function launchDedicatedBrave(executablePath?: string): Promise<BrowserContext> {
  const profile = join(homedir(), '.config', 'knock-social-studio', 'brave-profile');
  const executable=resolveBravePaths(process.platform,homedir(),executablePath).executablePath;
  return launchIsolatedProfile(profile,executable);
}

/** Internal helper also used with a disposable profile in browser tests. */
export async function launchIsolatedProfile(profile:string, executablePath:string, headless=false): Promise<BrowserContext> {
  await mkdir(profile, {recursive:true, mode:0o700});
  const info=await lstat(profile);
  if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o077) !== 0)
    throw new Error('Dedicated browser profile must be a private directory.');
  return chromium.launchPersistentContext(profile, {executablePath,headless});
}
