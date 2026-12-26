import {nepalDateTimeInput,parseNepalDateTime} from '../lib/commission/rates';
import {stubFixtureLink,stubFixtureImage} from './helpers/browser-fixture-link';
import {inspectLegacyProduct,openLegacyProductWorkspace} from '../lib/products/legacy-workspace';
import {getProductPublicationReview,reviewProductPublication} from '../lib/products/publication';
import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
import {build} from 'esbuild';
import type {Plugin} from 'esbuild';
import type {Response as BrowserResponse} from 'playwright-core';
import {readFile,mkdir} from 'node:fs/promises';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import sharpImport from 'sharp';
import type {SharpConstructor} from '../node_modules/sharp/dist/index.d.mts';
import {productPublicationFixture,publicationSnapshot} from './helpers/product-publication-fixture';
import {getProductWorkspace,saveProductWorkspace,submitProductIntake} from '../lib/products/intake-workspace';
import {listNotifications} from '../lib/db/repositories/operations';
declare global {var publicationBrowserDb:D1Database;var publicationBrowserActor:string;var publicationBrowserMedia:R2Bucket;interface Window{__refreshLegacyStart:()=>Promise<void>}}
registerHooks({resolve(specifier,context,next){const source=specifier==='cloudflare:workers'?'export const env={get DB(){return globalThis.publicationBrowserDb},get MEDIA(){return globalThis.publicationBrowserMedia}}':specifier==='@/lib/auth/staff'?"export class StaffAuthorizationError extends Error{constructor(message,status){super(message);this.status=status}};export async function requireStaffApi(){return {id:globalThis.publicationBrowserActor}}":specifier==='@/lib/auth/seller-center'?"export class SellerCenterAuthorizationError extends Error{constructor(message,status){super(message);this.status=status}};export async function requireSellerCenterApi(){return {userId:globalThis.publicationBrowserActor,sellerId:'registered'}}":null;return source?{url:'data:text/javascript,'+encodeURIComponent(source),shortCircuit:true}:next(specifier,context);}});
type Route={request():{url():string;method():string;postDataJSON():Record<string,unknown>;postData():string|null;headers():Record<string,string>};fulfill(value:{status?:number;contentType?:string;body?:string|Buffer;headers?:Record<string,string>}):Promise<void>;abort():Promise<void>};
const publicationFramework:Plugin={name:'fixture-framework-navigation',setup(context){stubFixtureLink(context);stubFixtureImage(context);context.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'fixture-framework'}));context.onLoad({filter:/.*/,namespace:'fixture-framework'},()=>({contents:'export function useRouter(){return{refresh(){location.reload()}}}',loader:'js'}));}};
async function productOutcomeRoute(route:Route){const request=route.request(),path=new URL(request.url()).pathname;if(!['/api/admin/product-command-outcomes','/api/seller/product-command-outcomes'].includes(path))return false;assert.equal(request.method(),'GET');const handler=path.startsWith('/api/admin/')?await import('../app/api/admin/product-command-outcomes/route'):await import('../app/api/seller/product-command-outcomes/route'),response=await handler.GET(new Request(request.url(),{headers:request.headers()}));await route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});return true;}
void test('actual publication screens recover lost decisions and retained prices across reload, preserve private work, and separate approval from publishing',{timeout:240000},async()=>{
 const f=await productPublicationFixture('',Date.now()-20_000);let browser;try{
  globalThis.publicationBrowserDb=f.db;globalThis.publicationBrowserActor='reviewer';
  const admin=await import('../app/api/admin/product-publications/route'),ownerApi=await import('../app/api/seller/product-publications/route'),ownerAvailability=await import('../app/api/seller/product-availability/route'),staffAvailability=await import('../app/api/admin/product-availability/route');
  const bInput=structuredClone(f.input);bInput.answers.nameEn='Unfinished private B';bInput.answers.unitContents='';const b=await saveProductWorkspace(f.db,{...f.ctx,requestId:'browser-private-b',expectedRevision:String(f.attached.revision),now:f.now+4},bInput);
  const bundle=await build({stdin:{sourcefile:'publication-browser.tsx',resolveDir:process.cwd(),loader:'tsx',contents:`import React,{useState} from'react';import{createRoot}from'react-dom/client';import{ProductPublicationReview}from'./components/admin/product-publication-review';import{ProductPublicationOwner}from'./components/seller/product-publication-owner';import{ProductPublicationFacts}from'./components/products/product-publication-facts';import{publicPublicationSnapshot}from'./lib/products/publication-view';const q=new URL(location.href).searchParams;async function owner(){return(await(await fetch('/api/seller/product-publications?draftId='+q.get('draftId'))).json()).workspace;}function Owner({initial}){const[work,setWork]=useState(initial);return <ProductPublicationOwner work={work} blocked={false} onFlush={async()=>work} onRefresh={async()=>{const next=await owner();setWork(next);return next;}} comparison={<div className="grid gap-4 lg:grid-cols-2">{work.publication.current&&<ProductPublicationFacts title="Published facts" snapshot={publicPublicationSnapshot(work.publication.current)} uploads={work.uploads} publicMedia/>}<ProductPublicationFacts title="Private retained entries" snapshot={work} uploads={work.uploads}/></div>}/>;}async function start(){createRoot(document.getElementById('root')).render(<main className="mx-auto max-w-6xl p-4">{location.pathname==='/owner'?<Owner initial={await owner()}/>:<ProductPublicationReview caseId={q.get('caseId')} initial={await(await fetch('/api/admin/product-publications?caseId='+q.get('caseId'))).json()}/>}</main>);}void start();`},plugins:[publicationFramework],bundle:true,write:false,platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"production"'}}),css=await postcss([tailwind()]).process((await readFile('app/globals.css','utf8')).replace("@import 'tailwindcss';","@import 'tailwindcss' source(none);\n@source '../components';\n@source '../app';\n@source '../hooks';\n@source '../lib';\n@source inline('mx-auto max-w-5xl max-w-4xl p-4 p-5');"),{from:'app/globals.css'});
  const runtime=await import(process.env.PLAYWRIGHT_MODULE??'playwright');browser=await runtime.chromium.launch({headless:true,executablePath:process.env.CHROME_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  const page=await browser.newPage({viewport:{width:1280,height:900},timezoneId:'Asia/Kathmandu'}),errors:string[]=[],writes:Record<string,unknown>[]=[];let losePublication=true,loseApproveOnly=true,interruptPrice=true,loseAvailability=true;const sharp=sharpImport as SharpConstructor,photo=await sharp({create:{width:80,height:80,channels:3,background:'#d8cbb9'}}).png().toBuffer();
  page.on('pageerror',(error:Error)=>errors.push(error.message));const routeHandler=async(route:Route)=>{
   const request=route.request(),url=new URL(request.url()),path=url.pathname;try{
    if(!['localhost','127.0.0.1'].includes(url.hostname))throw new Error('Unexpected external request: '+url.origin);
    if(path==='/owner'||path==='/staff')return route.fulfill({contentType:'text/html',body:'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>'});
    if(path==='/app.js')return route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text});if(path==='/style.css')return route.fulfill({contentType:'text/css',body:css.css});
    if(path.startsWith('/api/seller/product-intakes/media/')||path.startsWith('/api/product-media/'))return route.fulfill({contentType:'image/png',body:photo});
    if(await productOutcomeRoute(route))return;const handler=path==='/api/admin/product-publications'?admin:path==='/api/seller/product-publications'?ownerApi:path==='/api/seller/product-availability'?ownerAvailability:path==='/api/admin/product-availability'?staffAvailability:null;if(!handler)throw new Error('Unintercepted fixture request: '+path);
    globalThis.publicationBrowserDb=f.db;const payload=request.method()==='POST'?request.postDataJSON():null;if(payload)writes.push(structuredClone(payload));
    if(payload?.action==='price_only'&&interruptPrice){interruptPrice=false;let count=0;globalThis.publicationBrowserDb={prepare:f.db.prepare.bind(f.db),async batch(statements:D1PreparedStatement[]){if(++count===2)throw new Error('Fictional interrupted sending after price retention');return f.db.batch(statements);}} as D1Database;}
    const nativeRequest=new Request(request.url(),{method:request.method(),headers:{...request.headers(),...(payload?{origin:'http://localhost:3018'}:{})},...(payload?{body:request.postData()!}:{})}),response=request.method()==='POST'?await handler.POST(nativeRequest):await handler.GET(nativeRequest);globalThis.publicationBrowserDb=f.db;
    if(payload?.action==='approve_and_publish'&&response.ok&&losePublication){losePublication=false;return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Fictional acknowledgement lost. Retry the exact recorded decision.'})});}
    if(payload?.action==='approve_only'&&response.ok&&loseApproveOnly){loseApproveOnly=false;return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Fictional approval acknowledgement lost after the original native record.'})});}
    if(payload?.action==='owner_pause'&&response.ok&&loseAvailability){loseAvailability=false;return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Fictional lost availability acknowledgement. Retry this exact action.'})});}
    return route.fulfill({status:response.status,contentType:'application/json',body:await response.text()});
   }catch(error){errors.push(String(error));return route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:String(error)})});}
  };await page.route('**/*',routeHandler);
  f.sqlite.exec(`UPDATE staff_permission_profiles SET permissions_json='["product.review","product.publish"]' WHERE user_id='delegate'`);
  globalThis.publicationBrowserActor='delegate';
  await page.goto('http://localhost:3018/staff?caseId='+f.sent.caseId);
  await page.getByRole('button',{name:'Approve for later',exact:true}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Approve & publish',exact:true}).count(),0,'An Admin with both permissions still uses the individual actions');
  globalThis.publicationBrowserActor='reviewer';
  await page.goto('http://localhost:3018/staff?caseId='+f.sent.caseId);await page.getByRole('region',{name:'Product review',exact:true}).waitFor();assert.equal(await page.getByText('Unfinished private B',{exact:true}).count(),0);
  await page.getByRole('checkbox',{name:'I reviewed all product details'}).check();
  const [lostPublicationReply] = await Promise.all([
    page.waitForResponse((response: BrowserResponse) => new URL(response.url()).pathname === '/api/admin/product-publications' &&
      response.request().method() === 'POST' && response.request().postDataJSON()?.action === 'approve_and_publish', { timeout: 15_000 }),
    page.getByRole('button',{name:'Approve & publish',exact:true}).click(),
  ]);
  assert.equal(lostPublicationReply.status(), 503);
  assert.deepEqual(await lostPublicationReply.json(), { error: 'Fictional acknowledgement lost. Retry the exact recorded decision.' });
  await page.getByRole('button',{name:'Retry same publication decision'}).waitFor();assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM product_publication_decisions').get()!.n,1);
  await page.reload();await page.getByRole('button',{name:'Retry same publication decision'}).click();await page.getByRole('button',{name:'Retry same publication decision'}).waitFor({state:'hidden'});assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM product_publication_decisions').get()!.n,1);assert.equal(writes.filter(row=>row.action==='approve_and_publish').length,1,'Reload confirms the original native receipt without resubmitting its private body');
  globalThis.publicationBrowserActor='registered-owner';await page.goto('http://localhost:3018/owner?draftId='+b.id);await page.getByRole('heading',{name:'Shop page and saved draft'}).waitFor();await mkdir('artifacts',{recursive:true});await page.screenshot({path:(process.env.HB_PRODUCT_SCREENSHOTS??'artifacts')+'/t18-owner-public-private-desktop.png',fullPage:true});
  await page.getByLabel('Proposed selling price (NPR)',{exact:true}).fill('900');await page.getByLabel('Also change or remove the claimed original price.').check();await page.getByLabel('Proposed original price (NPR; leave empty to remove)').fill('1000');await page.getByRole('button',{name:'Send price change for review'}).click();await page.getByRole('button',{name:'Retry same publication request'}).waitFor();
  const b2=await saveProductWorkspace(f.db,{...f.ctx,requestId:'browser-private-b-continued',expectedRevision:String(b.revision),now:Date.now()},{...bInput,answers:{...bInput.answers,nameEn:'Still unfinished private B'}});
  await page.reload();await page.getByRole('heading',{name:'Retained price requests awaiting confirmed sending'}).waitFor();await page.getByRole('button',{name:'Retry same publication request'}).click();await page.getByText('No recorded result is visible yet.',{exact:false}).waitFor();await page.getByRole('button',{name:'Retry retained price request',exact:true}).click();await page.getByRole('button',{name:'Retry same publication request'}).waitFor({state:'hidden'});assert.ok((await page.getByRole('status').allTextContents()).includes('The original Product action is recorded. Review the refreshed current source.'),'Exact retained owner retry must use historical confirmation');const work=await getProductWorkspace(f.db,'registered-owner',b.id);assert.equal(work.versionId,b2.versionId);assert.equal(work.answers.nameEn,'Still unfinished private B');assert.equal(work.answers.unitContents,'');assert.equal(work.submitted?.snapshot.offers.offers[0].price,'900');assert.equal(work.publication!.current!.pricePaisa,80000);
  globalThis.publicationBrowserActor='reviewer';await page.goto('http://localhost:3018/staff?caseId='+work.case!.caseId);await page.getByRole('region',{name:'Product review',exact:true}).waitFor();await page.getByLabel('Review note').fill('Reviewed this exact price request against retained dated same-seller same-offer evidence.');assert.equal(await page.getByRole('group',{name:'Approve product'}).getByRole('checkbox').count(),1);await page.getByRole('checkbox',{name:'I reviewed all product details'}).check();assert.equal(await page.getByRole('button',{name:'Approve & publish',exact:true}).isEnabled(),true);assert.equal(await page.getByLabel('Where did you find this information?').isVisible(),false);await page.getByText('Check a discount',{exact:true}).click();
  await page.getByLabel('Where did you find this information?').fill('Fictional dated same-cup same-seller offer retained only in this isolated test.');await page.getByLabel('Offer shown from (Nepal time)').fill(nepalDateTimeInput(f.now-172_800_000));await page.getByLabel('Offer shown until (Nepal time)').fill(nepalDateTimeInput(f.now-86_400_000));await page.getByLabel('I checked the same seller, product, choice, pack and old price.').check();await page.getByRole('button',{name:'Save discount check'}).click();await page.getByText('Discount check saved. Selling prices are unchanged.').waitFor();await page.getByRole('region',{name:'Previous checks for this choice'}).getByText('Verified',{exact:true}).waitFor();assert.equal((writes.find(write=>write.action==='price_reference')?.evidence as {offeredFrom:number}|undefined)?.offeredFrom,parseNepalDateTime(nepalDateTimeInput(f.now-172_800_000)));assert.equal(await page.getByRole('button',{name:'Approve & publish',exact:true}).isEnabled(),true);
  await page.screenshot({path:(process.env.HB_PRODUCT_SCREENSHOTS??'artifacts')+'/t18-publication-review-desktop.png',fullPage:true});await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);await page.screenshot({path:(process.env.HB_PRODUCT_SCREENSHOTS??'artifacts')+'/t18-publication-review-mobile.png',fullPage:true});
  await page.getByRole('button',{name:'Approve for later',exact:true}).click();await page.getByRole('button',{name:'Retry same publication decision'}).waitFor();assert.equal((await getProductWorkspace(f.db,'registered-owner',b.id)).publication!.current!.pricePaisa,80000);
  // Another actual authorized publisher completes the later source while the
  // original reviewer's uncertain command and private RAM body remain mounted.
  f.sqlite.exec(`UPDATE staff_permission_profiles SET permissions_json='["product.publish"]' WHERE user_id='delegate'`);globalThis.publicationBrowserActor='delegate';const publisher=await browser.newPage({viewport:{width:390,height:844},timezoneId:'Asia/Kathmandu'});await publisher.route('**/*',routeHandler);await publisher.goto('http://localhost:3018/staff?caseId='+work.case!.caseId);await publisher.getByRole('heading',{name:'Approved facts for publication'}).waitFor();assert.equal(await publisher.getByText('Private product-review references',{exact:true}).count(),0);assert.equal(await publisher.getByRole('button',{name:'Approve for later'}).count(),0);await publisher.getByLabel('Review note').fill('Publish the exact recorded approved version with its current verified reference decision.');await publisher.screenshot({path:(process.env.HB_PRODUCT_SCREENSHOTS??'artifacts')+'/t18-publisher-only-mobile.png',fullPage:true});await publisher.getByRole('button',{name:'Publish the recorded approved version',exact:true}).click();await publisher.getByText('This exact version is published.').waitFor();await publisher.close();
  globalThis.publicationBrowserActor='reviewer';const beforeOriginalRecovery=f.sqlite.prepare('SELECT COUNT(*) n FROM product_publication_decisions').get()!.n;await page.getByRole('button',{name:'Check original saved outcome',exact:true}).click();await page.getByRole('button',{name:'Retry same publication decision'}).waitFor({state:'hidden'});await page.getByText('This exact version is published.').waitFor();assert.ok((await page.getByRole('status').allTextContents()).includes('The original Product action is recorded. Review the refreshed current source.'),'Recovery must confirm the historical action rather than claim its later source is still pending');assert.equal(await page.getByRole('status').filter({hasText:'awaits a separate publishing action'}).count(),0,'Original approval recovery claimed the later published source was still pending');await page.getByText('This exact version is published.').waitFor();assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM product_publication_decisions').get()!.n,beforeOriginalRecovery,'Readonly recovery repeated a publication decision');
  const final=await getProductWorkspace(f.db,'registered-owner',b.id);assert.equal(final.publication!.current!.pricePaisa,90000);assert.equal(final.answers.nameEn,'Still unfinished private B');assert.equal(final.versionId,b2.versionId);assert.equal((await listNotifications(f.db,'registered-owner',100,'seller')).filter(item=>item.relatedId===work.case!.caseId).length,1);
  globalThis.publicationBrowserActor='registered-owner';await page.goto('http://localhost:3018/owner?draftId='+b.id);await page.getByText('Pause, stop or resume sales',{exact:true}).click();await page.getByLabel('Why are you making this change?').fill('The current fictional price needs checking before another order is accepted.');await page.getByRole('button',{name:'Pause new orders',exact:true}).click();await page.getByRole('button',{name:'Try the same change again'}).waitFor();await page.reload();
  await page.getByRole('button',{name:'Check if the change was saved'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Try the same change again'}).count(),0);
  await page.getByRole('button',{name:'Check if the change was saved'}).click();
  await page.getByText('Your earlier change was saved. You don’t need to send it again.',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Check if the change was saved'}).waitFor({state:'hidden'});
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM product_availability_events').get()!.n,1);assert.equal(writes.filter(row=>row.action==='owner_pause').length,1,'Reload checks the original availability receipt without repeating its action');
  await page.getByLabel('Why are you making this change?').fill('Stop this listing while its current factual description is checked.');await page.getByRole('button',{name:'Stop my listing',exact:true}).click();await page.getByRole('button',{name:'Restore my listing',exact:true}).waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);await page.screenshot({path:(process.env.HB_PRODUCT_SCREENSHOTS??'artifacts')+'/t18-owner-availability-mobile.png',fullPage:true});
  globalThis.publicationBrowserActor='reviewer';await page.goto('http://localhost:3018/staff?caseId='+work.case!.caseId);await page.getByLabel('Why are you making this change?').fill('A separate fictional safety concern requires an independent staff withdrawal.');await page.getByRole('button',{name:'Withdraw listing',exact:true}).click();await page.getByRole('button',{name:'Release staff withdrawal',exact:true}).waitFor();await page.getByLabel('Why are you making this change?').fill('The staff concern is resolved for this current approved version; the owner stop remains.');await page.getByLabel('I checked the latest approved product and fixed the problem that stopped sales.').check();await page.getByRole('button',{name:'Release staff withdrawal',exact:true}).click();await page.getByRole('button',{name:'Withdraw listing',exact:true}).waitFor();const state=f.sqlite.prepare('SELECT owner_paused,owner_withdrawn,staff_withdrawn FROM product_availability_states').get()!;assert.equal(state.owner_paused,1);assert.equal(state.owner_withdrawn,1);assert.equal(state.staff_withdrawn,0);assert.equal((await getProductWorkspace(f.db,'registered-owner',b.id)).versionId,b2.versionId);assert.deepEqual(errors,[]);

 }finally{await browser?.close();f.dispose();}
});

for(const grouped of [true,false])void test(grouped?'first publication lets the seller check all independent counts in one save and handles a retry once':'actual stock controls count independent allocations and recover one physical pack transfer across reload',{timeout:240000},async()=>{
 const matrix=publicationSnapshot().offers,base=matrix.offers[0];matrix.axes=[{id:'pack',label:'Pack',values:[{id:'single',label:'One cup'},{id:'pair',label:'Two cups'}]}];matrix.offers=[{...base,id:'cup.single:one',selection:{pack:'single'},sku:'CUP-SINGLE',stockIntent:'7',browseOnly:false},{...base,id:'cup.pair:two',selection:{pack:'pair'},sku:'CUP-PAIR',price:'1500',unitsPerOffer:'2',browseOnly:false}];
 const savedCounts=[7,4,1,5,3];
 if(grouped){
  const colours=['green','black','white','yellow','blue'];
  matrix.axes=[{id:'colour',label:'Colour',values:colours.map(id=>({id,label:id}))}];
  matrix.offers=colours.map((colour,i)=>({...base,id:'cup.'+colour,selection:{colour},sku:'CUP-'+colour,
    stockFamilyKey:'cup-'+colour,stockIntent:String(savedCounts[i]),browseOnly:false}));
 }
 const f=await productPublicationFixture('',Date.now()-10_000,true,matrix);let browser;try{
  globalThis.publicationBrowserDb=f.db;globalThis.publicationBrowserActor='registered-owner';const api=await import('../app/api/seller/product-availability/route'),view=await getProductPublicationReview(f.db,'reviewer',f.sent.caseId);await reviewProductPublication(f.db,{actorId:'reviewer',requestId:'browser-pack-publication',expectedRevision:String(view.revision),now:f.now+4},{caseId:f.sent.caseId,versionId:view.candidate.versionId,expectedCaseRevision:String(view.caseRevision),action:'approve_and_publish',reason:'Review both actual fictional cup packs with their distinct quantities and prices.',checks:{sameItem:true,accurateCover:true,eligibilityEvidence:[]}});
  const bundle=await build({stdin:{sourcefile:'stock-browser.tsx',resolveDir:process.cwd(),loader:'tsx',contents:`import React from'react';import{createRoot}from'react-dom/client';import{ProductAvailabilityPanel}from'./components/products/product-availability-panel';createRoot(document.getElementById('root')).render(<main className="mx-auto max-w-4xl p-4"><ProductAvailabilityPanel productId="${view.productId}" scope="seller" standalone/></main>);`},plugins:[publicationFramework],bundle:true,write:false,platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"production"'}}),css=await postcss([tailwind()]).process((await readFile('app/globals.css','utf8')).replace("@import 'tailwindcss';","@import 'tailwindcss' source(none);\n@source '../components';\n@source '../app';\n@source '../hooks';\n@source '../lib';\n@source inline('mx-auto max-w-5xl max-w-4xl p-4 p-5');"),{from:'app/globals.css'}),runtime=await import(process.env.PLAYWRIGHT_MODULE??'playwright');browser=await runtime.chromium.launch({headless:true,executablePath:process.env.CHROME_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe'});const page=await browser.newPage({viewport:{width:390,height:844}}),errors:string[]=[],moves:Record<string,unknown>[]=[];let lost=true;
  page.on('pageerror',(error:Error)=>errors.push(error.message));await page.route('**/*',async(route:Route)=>{const request=route.request(),url=new URL(request.url());try{
   if(url.hostname!=='localhost')throw new Error('Unexpected fixture destination: '+url.origin);if(url.pathname==='/stock')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/app.js"></script>'});if(url.pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text});if(url.pathname==='/style.css')return route.fulfill({contentType:'text/css',body:css.css});if(await productOutcomeRoute(route))return;if(url.pathname!=='/api/seller/product-availability')throw new Error('Unintercepted fixture request: '+url.pathname);
   const payload=request.method()==='POST'?request.postDataJSON():null,native=new Request(request.url(),{method:request.method(),headers:{...request.headers(),origin:'http://localhost:3018'},...(payload?{body:request.postData()!}:{})}),response=payload?await api.POST(native):await api.GET(native);if(payload?.action==='confirm_starting_stock')moves.push(payload);if(payload?.action==='move_stock'){moves.push(payload);if(response.ok&&lost){lost=false;return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Fictional acknowledgement lost after the transfer committed.'})});}}return route.fulfill({status:response.status,contentType:'application/json',body:await response.text()});
  }catch(error){errors.push(String(error));return route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:String(error)})});}});
  await page.goto('http://localhost:3018/stock');
  if(grouped){
   const fields=page.locator('fieldset input[inputmode="numeric"]');
   const confirm=page.getByRole('button',{name:'Confirm 5 counts'});
   const consent=page.getByLabel('I counted each item once',{exact:false});
   await confirm.waitFor({timeout:6000});
   assert.deepEqual(await fields.evaluateAll((inputs:HTMLInputElement[])=>inputs.map(item=>Number(item.value))),savedCounts);
   assert.equal(await confirm.isEnabled(),false);
   const single=page.getByText('Check one option at a time');
   const all=page.getByText('Check all options together');
   const warning=page.getByRole('dialog',{name:'Leave without saving?'});
   for(const width of [390,820,1180,1366,1440]){
    await page.setViewportSize({width,height:900});
    await fields.first().fill('16');
    await single.click();
    await warning.waitFor({timeout:3000});
    await page.keyboard.press('Escape');
    assert.equal(await fields.first().inputValue(),'16');
    await single.click();
    await warning.getByRole('button',{name:'Leave without saving'}).click();
    const count=page.getByLabel('How many can you sell now?');
    await count.fill('21');
    await all.click();
    await warning.getByRole('button',{name:'Go back'}).click();
    assert.equal(await count.inputValue(),'21');
    await all.click();
    await warning.getByRole('button',{name:'Leave without saving'}).click();
    assert.equal(await fields.first().inputValue(),String(savedCounts[0]));
    assert.equal(moves.length,0);
   }
   await single.click();
   await all.click();
   await consent.check();
   await fields.nth(0).fill('1.5');
   assert.equal(await consent.isChecked(),false);
   await consent.check();
   assert.equal(await confirm.isEnabled(),false);
   await fields.nth(0).fill('5');
   await fields.nth(1).fill('0');
   assert.equal(await confirm.isEnabled(),false);
   await consent.check();
   for(const width of [390,1440]){
    await page.setViewportSize({width,height:900});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
    if(process.env.HB_PRODUCT_SCREENSHOTS)await page.screenshot({path:process.env.HB_PRODUCT_SCREENSHOTS+'/checked-stock-'+width+'.png',fullPage:true});
   }
   const events=()=>f.sqlite.prepare("SELECT count(*) n FROM offer_stock_events WHERE offer_id LIKE 'cup.%'").get()?.n;
   assert.equal(events(),0);
   await confirm.click();
   await page.getByText('Saved all 5 counts.',{exact:false}).waitFor({timeout:6000});
   await page.getByLabel('Choose an option',{exact:true}).waitFor({timeout:6000});
   assert.equal(await confirm.count(),0);
   assert.equal(events(),5);
   const body=moves[0];
   assert.equal(body.action,'confirm_starting_stock');
   const post=(payload:Record<string,unknown>)=>api.POST(new Request('http://localhost:3018/api/seller/product-availability',{
     method:'POST',headers:{origin:'http://localhost:3018','Content-Type':'application/json','X-Hastabazaar-Actor':'registered-owner'},body:JSON.stringify(payload)}));
   assert.equal((await post(body)).status,200);
   const outcome=await (await import('../lib/products/command-outcomes')).readProductCommandOutcome(f.db,'registered-owner','seller',
    {kind:'availability',action:'confirm_starting_stock',sourceId:view.productId,requestId:String(body.requestId)});
   assert.equal(outcome.status,'recorded');
   assert.equal((await post({...body,requestId:crypto.randomUUID()})).status,409);
   assert.equal((await post({...body,independentStockConfirmed:false,requestId:crypto.randomUUID()})).status,400);
   assert.equal(events(),5);
   assert.deepEqual(f.sqlite.prepare("SELECT offer_id,available FROM offer_stock WHERE offer_id LIKE 'cup.%' ORDER BY offer_id").all()
    .map(row=>[row.offer_id,row.available]),[['cup.black',0],['cup.blue',3],['cup.green',5],['cup.white',1],['cup.yellow',5]]);
   await page.reload();
   await page.getByLabel('Choose an option',{exact:true}).waitFor();
   assert.equal(await confirm.count(),0);
   assert.deepEqual(errors,[]);
   return;
  }
  await page.getByLabel('Choose an option',{exact:true}).selectOption('cup.single:one');
  assert.match(await page.locator('select option:checked').innerText(),/Pack · One cup/);
  await page.getByText('You entered 7 when you applied.',{exact:false}).waitFor();
  assert.equal(await page.getByLabel('How many can you sell now?').inputValue(),'7');
  const countInput=page.getByLabel('How many can you sell now?');
  assert.equal(await page.getByRole('link',{name:'See your shop checklist'}).getAttribute('href'),'/seller/registration#shop-checklist-title');
  assert.equal(await page.getByText('Customers can see this product but can’t order it yet.').isVisible(),true);
  const reasons=page.getByText('What’s holding up orders?',{exact:true});
  await reasons.click();
  await page.locator('summary').filter({hasText:'Full details'}).click();
  assert.ok(await page.getByRole('link',{name:'View this step'}).count()>0);
  await reasons.click();
  const counted=page.getByLabel('I counted only this option.',{exact:false});
  const saveCount=page.getByRole('button',{name:'Confirm available stock',exact:true});
  const stockReason=page.getByLabel('Stock reason',{exact:true});
  assert.equal(await stockReason.inputValue(),'First stock count');
  assert.equal(await stockReason.isVisible(),false,'First counts do not need a second reason');
  assert.equal(await page.getByLabel('Why are you making this change?').isVisible(),false);
  assert.equal(await page.getByText('Tick the box to save this count.',{exact:true}).isVisible(),true);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(process.env.HB_PRODUCT_SCREENSHOTS)await page.screenshot({path:process.env.HB_PRODUCT_SCREENSHOTS+'/stock-start-mobile.png',fullPage:true});
  assert.equal(await counted.isChecked(),false);
  assert.equal(await saveCount.isEnabled(),false);
  await counted.check();
  assert.equal(await saveCount.isEnabled(),true);
  await countInput.fill('5');
  assert.equal(await counted.isChecked(),false);
  await counted.check();
  assert.equal(await saveCount.isEnabled(),true);
  await page.getByLabel('Choose an option',{exact:true}).selectOption('cup.pair:two');
  assert.equal(await countInput.inputValue(),'9');
  assert.equal(await stockReason.inputValue(),'First stock count');
  assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM offer_stock WHERE offer_id LIKE 'cup.%'").get()?.n,0);
  assert.equal(await counted.isChecked(),false);
  assert.equal(await saveCount.isEnabled(),false);
  await page.getByLabel('Choose an option',{exact:true}).selectOption('cup.single:one');
  assert.equal(await countInput.inputValue(),'7');
  await countInput.fill('5');
  await counted.check();
  const editReason=page.locator('summary').filter({hasText:'First stock count'});
  await editReason.focus();
  await page.keyboard.press('Enter');
  assert.equal(await stockReason.isVisible(),true);
  await stockReason.clear();
  assert.equal(await saveCount.isEnabled(),false);
  assert.equal(await page.getByText(/Pick a reason or write at least 10 characters/).isVisible(),true);
  await page.getByText('Pause, stop or resume sales',{exact:true}).click();
  assert.equal(await page.getByLabel('Why are you making this change?').inputValue(),'');
  await page.getByLabel('Why are you making this change?').fill('Temporary listing pause');
  assert.equal(await saveCount.isEnabled(),false,'A listing reason must never count as the stock reason');
  await page.getByLabel('Why are you making this change?').clear();
  await stockReason.fill('too short');
  assert.equal(await saveCount.isEnabled(),false);
  await page.getByRole('button',{name:'First stock count',exact:true}).click();
  assert.equal(await saveCount.isEnabled(),true);
  assert.equal(await page.getByRole('button',{name:'Pause new orders',exact:true}).isEnabled(),false);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);
  await page.setViewportSize({width:1280,height:900});
  await saveCount.click();
  await page.getByText('5 available · 0 set aside for orders',{exact:true}).waitFor();
  assert.equal(f.sqlite.prepare("SELECT available FROM offer_stock WHERE offer_id='cup.single:one'").get()!.available,5);
  assert.equal(f.sqlite.prepare("SELECT reason FROM offer_stock_events WHERE offer_id='cup.single:one'").get()!.reason,'First stock count');
  assert.equal(await stockReason.inputValue(),'Stock recount');
  assert.equal(await counted.isChecked(),false);
  assert.equal(await page.getByRole('button',{name:'Pause this option',exact:true}).isEnabled(),false);
  await page.getByRole('button',{name:'Check next option',exact:true}).click();
  assert.equal(await countInput.inputValue(),'9');
  assert.equal(await counted.isChecked(),false);
  await page.setViewportSize({width:390,height:844});
  await page.reload();
  await page.getByLabel('Choose an option',{exact:true}).selectOption('cup.single:one');
  assert.equal(await countInput.inputValue(),'','Never offer the old submitted stock again after saving the first count');
  await page.getByText('5 available · 0 set aside for orders',{exact:true}).waitFor();
  assert.equal(await countInput.isVisible(),true);
  const saveUpdate=page.getByRole('button',{name:'Save stock',exact:true});
  assert.equal(await saveUpdate.isEnabled(),false);
  await page.getByRole('button',{name:'Add stock',exact:true}).click();
  const received=page.getByLabel('How many are you adding?');
  await received.fill('999999996');
  await counted.check();
  assert.equal(await saveUpdate.isEnabled(),false);
  await received.fill('1');
  assert.equal(await counted.isChecked(),false);
  assert.equal(await saveUpdate.isEnabled(),false);
  await page.getByText('5 + 1 = 6 available after saving.',{exact:true}).waitFor();
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(process.env.HB_PRODUCT_SCREENSHOTS)await page.screenshot({path:process.env.HB_PRODUCT_SCREENSHOTS+'/stock-add-mobile.png',fullPage:true});
  await counted.check();await saveUpdate.click();
  await page.getByText('6 available · 0 set aside for orders',{exact:true}).waitFor();
  assert.equal(f.sqlite.prepare("SELECT reason FROM offer_stock_events WHERE offer_id='cup.single:one' AND available_delta=1").get()?.reason,'New stock received');
  await page.setViewportSize({width:1280,height:900});
  await page.getByRole('button',{name:'Set to zero'}).click();
  assert.equal(await countInput.inputValue(),'0');
  assert.equal(await counted.isChecked(),false);
  await page.getByText('Customers won’t be able to order this option.').waitFor();
  await counted.check();await saveUpdate.click();
  await page.getByText('0 available · 0 set aside for orders',{exact:true}).waitFor();
  await countInput.fill('6');
  await page.locator('summary').filter({hasText:'Stock recount'}).click();
  await stockReason.fill('Count six independent fictional cups, excluding other allocations.');
  if(process.env.HB_PRODUCT_SCREENSHOTS)await page.screenshot({path:process.env.HB_PRODUCT_SCREENSHOTS+'/stock-total-desktop.png',fullPage:true});
  await counted.check();await saveUpdate.click();
  await page.getByText('6 available · 0 set aside for orders',{exact:true}).waitFor();
  await page.getByLabel('Choose an option',{exact:true}).selectOption('cup.pair:two');assert.equal(await stockReason.isVisible(),false);await page.getByLabel('How many can you sell now?').fill('0');await page.getByLabel('I counted only this option.',{exact:false}).check();await page.getByRole('button',{name:'Confirm available stock',exact:true}).click();await page.getByText('0 available · 0 set aside for orders',{exact:true}).waitFor();
  const hide=page.getByRole('button',{name:'Hide product',exact:true});
  assert.equal(await hide.count(),0,'Another option still has stock');
  await page.getByLabel('Choose an option',{exact:true}).selectOption('cup.single:one');
  await page.getByRole('button',{name:'Set to zero'}).click();
  await counted.check();await saveUpdate.click();
  await hide.waitFor({timeout:8000});
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  if(process.env.HB_PRODUCT_SCREENSHOTS)await page.screenshot({path:process.env.HB_PRODUCT_SCREENSHOTS+'/stock-sold-out.png',fullPage:true});
  await hide.click();
  await page.getByText('You hid this product. Adding stock won’t show it again.').waitFor({timeout:8000});
  await page.reload();
  await page.getByLabel('Choose an option',{exact:true}).selectOption('cup.single:one');
  await countInput.fill('6');await counted.check();await saveUpdate.click();
  await page.getByText('6 available · 0 set aside for orders',{exact:true}).waitFor();
  assert.equal(await page.getByText('You hid this product. Adding stock won’t show it again.').isVisible(),true);
  await page.getByRole('button',{name:'Back in stock',exact:true}).click();
  const restore=page.getByRole('button',{name:'Restore my listing',exact:true});
  assert.equal(await restore.isEnabled(),false);
  await page.getByLabel('I checked the latest approved product',{exact:false}).check();
  await restore.click();
  await page.getByText('You paused new orders.',{exact:true}).waitFor({timeout:8000});
  await page.getByLabel('Choose an option',{exact:true}).selectOption('cup.pair:two');
  await page.getByText('Move stock between options',{exact:true}).click();await page.getByLabel('Packs to take out').fill('4');
  const add=page.getByLabel('Packs to add');
  const move=page.getByRole('button',{name:'Move stock',exact:true});
  const sameItems=page.getByLabel('I’m moving the same items.',{exact:false});
  await add.fill('3');
  assert.equal(await page.getByText('Both sides must have the same total. Check the pack sizes.').isVisible(),true);
  await sameItems.check();
  await page.getByLabel('Why are you moving stock?').fill('Move these four existing single cups into two pairs without creating new goods.');
  assert.equal(await move.isEnabled(),false);
  await add.fill('2');
  assert.equal(await sameItems.isChecked(),false);
  assert.equal(await move.isEnabled(),false);
  await sameItems.check();
  await move.click();
  await page.getByRole('button',{name:'Try the same move again'}).waitFor();await page.reload();
  await page.getByRole('button',{name:'Check if the move was saved'}).waitFor();
  assert.equal(await page.getByRole('button',{name:'Try the same move again'}).count(),0);
  await page.getByRole('button',{name:'Check if the move was saved'}).click();
  await page.getByText('Your earlier change was saved. You don’t need to send it again.',{exact:true}).waitFor();
  await page.getByRole('button',{name:'Check if the move was saved'}).waitFor({state:'hidden'});
  assert.equal(await page.getByLabel('Packs to add').isVisible(),true,'Keep the result in view after recovery');
  assert.equal(moves.length,1,'Reload verifies the native transfer receipt without moving the same physical goods again');assert.equal(f.sqlite.prepare("SELECT available FROM offer_stock WHERE offer_id='cup.single:one'").get()!.available,2);assert.equal(f.sqlite.prepare("SELECT available FROM offer_stock WHERE offer_id='cup.pair:two'").get()!.available,2);assert.equal(f.sqlite.prepare("SELECT COUNT(*) AS n FROM offer_stock_events WHERE kind IN ('moved_out','moved_in')").get()!.n,2);assert.equal((await getProductWorkspace(f.db,'registered-owner',f.attached.id)).versionId,f.attached.versionId);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);await mkdir('artifacts',{recursive:true});await page.screenshot({path:(process.env.HB_PRODUCT_SCREENSHOTS??'artifacts')+'/t18-stock-transfer-mobile.png',fullPage:true});assert.deepEqual(errors,[]);
 }finally{await browser?.close();f.dispose();}
});

void test('actual existing-product screens recover workspace and file-copy acknowledgements without replacing the original or later private work',{timeout:240000},async()=>{
 const f=await productPublicationFixture('',Date.now()-20_000);let browser;try{
  globalThis.publicationBrowserDb=f.db;globalThis.publicationBrowserActor='registered-owner';const sharp=sharpImport as SharpConstructor,original=new Uint8Array(await sharp({create:{width:64,height:48,channels:3,background:'#bcb3a8'}}).png().toBuffer()).buffer,stored=new Map<string,{bytes:ArrayBuffer;customMetadata:Record<string,string>}>([['legacy/browser-cup.png',{bytes:original,customMetadata:{}}]]);let puts=0;
  globalThis.publicationBrowserMedia={async get(key:string){const row=stored.get(key);return row?{body:new Blob([row.bytes]).stream(),size:row.bytes.byteLength,customMetadata:row.customMetadata}:null;},async head(key:string){const row=stored.get(key);return row?{size:row.bytes.byteLength,customMetadata:row.customMetadata}:null;},async put(key:string,bytes:ArrayBuffer,options:{customMetadata:Record<string,string>}){puts++;stored.set(key,{bytes,customMetadata:options.customMetadata});throw new Error('Fictional lost object acknowledgement.');}} as unknown as R2Bucket;
  f.sqlite.exec("INSERT INTO products(id,seller_id,category_id,slug,sku,name_en,description_en,price_paisa,inventory_quantity,producer,materials,status,created_at,updated_at) VALUES('old-browser-product','registered','cups','old-browser-cup','OLD-BROWSER-SKU','Observed old cup','Recorded old description',80000,7,'Fictional maker','Clay','published',1,1)");f.sqlite.prepare("INSERT INTO product_media(id,product_id,object_key,original_name,mime_type,size_bytes,alt_en,sort_order,created_at) VALUES('old-browser-photo','old-browser-product','legacy/browser-cup.png','browser-cup.png','image/png',?,'Fictional original image',0,1)").run(original.byteLength);
  const legacy=await import('../app/api/seller/product-intakes/legacy/route'),workspace=await import('../app/api/seller/product-intakes/workspace/route'),availability=await import('../app/api/seller/product-availability/route');
  const bundle=await build({stdin:{sourcefile:'legacy-browser.tsx',resolveDir:process.cwd(),loader:'tsx',contents:`import React,{useState}from'react';import{createRoot}from'react-dom/client';import{ProductLegacyStart}from'./components/seller/product-legacy-start';import{ProductLegacySource}from'./components/seller/product-legacy-source';async function saved(){return(await fetch('/api/seller/product-intakes/workspace?draftId='+new URL(location.href).searchParams.get('draftId'))).json();}function Source({initial}){const[work,setWork]=useState(initial);async function refresh(){setWork(await saved());}return <ProductLegacySource work={work} mediaIds={work.mediaIds} onRecorded={refresh} onAttach={async id=>{const current=await saved();const response=await fetch('/api/seller/product-intakes/workspace',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'save',requestId:crypto.randomUUID(),expectedRevision:String(current.revision),draftId:current.id,categoryId:current.categoryId,answers:current.answers,offers:current.offers,mediaIds:[...current.mediaIds.filter(value=>value!==id),id],privateReview:current.privateReview,formContext:current.formContext})});if(!response.ok)throw new Error('Attachment save not confirmed.');await refresh();}}/>;}function Start({initial}){const[source,setSource]=useState(initial);window.__refreshLegacyStart=async()=>setSource(await(await fetch('/api/seller/product-intakes/legacy?productId=old-browser-product')).json());return <section data-legacy-fingerprint={source.sourceFingerprint}><ProductLegacyStart actorId="registered-owner" initial={source}/></section>;}async function start(){const root=createRoot(document.getElementById('root'));root.render(<main className="mx-auto max-w-4xl p-4">{location.pathname==='/legacy-start'?<Start initial={await(await fetch('/api/seller/product-intakes/legacy?productId=old-browser-product')).json()}/>:<Source initial={await saved()}/>}</main>);}void start();`},plugins:[publicationFramework],bundle:true,write:false,platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"production"'}}),css=await postcss([tailwind()]).process((await readFile('app/globals.css','utf8')).replace("@import 'tailwindcss';","@import 'tailwindcss' source(none);\n@source '../components';\n@source '../app';\n@source '../hooks';\n@source '../lib';\n@source inline('mx-auto max-w-5xl max-w-4xl p-4 p-5');"),{from:'app/globals.css'}),runtime=await import(process.env.PLAYWRIGHT_MODULE??'playwright');browser=await runtime.chromium.launch({headless:true,executablePath:process.env.CHROME_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  const page=await browser.newPage({viewport:{width:390,height:844},timezoneId:'Asia/Kathmandu'}),errors:string[]=[],writes:Record<string,unknown>[]=[];let loseOpen=true,loseCopy=true;page.on('pageerror',(error:Error)=>errors.push(error.message));await page.route('**/*',async(route:Route)=>{const request=route.request(),url=new URL(request.url()),path=url.pathname;try{
   if(!['localhost','127.0.0.1'].includes(url.hostname))throw new Error('Unexpected external request: '+url.origin);if(path==='/legacy-start'||path==='/seller/products/new')return route.fulfill({contentType:'text/html',body:'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>'});if(path==='/app.js')return route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text});if(path==='/style.css')return route.fulfill({contentType:'text/css',body:css.css});
   if(await productOutcomeRoute(route))return;const handler=path==='/api/seller/product-intakes/legacy'?legacy:path==='/api/seller/product-intakes/workspace'?workspace:path==='/api/seller/product-availability'?availability:null;if(!handler)throw new Error('Unintercepted request: '+path);const payload=request.method()==='POST'?request.postDataJSON():null;if(payload)writes.push(structuredClone(payload));const native=new Request(request.url(),{method:request.method(),headers:{...request.headers(),...(payload?{origin:'http://localhost:3018'}:{})},...(payload?{body:request.postData()!}:{})}),response=payload?await handler.POST(native):await handler.GET(native);
   if(payload?.action==='open_existing'&&response.ok&&loseOpen){loseOpen=false;return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Fictional lost workspace acknowledgement.'})});}
   if(payload?.action==='reuse_file'&&response.ok&&loseCopy){loseCopy=false;const work=await getProductWorkspace(f.db,'registered-owner',String(payload.draftId));await saveProductWorkspace(f.db,{...f.ctx,requestId:'later-private-browser-edit',expectedRevision:String(work.revision),now:f.now+30},{draftId:work.id,sellerId:'registered',categoryId:work.categoryId,answers:{...work.answers,nameEn:'Later private B survives file recovery'},offers:work.offers,mediaIds:[],privateReview:work.privateReview});return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Fictional lost file-copy acknowledgement.'})});}
   return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
  }catch(error){errors.push(String(error));return route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:String(error)})});}});
  await page.goto('http://localhost:3018/legacy-start');await page.getByLabel('Retain this observed record and open my private workspace for comparison.').check();const beforeFingerprint=(await inspectLegacyProduct(f.db,'registered-owner','old-browser-product')).sourceFingerprint;f.sqlite.prepare("UPDATE products SET inventory_quantity=8 WHERE id='old-browser-product'").run();const currentFingerprint=(await inspectLegacyProduct(f.db,'registered-owner','old-browser-product')).sourceFingerprint;assert.notEqual(currentFingerprint,beforeFingerprint);await page.evaluate(()=>window.__refreshLegacyStart());await page.waitForFunction((value:string)=>document.querySelector('[data-legacy-fingerprint]')?.getAttribute('data-legacy-fingerprint')===value,currentFingerprint);assert.equal(await page.getByLabel('Retain this observed record and open my private workspace for comparison.').isChecked(),false,'Old confirmation silently adopted a fresh native source fingerprint');await page.getByLabel('Retain this observed record and open my private workspace for comparison.').check();await page.getByRole('button',{name:'Open private workspace',exact:true}).click();await page.getByRole('button',{name:'Retry same workspace request'}).waitFor();await page.reload();await page.getByRole('button',{name:'Retry same workspace request'}).click();await page.getByRole('heading',{name:'Retained original product'}).waitFor();await page.getByRole('button',{name:'Use retained file',exact:true}).click();await page.getByRole('button',{name:'Retry same file reuse'}).waitFor();await page.reload();await page.getByRole('button',{name:'Retry same file reuse'}).click();await page.getByText('Attached to this private draft.',{exact:true}).waitFor();
  for(const action of ['open_existing','reuse_file']){const attempts=writes.filter(write=>write.action===action);assert.equal(attempts.length,1,'Reload checks the exact native receipt instead of replaying private fields');}const draftId=new URL(page.url()).searchParams.get('draftId')!,current=await getProductWorkspace(f.db,'registered-owner',draftId);assert.equal(current.answers.nameEn,'Later private B survives file recovery');assert.equal(current.mediaIds.length,1);assert.equal(current.legacy?.observed.inventory_quantity,8,'The explicit comparison must retain the actual latest observed source');assert.equal(current.legacy?.media[0].uploadId,current.mediaIds[0]);assert.equal(puts,1);assert.equal(stored.size,2);assert.deepEqual(stored.get('legacy/browser-cup.png')!.bytes,original);assert.equal(f.sqlite.prepare("SELECT name_en FROM products WHERE id='old-browser-product'").get()!.name_en,'Observed old cup');assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM product_legacy_observations').get()!.n,1);assert.match(await page.getByRole('link',{name:'Read earlier submitted answers and inventory history'}).getAttribute('href')??'',/\/seller\/products\/[^/]+\/answers$/);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);await mkdir('artifacts',{recursive:true});await page.screenshot({path:(process.env.HB_PRODUCT_SCREENSHOTS??'artifacts')+'/t18-legacy-file-recovery-mobile.png',fullPage:true});assert.deepEqual(errors,[]);
 }finally{await browser?.close();f.dispose();}
});

void test('actual priority report and review screens recover uncertain actions and expose the same owner-safe next update',{timeout:240000},async()=>{
 const f=await productPublicationFixture('',Date.now()-20_000);let browser;try{
  const review=await getProductPublicationReview(f.db,'reviewer',f.sent.caseId);await reviewProductPublication(f.db,{actorId:'reviewer',requestId:'browser-priority-publish',expectedRevision:String(review.revision),now:f.now+4},{caseId:f.sent.caseId,versionId:review.candidate.versionId,expectedCaseRevision:String(review.caseRevision),action:'approve_and_publish',reason:'Review the actual fictional cup before reporting a later safety concern.',checks:{sameItem:true,accurateCover:true,eligibilityEvidence:[]}});globalThis.publicationBrowserDb=f.db;globalThis.publicationBrowserActor='registered-owner';const owner=await import('../app/api/seller/product-concerns/route'),staff=await import('../app/api/admin/product-concerns/route');
  const bundle=await build({stdin:{sourcefile:'priority-browser.tsx',resolveDir:process.cwd(),loader:'tsx',contents:`import React from'react';import{createRoot}from'react-dom/client';import{ProductConcernReport}from'./components/products/product-concern-report';import{ProductConcernCase}from'./components/products/product-concern-case';async function start(){const scope=location.pathname.startsWith('/admin/')?'admin':'seller',report=location.pathname==='/priority-report',id=report?new URL(location.href).searchParams.get('productId'):location.pathname.split('/').pop(),view=await(await fetch('/api/'+scope+'/product-concerns?'+(report?'productId=':'caseId=')+encodeURIComponent(id))).json();createRoot(document.getElementById('root')).render(<main className="mx-auto max-w-4xl p-4">{report?<ProductConcernReport initial={view} scope={scope}/>:<ProductConcernCase initial={view} scope={scope}/>}</main>);}void start();`},plugins:[publicationFramework],bundle:true,write:false,platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"production"'}}),css=await postcss([tailwind()]).process((await readFile('app/globals.css','utf8')).replace("@import 'tailwindcss';","@import 'tailwindcss' source(none);\n@source '../components';\n@source '../app';\n@source '../hooks';\n@source '../lib';\n@source inline('mx-auto max-w-5xl max-w-4xl p-4 p-5');"),{from:'app/globals.css'}),runtime=await import(process.env.PLAYWRIGHT_MODULE??'playwright');browser=await runtime.chromium.launch({headless:true,executablePath:process.env.CHROME_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  const page=await browser.newPage({viewport:{width:390,height:844},timezoneId:'Asia/Kathmandu'}),errors:string[]=[],writes:Record<string,unknown>[]=[],wireBodies:string[]=[],outcomeReads:string[]=[];let loseReport=true,loseTriage=true,failBeforeTriage=false;page.on('pageerror',(error:Error)=>errors.push(error.message));await page.route('**/*',async(route:Route)=>{const request=route.request(),url=new URL(request.url()),path=url.pathname;try{
   if(!['localhost','127.0.0.1'].includes(url.hostname))throw new Error('Unexpected external request: '+url.origin);if(path==='/priority-report'||/^\/(seller|admin)\/products\/concerns\/[^/]+$/.test(path))return route.fulfill({contentType:'text/html',body:'<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>'});if(path==='/app.js')return route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text});if(path==='/style.css')return route.fulfill({contentType:'text/css',body:css.css});if(path.endsWith('/product-command-outcomes'))outcomeReads.push(request.url());if(await productOutcomeRoute(route))return;const handler=path==='/api/seller/product-concerns'?owner:path==='/api/admin/product-concerns'?staff:null;if(!handler)throw new Error('Unintercepted fixture request: '+path);const payload=request.method()==='POST'?request.postDataJSON():null;if(payload)writes.push(structuredClone(payload));if(payload)wireBodies.push(request.postData()??'');if(payload?.action==='triage'&&failBeforeTriage){failBeforeTriage=false;return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Fictional request interruption before commit.'})});}const native=new Request(request.url(),{method:request.method(),headers:{...request.headers(),...(payload?{origin:'http://localhost:3018'}:{})},...(payload?{body:request.postData()!}:{})}),response=payload?await handler.POST(native):await handler.GET(native);if(payload?.action==='report'&&response.ok&&loseReport){loseReport=false;return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Fictional lost report acknowledgement.'})});}if(payload?.action==='triage'&&response.ok&&loseTriage){loseTriage=false;return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Fictional lost triage acknowledgement.'})});}return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});
  }catch(error){errors.push(String(error));return route.fulfill({status:500,contentType:'application/json',body:JSON.stringify({error:String(error)})});}});
  await page.goto('http://localhost:3018/priority-report?productId='+review.productId);await page.getByRole('heading',{name:'Product concerns',exact:true}).waitFor();await page.getByLabel('Concern',{exact:true}).selectOption('safety');await page.getByLabel('What needs checking?',{exact:true}).fill('Check the current care instructions against the actual cup before more orders.');await page.getByRole('button',{name:'Send priority report'}).click();await page.getByRole('button',{name:'Retry same priority report'}).waitFor();await page.reload();await page.getByRole('button',{name:'Retry same priority report'}).click();await page.getByRole('link',{name:'Safety concern',exact:true}).click();await page.getByRole('heading',{name:'Priority product review'}).waitFor();assert.equal(await page.getByRole('button',{name:'Record priority case update'}).count(),0);const caseId=new URL(page.url()).pathname.split('/').pop()!;
  globalThis.publicationBrowserActor='reviewer';await page.goto('http://localhost:3018/admin/products/concerns/'+caseId);await page.getByLabel('Responsible reviewer',{exact:true}).selectOption('reviewer');await page.getByLabel('Independent backup',{exact:true}).selectOption('delegate');const future=nepalDateTimeInput(Date.now()+3_600_000);await page.getByLabel('Next update (Nepal time)',{exact:true}).fill(future);await page.getByLabel('Finding and next step for the owner',{exact:true}).fill('Review the current instructions with the owner and provide the stated next update.');await page.getByLabel('I checked the actual finding and the availability of the people assigned.',{exact:false}).check();await page.getByRole('button',{name:'Record priority case update'}).click();await page.getByRole('button',{name:'Retry same case update'}).waitFor();await page.reload();await page.getByRole('button',{name:'Retry same case update'}).click();await page.getByRole('button',{name:'Retry same case update'}).waitFor({state:'hidden'});await page.getByText('Current eligible backup recorded',{exact:true}).waitFor();
  for(const action of ['report','triage']){const attempts=writes.filter(write=>write.action===action);assert.equal(attempts.length,1,'Reload checks the exact native receipt instead of replaying private fields');}assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM product_priority_events').get()!.n,2);assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM product_availability_events').get()!.n,0);
  failBeforeTriage=true;const unsaved='Keep this uncommitted finding visible after a competing case update.';await page.getByLabel('Finding and next step for the owner',{exact:true}).fill(unsaved);await page.getByLabel('I checked the actual finding and the availability of the people assigned.',{exact:false}).check();await page.getByRole('button',{name:'Record priority case update'}).click();await page.getByRole('button',{name:'Retry same case update'}).waitFor();const interrupted=writes.at(-1)!,interruptedWire=wireBodies.at(-1)!;const concurrent=await staff.POST(new Request('http://localhost:3018/api/admin/product-concerns',{method:'POST',headers:{origin:'http://localhost:3018','content-type':'application/json'},body:JSON.stringify({...interrupted,requestId:'priority-browser-concurrent',note:'Another actual reviewer recorded this current shared case finding.'})}));assert.equal(concurrent.status,200,await concurrent.text());assert.equal(await page.getByLabel('Finding and next step for the owner',{exact:true}).inputValue(),unsaved);await page.getByRole('button',{name:'Retry same case update'}).click();await page.getByRole('status').filter({hasText:/changed|current|revision|version/i}).waitFor();assert.equal(await page.getByRole('button',{name:'Retry same case update'}).count(),1,'A later409 cleared a prior unknown request');assert.equal(wireBodies.at(-1),interruptedWire,'The retained retry changed its original wire body');assert.deepEqual(writes.at(-1),interrupted);const marker=await page.evaluate(()=>Object.values(sessionStorage).map(value=>JSON.parse(value)));assert.equal(marker.length,1);assert.equal(marker[0].requestId,interrupted.requestId);assert.equal(marker[0].action,'triage');assert.equal(marker[0].sourceId,caseId);assert.doesNotMatch(JSON.stringify(marker),/Keep this uncommitted|note|nextUpdateAt|coverageConfirmed/);const beforeReadWrites=writes.length,beforeReads=outcomeReads.length;await page.getByRole('button',{name:'Check original saved outcome',exact:true}).click();await page.getByRole('status').filter({hasText:'No recorded result is visible yet'}).waitFor();assert.equal(writes.length,beforeReadWrites,'Outcome checking resubmitted private fields');assert.equal(outcomeReads.length,beforeReads+1);assert.equal(new URL(outcomeReads.at(-1)!).searchParams.get('requestId'),interrupted.requestId);assert.equal(await page.getByRole('button',{name:'Retry same case update'}).count(),1);await page.getByRole('button',{name:'Refresh shared case',exact:true}).click();await page.getByText('Another actual reviewer recorded this current shared case finding.',{exact:true}).waitFor();assert.equal(await page.getByLabel('Finding and next step for the owner',{exact:true}).inputValue(),unsaved);assert.equal(await page.getByRole('checkbox').isChecked(),false);assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM product_priority_events').get()!.n,3);
  globalThis.publicationBrowserActor='registered-owner';await page.goto('http://localhost:3018/seller/products/concerns/'+caseId);await page.getByText('Current eligible backup recorded',{exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'Record priority case update'}).count(),0);await page.getByText('Facts retained with this report',{exact:true}).click();await page.getByText('Recorded selling price: NPR 800.00',{exact:true}).waitFor();assert.equal((await listNotifications(f.db,'registered-owner',100,'seller')).filter(row=>row.relatedType==='product_priority').length,1);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);await mkdir('artifacts',{recursive:true});await page.screenshot({path:(process.env.HB_PRODUCT_SCREENSHOTS??'artifacts')+'/t18-priority-case-owner-mobile.png',fullPage:true});assert.deepEqual(errors,[]);
 }finally{await browser?.close();f.dispose();}
});

void test('actual retained-stock mapping recovers its committed receipt after reload without remapping goods',{timeout:180000},async()=>{
 const f=await productPublicationFixture('',Date.now()-20_000);let browser;try{
  globalThis.publicationBrowserDb=f.db;globalThis.publicationBrowserActor='reviewer';
  f.sqlite.exec("INSERT INTO products(id,seller_id,category_id,slug,sku,name_en,description_en,price_paisa,inventory_quantity,producer,materials,status,created_at,updated_at) VALUES('old-map-product','registered','cups','old-map-cup','OLD-MAP-SKU','Observed old cup','Recorded old description',80000,7,'Fictional maker','Clay','published',1,1)");
  const source=await inspectLegacyProduct(f.db,'registered-owner','old-map-product'),opened=await openLegacyProductWorkspace(f.db,{...f.ctx,requestId:'mapping-browser-workspace'},{productId:'old-map-product',sourceFingerprint:source.sourceFingerprint,retainObserved:true});
  f.sqlite.prepare("INSERT INTO product_intake_media(id,draft_id,owner_id,request_id,object_key,mime_type,size_bytes,original_name,content_digest,state,created_at,completed_at) VALUES('legacy-map-photo',?,'registered-owner','legacy-map-image','private/legacy-map.png','image/png',100,'legacy-map.png','fixture-digest','ready',1,1)").run(opened.id);
  const input={...f.input,draftId:opened.id,mediaIds:['legacy-map-photo'],offers:{axes:[],offers:[{...f.input.offers.offers[0],id:'legacy-map-cup',mediaId:'legacy-map-photo'}]}},saved=await saveProductWorkspace(f.db,{...f.ctx,requestId:'mapping-browser-details',expectedRevision:String(opened.revision)},input),sent=await submitProductIntake(f.db,{...f.ctx,requestId:'mapping-browser-submitted',expectedRevision:String(saved.revision)},{draftId:saved.id,versionId:saved.versionId,intent:'review',note:''}),admin=await import('../app/api/admin/product-publications/route'),beforeMapping=await getProductPublicationReview(f.db,'reviewer',sent.caseId);
  const bundle=await build({stdin:{sourcefile:'legacy-mapping-browser.tsx',resolveDir:process.cwd(),loader:'tsx',contents:`import React,{useState}from'react';import{createRoot}from'react-dom/client';import{ProductLegacyStockMapping}from'./components/admin/product-legacy-stock-mapping';const id=new URL(location.href).searchParams.get('caseId');async function read(){return(await(await fetch('/api/admin/product-publications?caseId='+id)).json());}function App({initial}){const[view,setView]=useState(initial);return<main className="mx-auto max-w-3xl p-4"><h1>Retained stock review</h1>{view.inventoryMapped&&<p>Physical inventory is mapped.</p>}<ProductLegacyStockMapping view={view} caseId={id} disabled={false} onRecorded={async()=>setView(await read())}/></main>;}read().then(initial=>createRoot(document.getElementById('root')).render(<App initial={initial}/>));`},plugins:[publicationFramework],bundle:true,write:false,platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"production"'}}),css=await postcss([tailwind()]).process((await readFile('app/globals.css','utf8')).replace("@import 'tailwindcss';","@import 'tailwindcss' source(none);\n@source '../components';\n@source '../app';\n@source '../hooks';\n@source '../lib';\n@source inline('mx-auto max-w-5xl max-w-4xl p-4 p-5');"),{from:'app/globals.css'}),runtime=await import(process.env.PLAYWRIGHT_MODULE??'playwright');browser=await runtime.chromium.launch({headless:true,executablePath:process.env.CHROME_PATH??'C:/Program Files/Google/Chrome/Application/chrome.exe'});
  const page=await browser.newPage({viewport:{width:390,height:844}}),errors:string[]=[],writes:Record<string,unknown>[]=[];let lose=true;page.setDefaultTimeout(15000);page.on('pageerror',(error:Error)=>errors.push(error.message));await page.route('**/*',async(route:Route)=>{const request=route.request(),url=new URL(request.url());try{if(url.hostname!=='localhost')throw new Error('Unexpected destination.');if(url.pathname==='/mapping')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/style.css"><div id="root"></div><script src="/app.js"></script>'});if(url.pathname==='/app.js')return route.fulfill({contentType:'text/javascript',body:bundle.outputFiles[0].text});if(url.pathname==='/style.css')return route.fulfill({contentType:'text/css',body:css.css});if(await productOutcomeRoute(route))return;if(url.pathname!=='/api/admin/product-publications')throw new Error('Unintercepted fixture request.');const payload=request.method()==='POST'?request.postDataJSON():null;if(payload)writes.push(structuredClone(payload));const native=new Request(request.url(),{method:request.method(),headers:{...request.headers(),...(payload?{origin:'http://localhost:3018'}:{})},...(payload?{body:request.postData()!}:{})}),response=payload?await admin.POST(native):await admin.GET(native);if(payload&&response.ok&&lose){lose=false;return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Fictional lost mapping acknowledgement.'})});}return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:await response.text()});}catch(error){errors.push(String(error));return route.fulfill({status:500,body:JSON.stringify({error:String(error)})});}});
  await page.goto('http://localhost:3018/mapping?caseId='+sent.caseId);await page.getByLabel('Actual base unit',{exact:true}).selectOption('piece');await page.getByLabel('Base units in one previously sold item',{exact:true}).fill('1');await page.getByLabel('Stock family for the same physical goods',{exact:true}).fill('cup');await page.getByLabel('Evidence and reconciliation reason',{exact:true}).fill('Reviewed the actual original cup, seven available pieces and retained order quantities.');await page.getByRole('checkbox').check();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);await mkdir('artifacts',{recursive:true});await page.screenshot({path:(process.env.HB_PRODUCT_SCREENSHOTS??'artifacts')+'/t18-legacy-stock-mapping-mobile.png',fullPage:true});await page.getByRole('button',{name:'Record reviewed physical mapping'}).click();await page.getByRole('button',{name:'Retry same stock mapping'}).waitFor();await page.reload();await page.getByText('Physical inventory is mapped.',{exact:true}).waitFor();await page.getByRole('button',{name:'Retry same stock mapping'}).click();await page.getByRole('button',{name:'Retry same stock mapping'}).waitFor({state:'hidden'});assert.equal(writes.length,1,'Reload recovers the original native mapping receipt without remapping goods');assert.equal(f.sqlite.prepare('SELECT SUM(available) AS n FROM offer_stock').get()!.n,7);assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM product_publication_decisions').get()!.n,0);assert.equal((await getProductPublicationReview(f.db,'reviewer',sent.caseId)).pendingVersionId,beforeMapping.pendingVersionId);assert.deepEqual(errors,[]);
 }finally{await browser?.close();f.dispose();}
});
