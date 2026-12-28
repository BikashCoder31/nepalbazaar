import type {Route as BrowserRoute,ConsoleMessage as BrowserConsoleMessage} from 'playwright-core';
import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {build} from 'esbuild';
import {mkdtemp,readFile} from 'node:fs/promises';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {publishedLiveMakerFixture} from './helpers/live-maker-offer-fixture';
import {companyApprovalFixture} from './helpers/company-approval-fixture';

declare global{var managedLiveBrowserLocal:boolean;var managedLiveBrowserDb:D1Database;var managedLiveBrowserActor:string;var managedLiveBrowserBucket:R2Bucket;}
registerHooks({resolve(specifier,context,next){
 if(specifier==='cloudflare:workers')return {url:'data:text/javascript,export const env={get HASTABAZAAR_RUNTIME_ENV(){return globalThis.managedLiveBrowserLocal?"local_staging":undefined},get HASTABAZAAR_LOCAL_INVOICE_TEST(){return globalThis.managedLiveBrowserLocal?"on":undefined},get APP_ORIGIN(){return globalThis.managedLiveBrowserLocal?"http://localhost:3018":undefined},get DB(){return globalThis.managedLiveBrowserDb},get MEDIA(){return globalThis.managedLiveBrowserBucket}}',shortCircuit:true};
 if(specifier==='@/lib/auth/staff')return {url:'data:text/javascript,export class StaffAuthorizationError extends Error{constructor(message,status=403){super(message);this.status=status}};export async function requireStaffApi(){return{id:globalThis.managedLiveBrowserActor}}',shortCircuit:true};
 return next(specifier,context);
}});

// Explicitly assigned isolated actual-route/component harness; every browser request is intercepted.
for(const [deferBank,local,source] of [[false,false,'shop'],[true,false,'shop'],[true,true,'shop'],[true,false,'upload'],[true,false,'on-file']] as const) void test((source==='on-file'?'shared company approval without upload · ':source==='upload'?'shared company approval · ':local?'automatic local test invoices · ':'')+'protected live clearance and activation recover recorded decisions after lost acknowledgement and reload '+(deferBank?'before bank setup':'with a verified account'),async()=>{
 const company=source!=='shop',onFile=source==='on-file';
 const f=company?await companyApprovalFixture():await publishedLiveMakerFixture(deferBank);try{
  globalThis.managedLiveBrowserLocal=local;
  globalThis.managedLiveBrowserDb=f.db;globalThis.managedLiveBrowserActor='reviewer';globalThis.managedLiveBrowserBucket=f.bucket;
  const api=await import('../app/api/admin/managed-makers/[id]/live/route'),files=await import('../app/api/admin/managed-makers/[id]/live-evidence/route'),params={params:Promise.resolve({id:f.sellerId})};
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM managed_live_clearances').get()!.n,0);
  const css=await postcss([tailwind()]).process((await readFile('app/globals.css','utf8'))
   .replace("@import 'tailwindcss';","@import 'tailwindcss' source(none);\n@source '../components/admin';"),{from:'app/globals.css'});
  const code=(await build({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`import React from'react';import{createRoot}from'react-dom/client';import{ManagedLiveActivationPanel}from'./components/admin/managed-live-activation-panel';createRoot(document.getElementById('root')).render(<ManagedLiveActivationPanel actorId="reviewer" sellerId="${f.sellerId}"/>);`},bundle:true,write:false,platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'managed-live-browser-framework',setup(builder){builder.onResolve({filter:/^next\/(navigation|link)$/},args=>({path:args.path,namespace:'fixture'}));builder.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({contents:path.endsWith('navigation')?"export function useRouter(){return{refresh(){window.dispatchEvent(new Event('fixture-refresh'))}}}":"import React from'react';export default function Link({children,...props}){return React.createElement('a',props,children)}",loader:'js',resolveDir:process.cwd()}));}}]})).outputFiles[0].text;
  const {chromium}=await import(process.env.PLAYWRIGHT_MODULE??'playwright');
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe'});try{
   const context=await browser.newContext({viewport:{width:1280,height:900}}),origin=local?'http://localhost:3018':'https://managed-live-activation.test',endpoint='/api/admin/managed-makers/'+f.sellerId,postedActions:string[]=[],lost=new Set<string>(),runtimeErrors:string[]=[],consoleErrors:string[]=[],responses:{path:string;status:number}[]=[];
   const approvalInputs:Record<string,unknown>[]=[];
   await context.route('**/*',async(route:BrowserRoute)=>{
    const incoming=route.request(),url=new URL(incoming.url());if(url.origin!==origin)return route.abort();
    if(url.pathname==='/admin/sellers/'+f.sellerId)return route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><head><link rel="icon" href="data:,"><title>Fictional managed live activation</title></head><body><main id="root"></main></body></html>'});
    if(![endpoint+'/live',endpoint+'/live-evidence'].includes(url.pathname))return route.abort();
    const method=incoming.method(),request=new Request(url,{method,headers:{...incoming.headers(),origin},...(method==='POST'?{body:Uint8Array.from(incoming.postDataBuffer()??[])}:{})});
    let action='';
    if(method==='POST'){
     const body=url.pathname.endsWith('live-evidence')?{action:'private_upload'}:JSON.parse(incoming.postData()??'');
     action=body.action;
     postedActions.push(action);
     if(action==='approve_company')approvalInputs.push(body.input);
    }
    const handler=url.pathname.endsWith('live-evidence')?files:api,response=method==='POST'?await handler.POST(request,params):await handler.GET(request,params);responses.push({path:url.pathname,status:response.status});
    if(method==='POST'&&response.ok&&['financial_scope','private_upload','activate','approve_company','apply_company','revoke_company'].includes(action)&&!lost.has(action)){lost.add(action);return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Fictional lost '+action+' acknowledgement'})});}
    return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
   });
   const page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',(error:Error)=>runtimeErrors.push(error.message));page.on('console',(message:BrowserConsoleMessage)=>{if(message.type()==='error')consoleErrors.push(message.text());});
   const mount=async(reload=false)=>{if(reload)await page.reload();else await page.goto(origin+'/admin/sellers/'+f.sellerId);await page.addStyleTag({content:css.css});await page.addScriptTag({content:code});await page.getByRole('heading',{name:'Open the shop for orders',exact:true}).waitFor();};
   const decision=(label:string)=>page.locator('form[aria-label="'+label+'"]').locator('..');
   const open=async(label:string)=>{const area=decision(label);await area.locator('summary').first().click();return area;};
   const checkStorage=async()=>{const stored=await page.evaluate(()=>({session:Object.entries(sessionStorage),local:Object.entries(localStorage)}));assert.deepEqual(stored.local,[]);for(const[,value]of stored.session)assert.match(value,/^[0-9a-f-]{36}$/i);assert.doesNotMatch(JSON.stringify(stored),/123456789|TEST-MANAGED|fictional-issued-clearance|FICTIONAL-BROWSER-CLEARANCE|FIC-BROWSER-LIVE|FICTIONAL EXTERNAL LEGAL ACCOUNTING CLEARANCE/);return stored;};
   const companyLayout=async(step:string)=>{
    for(const width of [390,820,1440]){
     await page.setViewportSize({width,height:890});
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,step+' at '+width);
     if(process.env.HB_COMPANY_SCREENSHOTS){
      // Finish any in-progress jump to the review before capturing the full page.
      await page.evaluate(async()=>{
       window.scrollTo({top:0,behavior:'instant'});
       await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
      });
      await page.screenshot({path:join(process.env.HB_COMPANY_SCREENSHOTS,`company-${onFile?'on-file-':''}${step}-${width}.png`),fullPage:true});
     }
    }
   };
   const recoverCompanyDecision=async(action:string)=>{
    await page.getByText('Fictional lost '+action+' acknowledgement',{exact:true}).waitFor();
    assert.equal((await checkStorage()).session.length,1);
    await mount(true);
    await page.locator('#maker-company-review').getByRole('button',{name:'Check saved outcome',exact:true}).click();
    await page.getByText('The original action was recorded. Current case facts have been refreshed.',{exact:true}).waitFor();
    assert.equal((await checkStorage()).session.length,0);
    assert.equal(postedActions.filter(item=>item===action).length,1);
   };
   await mount();assert.equal(await page.title(),'Fictional managed live activation');assert.equal(page.url(),origin+'/admin/sellers/'+f.sellerId);
   await page.locator('dd').getByText(company?'12%':'13.75%',{exact:true}).waitFor();
   globalThis.managedLiveBrowserActor=f.ownerId;assert.equal((await api.GET(new Request(origin+endpoint+'/live'),params)).status,403);globalThis.managedLiveBrowserActor='reviewer';
   if(company){
    await page.setViewportSize({width:390,height:844});
    await page.getByRole('link',{name:'Set up company approval'}).click();
    assert.equal(new URL(page.url()).hash,'#maker-company-review');
    await page.locator('#maker-company-review').getByText('88%',{exact:true}).waitFor();
    assert.equal(await page.getByRole('button',{name:'Go to the final step'}).count(),0);
    const panel=page.locator('#maker-company-review');
    const upload=panel.getByRole('radio',{name:'Use an uploaded copy'});
    const withoutUpload=panel.getByRole('radio',{name:'Confirm without uploading'});
    assert.equal(await upload.isChecked(),false);
    assert.equal(await withoutUpload.isChecked(),false);
    if(onFile){
     await companyLayout('choice');
     await page.setViewportSize({width:390,height:844});
     await withoutUpload.check();
     const confirm=panel.locator('input[name=originalOnFileConfirmed]');
     await confirm.check();
     await upload.check();
     assert.equal(await panel.locator('input[type=file]').isVisible(),true);
     await withoutUpload.check();
     assert.equal(await confirm.isChecked(),false);
     assert.equal(await panel.locator('input[type=file]').isVisible(),false);
    }else await upload.check();
   }else if(local){
    await page.getByText('Test invoice numbers are automatic',{exact:true}).waitFor();
    assert.equal(await page.getByLabel('Invoice prefix').count(),0);
    assert.equal(await page.getByText('Save invoice details').count(),0);
    assert.equal(await page.getByText('Enter approved invoice details').count(),0);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM managed_live_financial_scopes').get()?.n,0);
    for(const width of [390,1280]){
     await page.setViewportSize({width,height:890});
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
     if(process.env.HB_PRODUCT_SCREENSHOTS)await page.screenshot({path:process.env.HB_PRODUCT_SCREENSHOTS+'/local-series-'+width+'.png',fullPage:true});
    }
   }else{
   const financialLabel='Save invoice details';
   if(deferBank){
    const next=page.locator('li').filter({hasText:'Next step'});
    assert.equal(await next.getByRole('button',{name:'Enter approved invoice details'}).count(),1);
    assert.equal(await page.getByRole('button',{name:'Go to the final step'}).count(),0);
    await next.getByRole('button',{name:'Enter approved invoice details'}).click();
    assert.equal(await decision(financialLabel).locator('summary').evaluate((el:Element)=>el===document.activeElement),true);
   }
   const financial=deferBank?decision(financialLabel):await open(financialLabel);
   await page.setViewportSize({width:390,height:844});
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
   if(process.env.HB_PRODUCT_SCREENSHOTS)await page.screenshot({path:process.env.HB_PRODUCT_SCREENSHOTS+'/open-shop-'+(deferBank?'no-bank':'verified')+'.png',fullPage:true});
   await page.setViewportSize({width:1280,height:900});
   assert.equal(await financial.getByLabel('Invoice prefix',{exact:true}).inputValue(),'HB');await financial.getByLabel('Approved invoice series version',{exact:true}).fill('FICTIONAL-BROWSER-SERIES-1');assert.equal(await financial.getByLabel('Starting number',{exact:true}).inputValue(),'1');await financial.getByLabel('Document reference for the company and invoice numbers (at least 10 characters)',{exact:true}).fill('FICTIONAL-BROWSER-ISSUER-OPENING');await financial.getByLabel('Reason for this decision',{exact:true}).fill('Independently inspect this actual fictional external issuer and reconciled invoice opening sequence.');
   await financial.getByRole('button',{name:financialLabel,exact:true}).click();await page.getByText('Fictional lost financial_scope acknowledgement',{exact:true}).waitFor();assert.equal((await checkStorage()).session.length,1);
   await mount(true);const financialRecovery=await open(financialLabel);await financialRecovery.getByRole('button',{name:'Check saved outcome',exact:true}).click();await financialRecovery.getByText('The original action was recorded. Current case facts have been refreshed.',{exact:true}).waitFor();assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM managed_live_financial_scopes').get()!.n,1);assert.equal((await checkStorage()).session.length,0);
   }
   if(deferBank&&!company){
    await page.locator('li').filter({hasText:'Next step'}).getByRole('link',{name:'Upload clearance document'}).click();
    assert.equal(new URL(page.url()).hash,'#maker-clearance-evidence');
    assert.equal(await page.locator('#maker-clearance-evidence input[type=file]').count(),1);
   }
   if(!onFile){
    const file=f.externalFile();
    await page.getByLabel(company?'Company review (PDF, JPG or PNG)':'Private document (PDF, JPG or PNG)',{exact:true}).setInputFiles({name:file.name,mimeType:file.type,buffer:Buffer.from(await file.arrayBuffer())});
    await page.getByRole('button',{name:company?'Upload company review':'Upload private file',exact:true}).click();
    await page.getByText('Fictional lost private_upload acknowledgement',{exact:true}).waitFor();
    assert.equal((await checkStorage()).session.length,1);
    await mount(true);
    await page.getByRole('button',{name:'Check saved upload',exact:true}).click();
    await page.getByText('The original private file is retained and available for review.',{exact:true}).waitFor();
    assert.equal(f.objects.size,1);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM managed_clearance_evidence_files').get()!.n,1);
    assert.equal((await checkStorage()).session.length,0);
   }
   const nepalTime=(minutes:number)=>new Date(Date.now()+345*60000-minutes*60000).toISOString().slice(0,16);
   if(company){
    if(!onFile)await page.getByRole('button',{name:'Review company document'}).click();
    const approval=decision('Save company approval');
    if(!onFile)await approval.getByRole('radio').check();
    await approval.getByLabel('Who issued the review?').fill('Fictional independent adviser');
    await approval.getByLabel('Company review reference').fill('FICTIONAL-BROWSER-CLEARANCE');
    await approval.getByLabel('Review issued').fill(nepalTime(20));
    await approval.getByLabel('Valid from').fill(nepalTime(10));
    await approval.getByLabel('Valid until').fill(nepalTime(-1440));
    await approval.getByLabel('Which makers qualify?').fill('Fictional makers whose tax status and transfer at purchase have been checked.');
    await approval.getByLabel('Reason for this decision').fill('The sample review covers ownership, company invoices and the 12% and 88% shares.');
    assert.equal(await approval.locator('form').evaluate((form:HTMLFormElement)=>form.checkValidity()),false);
    for(const box of await approval.locator('input[type=checkbox]:not([name=originalOnFileConfirmed])').all())await box.check();
    if(onFile){
     const confirm=approval.locator('input[name=originalOnFileConfirmed]');
     assert.equal(await confirm.evaluate((box:HTMLInputElement)=>box.validity.valueMissing),true);
     await approval.getByRole('button',{name:'Save company approval'}).click();
     assert.equal(approvalInputs.length,0);
     await confirm.check();
    }
    assert.equal(await approval.locator('form').evaluate((form:HTMLFormElement)=>form.checkValidity()),true);
    await companyLayout('approval');
    if(onFile)await page.setViewportSize({width:390,height:844});
    await approval.getByRole('button',{name:'Save company approval'}).click();
    await recoverCompanyDecision('approve_company');
    assert.equal(approvalInputs.length,1);
    const [approved]=approvalInputs;
    assert.equal(approved.externalAuthenticityConfirmed,true);
    if(onFile){
     assert.equal(approved.originalOnFileConfirmed,true);
     assert.equal('evidenceId' in approved,false);
     assert.equal(f.objects.size,0);
     await page.locator('#maker-company-review').getByText(/Confirmed by Super Admin/).first().waitFor();
     assert.equal(await page.getByRole('link',{name:'Open company review'}).count(),0);
    }else{
     assert.match(String(approved.evidenceId),/^clearance-file-/);
     assert.equal('originalOnFileConfirmed' in approved,false);
     await page.getByRole('link',{name:'Open company review',exact:true}).waitFor();
    }
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM managed_live_clearances').get()?.n,0);
    assert.equal(await page.getByRole('button',{name:'Upload company review'}).count(),0);
    assert.equal(await page.getByRole('button',{name:'Go to the final step'}).count(),0);
    await page.getByRole('button',{name:'Check this shop',exact:true}).click();
    const apply=decision('Use company approval for this shop');
    await apply.getByLabel('Reason for this decision').fill('This fictional maker meets the tax, ownership, risk and payment terms in the sample review.');
    assert.equal(await apply.locator('form').evaluate((form:HTMLFormElement)=>form.checkValidity()),false);
    for(const box of await apply.getByRole('checkbox').all())await box.check();
    await companyLayout('maker');
    await page.setViewportSize({width:390,height:844});
    await apply.getByRole('button',{name:'Use company approval for this shop'}).click();
    await recoverCompanyDecision('apply_company');
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM managed_live_activation_decisions').get()?.n,0);
    await page.getByText('Checks passed. You can now turn on orders.',{exact:true}).waitFor();
   }else{
   const reviewLabel='Check business and tax documents';
   if(deferBank)await page.getByRole('button',{name:'Review uploaded clearance'}).click();
   const clearance=deferBank?decision(reviewLabel):await open(reviewLabel);
   await page.setViewportSize({width:390,height:844});
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
   await page.setViewportSize({width:1280,height:900});
   await clearance.getByRole('checkbox').first().check();await clearance.getByLabel('Who issued the document?',{exact:true}).fill('Fictional External Legal Accounting Authority');await clearance.getByLabel('Document reference number',{exact:true}).fill('FICTIONAL-BROWSER-CLEARANCE');
   await clearance.getByLabel('When was it issued?',{exact:true}).fill(nepalTime(20));await clearance.getByLabel('Effective from',{exact:true}).fill(nepalTime(10));
   for(const label of ['I independently checked the authenticity and scope of the external source.','The source explicitly assesses this supplier’s registration and tax position.','The source clears the actual company commercial invoice issuer and model shown here.',deferBank?'The source confirms this maker is entitled to the earnings. Bank details will be checked separately before payout.':'The source clears the verified payout legal identity shown here.'])await clearance.getByLabel(label,{exact:true}).check();
   await clearance.getByLabel('Reason for this decision',{exact:true}).fill('Independently assess the genuine fictional external supplier registration and tax clearance, actual issuer and verified payout legal identity.');await clearance.getByRole('button',{name:reviewLabel,exact:true}).click();await page.getByText('Checks passed. You can now turn on orders.',{exact:true}).waitFor();
   }
   assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM managed_live_clearances').get()!.n,1);
   if(local){
    await page.getByText('Automatic invoice numbering is on',{exact:true}).waitFor();
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM managed_live_financial_scopes').get()?.n,1);
    assert.equal(f.sqlite.prepare('SELECT next_number n FROM managed_live_invoice_series').get()?.n,1);
   }
   const activationLabel='Turn on orders';
   await page.getByRole('button',{name:'Go to the final step'}).click();
   const activation=decision(activationLabel);
   assert.equal(await activation.locator('summary').evaluate((el:Element)=>el===document.activeElement),true);
   await activation.getByLabel('Reason for this decision',{exact:true}).fill('Enable only this current genuinely cleared and explicitly accepted fictional live commercial scope.');await activation.getByRole('button',{name:activationLabel,exact:true}).click();await page.getByText('Fictional lost activate acknowledgement',{exact:true}).waitFor();assert.equal((await checkStorage()).session.length,1);
   await mount(true);await page.getByText('Orders are on for this shop.',{exact:true}).waitFor();const activationRecovery=await open(activationLabel);await activationRecovery.getByRole('button',{name:'Check saved outcome',exact:true}).click();await activationRecovery.getByText('The original action was recorded. Current case facts have been refreshed.',{exact:true}).waitFor();assert.equal((await checkStorage()).session.length,0);
   assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM managed_live_activation_decisions').get()!.n,1);
   const retained=company&&!onFile?2:1;
   assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM managed_clearance_evidence_files').get()!.n,retained);
   assert.equal(f.objects.size,retained);
   assert.equal(postedActions.filter(a=>a==='activate').length,1);
   assert.equal(postedActions.filter(a=>a==='financial_scope').length,local||company?0:1);
   assert.equal(postedActions.filter(a=>a==='review_clearance').length,company?0:1);
   assert.equal(postedActions.filter(a=>a==='private_upload').length,onFile?0:2);
   if(deferBank) {
    await page.getByText('Maker who earns from orders',{exact:true}).waitFor();
    assert.equal(f.sqlite.prepare('SELECT payout_beneficiary_reference AS bank FROM seller_participation_profiles WHERE seller_id=?').get(f.sellerId)!.bank,null);
   }
   const artifactDirectory=await mkdtemp(join(tmpdir(),'hb-activation-'));const screenshot=join(artifactDirectory,'managed-live-activation-enabled.png');await page.screenshot({path:screenshot,fullPage:true});console.log('T28 activation screenshot: '+screenshot);
   if(company){
    await mount(true);await page.getByText('Orders are on for this shop.',{exact:true}).waitFor();
    await companyLayout('enabled');
    if(onFile){
     await page.getByText('Business clearance history',{exact:true}).click();
     const link=page.getByRole('link',{name:'Open Super Admin confirmation'});
     const href=await link.getAttribute('href');
     assert.ok(href);
     const url=new URL(href,origin);
     assert.equal(url.pathname,endpoint+'/live-evidence');
     assert.match(url.searchParams.get('file')??'',/^company-confirmation-/);
     const record=await files.GET(new Request(url),params);
     assert.equal(record.status,200);
     assert.match(record.headers.get('cache-control')??'',/no-store/);
     assert.equal(record.headers.get('content-type'),'application/pdf');
     await companyLayout('history');
    }
    const withdraw=await open('Withdraw company approval');
    await withdraw.getByText('Linked shops · 1',{exact:true}).waitFor();
    await withdraw.getByLabel('Reason for this decision').fill('Withdraw the fictional review and preserve the shop history.');
    assert.equal(await withdraw.locator('form').evaluate((form:HTMLFormElement)=>form.checkValidity()),false);
    await withdraw.getByRole('checkbox').check();
    await withdraw.getByRole('button',{name:'Withdraw company approval'}).click();
    await recoverCompanyDecision('revoke_company');
    await page.getByText('Orders are off. Finish these steps first.',{exact:true}).waitFor();
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM managed_live_clearances WHERE state='revoked'").get()?.n,1);
    assert.equal(f.sqlite.prepare('SELECT next_number n FROM managed_live_invoice_series').get()?.n,1);
   }
   assert.ok(consoleErrors.every(message=>message.includes('503')),JSON.stringify(consoleErrors));assert.deepEqual(runtimeErrors,[]);assert.equal(responses.some(r=>r.status>=500),false);assert.equal(await page.getByText(/Application error|Unhandled Runtime Error|Internal Server Error/).count(),0);
  }finally{await browser.close();}
 }finally{f.dispose();}
});
