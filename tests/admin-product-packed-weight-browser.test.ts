import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import tailwind from '@tailwindcss/postcss';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import postcss from 'postcss';

// Exercise the page guard, tariff reader, scope boundary and form together.
// The data sources, unrelated stock editor and all HTTP responses are local fixtures.
const fixtures: Record<string, string> = {
  'cloudflare:workers': "export const env = location.search === '?fallback' ? {} : {HB_NCM_WEIGHT_TARIFF: location.search === '?bad' ? 'invalid' : JSON.stringify({includedGrams:1000,extraBpsPerKg:3000,maxGrams:15000})}",
  'next/navigation': "export function notFound(){throw Error('denied')}",
  '@/components/admin/page-help': 'export function AdminPageTitle({children}){return children}',
  '@/components/products/product-availability-panel': 'export function ProductAvailabilityPanel(){return <p id="stock">Stock</p>}',
  '@/lib/auth/staff': "export function requireStaffPage(){return {id:'staff',role:location.search==='?admin'?'admin':'super_admin'}}",
  '@/lib/db/d1': 'export function requireDatabase(){return {}}',
  '@/lib/products/availability': "export function getProductAvailability(){return {owner:location.search==='?owner'}}",
  '@/lib/products/admin-packed-weight': `export function readAdminPackedWeight(){
    window.weightRead=true;
    if(location.search==='?sizes')return {grams:500,updatedAt:100,title:'Sample pouch',choices:[
      {offerId:'large',versionId:'v1',label:'Indigo · Large',grams:750,usesShared:false},
      {offerId:'small',versionId:'v1',label:'Indigo · Small',grams:500,usesShared:true}]};
    return location.search==='?pending'?null:{grams:location.search==='?fallback'?null:12000,updatedAt:100,title:'Sample pouch'};
  }`,
};

void test('Super Admin reviews packed grams on phone and desktop, retries only the same change and stops on stale data', async () => {
  const globals = (await readFile('app/globals.css','utf8')).replace("@import 'tailwindcss';", [
    "@import 'tailwindcss' source(none);",
    "@source '../app/admin/products/[id]/availability/page.tsx';",
    "@source '../components/admin/product-packed-weight.tsx';",
    "@source '../components/products/product-scope-boundary.tsx';",
  ].join('\n'));
  const style = await postcss([tailwind()]).process(globals,{from:resolve('app/globals.css')});
  const bundle = await build({
    bundle:true, write:false, jsx:'automatic',
    define:{'process.env.NODE_ENV':'"production"','process.env.HB_NCM_WEIGHT_TARIFF':'undefined'},
    stdin:{resolveDir:process.cwd(),loader:'tsx',contents:
      "import {createRoot} from 'react-dom/client';" +
      "import Page from './app/admin/products/[id]/availability/page';" +
      "const root=createRoot(document.getElementById('root'));" +
      "Page({params:Promise.resolve({id:'pouch'})}).then(view=>root.render(view)).catch(error=>root.render(<p id='denied'>{error.message}</p>));"},
    plugins:[{name:'packed-weight-fixture', setup(builder){
      builder.onResolve({filter:/.*/},({path}) => Object.hasOwn(fixtures,path) ? {namespace:'fixture',path} : undefined);
      builder.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({resolveDir:process.cwd(),contents:fixtures[path],loader:'tsx'}));
    }}],
  });
  const browser = await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try {
    for (const width of [320,390,1280]) {
      const page = await browser.newPage({viewport:{width,height:844},offline:true,serviceWorkers:'block'});
      page.setDefaultTimeout(6000);
      const origin = 'https://product.test';
      const open = (query = '') => page.goto(origin+'/admin/products/pouch/availability'+query);
      const calls: {actor: string | undefined; body: Record<string,unknown>}[] = [];
      await page.route('**/*', route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== origin) return route.abort();
        if (url.pathname === '/fixture.js') return route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text});
        if (url.pathname === '/fixture.css') return route.fulfill({contentType:'text/css',body:style.css});
        if (request.isNavigationRequest()) return route.fulfill({contentType:'text/html',body:
          '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script src="/fixture.js"></script>'});
        if (url.pathname !== '/api/admin/products/pouch/packed-weight' || request.method() !== 'PUT') return route.abort();
        calls.push({actor:request.headers()['x-hastabazaar-actor'],body:request.postDataJSON()});
        if (request.postDataJSON().offerId==='small') return route.fulfill({json:{
          grams:500,updatedAt:101,title:'Sample pouch',choices:[
            {offerId:'large',versionId:'v1',label:'Indigo · Large',grams:750,usesShared:false},
            {offerId:'small',versionId:'v1',label:'Indigo · Small',grams:525,usesShared:false}],
        }});
        if (calls.length === 1) return route.abort();
        if (calls.length === 2) return route.fulfill({json:{grams:250,updatedAt:101,title:'Sample pouch'}});
        if (calls.length === 3) return route.fulfill({status:409,json:{error:'Product changed'}});
        return route.fulfill({status:403,json:{error:'No access'}});
      });
      const weight = page.locator('#packed-weight');
      const field = page.locator('#new-packed-grams');
      const reason = page.locator('#packed-weight-reason');
      const button = (name: RegExp) => weight.getByRole('button',{name});
      const checkWidth = async () => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      for (const role of ['?admin','?owner']) {
        await open(role);
        assert.equal(await page.locator('#denied').innerText(),'denied');
        assert.equal(await page.evaluate(() => 'weightRead' in window),false);
      }
      for (const blocked of ['?pending','?bad']) {
        await open(blocked);
        await page.locator('#stock').waitFor();
        assert.equal(await weight.count(),0);
        await page.getByRole('alert').waitFor();
      }
      await open();
      await button(/change weight/i).click();
      for (const value of ['0.25','49','15001','12000']) {
        await field.fill(value);
        await button(/review/i).click();
        assert.equal(await field.getAttribute('aria-invalid'),'true');
        assert.ok(await field.evaluate(node => node === document.activeElement));
      }
      await field.fill('200');
      assert.match(await page.locator('#packed-weight-result').innerText(),/0\.2 kg/);
      await reason.fill('Short');
      await button(/review/i).click();
      assert.equal(await reason.getAttribute('aria-invalid'),'true');
      assert.ok(await reason.evaluate(node => node === document.activeElement));
      const note = 'Weighed the packed pouch again.';
      await reason.fill('  '+note+'  ');
      await button(/review/i).click();
      await button(/save 200 g/i).waitFor();
      await button(/edit/i).click();
      await field.fill('250');
      await button(/review/i).click();
      await button(/save 250 g/i).waitFor();
      assert.deepEqual(await weight.locator('dd').allInnerTexts(),['12000 g (12 kg)','250 g (0.25 kg)',note]);
      assert.equal(calls.length,0);
      await checkWidth();
      await button(/save 250 g/i).click();
      await button(/retry/i).waitFor();
      assert.equal(await field.count(),0);
      assert.equal(await button(/edit/i).count(),0);
      await button(/retry/i).click();
      await weight.getByRole('status').waitFor();
      assert.match(await weight.innerText(),/250 g \(0\.25 kg\)/);
      assert.equal(calls.length,2);
      assert.deepEqual(calls[1],calls[0]);
      const {requestId,...body} = calls[0].body;
      assert.equal(calls[0].actor,'staff');
      assert.match(String(requestId),/^[a-f0-9-]{36}$/);
      assert.deepEqual(body,{grams:250,expectedGrams:12000,expectedUpdatedAt:100,reason:note});
      await button(/change weight/i).click();
      await field.fill('300');
      await reason.fill(note);
      await button(/review/i).click();
      await button(/save 300 g/i).click();
      await button(/reload/i).waitFor();
      assert.equal(await button(/save|retry/i).count(),0);
      assert.equal(calls[2].body.expectedGrams,250);
      assert.equal(calls[2].body.expectedUpdatedAt,101);
      assert.notEqual(calls[2].body.requestId,requestId);
      await checkWidth();
      await open('?fallback');
      await button(/add weight/i).click();
      await field.fill('30000');
      await reason.fill(note);
      await button(/review/i).click();
      await button(/save 30000 g/i).click();
      await page.locator('#stock').waitFor({state:'detached'});
      assert.equal(calls[3].body.expectedGrams,null);
      assert.equal(await weight.count(),0);
      assert.doesNotMatch(await page.locator('body').innerText(),/Sample pouch/);
      await open('?sizes');
      const choose = weight.getByRole('combobox');
      await choose.selectOption('small');
      await button(/change weight/i).click();
      assert.equal(await choose.isDisabled(),true);
      await field.fill('525');
      await reason.fill(note);
      await button(/review/i).click();
      assert.deepEqual(await weight.locator('dd').allInnerTexts(),['Indigo · Small','500 g (0.5 kg)','525 g (0.525 kg)',note]);
      await checkWidth();
      await button(/save 525 g for this option/i).click();
      await weight.getByRole('status').waitFor();
      assert.equal(calls[4].body.offerId,'small');
      assert.equal(calls[4].body.versionId,'v1');
      assert.equal(calls[4].body.expectedGrams,500);
      assert.equal(calls[4].body.grams,525);
      await choose.selectOption('large');
      assert.match(await weight.innerText(),/750 g \(0\.75 kg\)/);
      await checkWidth();
      await page.close();
    }
  } finally {
    await browser.close();
  }
});
