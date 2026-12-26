import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import test from 'node:test';
import { build } from 'esbuild';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import type { BrowserType, Route } from 'playwright-core';

import {protectedTarget,state,origin} from './helpers/protected-admin-fixture';

void test('Seller details job checks a bank account in place and records each reveal without saving its number in history',{timeout:150000},async()=>{
  const {bankReviewSummary,bankReviewOptions}=await import('../lib/sellers/bank-details');
  const reveal=await import('../app/api/admin/sellers/[id]/bank-view/route');
  const css=(await postcss([tailwind()]).process((await readFile('app/globals.css','utf8'))
    .replace("@import 'tailwindcss';","@import 'tailwindcss' source(none); @source './admin/sellers'; @source '../components/admin'; @source '../components/ui';"),
    {from:resolve('app/globals.css')})).css;
  const script=await build({stdin:{contents:`
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import {BankReveal} from './components/admin/bank-reveal';
    import {BankCheck} from './app/admin/sellers/bank-check';
    import {StaffReviewAccessBoundary} from './components/admin/staff-review-access-boundary';
    const props=window.fixture;
    createRoot(document.querySelector('main')).render(
      <StaffReviewAccessBoundary actorId="reviewer" sourceId="maker">
        <BankReveal {...props}/><BankCheck {...props}/>
      </StaffReviewAccessBoundary>);
  `,loader:'tsx',resolveDir:process.cwd()},write:false,bundle:true,platform:'browser',
    define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'navigation',setup(builder){
      builder.onResolve({filter:/^next\/navigation$/},()=>({path:'router',namespace:'test'}));
      builder.onLoad({filter:/^router$/,namespace:'test'},()=>({contents:'export function useRouter(){return {refresh(){}}}'}));
    }}]});
  const {chromium}=await import(process.env.PLAYWRIGHT_MODULE??'playwright') as {chromium:BrowserType};
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
  try{
    for(const width of [390,820,1180,1366,1440]){
      const f=await protectedTarget('bank-details');
      const page=await browser.newPage({viewport:{width,height:920}});
      try{
        f.sqlite.exec("UPDATE user_roles SET role='admin' WHERE user_id='reviewer' AND role='super_admin'");
        f.sqlite.prepare("INSERT INTO staff_permission_profiles(user_id,permissions_json,version,updated_by,updated_at) VALUES('reviewer',?,1,'foreign',1)").run(JSON.stringify(['job.seller_details']));
        const summary=await bankReviewSummary(f.db,'maker','reviewer',Date.now());
        const options=bankReviewOptions(summary,[],[]);
        assert.equal(options.canDecide,true);
        const props={actorId:'reviewer',sellerId:'maker',revision:summary.revision,hasAccount:false,options};
        const views=()=>f.sqlite.prepare("SELECT next_json FROM audit_logs WHERE action='seller.bank_details.viewed' AND subject_id='maker' AND actor_id='reviewer'").all();
        const before=views().length;
        const posts:number[]=[];
        await page.route('**/*',async(route:Route)=>{
          const r=route.request(),path=new URL(r.url()).pathname;
          if(path==='/bank-test')return route.fulfill({contentType:'text/html',body:'<!doctype html><html><head><meta name="viewport" content="width=device-width"><style>'+css+'</style></head><body><main class="mx-auto max-w-xl p-3"></main></body></html>'});
          if(![f.path,'/api/admin/sellers/maker/bank-view'].includes(path)||r.method()!=='POST')return route.abort();
          const request=new Request(r.url(),{method:'POST',headers:{...r.headers(),origin},body:r.postData()});
          const response=path===f.path?await f.api.POST(request,f.context):await reveal.POST(request,f.context);
          posts.push(response.status);
          await route.fulfill({status:response.status,contentType:'application/json',body:await response.text()});
        });
        await page.goto(origin+'/bank-test');
        await page.addScriptTag({content:'window.fixture='+JSON.stringify(props)+';'+script.outputFiles[0].text});
        page.setDefaultTimeout(5000);
        const show=page.getByRole('button',{name:'Show',exact:true});
        await show.waitFor();
        assert.equal(views().length,before);
        assert.ok(!(await page.content()).includes('123456789'));
        await show.click();
        await page.getByRole('button',{name:'Hide',exact:true}).waitFor();
        assert.deepEqual(posts,[200]);
        assert.equal(views().length,before+1);
        assert.ok(!JSON.stringify(views()).includes('123456789'));
        assert.ok((await page.locator('main').innerText()).includes('123456789'));
        await page.getByRole('button',{name:'Hide',exact:true}).click();
        assert.ok(!(await page.locator('main').innerText()).includes('123456789'));
        const form=page.locator('[data-protected-action="bank-details"]');
        await form.locator('[name="ownershipBasis"]').selectOption('same_person');
        await form.locator('[name="holdDisposition"]').selectOption('keep');
        await form.locator('[name="identityEvidenceConfirmed"]').check();
        await form.locator('[name="reference"]').fill('TEST-OWNERSHIP');
        await form.locator('[name="reason"]').fill('Checked the sample account and seller ID.');
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
        const done=page.waitForResponse(r=>new URL(r.url()).pathname===f.path);
        await form.locator('button[type=submit]').click();
        assert.equal((await done).status(),200);
        assert.deepEqual(posts,[200,200]);
        const checked=await bankReviewSummary(f.db,'maker','reviewer',Date.now());
        assert.ok(checked.current?.verifiedAt);
        assert.equal(bankReviewOptions(checked,[],[]).canDecide,false);
      }finally{await page.close();f.dispose();state.db=null;}
    }
  }finally{await browser.close();}
});
