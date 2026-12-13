import assert from 'node:assert/strict';
import test from 'node:test';
import { registerHooks } from 'node:module';
import { readFile } from 'node:fs/promises';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { accountingFixture } from './helpers/accounting-fixture';
import { stubFixtureLink } from './helpers/browser-fixture-link';
import { ACTOR_INTENT_HEADER } from '../lib/http/actor-intent';
import { ledgerTag, sellerLedgerReview } from '../lib/accounting/seller-ledger';
import type { AccountingWorkspace } from '../lib/accounting/types';

const source = { db: null as D1Database | null, subject: 'owner-subject', env: 'local_staging' };
Object.assign(globalThis, { ledgerTestSource: source });
registerHooks({
  resolve(specifier, context, next) {
    const modules: Record<string, string> = {
      'cloudflare:workers': 'const s=globalThis.ledgerTestSource;export const env={NODE_ENV:"development",APP_ORIGIN:"http://127.0.0.1:43187",get DB(){return s.db},get HASTABAZAAR_RUNTIME_ENV(){return s.env}}',
      '@/app/auth': 'export async function getAuthenticatedUser(){const userId=globalThis.ledgerTestSource.subject;return userId?{userId,mailboxVerified:false}:null};export const requireAuthenticatedUser=getAuthenticatedUser',
      'next/navigation': 'export function redirect(url){throw Error(url)}',
    };
    return modules[specifier] ? {url:'data:text/javascript,' + encodeURIComponent(modules[specifier]),shortCircuit:true} : next(specifier,context);
  },
});

void test('seller ledger downloads only the reviewed page and refuses changed entries, missing attribution or lost access', async () => {
  const fixture = await accountingFixture();
  source.db = fixture.db;
  const url = 'http://127.0.0.1:43187/api/admin/accounting?section=sellers&period=custom&from=2026-10-01&to=2026-10-01&pageSize=1';
  const { GET } = await import('../app/api/admin/accounting/route');
  try {
    const at = Date.UTC(2026,8,30,18,20);
    fixture.insert('users',{id:'owner',auth_subject:source.subject,status:'active',display_name:'Owner'});
    fixture.insert('user_roles',{user_id:'owner',role:'super_admin'});
    fixture.insert('orders',{id:'order',order_number:'Private-order',created_at:at-900000,payment_status:'paid',status:'delivered'});
    fixture.insert('order_items',{id:'item',seller_id:'shop',order_id:'order',commission_rule_version:'independent-v1',commission_paisa:1001,fulfillment_status:'delivered'});
    const entry = {id:'commission-1',seller_id:'shop',order_item_id:'item',type:'commission',amount_paisa:-1001,created_at:at,description:'Private bank or seller note'};
    fixture.insert('seller_ledger_entries',entry);
    fixture.insert('seller_ledger_entries',{...entry,id:'sale-2',type:'sale',amount_paisa:50002,created_at:at-1});
    fixture.insert('seller_ledger_entries',{...entry,id:'outside',created_at:at-900000});
    const before = fixture.fingerprint();
    const response = await GET(new Request(url));
    assert.equal(response.status,200,await response.clone().text());
    const first = await response.json() as AccountingWorkspace;
    assert.equal(first.rows[0]?.sourceId,'commission-1');
    assert.ok(first.nextCursor);
    const cursor = JSON.parse(atob(first.nextCursor));
    assert.deepEqual(Object.keys(cursor).sort(),['recordedAt','scope','sourceId','sourceKind','toExclusive']);
    const next = url+'&cursor='+encodeURIComponent(first.nextCursor);
    const workspace = await (await GET(new Request(next))).json() as AccountingWorkspace;
    const legacyCursor = btoa(JSON.stringify({...first.rows[0],...cursor}));
    const previous = await GET(new Request(url+'&cursor='+encodeURIComponent(legacyCursor)));
    assert.deepEqual(((await previous.json()) as AccountingWorkspace).rows,workspace.rows);
    assert.ok(sellerLedgerReview({...workspace, rows: workspace.rows.map(row=>({...row,amountPaisa:'-50002'}))})?.error);
    const review = sellerLedgerReview(workspace);
    assert.ok(review?.records,JSON.stringify(workspace.issues));
    const headers = {Accept:'text/csv',[ACTOR_INTENT_HEADER]:'owner','If-Match':await ledgerTag(review.scope)};
    const send = (overrides:Record<string,string>={}) => GET(new Request(next,{headers:{...headers,...overrides}}));
    assert.equal((await GET(new Request(url,{headers}))).status,409);
    assert.equal((await send({'If-Match':''})).status,409);
    assert.equal((await send({[ACTOR_INTENT_HEADER]:'different'})).status,403);
    assert.equal((await send({Origin:'https://other.test'})).status,403);
    source.subject = '';
    assert.equal((await send()).status,401);
    source.subject = 'owner-subject';
    source.env = 'development';
    assert.equal((await send()).status,400);
    source.env = 'local_staging';
    const bundle = await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
      import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {AccountingWorkspaceView} from './components/admin/accounting-workspace';
      createRoot(document.querySelector('main')).render(<AccountingWorkspaceView workspace={${JSON.stringify(workspace)}} ledgerActorId="owner"/>);
    `},plugins:[{name:'link',setup:stubFixtureLink}],bundle:true,write:false,platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"production"'}});
    const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||undefined});
    try {
      const page=await browser.newPage({viewport:{width:390,height:844},timezoneId:'America/Los_Angeles'});
      page.setDefaultTimeout(7000);
      const methods:string[]=[];
      await page.route('**/*',async route=>{
        const request=route.request();
        const path=new URL(request.url());
        if(path.origin!=='http://127.0.0.1:43187')return route.abort();
        if(path.pathname==='/admin/accounting')return route.fulfill({contentType:'text/html',body:'<!doctype html><main></main>'});
        if(path.pathname!=='/api/admin/accounting')return route.abort();
        methods.push(request.method());
        const response=await GET(new Request(request.url(),{headers:request.headers()}));
        await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
      });
      await page.goto('http://127.0.0.1:43187/admin/accounting');
      await page.addScriptTag({content:bundle.outputFiles[0].text});
      const button=page.getByRole('button',{name:'Download seller ledger (CSV)'});
      const [download]=await Promise.all([page.waitForEvent('download'),button.click()]);
      const body=await readFile(await download.path(),'utf8');
      assert.equal(body.split('\r\n').length,2);
      assert.match(body,/Entry sale-2/);
      assert.match(body,/NPR 500\.02/);
      assert.match(body,/1 Oct 2026, 00:04:59/);
      assert.match(body,/simulated records/);
      assert.match(body,/SIMULATED — NOT VALID FOR PRODUCTION/);
      assert.doesNotMatch(body,/commission-1|private|bank|outside/i);
      assert.equal(fixture.fingerprint(),before);
      fixture.sqlite.exec("UPDATE seller_ledger_entries SET amount_paisa=50003 WHERE id='sale-2'");
      await button.click();
      await page.getByRole('alert').filter({hasText:'entries have changed'}).waitFor();
      assert.deepEqual(methods,['GET','GET']);
    } finally { await browser.close(); }
    const pageReview = sellerLedgerReview(first);
    assert.ok(pageReview?.records);
    const signed=await GET(new Request(url,{headers:{...headers,'If-Match':await ledgerTag(pageReview.scope)}}));
    assert.equal(signed.headers.get('cache-control'),'private, no-store');
    assert.match(await signed.text(),/NPR -10\.01/);
    fixture.sqlite.exec("UPDATE seller_ledger_entries SET amount_paisa=50002,seller_id='other' WHERE id='sale-2'");
    assert.equal((await send()).status,409);
    fixture.sqlite.exec("UPDATE seller_ledger_entries SET seller_id='shop',type='unknown' WHERE id='sale-2'");
    assert.equal((await send()).status,409);
    fixture.sqlite.exec("UPDATE seller_ledger_entries SET type='sale' WHERE id='sale-2'; DELETE FROM user_roles");
    assert.equal((await send()).status,403);
  } finally { source.db=null; fixture.dispose(); }
});
