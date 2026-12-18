import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import { publishedOfferFixture } from './helpers/public-offer-fixture';
import { resolvePublishedForm } from '../lib/forms/runtime';
import { saveFormDraft, publishFormDraft } from '../lib/db/repositories/form-catalog';
import { getBusinessSettingForManagement, listBusinessSettingHistory } from '../lib/db/repositories/business-settings';
import { getBusinessSettingDefinition } from '../lib/configuration/definitions';
import { getPublicOfferSet } from '../lib/products/public-offers';
import { VARIANT_PRICING_CAPABILITY } from '../lib/products/variant-pricing';
import { priceAdditionAccess } from '../lib/products/price-addition-access';

declare global { var pricingFixtureDb: D1Database }
registerHooks({resolve(specifier, context, next) {
  const code = specifier === 'cloudflare:workers'
    ? 'export const env={get DB(){return globalThis.pricingFixtureDb},HASTABAZAAR_RUNTIME_ENV:"local_staging",NODE_ENV:"development",APP_ORIGIN:"http://localhost:3018"}'
    : specifier === '@/lib/auth/staff'
      ? 'export class StaffAuthorizationError extends Error{}; export async function requireStaffApi(){return {id:"reviewer",role:"super_admin"}}'
      : null;
  return code ? {url:'data:text/javascript,' + encodeURIComponent(code),shortCircuit:true} : next(specifier,context);
}});

void test('Super Admin saves product price changes on a phone and switches them off on desktop', async t => {
  const f = await publishedOfferFixture();
  t.after(() => f.dispose());
  assert.ok(f.sqlite.prepare('PRAGMA database_list').all().every(row => row.file === ''));

  // Exercise the original pricing guard before the adjustable upgrade.
  f.sqlite.exec(await readFile('drizzle/0176_d1_pricing_snapshot_expression_depth.sql', 'utf8'));
  globalThis.pricingFixtureDb = Object.assign(f.db, {[VARIANT_PRICING_CAPABILITY]: true});
  const api = await import('../app/api/admin/business-settings/route');
  const key = 'price_addition_policy';
  const formId = 'staff.business-settings-manager';
  const common = { formId, actorId: 'reviewer', actorRole: 'super_admin', expectedPublishedVersion: 0,
    reason: 'Check the pricing editor in a private browser fixture.', now: Date.now() } as const;
  const draft = await saveFormDraft(f.db, { ...common, config: {formId, fields:[]}, requestId: 'price-form-draft' });
  await publishFormDraft(f.db, { ...common, draftId: draft.id, expectedDraftRevision: draft.revision, requestId: 'price-form-publish' });
  const config = await resolvePublishedForm(f.db, formId);
  const code = (await build({
    stdin: {loader: 'tsx', resolveDir: process.cwd(), contents: `
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {BusinessSettingsManager} from './components/admin/business-settings-manager';
      createRoot(document.getElementById('root')).render(<BusinessSettingsManager {...window.settingsProps}/>);`},
    bundle:true, write:false, platform:'browser', format:'iife', define:{'process.env.NODE_ENV':'"production"'},
    plugins: [{name:'test-router',setup(builder) {
      builder.onResolve({filter:/^next\/(navigation|link)$/},args=>({path:args.path,namespace:'fixture'}));
      builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({contents:'export function useRouter(){return {refresh(){}}} export function usePathname(){return "/admin/business-settings"} export default function Link({children}){return children}',loader:'js'}));
    }}],
  })).outputFiles[0].text;
  const style = await postcss([tailwind({optimize:true})]).process(
    (await readFile('app/globals.css','utf8')).replace("@import 'tailwindcss';", "@import 'tailwindcss' source(none);\n@source '../components/admin';\n@source '../components/ui';"),
    {from:'app/globals.css'});
  const browser = await chromium.launch({executablePath:process.env.CHROME_PATH || undefined});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:375,height:800}});
  page.setDefaultTimeout(8000);
  const origin = 'http://localhost:3018';
  const errors:string[]=[];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*',async route => {
    const req = route.request();
    const url = new URL(req.url());
    assert.equal(url.origin,origin);
    if (url.pathname === '/admin/business-settings') {
      const effective = await getBusinessSettingForManagement(f.db,key,Date.now());
      const history = await listBusinessSettingHistory(f.db,key);
      const props = {actorId:'reviewer',asOf:Date.now(),initialSettings:[{...getBusinessSettingDefinition(key),effective,history}],
        businessPage:{editable:true,canManageFees:true,priceAccess:await priceAdditionAccess(f.db),returnWindowDays:7}};
      return route.fulfill({contentType:'text/html',body:`<!doctype html><meta name="viewport" content="width=device-width"><style>${style.css}</style><main id="root" style="padding:16px"></main><script>window.settingsProps=${JSON.stringify(props)}</script><script src="/app.js"></script>`});
    }
    if (url.pathname === '/app.js') return route.fulfill({contentType:'text/javascript',body:code});
    if (url.pathname === '/api/forms/'+formId) return route.fulfill({json:{config}});
    if (url.pathname === '/api/admin/business-settings' && req.method() === 'POST') {
      const response = await api.POST(new Request(url,{method:'POST',headers:{...req.headers(),origin},body:req.postData()}));
      if (!response.ok) errors.push(await response.clone().text());
      return route.fulfill({status:response.status,contentType:'application/json',body:await response.text()});
    }
    return route.abort();
  });
  const read = async () => (await getPublicOfferSet(f.db,f.productId))?.offers.find(row=>row.id==='medium')?.pricePaisa;
  const save = async (reason:string,width:number) => {
    await page.locator('#setting-reason').fill(reason);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth),true);
    await page.getByRole('button',{name:'Save change',exact:true}).focus();
    if(process.env.PRICING_QA_IMAGES) await page.screenshot({path:process.env.PRICING_QA_IMAGES+'/price-'+width+'.png',fullPage:true});
    await page.getByRole('button',{name:'Save change',exact:true}).click();
    await page.getByRole('region',{name:'History'}).getByText(reason,{exact:true}).waitFor().catch(e=>{
      throw new Error(String(e)+' '+JSON.stringify(errors));
    });
  };
  await page.goto(origin+'/admin/business-settings');
  assert.equal(await read(),88000);
  const saveButton = page.getByRole('button',{name:'Save change',exact:true});
  await page.getByLabel('Add below').fill('25');
  await page.locator('#setting-reason').fill('Preview only on the original database');
  assert.equal(await saveButton.isEnabled(),false);
  await page.getByText(/Saving new amounts needs/).waitFor();
  await page.getByRole('button',{name:'Discard',exact:true}).click();
  await page.getByLabel('Add to the seller’s price').uncheck();
  await save('Turn additions off with the original checks',375);
  assert.equal(await read(),80000);
  await page.getByLabel('Add to the seller’s price').check();
  await save('Use the standard amounts again',375);
  assert.equal(await read(),88000);
  f.sqlite.exec(await readFile('deployment/babal/price-additions/d1.sql', 'utf8'));
  await page.reload();
  await page.getByText('NPR 980',{exact:true}).waitFor();
  if(process.env.PRICING_QA_IMAGES) await page.screenshot({path:process.env.PRICING_QA_IMAGES+'/price-default.png',fullPage:true});
  await page.getByLabel('Price limit for').fill('750');
  await page.getByLabel('Add below').fill('25');
  await page.getByLabel('Add at or above').fill('60');
  await page.getByLabel('Add for items').fill('7.25');
  await page.getByLabel('Try a seller price').fill('800');
  await page.getByText('NPR 860',{exact:true}).waitFor();
  await page.getByText('NPR 858',{exact:true}).waitFor();
  await save('Check new amounts for the shop',375);
  assert.equal(await read(),86000);
  await page.setViewportSize({width:1366,height:920});
  await page.getByLabel('Add to the seller’s price').uncheck();
  await save('Return to the seller price',1366);
  assert.equal(await read(),80000);
  await page.getByLabel('Add to the seller’s price').check();
  await save('Use the saved amounts again',1366);
  assert.equal(await read(),86000);
  assert.equal((await listBusinessSettingHistory(f.db,key)).length,5);
  assert.deepEqual(errors,[]);
});
