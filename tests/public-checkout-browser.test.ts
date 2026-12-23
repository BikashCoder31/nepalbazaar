import {checkoutFonepay} from '../lib/payments/fonepay-service';
import {requireDatabase} from '../lib/db/d1';
import {readFileSync} from 'node:fs';
import {openCheckoutPayment} from './helpers/checkout-step-navigation';
import type {Route as BrowserRoute} from 'playwright-core';
/** Installed Chrome, intercepted local memory fixtures: no preview, provider or remote requests. */
import './helpers/public-checkout-runtime';
import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
import {mkdir,readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import { ncmRateFixture } from './helpers/ncm-rate-fixture';
import {publicCheckoutFixture} from './helpers/public-checkout-fixture';
import {readCheckoutPaymentCapabilities} from '../lib/checkout/payment-capabilities';
import {getContactVerificationStatus} from '../lib/auth/contact-verification';
import {retireCompanyAccount} from '../lib/payments/company-accounts';
import {saveCustomerAddress,listCustomerAddresses} from '../lib/db/repositories/customers';
import {createOpaqueToken,hashOpaqueToken} from '../lib/cart/session';
import {getPublicOfferSet} from '../lib/products/public-offers';
import {addOfferCartLine} from '../lib/cart/offer-cart';
import {seedVerifiedCheckoutContact} from './helpers/checkout-contact';
import {stubFixtureImage,stubFixtureLink} from './helpers/browser-fixture-link';
import { saveBusinessSettingChange } from '../lib/db/repositories/business-settings';
import { getPlatformServiceFee } from '../lib/db/repositories/platform-service-fee';

for(const width of [0,360,390,1280,375,1290]) void test(width===390?'public Fonepay cancellation before payment on a phone':width?'public Fonepay from checkout to confirmed payment at '+width:'actual checkout form uses current methods, original bank request recovery and current customer authority',{timeout:120000},async t=>{
 const courier=width===375||width===1290;
 const f=courier ? await ncmRateFixture(t) : await publicCheckoutFixture({bank:true});const releases:Array<()=>void>=[];try{
  await saveCustomerAddress(f.db,{userId:'customer',input:{...f.body.address,label:'Fictional original address',isDefault:true},requestId:crypto.randomUUID(),now:Date.now()});let currentCartToken=f.token;
  globalThis.publicCheckoutDb=f.db;globalThis.publicCheckoutActor={userId:'customer',authSubject:'customer',email:'customer@local.hastabazaar.test'};
  const {env}=await import('cloudflare:workers');
  if(width){
    Object.assign(env,{APP_ORIGIN:'http://localhost:3018',HASTABAZAAR_LOCAL_INVOICE_TEST:'on'});
    globalThis.publicCheckoutEnvironment='local_staging';
    if(!f.sqlite.prepare("SELECT 1 FROM sqlite_master WHERE name='fonepay_checkout_intents'").get())
      f.sqlite.exec(readFileSync(new URL('../drizzle/0173_fonepay_checkout.sql',import.meta.url),'utf8'));
  }
  const database=requireDatabase(env as unknown as {DB:D1Database});
  const api=await import('../app/api/checkout/route'),cartApi=await import('../app/api/cart/route'),forms=await import('../app/api/forms/[formId]/route'),contacts=await import('../app/api/account/contact-verification/route');
  const boot=async()=>{const actor=globalThis.publicCheckoutActor!,user=f.sqlite.prepare('SELECT display_name,phone FROM users WHERE id=?').get(actor.userId)!;return{ncmQuotesEnabled:courier,cartScope:await hashOpaqueToken(currentCartToken),paymentCapabilities:await readCheckoutPaymentCapabilities(database,{customerId:actor.userId,fonepay:checkoutFonepay(database,actor.userId),cartHash:await hashOpaqueToken(currentCartToken),
    bankMedia:width ? {APP_ORIGIN:'https://staging.hastabazaar.com',MEDIA:{
      async get(){
        const bytes=Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010804000000b51c0c020000000b4944415478da6364f80f00010501012718e3660000000049454e44ae426082','hex');
        return {size:bytes.length,httpMetadata:{contentType:'image/png'},body:new Response(Uint8Array.from(bytes)).body};
      },
    } as unknown as R2Bucket}:undefined}),policyContext:f.policyContext,serviceFee:await getPlatformServiceFee(f.db),deliveryRates:f.rates,customerId:actor.userId,customerEmail:actor.email,customerPhone:user.phone,customerDisplayName:user.display_name,contactStatus:await getContactVerificationStatus(f.db,actor),savedAddresses:await listCustomerAddresses(f.db,actor.userId)};};
  const code=(await build({stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`import React from'react';import{createRoot}from'react-dom/client';import{CheckoutForm}from'./components/commerce/checkout-form';const root=createRoot(document.getElementById('root'));function render(props){root.render(<main className='shell py-8'><CheckoutForm {...props}/></main>)}window.refreshCheckout=async()=>render(await(await fetch('/fixture-boot')).json());render(window.__CHECKOUT_BOOT__);`},bundle:true,write:false,platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"production"'},plugins:[{name:'framework-navigation-only',setup(b){stubFixtureLink(b);stubFixtureImage(b);b.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},()=>({loader:'js',contents:'export function useRouter(){return{refresh(){}}}'}));}}]})).outputFiles[0].text;
  const css=(await postcss([tailwind()]).process((await readFile('app/globals.css','utf8')).replace("@import 'tailwindcss';","@import 'tailwindcss' source(none);\n@source '../components/commerce/checkout-form.tsx';\n@source '../components/commerce/checkout-steps.tsx';\n@source '../app/account/fonepay/[orderNumber]/page.tsx';\n@source '../components/account/contact-verification.tsx';\n@source '../components/forms';\n@source inline('shell py-8');"),{from:resolve('app/globals.css')})).css;
  await mkdir('.test-artifacts/t31',{recursive:true});
  const{chromium}=await import(process.env.PLAYWRIGHT_MODULE??'playwright'),browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  try{
   const context=await browser.newContext({viewport:{width:width||1200,height:900}}),origin=width?'http://localhost:3018':'https://public-checkout.test',bodies:string[]=[],errors:string[]=[];let loseAcknowledgement=!width,holdNext=false,release:()=>void=()=>{},committed:()=>void=()=>{};let ready=Promise.resolve(),held=Promise.resolve();
   await context.route('**/*',async(route:BrowserRoute)=>{
    const req=route.request(),url=new URL(req.url());if(url.origin!==origin)return route.abort();
    if(url.pathname==='/fixture.js')return route.fulfill({status:200,contentType:'text/javascript',body:code});
    if(url.pathname==='/fixture-boot')return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(await boot())});
    if(url.pathname==='/fixture.css')return route.fulfill({status:200,contentType:'text/css',body:css});
    if(url.pathname==='/checkout')return route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script>window.__CHECKOUT_BOOT__='+JSON.stringify(await boot()).replaceAll('<','\\u003c')+'</script><script src="/fixture.js"></script></body></html>'});
    if(url.pathname.startsWith('/account/fonepay/')){
      const {default:paymentPage}=await import('../app/account/fonepay/[orderNumber]/page');
      const {renderToStaticMarkup}=await import('react-dom/server');
      const markup=renderToStaticMarkup(await paymentPage({params:Promise.resolve({orderNumber:url.pathname.split('/').at(-1)!}),searchParams:Promise.resolve({})}));
      return route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body>'+markup+'</body></html>'});
    }
    if(url.pathname.startsWith('/api/account/fonepay/')){
      const payment=await import('../app/api/account/fonepay/[orderNumber]/route');
      const result=await payment.POST(new Request(url,{method:req.method(),headers:{...req.headers(),origin},body:req.postData()}),{params:Promise.resolve({orderNumber:url.pathname.split('/').at(-1)!})});
      // Browser interception only applies to the first URL in a redirect chain.
      // Check the real redirect and follow it as a new intercepted navigation.
      assert.equal(result.status,303);
      const destination=result.headers.get('location');
      assert.equal(destination,url.pathname.slice(4));
      return route.fulfill({status:200,contentType:'text/html',body:'<script>location.replace('+JSON.stringify(destination)+')</script>'});
    }
    if(url.pathname.startsWith('/orders/'))return route.fulfill({status:200,contentType:'text/html',body:'<main>Original order destination '+url.pathname.slice(8)+'</main>'});
    const actual=new Request(url,{method:req.method(),headers:{...req.headers(),origin,cookie:'hastabazaar_cart='+currentCartToken,'content-type':'application/json'},...(req.postData()?{body:req.postData()}: {})});let response:Response;
    if(url.pathname==='/api/cart')response=await cartApi.GET(actual);
    else if(url.pathname.startsWith('/api/forms/'))response=await forms.GET(actual,{params:Promise.resolve({formId:decodeURIComponent(url.pathname.slice('/api/forms/'.length))})});
    else if(url.pathname==='/api/account/contact-verification')response=await contacts.GET(actual);
    else if(url.pathname==='/api/checkout/ncm-quote')response=await (await import('../app/api/checkout/ncm-quote/route')).POST(actual);
    else if(url.pathname==='/api/checkout'){bodies.push(req.postData()!);response=await api.POST(actual);if(loseAcknowledgement&&response.status===201){loseAcknowledgement=false;return route.abort();}if(holdNext){holdNext=false;committed();await held;}}
    else return route.abort();
    return route.fulfill({status:response.status,contentType:'application/json',body:await response.text()});
   });
   const page=await context.newPage();page.setDefaultTimeout(width?20000:7500);page.on('pageerror',(error:Error)=>errors.push(error.message));await page.goto(origin+'/checkout');
   await openCheckoutPayment(page);
   if(!courier){
     const bankChoice=page.locator('label[for="checkout-pay-bank"]');
     assert.match(await bankChoice.innerText(),/Each report or update needs your bank reference number and a receipt \(JPG or PNG screenshot, or PDF\)\./);
     assert.match(await bankChoice.innerText(),/Our team checks that the money arrived\./);
   }
   if(width && !courier){
     for(const name of ['Cash on delivery','Manual bank QR or transfer','Fonepay']){
       const radio=page.getByRole('radio',{name,exact:true});
       assert.ok(await radio.isVisible(),name);
       assert.ok(await radio.isEnabled(),name);
       await radio.check();
     }
     assert.ok(await page.getByText(/Place your order to see the bank QR/).isVisible());
     assert.equal(await page.locator('img[src^="data:image/png;base64,"]').count(),0);
     assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
     await page.screenshot({path:'.test-artifacts/t31/payment-methods-'+width+'.png',fullPage:true});
   }
   if(courier){
     const summary=page.locator('aside');
     await summary.getByText(/2 delivery fees even when all parcels go to the same address/).waitFor();
     for(const price of [170,210])await summary.getByText('Delivery NPR '+price,{exact:true}).waitFor();
     await summary.getByText('NPR 380',{exact:true}).waitFor();
     await page.screenshot({path:'.test-artifacts/t31/ncm-rates-'+width+'.png',fullPage:true});
   }
   if(width){
     await page.getByRole('radio',{name:'Fonepay'}).check();
     await page.getByRole('checkbox').last().check();
     await page.getByText('Total by Fonepay',{exact:true}).waitFor();
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
     await page.getByRole('button',{name:'Continue to Fonepay',exact:true}).click();
     await page.waitForURL('**/account/fonepay/*');
     await page.getByText(/Pay by .*Nepal time/).waitFor();
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
     if(width===390){
       await page.getByText('Cancel unpaid order',{exact:true}).click();
       await page.getByRole('button',{name:'Yes, cancel this order'}).click();
       await page.getByText('Cancelled',{exact:true}).waitFor();
       assert.equal(await page.getByRole('button',{name:'Complete test payment'}).count(),0);
       assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM orders WHERE status='cancelled' AND payment_status='cancelled'").get()?.n,1);
       assert.deepEqual(errors,[]);
       return;
     }
     await page.getByRole('button',{name:'Complete test payment'}).click();
     await page.getByText('Paid',{exact:true}).waitFor();
     if(courier){
       assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM orders WHERE payment_status='paid' AND delivery_charge_paisa=38000 AND grand_total_paisa=138000").get()?.n,1);
       assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM order_delivery_shipment_allocations').get()?.n,2);
     }
     assert.equal(await page.getByText('Cancel unpaid order').count(),0);
     assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM orders WHERE status='confirmed' AND payment_status='paid'").get()?.n,1);
     assert.deepEqual(errors,[]);
     return;
   }
   await page.getByRole('radio',{name:/Manual bank transfer/}).check();await page.getByRole('checkbox').last().check();
   await page.getByText('Total by bank transfer',{exact:true}).waitFor();await page.screenshot({path:'.test-artifacts/t31/public-checkout-before-bank.png',fullPage:true});
   // The retry button can appear while the actual handler is still committing. Wait for its deliberately lost 201 reply.
   const lostBankReply=page.waitForEvent('requestfailed',(request:{method():string;url():string})=>request.method()==='POST'&&request.url()===origin+'/api/checkout');
   await page.getByRole('button',{name:'Place bank-transfer order',exact:true}).click({timeout:3000});
   await lostBankReply;
   await page.getByText('Your order may have gone through.',{exact:true}).waitFor();
   assert.equal(await page.getByRole('link',{name:'Check my orders',exact:true}).getAttribute('href'),'/account/orders');
   await page.getByRole('button',{name:'Try the same order again',exact:true}).waitFor();
   assert.equal(JSON.parse(bodies[0]).paymentMethod,'manual_bank');
   assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM company_payment_instructions').get()!.n,1);
   const revision=String(f.sqlite.prepare('SELECT revision FROM company_payment_account_versions WHERE id=?').get(f.accountVersionId)!.revision);await retireCompanyAccount(f.db,{actorId:'reviewer',requestId:'browser-bank-retired',expectedRevision:revision,now:Date.now()},{versionId:f.accountVersionId!,reason:'Stop future instructions while preserving the original uncertain browser request.'});
   await page.reload();await openCheckoutPayment(page);await page.getByRole('button',{name:'Try the same order again',exact:true}).waitFor();await page.getByRole('checkbox').last().check();assert.equal(await page.getByText('Total on delivery',{exact:true}).count(),0);assert.equal(await page.getByText('Total by bank transfer',{exact:true}).count(),0);assert.equal(await page.getByRole('button',{name:'Place COD order',exact:true}).count(),0);await page.setViewportSize({width:390,height:844});await page.screenshot({path:'.test-artifacts/t31/public-checkout-retained-bank-mobile.png',fullPage:true});assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth)<=390);
   await page.getByRole('button',{name:'Try the same order again',exact:true}).click();await page.waitForURL('**/orders/**');assert.equal(new URL(page.url()).searchParams.get('placed'),'1');assert.equal(bodies.length,2);assert.deepEqual(JSON.parse(bodies[0]),JSON.parse(bodies[1]));assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM company_payment_instructions').get()!.n,1);assert.equal(f.sqlite.prepare("SELECT reserved FROM offer_stock WHERE offer_id='medium'").get()!.reserved,1);assert.deepEqual(errors,[]);
   const previousFeeVersion = f.sqlite.prepare('SELECT COALESCE(MAX(version), 0) AS version FROM business_setting_versions WHERE setting_key=?').get('platform_service_fee_policy');
   await saveBusinessSettingChange(f.db, {
    key: 'platform_service_fee_policy', value: { enabled: false, amountPaisa: 1000 },
    actorId: 'reviewer', reason: 'Verify how checkout shows the disabled fee in this fixture.',
    requestId: 'public-browser-disabled-fee', now: Date.now(), effectiveFrom: null, expectedVersion: Number(previousFeeVersion?.version),
   });

   // Actual committed response is delayed while the same component changes owner/cart.
   const newCart=async()=>{const token=createOpaqueToken(),hash=await hashOpaqueToken(token),set=(await getPublicOfferSet(f.db,f.productId))!;await addOfferCartLine(f.db,hash,{productId:f.productId,offerId:'medium',versionId:set.versionId,publicVersionId:set.publicVersionId,pricePaisa:80000,quantity:1,requestId:crypto.randomUUID()},Date.now());return token;};
   currentCartToken=await newCart();
   for (const width of [390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto(origin + '/checkout');
    await openCheckoutPayment(page);
    await page.getByText('Total on delivery', { exact: true }).waitFor();
    assert.equal(await page.getByRole('region', { name: 'Customer service fee', exact: true }).count(), 0);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    if (width === 390) assert.ok((await page.getByRole('button', { name: 'Place COD order', exact: true }).boundingBox())!.height >= 44);
   }
   await page.getByRole('checkbox').last().check();
   ready=new Promise<void>(r=>{committed=r});held=new Promise<void>(r=>{release=r;releases.push(r)});holdNext=true;
   await page.getByRole('button',{name:'Place COD order',exact:true}).click();await ready;
   f.sqlite.prepare("INSERT INTO users(id,auth_subject,email,display_name,status,created_at,updated_at) VALUES('public-b','public-b','public-b@local.hastabazaar.test','Fictional next customer','active',?,?)").run(Date.now(),Date.now());f.sqlite.prepare("INSERT INTO user_roles(user_id,role,assigned_at) VALUES('public-b','customer',?)").run(Date.now());await seedVerifiedCheckoutContact(f.db,'public-b','9822222222',Date.now());
   const originalCartToken=currentCartToken;globalThis.publicCheckoutActor={userId:'public-b',authSubject:'public-b',email:'public-b@local.hastabazaar.test'};currentCartToken=await newCart();await page.evaluate(()=> (window as unknown as {refreshCheckout:()=>void}).refreshCheckout());await page.waitForTimeout(200);await page.locator('#customerEmail').waitFor({state:'attached',timeout:2000});
   const scopeFailures:string[]=[];if(await page.getByLabel(/^Recipient name/).inputValue()!=='Fictional next customer')scopeFailures.push('Former private recipient survived the actual customer/cart switch.');if(await page.getByLabel(/^Street, tole or locality/).inputValue()!=='')scopeFailures.push('Former private locality survived the actual customer/cart switch.');if(await page.getByRole('button',{name:'Try the same order again',exact:true}).count())scopeFailures.push('Former saved attempt was exposed to the next customer/cart.');
   release();await page.waitForTimeout(200);if(new URL(page.url()).pathname!=='/checkout')scopeFailures.push('Delayed former-customer response navigated the current customer to the old order.');assert.deepEqual(scopeFailures,[]);assert.deepEqual(errors,[]);
   assert.equal(await page.getByLabel(/^Order email/).inputValue(),'public-b@local.hastabazaar.test');assert.equal(await page.getByLabel(/^Contact phone/).inputValue(),'+9779822222222');
   // The old A view cannot submit its private address under B before new props arrive.
   globalThis.publicCheckoutActor={userId:'customer',authSubject:'customer',email:'customer@local.hastabazaar.test'};currentCartToken=await newCart();await page.goto(origin+'/checkout');await openCheckoutPayment(page);await page.getByRole('checkbox').last().check();
   const beforeDenied=f.sqlite.prepare('SELECT COUNT(*) n FROM orders').get()!.n;
   globalThis.publicCheckoutActor={userId:'public-b',authSubject:'public-b',email:'public-b@local.hastabazaar.test'};
   await page.getByRole('button',{name:'Place COD order',exact:true}).click();await page.getByRole('button',{name:'Reload current checkout',exact:true}).waitFor();
   assert.equal(await page.getByLabel(/^Street, tole or locality/).count(),0);assert.equal(await page.getByLabel(/^Recipient name/).count(),0);assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM orders').get()!.n,beforeDenied);
   await page.screenshot({path:'.test-artifacts/t31/public-checkout-actor-denied.png',fullPage:true});
   await page.goto(origin+'/checkout');
   // An old unbound browser reference is retained but never adopted by this account.
   const legacyId=JSON.parse(bodies[0]).idempotencyKey;await page.evaluate((id:string)=>sessionStorage.setItem('hastabazaar:profile-attempt:commerce.checkout:cart',id),legacyId);await page.evaluate(()=> (window as unknown as {refreshCheckout:()=>void}).refreshCheckout());await page.getByText(/could not be matched safely/).waitFor();assert.equal(await page.getByRole('button',{name:'Try the same order again',exact:true}).count(),0);
   // Returning to the original owner/cart recovers its committed delayed request.
   globalThis.publicCheckoutActor={userId:'customer',authSubject:'customer',email:'customer@local.hastabazaar.test'};currentCartToken=originalCartToken;await page.evaluate(()=> (window as unknown as {refreshCheckout:()=>void}).refreshCheckout());await page.getByLabel(/^Recipient name/).waitFor();await openCheckoutPayment(page);await page.getByRole('button',{name:'Try the same order again',exact:true}).waitFor();await page.getByRole('checkbox').last().check();await page.getByRole('button',{name:'Try the same order again',exact:true}).click();await page.waitForURL('**/orders/**');assert.deepEqual(JSON.parse(bodies[2]),JSON.parse(bodies.at(-1)!));assert.equal(f.sqlite.prepare("SELECT reserved FROM offer_stock WHERE offer_id='medium'").get()!.reserved,2);assert.equal(await page.evaluate(()=>sessionStorage.getItem('hastabazaar:profile-attempt:commerce.checkout:cart')),legacyId);assert.deepEqual(errors,[]);


  }finally{await browser.close();}
 }finally{
   if(width){
     globalThis.publicCheckoutEnvironment=undefined;
     const {env}=await import('cloudflare:workers');
     Object.assign(env,{APP_ORIGIN:'https://public-checkout.test',HASTABAZAAR_LOCAL_INVOICE_TEST:undefined});
   }
   for(const release of releases)release();globalThis.publicCheckoutActor=null;if(!courier)f.dispose();}
});
