import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
import {stubFixtureLink} from './helpers/browser-fixture-link';
import type {Page,Route} from 'playwright-core';
import {claimReceiptPdf} from './helpers/payment-claim-receipt';

const bankReference='PRIVATE-BANK-REFERENCE';
const receiptId='payment-file-fixture';
const resumeReceipt=(page:Page)=>page.getByRole('button',{name:'Resume receipt upload',exact:true});
const submitName=(mode:string)=>mode==='claim'?'Send payment details':'Check readiness and release';

async function fillReportFields(page:Page,name:string,bytes:Uint8Array) {
 await page.getByLabel('Amount paid (NPR)',{exact:true}).fill('100');
 await page.getByLabel('Date paid',{exact:true}).fill('2026-10-31');
 await page.getByLabel('Bank reference number',{exact:true}).fill(bankReference);
 await page.getByLabel('Add receipt',{exact:true}).setInputFiles({name,mimeType:'application/pdf',buffer:Buffer.from(bytes)});
}

async function fillClaim(page:Page) {
 const name='PRIVATE-ORIGINAL-RECEIPT.pdf',bytes=await claimReceiptPdf();
 const requests:string[]=[];
 let requestId:string|null=null;
 // The receipt has its own opaque attempt. Only the following claim is interrupted.
 await page.route('**/api/account/payments/order-a/files*',async route=>{
  const request=route.request();
  requests.push(request.method());
  const result={id:receiptId,name};
  if(request.method()==='POST'){
   const body=new Uint8Array(request.postDataBuffer()!).buffer;
   const form=await new Request(request.url(),{method:'POST',headers:request.headers(),body}).formData();
   const file=form.get('file'),id=form.get('requestId');
   assert.ok(file instanceof File);
   assert.equal(file.name,name);
   assert.deepEqual(new Uint8Array(await file.arrayBuffer()),bytes);
   assert.ok(typeof id==='string'&&id);
   requestId=id;
   return route.fulfill({json:result});
  }
  assert.ok(requestId);
  assert.equal(new URL(request.url()).searchParams.get('attempt'),requestId);
  const reference={version:1,actorId:'actor-a',sourceId:'order-a',action:'upload',requestId};
  return route.fulfill({json:{outcome:{reference,result,recordedAt:10000}}});
 });
 await fillReportFields(page,name,bytes);
 return ()=>{
  assert.deepEqual(requests,['POST','GET'],'Retry and reload must not create a second receipt');
 };
}

function checkClaim(wire:string) {
 const {input}=JSON.parse(wire);
 assert.equal(input.bankReference,bankReference);
 assert.deepEqual(input.evidenceIds,[receiptId]);
}

void test('claim and release keep private bytes in RAM, exact uncertain retries and GET-only reload recovery',async t=>{
 const bundle=await build({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
 import React from 'react';import{createRoot}from'react-dom/client';import{ManualPaymentClaim}from'./components/commerce/manual-payment-claim';import{PaidOrderRelease}from'./components/admin/paid-order-release';
 const payment={orderId:'order-a',orderNumber:'ORDER-A',state:new URLSearchParams(location.search).get('state')??'awaiting_payment',receivedPaisa:0,duePaisa:10000,remainingPaisa:10000,issuedAt:Date.now(),now:Date.now(),deadlineAt:Date.now()+3600000,cutoffAt:Date.now()+3600000,claim:null,instruction:{amountPaisa:10000,reference:'ORDER-A',account:{holder:'Fictional company',bank:'Fictional bank',branch:'Test',accountNumber:'TEST-ACCOUNT'}}};
 createRoot(document.getElementById('root')).render(location.hash==='#claim'?<ManualPaymentClaim actorId="actor-a" payment={payment}/>:<PaidOrderRelease actorId="actor-a" review={{orderId:'order-a',orderNumber:'ORDER-A',revision:1,paid:true,closed:false,released:false,holds:[]}}/>);`},bundle:true,write:false,platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'framework',setup(builder){stubFixtureLink(builder);builder.onResolve({filter:/^next\/navigation$/},()=>({path:'router',namespace:'fixture'}));builder.onLoad({filter:/.*/,namespace:'fixture'},()=>({loader:'js',contents:'export const useRouter=()=>({refresh(){}})'}));}}]});
 const {chromium}=await import(process.env.PLAYWRIGHT_MODULE??'playwright'),browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe'});
 try{for(const mode of ['claim','release'])await t.test(mode+' private recovery',async()=>{
  const context=await browser.newContext(),page=await context.newPage();page.setDefaultTimeout(5000);const wires:string[]=[];let getCount=0;let responseMode:'unknown'|'conflict'|'saved'|'denied'|'missing'='unknown';
  try{await page.route('**/*',async(route:Route)=>{const req=route.request(),url=new URL(req.url());if(url.pathname==='/editor')return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});if(req.method()==='POST'){wires.push(req.postData()!);return route.fulfill({status:responseMode==='conflict'?409:503,contentType:'application/json',body:JSON.stringify({error:responseMode==='conflict'?'Later current conflict':'Original outcome unknown',notApplied:responseMode==='conflict',reference:{version:1,actorId:'actor-a',sourceId:'order-a',action:mode,requestId:JSON.parse(req.postData()!).requestId}})});}getCount++;if(responseMode==='denied')return route.fulfill({status:403,contentType:'text/html',body:'Denied'});if(responseMode==='missing')return route.fulfill({status:404,contentType:'application/json',body:'{"error":"Original receipt is temporarily unavailable"}'});const reference={version:1,actorId:'actor-a',sourceId:'order-a',action:mode,requestId:url.searchParams.get('attempt')};return route.fulfill({contentType:'application/json',body:JSON.stringify({outcome:responseMode==='saved'?{reference,result:mode==='claim'?{id:'original-claim',revision:0}:{orderId:'order-a'},recordedAt:10000}:null})});});
   await page.goto('https://claim-release.test/editor#'+mode);await page.addScriptTag({content:bundle.outputFiles[0].text});await page.locator('textarea').fill('PRIVATE-ORIGINAL-NOTE');
   const checkUpload=mode==='claim'?await fillClaim(page):null;
   assert.doesNotMatch(await page.evaluate(()=>JSON.stringify([Object.keys(sessionStorage).map(key=>[key,sessionStorage.getItem(key)]),Object.keys(localStorage).map(key=>[key,localStorage.getItem(key)])])),/PRIVATE-ORIGINAL|PRIVATE-BANK/,'Private draft fields must never enter browser persistence');
   await page.getByRole('button',{name:submitName(mode),exact:true}).click();await page.getByText('Original outcome unknown',{exact:true}).waitFor();assert.doesNotMatch(await page.evaluate(()=>JSON.stringify([Object.keys(sessionStorage).map(key=>[key,sessionStorage.getItem(key)]),Object.keys(localStorage).map(key=>[key,localStorage.getItem(key)])])),/PRIVATE-ORIGINAL|PRIVATE-BANK/);
   if(mode==='claim')checkClaim(wires[0]);
   responseMode='conflict';await page.getByRole('button',{name:mode==='claim'?'Retry the same report':'Retry the same release',exact:true}).click();await page.getByText('Later current conflict',{exact:true}).waitFor();assert.equal(wires[0],wires[1],'Unknown retry must retain exact original bytes');assert.equal(await page.locator('textarea').isDisabled(),true,'Later conflict cannot clear an earlier unknown');
   responseMode='denied';await page.getByRole('button',{name:mode==='claim'?'Check if we got your report':'Check original release outcome',exact:true}).click();await page.getByText(/Current payment access changed/).waitFor();assert.equal(await page.locator('textarea').count(),0,'HTML denial must immediately hide retained private fields');assert.equal(await page.getByText('TEST-ACCOUNT',{exact:true}).count(),0);responseMode='conflict';await page.getByRole('button',{name:mode==='claim'?'Check if we got your report':'Check original release outcome',exact:true}).click();await page.getByText(mode==='claim'?/We couldn’t confirm your report/:/original outcome remains unconfirmed/i).waitFor();assert.equal(await page.locator('textarea').count(),1,'A fresh authorized native lookup restores the same actor view without retiring its unknown attempt');assert.equal(await page.locator('textarea').isDisabled(),true);
   await page.reload();await page.addScriptTag({content:bundle.outputFiles[0].text});if(mode==='claim')assert.equal(await page.getByRole('button',{name:'Check if we got your receipt',exact:true}).count(),0,'Claim pointer must not become an invented upload attempt');await page.getByRole('button',{name:mode==='claim'?'Check if we got your report':'Check original release outcome',exact:true}).click();await page.getByText(mode==='claim'?/We couldn’t confirm your report/:/original outcome remains unconfirmed/i).waitFor();assert.equal(wires.length,2,'Reload must never reconstruct or replay a private command');assert.equal(await page.getByRole('button',{name:mode==='claim'?'Retry the same report':'Retry the same release',exact:true}).count(),0);
   responseMode='missing';await page.getByRole('button',{name:mode==='claim'?'Check if we got your report':'Check original release outcome',exact:true}).click();await page.getByText('Original receipt is temporarily unavailable',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:mode==='claim'?'Check if we got your report':'Check original release outcome',exact:true}).count(),1);assert.equal(wires.length,2);
   responseMode='saved';await page.getByRole('button',{name:mode==='claim'?'Check if we got your report':'Check original release outcome',exact:true}).click();await page.getByText(mode==='claim'?'We found your report. Check its status above.':'Original release recorded. Review the refreshed saved state before another action.',{exact:true}).waitFor();assert.equal(wires.length,2);assert.ok(getCount>=2);
   checkUpload?.();
  }finally{await context.close();}

 });
 for(const mode of ['claim','release'])await t.test(mode+' first attested refusal allows correction without erasing an earlier unknown',async()=>{
  const context=await browser.newContext(),page=await context.newPage();page.setDefaultTimeout(5000);let posts=0;
  try{await page.route('**/*',async(route:Route)=>{const req=route.request();if(new URL(req.url()).pathname==='/editor')return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});assert.equal(req.method(),'POST');posts++;if(mode==='claim')checkClaim(req.postData()!);const command=JSON.parse(req.postData()!) as {requestId:string};return route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({error:'First attempt rejected before write',notApplied:true,reference:{version:1,actorId:'actor-a',sourceId:'order-a',action:mode,requestId:command.requestId}})});});
   await page.goto('https://claim-release.test/editor#'+mode);await page.addScriptTag({content:bundle.outputFiles[0].text});await page.locator('textarea').fill('Fictional first attempt');
   const checkUpload=mode==='claim'?await fillClaim(page):null;
   await page.getByRole('button',{name:submitName(mode),exact:true}).click();await page.getByText('First attempt rejected before write',{exact:true}).waitFor();assert.equal(await page.locator('textarea').isDisabled(),false);assert.equal(await page.locator('textarea').inputValue(),'Fictional first attempt');assert.equal(posts,1);checkUpload?.();assert.equal(await page.getByRole('button',{name:mode==='claim'?'Check if we got your report':'Check original release outcome',exact:true}).count(),0);
  }finally{await context.close();}
 });
 for(const choice of ['Use only this receipt','Leave it out'])await t.test('lost upload reload resumes only the original receipt on request, then '+choice,async()=>{
  const context=await browser.newContext(),page:Page=await context.newPage();
  page.setDefaultTimeout(5000);
  const origin='https://claim-release.test',uploadKey='hastabazaar:payment-claim:actor-a:order-a:upload';
  const bytes=await claimReceiptPdf('PRIVATE-ORIGINAL-BYTES'),name='PRIVATE-ORIGINAL-RECEIPT.pdf';
  const requests:string[]=[];
  let requestId='',resumed=false;
  let finish!:()=>void;
  const delayed=new Promise<void>(resolve=>{finish=resolve;});
  try{
   await page.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    assert.equal(url.origin,origin);
    if(url.pathname==='/editor')return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});
    if(url.pathname!=='/api/account/payments/order-a/files'){
     requests.push(req.method()+' '+url.pathname);
     return route.abort();
    }
    requests.push(req.method());
    assert.equal(req.headers()['x-hastabazaar-actor'],'actor-a');
    const result={id:receiptId,name};
    if(req.method()==='POST'){
     const body=new Uint8Array(req.postDataBuffer()!).buffer;
     const form=await new Request(req.url(),{method:'POST',headers:req.headers(),body}).formData();
     if(!requestId){
      const id=form.get('requestId'),file=form.get('file');
      assert.ok(typeof id==='string'&&id);
      assert.ok(file instanceof File);
      assert.deepEqual(new Uint8Array(await file.arrayBuffer()),bytes);
      requestId=id;
      await delayed;
      return route.abort('failed');
     }
     assert.deepEqual([...form],[['requestId',requestId]],'Resume sends the original reference alone');
     resumed=true;
     return route.fulfill({json:result});
    }
    assert.equal(req.method(),'GET');
    assert.equal(url.searchParams.get('attempt'),requestId);
    const reference={version:1,actorId:'actor-a',sourceId:'order-a',action:'upload',requestId};
    return route.fulfill({json:{outcome:resumed?{reference,result,recordedAt:10000}:null}});
   });
   await page.goto(origin+'/editor#claim');
   await page.addScriptTag({content:bundle.outputFiles[0].text});
   await fillReportFields(page,name,bytes);
   await page.locator('textarea').fill('PRIVATE-ORIGINAL-NOTE');
   await page.getByRole('button',{name:'Send payment details',exact:true}).click();
   await page.getByRole('button',{name:'Sending…',exact:true}).waitFor();
   assert.equal(await page.getByText(/Still stuck|couldn’t confirm the upload/).count(),0);
   finish();
   await page.getByRole('button',{name:'Retry the same upload',exact:true}).waitFor();
   assert.equal(await resumeReceipt(page).count(),0);
   assert.deepEqual(await page.evaluate(()=>Object.keys(sessionStorage)),[uploadKey]);
   assert.deepEqual(await page.evaluate(key=>JSON.parse(sessionStorage.getItem(key)!),uploadKey),
    {version:1,actorId:'actor-a',sourceId:'order-a',action:'upload',requestId});
   assert.equal(await page.evaluate(()=>localStorage.length),0);
   await page.reload();
   await page.addScriptTag({content:bundle.outputFiles[0].text});
   const check=page.getByRole('button',{name:'Check if we got your receipt',exact:true});
   await check.waitFor();
   assert.deepEqual(requests,['POST']);
   assert.equal(await resumeReceipt(page).count(),0);
   assert.equal(await page.locator('textarea').inputValue(),'');
   assert.equal(await page.getByLabel('Bank reference number',{exact:true}).inputValue(),'');
   assert.equal(await page.getByText(name,{exact:true}).count(),0);
   await check.click();
   await resumeReceipt(page).waitFor();
   assert.deepEqual(requests,['POST','GET'],'The missing outcome must not automatically resume or submit anything');
   await resumeReceipt(page).click();
   await page.getByRole('button',{name:'Use only this receipt',exact:true}).waitFor();
   await page.getByRole('button',{name:'Leave it out',exact:true}).waitFor();
   assert.equal(await resumeReceipt(page).count(),0);
   assert.equal(await page.evaluate(key=>sessionStorage.getItem(key),uploadKey),null);
   assert.equal(await page.getByRole('link',{name,exact:true}).getAttribute('href'),'/api/account/payment-files/'+receiptId);
   await page.getByRole('button',{name:choice,exact:true}).click();
   await page.getByRole('button',{name:'Send payment details',exact:true}).waitFor();
   assert.equal(await page.getByRole('link',{name,exact:true}).count(),choice==='Use only this receipt'?1:0);
   assert.deepEqual(requests,['POST','GET','POST','GET'],'Choosing a recovered receipt must not submit a claim');
  }finally{await context.close();}
 });
 await t.test('legacy private claim and receipt entries are sanitized without replaying or adopting their private values',async()=>{
  const context=await browser.newContext(),page=await context.newPage();page.setDefaultTimeout(5000);let posts=0,gets=0;
  try{await page.route('**/*',async(route:Route)=>{if(new URL(route.request().url()).pathname==='/editor')return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});if(route.request().method()==='POST')posts++;else gets++;return route.fulfill({contentType:'application/json',body:'{"outcome":null}'});});await page.goto('https://claim-release.test/editor#claim');await page.evaluate(()=>sessionStorage.setItem('hastabazaar:payment-claim:actor-a:order-a',JSON.stringify({amount:'100',date:'2026-10-31',note:'PRIVATE-LEGACY-NOTE',reference:'PRIVATE-LEGACY-BANK',files:[],pending:null,upload:{requestId:'original-upload-nonce',name:'PRIVATE-LEGACY-FILENAME.pdf'}})));await page.addScriptTag({content:bundle.outputFiles[0].text});await page.getByRole('button',{name:'Check if we got your receipt',exact:true}).waitFor();assert.equal(await page.locator('textarea').inputValue(),'');assert.equal(await page.getByLabel('Bank reference number',{exact:true}).inputValue(),'');
   assert.equal(await page.getByLabel('Add receipt',{exact:true}).isDisabled(),true,'Check the earlier receipt before sending another file');
   assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(Object.keys(sessionStorage).map(key=>[key,sessionStorage.getItem(key)]))),/PRIVATE-LEGACY/);await page.getByRole('button',{name:'Check if we got your receipt',exact:true}).click();await page.getByText(/We couldn’t confirm the upload/).waitFor();assert.equal(posts,0);assert.equal(gets,1);assert.match(await page.evaluate(()=>sessionStorage.getItem('hastabazaar:payment-claim:actor-a:order-a:upload')??''),/original-upload-nonce/);
   assert.equal(await resumeReceipt(page).count(),0,'Legacy upload references cannot authorize a resume');
  }finally{await context.close();}
 });
 for(const state of ['paid','paid_pending_release','reconciliation_required'])await t.test('unknown receipt upload stays recoverable while '+state,async()=>{
  const context=await browser.newContext(),page=await context.newPage();page.setDefaultTimeout(3000);let posts=0,gets=0;
  try{await page.route('**/*',async(route:Route)=>{if(new URL(route.request().url()).pathname==='/editor')return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});if(route.request().method()==='POST')posts++;else gets++;return route.fulfill({contentType:'application/json',body:'{"outcome":null}'});});await page.goto('https://claim-release.test/editor?state='+state+'#claim');await page.evaluate(()=>sessionStorage.setItem('hastabazaar:payment-claim:actor-a:order-a:upload',JSON.stringify({version:1,actorId:'actor-a',sourceId:'order-a',action:'upload',requestId:'original-unknown-upload'})));await page.addScriptTag({content:bundle.outputFiles[0].text});
   await page.getByRole('button',{name:'Check if we got your receipt',exact:true}).click();await page.getByText(/We couldn’t confirm the upload/).waitFor();assert.equal(posts,0);assert.equal(gets,1);assert.equal(await page.locator('input[type=file]').count(),0);assert.match(await page.evaluate(()=>sessionStorage.getItem('hastabazaar:payment-claim:actor-a:order-a:upload')??''),/original-unknown-upload/);
   assert.equal(await resumeReceipt(page).count(),0,'A locked payment cannot resume a receipt upload');
  }finally{await context.close();}
 });
 }finally{await browser.close();}
});


