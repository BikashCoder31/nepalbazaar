import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
import {build} from 'esbuild';
import {PNG} from 'pngjs';
import {claimReceiptPdf, paymentReceiptBucket} from './helpers/payment-claim-receipt';
import {manualOrderFixture} from './helpers/manual-payment-fixture';
import {getCustomerManualPayment} from '../lib/payments/manual-receipts';
import {getManualPaymentWorkspace} from '../lib/payments/manual-payment-workspace';
declare global{var paymentBrowserDb:D1Database;var paymentBrowserMedia:R2Bucket;var paymentBrowserActor:string;}
registerHooks({resolve(specifier,context,next){
 if(specifier==='next/navigation')return{url:'data:text/javascript,export function redirect(url){throw Error(url)}',shortCircuit:true};
 if(specifier==='@/app/auth')return{url:'data:text/javascript,export async function getAuthenticatedUser(){const id=globalThis.paymentBrowserActor;return{userId:id,email:id+"@local.hastabazaar.test",fullName:"Fictional payment actor",mailboxVerified:true}};export const requireAuthenticatedUser=getAuthenticatedUser;',shortCircuit:true};
 if(specifier==='cloudflare:workers')return{url:'data:text/javascript,export const env={get DB(){return globalThis.paymentBrowserDb},get MEDIA(){return globalThis.paymentBrowserMedia},HASTABAZAAR_RUNTIME_ENV:"test",APP_ORIGIN:"https://payment-browser.test",HASTABAZAAR_RELEASE_ID:"fictional-payment"}',shortCircuit:true};
 return next(specifier,context);
}});
const origin='https://payment-browser.test';
async function bundle(contents:string){return (await build({stdin:{sourcefile:'payment-browser.tsx',resolveDir:process.cwd(),loader:'tsx',contents},bundle:true,write:false,platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'fixture-next',setup(builder){builder.onResolve({filter:/^next\/(navigation|link)$/},args=>({path:args.path,namespace:'fixture'}));builder.onLoad({filter:/.*/,namespace:'fixture'},args=>({contents:args.path==='next/link'?`import React from'react';export default function Link(props){return React.createElement('a',props)}`:`export function usePathname(){return location.pathname}export function useSearchParams(){return new URLSearchParams(location.search)}export function useRouter(){return{replace(url){history.replaceState(null,'',url)},refresh(){window.dispatchEvent(new Event('fixture-refresh'))}}}`,loader:'js',resolveDir:process.cwd()}));}}]})).outputFiles[0].text;}
void test('payable customer instructions display and download both company QR posters with live payment copy', async () => {
  const now = Date.now();
  const deadlineAt = now + 3_600_000;
  const orderId = 'qa-qr-order';
  const payment = {
    orderId, orderNumber: 'QA-QR-ORDER', state:'awaiting_payment', claim:null,
    now, issuedAt:now, deadlineAt, cutoffAt:deadlineAt, remainingPaisa:12_500, duePaisa:12_500, receivedPaisa:0,
    instruction:{
      requiresAccountReview:false, amountPaisa:12_500, reference:'QA-QR-ORDER',
      account:{holder:'Fictional Bank Fixture', bank:'Fictional Bank', branch:'QA', accountNumber:'1234567890'},
    },
  };
  const poster = Buffer.from(PNG.sync.write(new PNG({width:8,height:11})));
  const src = 'data:image/png;base64,' + poster.toString('base64');
  const transferQrs = ['Fonepay', 'Nabil NEPALPAY'].map(name => ({name, src, width:8, height:11}));
  const code = await bundle(`import React from 'react';import {createRoot} from 'react-dom/client';
    import {ManualPaymentClaim} from './components/commerce/manual-payment-claim';
    const payment = ${JSON.stringify(payment)};
    createRoot(document.getElementById('root')!).render(<ManualPaymentClaim payment={payment} actorId="customer"
      transferQrs={${JSON.stringify(transferQrs)}}/>);`);
  const {chromium} = await import(process.env.PLAYWRIGHT_MODULE??'playwright');
  const browser = await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  try {
    const page = await browser.newPage({ viewport: { width:390, height:844 } }) as import('playwright-core').Page;
    await page.route(origin + '/**', route => route.fulfill({contentType:'text/html',body:'<div id="root"></div>'}));
    await page.goto(origin + '/account/payments/' + orderId);
    await page.addScriptTag({content:code});
    const notice = page.getByText('Pay and report your transfer within 1 hour.', { exact: true });
    await notice.waitFor({ timeout: 7000 });
    await page.getByText('Pay and report within 1 hour', {exact:true}).waitFor({timeout:7000});
    assert.equal((await notice.locator('..').innerText()).replace(/\s+/g, ' ').trim(),
      "Pay and report your transfer within 1 hour. We check every bank transfer by hand. After you report it, confirmation can take a few hours. Payments reported late in the evening are confirmed the next morning. Your order stays open while we check, so you don't need to pay again. We'll update this order and email you once it's confirmed.");
    const sidePanel = page.getByRole('complementary', {name:'Order and bank transfer help'});
    assert.ok((await sidePanel.innerText()).includes('Pay and report your transfer by the deadline shown above. If you report it on time, your order stays open while we check it by hand. Confirmation can take a few hours. If the deadline passes without a report, your order is cancelled. If you already paid, contact support before paying again.'));
    const pageText = await page.locator('body').innerText();
    assert.doesNotMatch(pageText, /\bstaging\b|\bQA\s+order\b/i);
    assert.match(pageText, /Scan either QR code with your banking app\. Check the merchant name shows Hasta Bazaar Private Limited before you pay\./);
    assert.doesNotMatch(pageText, /before your payment is verified|(?:verified|confirmed) (?:within|by|before) (?:1 hour|one hour|the (?:cutoff|deadline))/i);
    for (const {name} of transferQrs) {
      const poster = page.getByRole('img', {name: name + ' QR code for Hastabazaar'});
      await poster.waitFor({timeout:7000});
      assert.equal(await poster.evaluate(async image => {
        const posterImage = image as HTMLImageElement;
        await posterImage.decode();
        return posterImage.naturalWidth;
      }), 8);
      assert.equal(await page.getByRole('link', {name: 'Save ' + name + ' QR'}).getAttribute('download'), name + ' QR.png');
    }
  } finally {
    await browser.close();
  }
});
void test('reloading a pending bank transfer preserves its saved deadline and remaining time', async () => {
  const fixture = await manualOrderFixture();
  try {
    let databaseTime = fixture.now + 3 * 60_000 + 10_000;
    fixture.sqlite.function('strftime', {varargs:true}, format => format === '%s'
      ? String(Math.floor(databaseTime / 1000))
      : (databaseTime % 60_000 / 1000).toFixed(3).padStart(6,'0'));
    const code = await bundle(`import React from 'react';import {createRoot} from 'react-dom/client';
      import {ManualPaymentClaim} from './components/commerce/manual-payment-claim';
      const payment = JSON.parse(document.getElementById('payment-data').textContent);
      createRoot(document.getElementById('root')).render(
        <ManualPaymentClaim payment={payment} actorId="customer" />
      );`);
    const {chromium} = await import(process.env.PLAYWRIGHT_MODULE??'playwright');
    const browser = await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe'});
    try {
      const page = await browser.newPage() as import('playwright-core').Page;
      const path = origin + '/account/payments/' + fixture.orderId;
      await page.route(path, async route => {
        const current = await getCustomerManualPayment(fixture.db,'customer',fixture.orderId);
        const paymentJson = JSON.stringify(current).replaceAll('<','\\u003c');
        return route.fulfill({contentType:'text/html',headers:{'Cache-Control':'private, no-store'},
          body:'<script id="payment-data" type="application/json">'+paymentJson+'</script><div id="root"></div>'});
      });
      const timer = page.getByRole('timer',{name:'Time left to pay and report'});
      const deadlineAt = new Date(fixture.now + 3_600_000).toISOString();
      await page.goto(path);
      await page.addScriptTag({content:code});
      await timer.getByText('56',{exact:true}).waitFor({timeout:7000});
      assert.equal(await page.locator('time').getAttribute('datetime'),deadlineAt);

      databaseTime = fixture.now + 23 * 60_000 + 20_000;
      await page.reload();
      await page.addScriptTag({content:code});
      await timer.getByText('36',{exact:true}).waitFor({timeout:7000});
      assert.equal(await page.locator('time').getAttribute('datetime'),deadlineAt);
      assert.equal(fixture.sqlite.prepare('SELECT payment_status FROM orders WHERE id=?').get(fixture.orderId)!.payment_status,'unpaid');

      databaseTime = fixture.now + 3_600_000;
      await page.reload();
      await page.addScriptTag({content:code});
      await page.getByRole('heading',{name:'This order is cancelled'}).waitFor({timeout:7000});
      assert.equal(await timer.count(),0);
    } finally { await browser.close(); }
  } finally { fixture.dispose(); }
});

void test('customer browser keeps the same receipt and bank reference after lost acknowledgement; one eligible Finance admin verifies and allocates real credit',async()=>{
 const f=await manualOrderFixture();try{
  const media=paymentReceiptBucket();
  globalThis.paymentBrowserMedia=media.bucket;
  const files=await import('../app/api/account/payments/[orderId]/files/route');
  globalThis.paymentBrowserDb=f.db;globalThis.paymentBrowserActor='customer';f.sqlite.prepare("UPDATE users SET auth_subject=id WHERE id IN('customer','reviewer')").run();const api=await import('../lib/payments/payment-http'),payment=await getCustomerManualPayment(f.db,'customer',f.orderId);
  const prelude=`import React,{useState,useEffect}from'react';import{createRoot}from'react-dom/client';`;
  assert.ok(payment);
  const paymentPath='/api/account/payments/'+f.orderId;
  const latePaymentPath=paymentPath+'?fixture=after-cutoff';
  const customerCode=await bundle(prelude+`import {ManualPaymentClaim} from './components/commerce/manual-payment-claim';
    function App() {
      const [payment,setPayment]=useState(${JSON.stringify(payment)});
      useEffect(()=>{
        const refresh=async(event?:Event)=>{
          const path=event instanceof CustomEvent && event.detail==='after-cutoff'
            ? ${JSON.stringify(latePaymentPath)} : ${JSON.stringify(paymentPath)};
          const response=await fetch(path);
          if(response.ok)setPayment(await response.json());
        };
        window.addEventListener('fixture-refresh',refresh);
        void refresh();
        return ()=>window.removeEventListener('fixture-refresh',refresh);
      },[]);
      return <ManualPaymentClaim payment={payment} actorId="customer"/>;
    }
    createRoot(document.getElementById('root')!).render(<App/>);`);
  const {chromium}=await import(process.env.PLAYWRIGHT_MODULE??'playwright');const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  try{const context=await browser.newContext(),claimBodies:string[]=[];let lost=true;
   await context.route('**/*',async(route:{request():{url():string;postData():string|null;postDataBuffer():Buffer|null;method():string;headers():Record<string,string>};fulfill(value:unknown):Promise<void>;abort():Promise<void>})=>{const incoming=route.request(),url=new URL(incoming.url());if(url.origin!==origin)return route.abort();if(url.pathname.startsWith('/account/')||url.pathname==='/admin/payments')return route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><body><div id="root"></div></body></html>'});const req=new Request(incoming.url(),incoming.method()==='POST'
      ?{method:'POST',headers:{...incoming.headers(),origin},body:new Uint8Array(incoming.postDataBuffer()!).buffer}
      :{headers:incoming.headers()});let result:Response;
    if(url.pathname.endsWith('/files'))result=await (incoming.method()==='POST'?files.POST:files.GET)(req,{params:Promise.resolve({orderId:f.orderId})});
    else if(url.pathname.endsWith('/claim')){if(incoming.method()==='POST')claimBodies.push(incoming.postData()!);result=await api.customerPaymentClaim(req,f.orderId);if(incoming.method()==='POST'&&lost&&result.ok){lost=false;return route.fulfill({status:503,contentType:'application/json',body:'{"error":"Fictional lost claim acknowledgement"}'});}}
    else if(url.pathname.startsWith('/api/account/payments/'))result=await api.customerPaymentRead(req,f.orderId);
    else if(url.pathname==='/api/admin/payments')result=incoming.method()==='GET'?await api.financePaymentsRead(req):await api.financePaymentCommand(req);
    else return route.abort();return route.fulfill({status:result.status,contentType:'application/json',body:await result.text()});
   });
   const page=await context.newPage();await page.goto(origin+'/account/payments/'+f.orderId);await page.addScriptTag({content:customerCode});page.setDefaultTimeout(7000);await page.getByRole('heading',{name:'1 · Transfer to Hastabazaar',exact:true}).waitFor();await page.getByRole('timer',{name:'Time left to pay and report'}).waitFor();assert.equal(await page.getByRole('button',{name:'Copy account number',exact:true}).count(),1);await page.getByLabel('Amount paid (NPR)',{exact:true}).fill(String(f.order.grandTotalPaisa/100));await page.getByLabel('Date paid',{exact:true}).fill(new Date(f.now).toISOString().slice(0,10));
   const send=page.getByRole('button',{name:'Send payment details',exact:true});
   await send.click();
   await page.getByText('Enter the reference number from your bank receipt.',{exact:true}).waitFor();
   await page.getByLabel('Bank reference number',{exact:true}).fill('PRIVATE-FICTIONAL-REFERENCE');
   await send.click();
   await page.getByText('Add your bank receipt or a screenshot of your payment.',{exact:true}).waitFor();
   const receipt={name:'fictional.pdf',mimeType:'application/pdf',buffer:Buffer.from(await claimReceiptPdf())};
   const add=page.getByLabel('Add receipt',{exact:true});
   await add.setInputFiles(receipt);
   await page.getByRole('button',{name:'Remove receipt',exact:true}).click();
   await send.click();
   assert.equal(claimBodies.length,0);
   assert.equal(media.objects.size,0);
   await add.setInputFiles(receipt);
   await send.click();
   await page.getByText('Fictional lost claim acknowledgement',{exact:true}).waitFor();await page.getByRole('button',{name:'Retry the same report',exact:true}).waitFor();assert.equal(await page.getByLabel('Amount paid (NPR)',{exact:true}).isDisabled(),true);await page.getByRole('button',{name:'Retry the same report',exact:true}).click();await page.getByRole('heading',{name:'Your payment report',exact:true}).waitFor();await page.getByText('Payment details sent. We’ll let you know when we’ve checked your payment.',{exact:true}).waitFor();assert.equal(claimBodies[0],claimBodies[1]);await page.getByLabel('Note (optional)',{exact:true}).fill('PRIVATE-FICTIONAL-CLARIFICATION');lost=true;
   await page.getByLabel('Change receipt',{exact:true}).setInputFiles({
    name:'corrected.pdf',mimeType:'application/pdf',buffer:Buffer.from(await claimReceiptPdf('Updated fixture')),
   });
   await page.getByRole('button',{name:'Send update',exact:true}).click();await page.getByText('Fictional lost claim acknowledgement',{exact:true}).waitFor();assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(Object.keys(sessionStorage).map(key=>[key,sessionStorage.getItem(key)]))),/PRIVATE-FICTIONAL/);await page.reload();await page.addScriptTag({content:customerCode});await page.getByRole('button',{name:'Check if we got your report',exact:true}).click();await page.getByText(/We found your report/).waitFor();assert.equal(claimBodies.length,3,'Reload recovers the actual second native claim through GET only');assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM manual_payment_claims').get()!.n,1);assert.equal(f.sqlite.prepare('SELECT payment_status FROM orders WHERE id=?').get(f.orderId)!.payment_status,'unpaid');
   const first=JSON.parse(claimBodies[0]).input,corrected=JSON.parse(claimBodies[2]).input;
   assert.equal(first.bankReference,'PRIVATE-FICTIONAL-REFERENCE');
   assert.equal(first.evidenceIds.length,1);
   assert.equal(corrected.evidenceIds.length,1);
   assert.notDeepEqual(corrected.evidenceIds,first.evidenceIds);
   assert.equal(media.objects.size,2);
   assert.deepEqual((await getCustomerManualPayment(f.db,'customer',f.orderId))?.claim?.evidenceIds,corrected.evidenceIds);
   const verificationTime=f.now+2*3600000;
   f.sqlite.function('strftime',{varargs:true},(...args)=>args[0]==='%s'
     ? String(Math.floor(verificationTime/1000)) : (verificationTime%60000/1000).toFixed(3).padStart(6,'0'));
   // An earlier automatic refresh can still be in flight after claim recovery.
   const refreshed=page.waitForResponse((response:import('playwright-core').Response)=>response.url()===origin+latePaymentPath && response.ok(),{timeout:7000});
   await page.evaluate(()=>window.dispatchEvent(new CustomEvent('fixture-refresh',{detail:'after-cutoff'})));
   const latePayment=await (await refreshed).json();
   assert.equal(latePayment.state,'under_review');
   assert.equal(latePayment.now,verificationTime);
   assert.equal(latePayment.deadlineAt,payment.deadlineAt);
   assert.ok(latePayment.now>latePayment.deadlineAt);
   await page.getByText('Your order stays open while we verify your transfer. You don’t need to pay again.',{exact:true}).waitFor();
   assert.equal(await page.getByRole('timer').count(),0);
   await page.close();
   globalThis.paymentBrowserActor='reviewer';const workspace=await getManualPaymentWorkspace(f.db,'reviewer'),financeCode=await bundle(prelude+`import{ManualPaymentReview}from'./components/admin/manual-payment-review';function App(){const[workspace,setWorkspace]=useState(${JSON.stringify(workspace)});useEffect(()=>{const refresh=async()=>{const r=await fetch('/api/admin/payments');if(r.ok)setWorkspace(await r.json())};window.addEventListener('fixture-refresh',refresh);return()=>window.removeEventListener('fixture-refresh',refresh)},[]);return <ManualPaymentReview workspace={workspace} actorId="reviewer" superAdmin={true}/>}createRoot(document.getElementById('root')!).render(<App/>);`),finance=await context.newPage();await finance.goto(origin+'/admin/payments');await finance.addScriptTag({content:financeCode});await finance.getByText('Record an actual company bank credit',{exact:true}).click();
   for(const [label,value] of [['Independent bank transaction identity','FICTIONAL-BROWSER-CREDIT'],['Bank timestamp (Nepal time)',new Date(f.now+20700000).toISOString().slice(0,16)],['Actual credited amount in minor units (paisa for NPR)',String(f.order.grandTotalPaisa)],['Payer / independent matching context','Exact fictional customer and original order reference'],['Restricted completed-credit evidence reference','FICTIONAL-COMPLETED-CREDIT-EVIDENCE'],['Verification reason','Independently checked actual fictional completed company bank credit.']])await finance.getByLabel(label,{exact:true}).fill(value);
   await finance.getByLabel('Verified payer account, if known').selectOption('customer');await finance.getByLabel('I independently checked completed company credit and the recorded interests.',{exact:true}).check();await finance.getByRole('button',{name:'Record verified credit',exact:true}).click();await finance.getByRole('heading',{name:'FICTIONAL-BROWSER-CREDIT',exact:true}).waitFor();await finance.getByLabel('Original order').selectOption(f.orderId);await finance.getByLabel('Amount to allocate (paisa)',{exact:true}).fill(String(f.order.grandTotalPaisa));await finance.getByLabel('Independent matching rationale',{exact:true}).fill('Unique original order reference, verified payer and completed company credit match.');await finance.getByRole('button',{name:'Record the exact allocation',exact:true}).click();await finance.getByText(/Paid and released/).waitFor();assert.equal(f.sqlite.prepare('SELECT payment_status FROM orders WHERE id=?').get(f.orderId)!.payment_status,'paid');assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM manual_payment_allocations').get()!.n,1);
  }finally{await browser.close();}
 }finally{f.dispose();}
});

void test('mounted paid-order release recovers a lost native commit through GET only after reload',async()=>{
 const f=await manualOrderFixture();try{
  globalThis.paymentBrowserDb=f.db;globalThis.paymentBrowserActor='reviewer';f.sqlite.prepare("UPDATE users SET auth_subject='reviewer' WHERE id='reviewer'").run();
  const p=await import('../lib/payments/manual-receipts'),api=await import('../lib/payments/claim-release-http'),context=(requestId:string,expectedRevision:string|null)=>({actorId:'reviewer',requestId,expectedRevision,now:Date.now()});
  const bank=await p.recordBankReceipt(f.db,context('mounted-release-bank',null),{accountVersionId:f.accountVersionId,transactionIdentity:'FICTIONAL-MOUNTED-RELEASE',bankAt:Date.now()-1000,amountMinor:f.order.grandTotalPaisa,currency:'NPR',payerReference:'Fictional exact buyer',payerUserId:'customer',evidenceReference:'FICTIONAL-COMPLETED-CREDIT',completedCreditConfirmed:true,conflictUserIds:[],reason:'Actual fictional completed company credit independently verified.'});
  f.sqlite.prepare("UPDATE users SET status='suspended' WHERE id='customer'").run();await p.allocateBankReceipt(f.db,context('mounted-release-allocation','0'),{receiptId:bank.id,orderId:f.orderId,amountPaisa:f.order.grandTotalPaisa,expectedWindowRevision:0,matchingBasis:'Original exact buyer and independently verified credit.',exceptionApproval:null});f.sqlite.prepare("UPDATE users SET status='active' WHERE id='customer'").run();
  const review=await p.getPaidManualReleaseReview(f.db,'reviewer',f.orderId),code=await bundle(`import React from'react';import{createRoot}from'react-dom/client';import{PaidOrderRelease}from'./components/admin/paid-order-release';createRoot(document.getElementById('root')).render(<PaidOrderRelease actorId="reviewer" review={${JSON.stringify(review)}}/>);`);
  const {chromium}=await import(process.env.PLAYWRIGHT_MODULE??'playwright'),browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  try{const context=await browser.newContext(),page=await context.newPage();page.setDefaultTimeout(7000);let posts=0,gets=0;
   await page.route('**/*',async(route:import('playwright-core').Route)=>{const incoming=route.request(),url=new URL(incoming.url());if(url.pathname==='/release')return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});const req=new Request(url,{method:incoming.method(),headers:{...incoming.headers(),origin},...incoming.method()==='POST'?{body:incoming.postData()!}:{}}),result=await api.claimReleaseHttp(req,f.orderId,'release');if(incoming.method()==='POST'){posts++;assert.equal(result.status,200);return route.fulfill({status:503,contentType:'application/json',body:'{"error":"Fictional release acknowledgement lost"}'});}gets++;return route.fulfill({status:result.status,contentType:'application/json',body:await result.text()});});
   await page.goto(origin+'/release');await page.addScriptTag({content:code});await page.getByLabel('Release review reason').fill('PRIVATE-RELEASE-NOTE: actual existing order readiness independently checked.');await page.getByRole('button',{name:'Check readiness and release',exact:true}).click();await page.getByText('Fictional release acknowledgement lost',{exact:true}).waitFor();assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(Object.keys(sessionStorage).map(key=>[key,sessionStorage.getItem(key)]))),/PRIVATE-RELEASE-NOTE/);assert.notEqual(f.sqlite.prepare('SELECT released_at FROM manual_payment_windows WHERE order_id=?').get(f.orderId)!.released_at,null);
   const before=f.sqlite.prepare('SELECT total_changes() n').get()!.n;await page.reload();await page.addScriptTag({content:code});await page.getByRole('button',{name:'Check original release outcome',exact:true}).click();await page.getByText(/Original release recorded/).waitFor();assert.equal(posts,1);assert.equal(gets,1);assert.equal(f.sqlite.prepare('SELECT total_changes() n').get()!.n,before);assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM audit_logs WHERE subject_id=? AND action='manual.payment.fulfillment.released'").get(f.orderId)!.n,1);
  }finally{await browser.close();}
 }finally{f.dispose();}
});

void test('Super Admin uses the expired payment panel to place one paid replacement', async () => {
  const {expiredManualOrderFixture} = await import('./helpers/manual-payment-replacement-fixture');
  const {readBankTransferQueue} = await import('../lib/payments/bank-transfer-queue');
  const f = await expiredManualOrderFixture();
  try {
    globalThis.paymentBrowserDb=f.db;
    globalThis.paymentBrowserActor='reviewer';
    f.sqlite.prepare("UPDATE users SET auth_subject=id WHERE id='reviewer'").run();
    const receipt = await f.verifiedReceipt();
    const [workspace, queue] = await Promise.all([
      getManualPaymentWorkspace(f.db,'reviewer',f.orderId),
      readBankTransferQueue(f.db,'reviewer',f.orderId),
    ]);
    const code = await bundle(`import React from 'react';
      import {createRoot} from 'react-dom/client';
      import {BankTransferWorkspace} from './components/admin/bank-transfer-workspace';
      async function send(action,expectedRevision,input){
        const result=await fetch('/api/admin/payments',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({action,expectedRevision,input,requestId:'browser-paid-replacement'})});
        document.getElementById('outcome').textContent=String(result.status);
      }
      createRoot(document.getElementById('root')).render(<BankTransferWorkspace
        workspace={${JSON.stringify(workspace)}} queue={${JSON.stringify(queue)}}
        exact returnTo="/admin" locked={false} pendingMatch={false} superAdmin canRelease
        send={send} onCredit={()=>{}} openUnmatched={()=>{}}/>);`);
    const {chromium} = await import(process.env.PLAYWRIGHT_MODULE??'playwright');
    const browser = await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe'});
    try {
      const page = await browser.newPage({viewport:{width:1280,height:900}}) as import('playwright-core').Page;
      const api = await import('../lib/payments/payment-http');
      const errors: string[] = [];
      page.on('pageerror',error=>errors.push(error.message));
      await page.route(origin+'/**',async route => {
        if (route.request().method() !== 'POST') return route.fulfill({contentType:'text/html',body:'<div id="root"></div><output id="outcome"></output>'});
        const actualTime = Date.now;
        try {
          Date.now = () => f.context.now;
          const reply = await api.financePaymentCommand(new Request(origin+'/api/admin/payments',{
            method:'POST',headers:{origin,'Content-Type':'application/json'},body:route.request().postData(),
          }));
          return route.fulfill({status:reply.status,contentType:'application/json',body:await reply.text()});
        } finally { Date.now = actualTime; }
      });
      await page.goto(origin+'/admin/payments/orders/'+f.orderId);
      await page.addScriptTag({content:code});
      await page.getByLabel('Verified unused receipt').selectOption(receipt.id);
      await page.getByLabel('Support reference and buyer confirmation').fill(f.input(receipt.id).reason);
      await page.getByRole('checkbox',{name:/buyer requested the replacement/}).check();
      await page.getByRole('button',{name:'Place paid replacement'}).click();
      await page.getByText('201',{exact:true}).waitFor({timeout:7000});
      assert.deepEqual(errors,[]);
      assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM manual_payment_replacements').get()!.n,1);
      assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM payments WHERE status='captured'").get()!.n,1);
    } finally { await browser.close(); }
  } finally { f.dispose(); }
});

void test('Finance selects a saved company receiving account and retains alternate credit for review',async()=>{
 const f=await manualOrderFixture();
 try {
  const accounts=await import('../lib/payments/company-accounts');
  const {companyDetails}=await import('../lib/content/company-details');
  const {readBankTransferQueue}=await import('../lib/payments/bank-transfer-queue');
  const command=(requestId:string,expectedRevision:string|null)=>({actorId:'reviewer',requestId,expectedRevision,now:Date.now()});
  const alternate=await accounts.saveCompanyAccountDraft(f.db,command('browser-alternate-company-account',null),{
   accountId:null,basedOnVersionId:null,details:{holder:companyDetails.legalName,bank:'Fictional alternate bank',branch:'Test branch',
    accountNumber:'TEST-ALTERNATE-8888',currency:'NPR',purpose:'receiving'},
   evidenceReference:'FICTIONAL-ALTERNATE-COMPANY-ACCOUNT',conflictUserIds:[],reason:'Save another company receiving account for the Finance selector test.',
  });
  await accounts.submitCompanyAccountForReview(f.db,command('browser-submit-alternate-account','0'),
   {versionId:alternate.versionId,reason:'Review this alternate fictional company receiving account.'});
  await accounts.verifyCompanyAccount(f.db,command('browser-verify-alternate-account','1'),
   {versionId:alternate.versionId,ownershipConfirmed:true,currencyConfirmed:true,verificationReference:'FICTIONAL-ALTERNATE-VERIFIED',
    reason:'Confirmed that the alternate fictional company account can receive NPR.'});
  globalThis.paymentBrowserDb=f.db;
  globalThis.paymentBrowserActor='reviewer';
  f.sqlite.prepare("UPDATE users SET auth_subject=id WHERE id='reviewer'").run();
  const [workspace,queue]=await Promise.all([getManualPaymentWorkspace(f.db,'reviewer',f.orderId),readBankTransferQueue(f.db,'reviewer',f.orderId)]);
  const code=await bundle(`import React from 'react';import {createRoot} from 'react-dom/client';
    import {ManualPaymentReview} from './components/admin/manual-payment-review';
    createRoot(document.getElementById('root')).render(<ManualPaymentReview workspace={${JSON.stringify(workspace)}}
      bankTransfer={${JSON.stringify(queue)}} actorId="reviewer" superAdmin exact canRelease/>);`);
  const {chromium}=await import(process.env.PLAYWRIGHT_MODULE??'playwright');
  const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  try {
   const page=await browser.newPage() as import('playwright-core').Page;
   page.setDefaultTimeout(7000);
   const api=await import('../lib/payments/payment-http');
   await page.route(origin+'/**',async(route)=>{
    const request=route.request(),url=new URL(request.url());
    if(url.pathname!=='/api/admin/payments') return route.fulfill({contentType:'text/html',body:'<div id="root"></div>'});
    const incoming=new Request(request.url(),{method:request.method(),headers:{...request.headers(),origin},body:request.postData()});
    const response=await (request.method()==='POST'?api.financePaymentCommand(incoming):api.financePaymentsRead(incoming));
    return route.fulfill({status:response.status,contentType:'application/json',body:await response.text()});
   });
   await page.goto(origin+'/admin/payments/orders/'+f.orderId);
   await page.addScriptTag({content:code});
   const select=page.getByLabel('Company account',{exact:true});
   await select.locator('option',{hasText:'Fictional alternate bank'}).waitFor({state:'attached'});
   assert.equal(await select.inputValue(),f.accountVersionId);
   await select.selectOption(alternate.versionId);
   await page.getByLabel('Amount credited (NPR)',{exact:true}).fill(String(f.order.grandTotalPaisa/100));
   await page.getByLabel('Bank time (Nepal)',{exact:true}).fill(new Date(f.now+20700000).toISOString().slice(0,16));
   await page.getByLabel('Bank transaction ID',{exact:true}).fill('FICTIONAL-ALTERNATE-BROWSER-CREDIT');
   await page.getByLabel('Payer or reference shown in the bank',{exact:true}).fill(f.order.orderNumber);
   await page.getByLabel('Bank statement evidence reference',{exact:true}).fill('FICTIONAL-ALTERNATE-STATEMENT');
   await page.getByLabel('Matching context for this credit',{exact:true}).fill('The credit appeared in the saved alternate company receiving account.');
   await page.getByRole('checkbox',{name:'I checked this credit in the company bank statement myself.'}).check();
   await page.getByRole('button',{name:'Record credit for review',exact:true}).click();
   await page.getByText(/The original operation was recorded/).waitFor();
   const credit=f.sqlite.prepare('SELECT id,account_version_id FROM company_money_receipts WHERE transaction_identity=?').get('FICTIONAL-ALTERNATE-BROWSER-CREDIT');
   assert.equal(credit?.account_version_id,alternate.versionId);
   assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM manual_payment_exceptions WHERE receipt_id=? AND kind='unallocated_credit' AND state='open'").get(credit!.id)!.n,1);
   assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM manual_payment_allocations WHERE order_id=?').get(f.orderId)!.n,0);
   assert.equal(f.sqlite.prepare('SELECT payment_status FROM orders WHERE id=?').get(f.orderId)!.payment_status,'unpaid');
  } finally { await browser.close(); }
 } finally { f.dispose(); }
});
