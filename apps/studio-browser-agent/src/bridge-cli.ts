import { connectSharedTabs, type BrowserChoice } from './bridge.js';

const args = process.argv.slice(2);
const choice = args[0];
if (choice !== 'chrome' && choice !== 'brave') {
  console.error('Usage: pnpm --filter @anticlock/studio-browser-agent bridge -- <chrome|brave> [profile]');
  process.exitCode = 2;
} else {
  try {
    console.log('Approve the Playwright extension connection and select the tabs to share.');
    const browser = await connectSharedTabs(choice as BrowserChoice, args[1], choice === 'brave' ? process.env.KNOCK_BRAVE_EXECUTABLE : undefined, choice === 'brave' ? process.env.KNOCK_BRAVE_USER_DATA_DIR : undefined);
    const pages = browser.contexts().flatMap((context) => context.pages());
    // Never print paths, query strings, cookies or page contents.
    console.log(`Connected to ${pages.length} shared tab(s).`);
    await browser.close();
  } catch {
    console.error('Could not connect. Check the selected browser, profile and Playwright extension, then try again.');
    process.exitCode = 1;
  }
}
