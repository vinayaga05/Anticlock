import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { connectSharedTabs } from './bridge.js';
import { exerciseLocalComposers } from './adapters-fixture.js';

const testId=process.env.KNOCK_COMPOSER_TEST_ID ?? randomUUID();
const port=Number(process.env.KNOCK_COMPOSER_TEST_PORT ?? 0);
if (!/^[0-9a-f-]{36}$/.test(testId) || !Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid local test address.');
const path='/' + testId;
let opened!: () => void;
const ready=new Promise<void>((resolve)=>{opened=resolve;});
const server=createServer((request,response)=>{
  if (request.url !== path) {response.writeHead(404).end(); return;}
  response.writeHead(200,{'Content-Type':'text/html','Cache-Control':'no-store'}).end('<title>Knock local composer test</title><h1>Knock local composer test</h1>');
  opened();
});
await new Promise<void>((resolve,reject)=>server.once('error',reject).listen(port,'127.0.0.1',resolve));
const address=server.address();
if (!address || typeof address === 'string') throw new Error('Local test server unavailable.');
const url=`http://127.0.0.1:${address.port}${path}`;
console.log(`Open this test page in Brave, then share it in the extension prompt:\n${url}`);
try {
  await Promise.race([ready,new Promise<never>((_,reject)=>{ const timer=setTimeout(()=>reject(new Error('Test page not opened.')),300_000); timer.unref(); })]);
  console.log('Select the Knock local composer test tab in the Playwright connection prompt.');
  const browser=await connectSharedTabs('brave',undefined,process.env.KNOCK_BRAVE_EXECUTABLE,process.env.KNOCK_BRAVE_USER_DATA_DIR);
  try {
    let pages=browser.contexts().flatMap((context)=>context.pages()).filter((page)=>page.url() === url);
    const deadline=Date.now()+120_000;
    while (pages.length === 0 && Date.now() < deadline) {
      await new Promise((resolve)=>setTimeout(resolve,1000));
      pages=browser.contexts().flatMap((context)=>context.pages()).filter((page)=>page.url() === url);
    }
    if (pages.length !== 1) throw new Error('Share exactly the current local test tab.');
    await exerciseLocalComposers(pages[0]!,url,
      fileURLToPath(new URL('../../../assets/brand/knock-app-icon.jpg',import.meta.url)),
      fileURLToPath(new URL('../../../assets/canva-exports/yoga-flow.mp4',import.meta.url)));
    console.log('Controlled Facebook, Instagram, and YouTube composer checks passed in the shared Brave tab.');
  } finally { await browser.close(); }
} finally { server.close(); }
