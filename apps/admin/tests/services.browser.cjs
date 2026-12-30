/* Uses the already installed Playwright/Chromium and a loopback-only QA database. */
const {chromium,expect}=require('@playwright/test');
const fs=require('node:fs/promises');
async function main(){
 const web='http://127.0.0.1:3107',api='http://127.0.0.1:4107';
 const summary=JSON.parse(await fs.readFile('docs/data/tn-needs-release/summary.json','utf8'));
 const coverage=JSON.parse(await fs.readFile('docs/data/tn-needs-release/coverage.json','utf8'));
 const propertyCount=coverage.find(c=>c.id==='ecom.property').records;
 const output=process.env.NEEDS_QA_OUTPUT || 'docs/qa/needs-directory';
 const token=(await fs.readFile('/private/tmp/knock-needs-admin-token','utf8')).trim();
 const browser=await chromium.launch({headless:true,executablePath:process.env.NEEDS_QA_CHROMIUM});
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 await context.addInitScript(token=>localStorage.setItem('anticlock_admin_token',token),token);
 let fail=false,denied=false,requests=0;const errors=[];
 await context.route('**/*',async route=>{
  const u=new URL(route.request().url());
  if(u.origin===api){
   if(u.pathname.startsWith('/admin/service-directory'))requests++;
   if(denied&&u.pathname==='/auth/admin/me')return route.fulfill({json:{user:{id:'qa',name:'Denied',roles:[],permissions:[]}},headers:{'Access-Control-Allow-Origin':web,'Access-Control-Allow-Credentials':'true'}});
   if(fail&&u.pathname==='/admin/service-directory')return route.fulfill({status:500,json:{error:{code:'qa_error',message:'QA simulated error'}},headers:{'Access-Control-Allow-Origin':web,'Access-Control-Allow-Credentials':'true'}});
   return route.continue();
  }
  if(u.origin!==web)return route.abort();
  return route.continue();
 });
 const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
 const table=()=>page.getByRole('table',{name:'Service directory',exact:true});
 try{
  await page.goto(web+'/service-directory');
  await expect(page.getByRole('heading',{name:'Service directory',exact:true})).toBeVisible();
  await expect(page.getByText(summary.records.toLocaleString('en-IN')+' matching records')).toBeVisible({timeout:60000});
  await expect(table().locator('tbody tr')).toHaveCount(25);
  await expect(page.getByRole('link',{name:'© OpenStreetMap contributors'})).toBeVisible();
  await expect(page.getByRole('link',{name:'ODbL 1.0'})).toBeVisible();
  const first=await table().locator('tbody tr').first().innerText();
  await page.getByRole('link',{name:'Next',exact:true}).click();
  await expect(page).toHaveURL(/offset=25/);await expect(table().locator('tbody tr')).toHaveCount(25);
  expect(await table().locator('tbody tr').first().innerText()).not.toBe(first);
  await page.getByLabel('Search',{exact:true}).fill('Employment');
  await page.getByLabel('District',{exact:true}).selectOption('Kanniyakumari');
  await page.getByRole('button',{name:'Apply filters'}).click();
  await expect(page.getByText('1 matching records')).toBeVisible();
  await expect(table()).toContainText('Employment agency');
  const back=page.url();await table().getByRole('link',{name:'Employment Office'}).click();
  await expect(page.getByRole('heading',{name:'Employment Office'})).toBeVisible();
  await expect(page.getByText(/Agency contact only. No current job vacancy has been sourced/)).toBeVisible();
  await expect(page.locator('dd').filter({hasText:'employment_agency'})).toHaveCount(0);
  await page.screenshot({path:output+'/admin-agency-detail.png',fullPage:true});
  await page.getByRole('link',{name:'Back to service directory',exact:true}).click();await expect(page).toHaveURL(back);
  await page.getByRole('link',{name:'Clear filters',exact:true}).click();await expect(page).toHaveURL(web+'/service-directory');await expect(page.getByLabel('Search',{exact:true})).toHaveValue('');
  await page.getByLabel('Category or service tree').selectOption('ecom.property');await page.getByRole('button',{name:'Apply filters'}).click();
  await expect(page.getByText(propertyCount.toLocaleString('en-IN')+' matching records')).toBeVisible();await expect(table()).toContainText('Property business');
  await table().locator('tbody tr').first().getByRole('link').click();
  await expect(page.getByText(/No available rental or property advert has been sourced/)).toBeVisible();
  await page.goto(web+'/service-directory?ward=NoSuchWard');await expect(page.getByText('No matching service records. Try another filter.')).toBeVisible();
  await page.goto(web+'/service-directory?categoryId=rooms.veg_restaurant');
  await expect(table()).toBeVisible();expect(await table().innerText()).not.toContain('dietary type unspecified');
  await page.goto(web+'/service-directory?q=Kaliyikkavila');
  await table().getByRole('link',{name:'Kaliyikkavila Vegetable Market'}).click();
  await expect(page.getByRole('img',{name:'Kaliyikkavila Vegetable Market'})).toHaveAttribute('src',/^https:\/\/upload.wikimedia.org\//);
  await expect(page.getByRole('link',{name:'CC BY-SA 4.0',exact:true})).toBeVisible();
  await page.goto(web+'/service-directory');
  await expect(table().locator('tbody tr')).toHaveCount(25);
  await page.screenshot({path:output+'/admin-services-list.png',fullPage:true});
  fail=true;await page.goto(web+'/service-directory');await expect(page.getByRole('button',{name:'Retry directory'})).toBeVisible({timeout:30000});
  fail=false;await page.getByRole('button',{name:'Retry directory'}).click();await expect(table()).toBeVisible();
  await page.setViewportSize({width:390,height:844});await page.goto(web+'/service-directory?categoryId=home.jobs');
  await expect(table()).toContainText('Employment Office');expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.screenshot({path:output+'/admin-services-mobile.png',fullPage:true});
  denied=true;const before=requests;await page.goto(web+'/service-directory');await expect(page.getByText('You don’t have permission to view service records.')).toBeVisible();expect(requests).toBe(before);
  expect(errors).toEqual([]);
  console.log('PASS actual-data browser QA: report-matched records, pagination, search+district, ward empty, agency/property semantics, generic diet handling, image license metadata, details/back, retry, responsive layout, permission gate.');
 }catch(e){console.error('Failure URL',page.url());await page.screenshot({path:output+'/admin-services-failure.png',fullPage:true});throw e;}
 finally{await browser.close();}
}
main().catch(e=>{console.error(e);process.exitCode=1;});
