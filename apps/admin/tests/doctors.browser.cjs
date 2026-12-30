/* Local browser acceptance test. Requires the local Doctors API with the 206
 * repository records plus QA Registration Only / QA Withheld Record fixtures.
 * Uses installed Playwright and browser. Never installs or downloads software.
 * DOCTORS_QA_TOKEN_FILE points to a temporary local admin token.
 * DOCTORS_QA_WEB / DOCTORS_QA_API must use loopback hosts.
 */
const { chromium, expect } = require('@playwright/test');
const fs = require('node:fs/promises');
const path = require('node:path');
async function main() {
  const web = process.env.DOCTORS_QA_WEB || 'http://127.0.0.1:3107';
  const api = process.env.DOCTORS_QA_API || 'http://127.0.0.1:4107';
  for (const url of [web,api]) {
    if (!['localhost','127.0.0.1'].includes(new URL(url).hostname)) throw Error('Loopback QA servers required');
  }
  const token = (await fs.readFile(process.env.DOCTORS_QA_TOKEN_FILE,'utf8')).trim();
  const browser = await chromium.launch({headless:true, executablePath: process.env.DOCTORS_QA_CHROMIUM});
  const context = await browser.newContext({viewport:{width:1440,height:1000}});
  await context.addInitScript(token => localStorage.setItem('anticlock_admin_token',token),token);
  const page = await context.newPage();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  let failList=false, denied=false, doctorRequests=0;
  await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if (url.pathname.startsWith('/admin/doctors') || url.pathname==='/auth/admin/me') {
      if(url.pathname.startsWith('/admin/doctors')) doctorRequests++;
      if(denied && url.pathname==='/auth/admin/me') {
        return route.fulfill({json:{user:{id:'qa',name:'No access',email:'qa@example.test',roles:[],permissions:[]}},
          headers:{'Access-Control-Allow-Origin':web,'Access-Control-Allow-Credentials':'true'}});
      }
      if(failList && url.pathname==='/admin/doctors') {
        return route.fulfill({status:500,json:{error:{code:'test_error',message:'QA simulated error'}},
          headers:{'Access-Control-Allow-Origin':web,'Access-Control-Allow-Credentials':'true'}});
      }
      const response=await route.fetch({url:api+url.pathname+url.search});
      return route.fulfill({response,headers:{...response.headers(),'Access-Control-Allow-Origin':web,'Access-Control-Allow-Credentials':'true'}});
    }
    // Browser testing has no need for external assets or production requests.
    if(url.origin!==web) return route.abort();
    return route.continue();
  });
  const table=()=>page.getByRole('table',{name:'Doctors',exact:true});
  try {
    await page.goto(web+'/doctors');
    await expect(page.getByRole('heading',{name:'Doctors',exact:true})).toBeVisible();
    await expect(page.getByText('208 matching records')).toBeVisible();
    await expect(table().locator('tbody tr')).toHaveCount(25);
    const first=await table().locator('tbody tr').first().innerText();
    await page.getByRole('link',{name:'Next',exact:true}).click();
    await expect(page).toHaveURL(/offset=25/);
    await expect(table().locator('tbody tr')).toHaveCount(25);
    expect(await table().locator('tbody tr').first().innerText()).not.toBe(first);
    await page.getByLabel('Search',{exact:true}).fill('165584');
    await page.getByLabel('District',{exact:true}).selectOption('Chennai');
    await page.getByLabel('Ward number or LGD code').fill('2003');
    await page.getByRole('button',{name:'Apply filters'}).click();
    await expect(page).not.toHaveURL(/offset=/);
    await expect(page.getByText('1 matching records')).toBeVisible();
    await expect(table()).toContainText('AKSHAYA B');
    const searchUrl=page.url();
    await table().getByRole('link',{name:'AKSHAYA B'}).click();
    await expect(page.getByRole('heading',{name:'AKSHAYA B'})).toBeVisible();
    await expect(page.getByText('Unverified',{exact:true})).toBeVisible();
    await expect(page.getByText('Published hospital affiliation. Confirm the current department and outpatient availability with the hospital before visiting.')).toBeVisible();
    await expect(page.getByRole('heading',{name:'Sources & record history'})).toBeVisible();
    await expect(page.locator('dd').filter({hasText:'ESIC Medical College and Hospital, Ashok Pillar Road'})).toBeVisible();
    const primary=page.locator('dt').filter({hasText:'Primary source'}).locator('xpath=following-sibling::dd[1]').locator('a');
    expect(await primary.getAttribute('href')).toMatch(/^https:\/\//);
    await page.screenshot({path:path.join(process.env.DOCTORS_QA_OUTPUT||'/private/tmp','admin-doctor-detail.png'),fullPage:true});
    await page.getByRole('link',{name:'Back to doctors'}).click();
    await expect(page).toHaveURL(searchUrl);
    await expect(page.getByLabel('Search',{exact:true})).toHaveValue('165584');
    await page.getByRole('link',{name:'Clear filters'}).click();
    await expect(page).toHaveURL(web+'/doctors');
    await expect(page.getByLabel('Search',{exact:true})).toHaveValue('');
    await page.getByLabel('Location coverage').selectOption('located');
    await expect(page.getByLabel('Location coverage')).toHaveValue('located');
    await page.getByRole('button',{name:'Apply filters'}).click();
    await expect(page.getByText('129 matching records')).toBeVisible();
    await page.getByLabel('Location coverage').selectOption('all');
    await page.getByLabel('Mobile visibility').selectOption('withheld');
    await page.getByRole('button',{name:'Apply filters'}).click();
    await expect(page.getByText('1 matching records')).toBeVisible();
    await expect(table()).toContainText('QA Withheld Record');
    await page.getByRole('link',{name:'Clear filters'}).click();
    await expect(page).toHaveURL(web+'/doctors');
    await expect(page.getByLabel('Search',{exact:true})).toHaveValue('');
    await page.getByLabel('Search',{exact:true}).fill('QA Registration Only');
    await page.getByRole('button',{name:'Apply filters'}).click();
    await table().getByRole('link',{name:'QA Registration Only'}).click();
    await expect(page.getByText('Historical registration record. The registered-address district does not establish a current clinic location.')).toBeVisible();
    await expect(page.getByText('Not recorded',{exact:true}).first()).toBeVisible();
    await page.goto(web+'/doctors?q=NoSuchDoctorZZZZ');
    await expect(page.getByText('No matching doctor records. Try another search or clear the filters.')).toBeVisible();
    failList=true;
    await page.goto(web+'/doctors');
    await expect(page.getByRole('button',{name:'Retry doctors'})).toBeVisible();
    failList=false;
    await page.getByRole('button',{name:'Retry doctors'}).click();
    await expect(table().locator('tbody tr')).toHaveCount(25);
    await page.screenshot({path:path.join(process.env.DOCTORS_QA_OUTPUT||'/private/tmp','admin-doctors-list.png'),fullPage:true});
    await page.setViewportSize({width:390,height:844});
    await page.goto(web+'/doctors?q=165584');
    await expect(table()).toContainText('AKSHAYA B');
    expect(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({path:path.join(process.env.DOCTORS_QA_OUTPUT||'/private/tmp','admin-doctors-mobile.png'),fullPage:true});
    denied=true;
    const requestsBefore=doctorRequests;
    await page.goto(web+'/doctors');
    await expect(page.getByText('You don’t have permission to view doctors.')).toBeVisible();
    expect(doctorRequests).toBe(requestsBefore);
    expect(errors).toEqual([]);
    console.log('PASS local Doctors browser checks: pagination, combined filters, details, back, coverage, withheld, missing data, empty, retry, responsive layout, permission gate');
  } catch(error) {
    console.error('Failure URL',page.url());
    await page.screenshot({path:path.join(process.env.DOCTORS_QA_OUTPUT||'/private/tmp','admin-doctors-failure.png'),fullPage:true});
    throw error;
  } finally { await browser.close(); }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
