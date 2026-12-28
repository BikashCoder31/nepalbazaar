import {addSellerGiftOccasion,listOwnerGiftOccasions} from '../lib/products/seller-gift-occasions';
import {stubFixtureLink,stubFixtureImage} from './helpers/browser-fixture-link';
import type {Plugin} from 'esbuild';
import {getProductAvailability} from '../lib/products/availability';
import {getProductPublicationReview,reviewProductPublication} from '../lib/products/publication';
import {getPublicOfferSet,shopExchangeOffers} from '../lib/products/public-offers';
import {guidedOfferControlId} from '../lib/products/guided-product-steps';
import {getProductIntakeHistory} from '../lib/products/intake-history';
import {resolvePublishedForm} from '../lib/forms/runtime';
import {saveFormDraft,publishFormDraft} from '../lib/db/repositories/form-catalog';
import {listActiveCategories} from '../lib/db/repositories/products';
import assert from 'node:assert/strict';
import test from 'node:test';
import {build} from 'esbuild';
import {readFile,mkdir} from 'node:fs/promises';
import postcss from 'postcss';
import tailwind from '@tailwindcss/postcss';
import sharpImport from 'sharp';
import type {SharpConstructor} from '../node_modules/sharp/dist/index.d.mts';
import {completeVersionFixture} from './helpers/complete-version-fixture';
import {getCategoryDetailGroups,publishCategoryContract,saveProductIntakeDraft} from '../lib/products/category-contracts';
import {getProductWorkspace,saveProductWorkspace,submitProductIntake,confirmProductIntakeProposal,ProductMediaLimitError} from '../lib/products/intake-workspace';
import {getProductIntakeReview,proposeProductIntakeChanges,triageProductIntake} from '../lib/products/intake-assistance';
import {uploadProductIntakeMedia,readProductIntakeMedia} from '../lib/products/intake-media';
import {getPriceScenarios} from '../lib/products/price-scenarios';
import {getPrivatePriceInputs,savePrivatePriceInputs,type PricingSubject} from '../lib/products/private-price-inputs';
import {getEffectiveBusinessSetting,saveBusinessSettingChange} from '../lib/db/repositories/business-settings';
import {restoreSelection, selectionSummary} from '../lib/products/buyer-offer-selection';
import {newGuidedOffer} from '../lib/products/guided-offers';
import {getRegisteredSellerTerms,prepareSellerCommissionAcceptance} from '../lib/db/repositories/marketplace-settings';
import {getSellerReadiness} from '../lib/sellers/readiness';
import {VARIANT_PRICING_CAPABILITY} from '../lib/products/variant-pricing';
import {addOfferCartLine} from '../lib/cart/offer-cart';
import {getCart} from '../lib/db/repositories/cart';
const sharp=sharpImport as SharpConstructor;
type Route={request():{url():string;method():string;postDataJSON():Record<string,unknown>;postDataBuffer():Buffer|null;headers():Record<string,string>};fulfill(value:{status?:number;contentType?:string;body?:string|Buffer;headers?:Record<string,string>}):Promise<void>;abort():Promise<void>};
const intakeFramework:Plugin={name:'fixture-framework',setup(b){stubFixtureLink(b);stubFixtureImage(b);b.onResolve({filter:/^next\/navigation$/},()=>({path:'navigation',namespace:'fixture-framework'}));b.onLoad({filter:/.*/,namespace:'fixture-framework'},()=>({loader:'js',contents:'export function useRouter(){return{refresh(){location.reload()}}}'}));}};
void test('actual optional editor and staff case recover interrupted saves/uploads, retain variants through refresh, and require owner-confirmed proposals', {timeout:240000},async()=>{
 const f=await completeVersionFixture(),generic={recommendedGroups:['identity','contents'],publicationRules:[],orderingRules:[],eligibilityRequirements:[],labels:{}};let browser;
 try{
  const occasions=['Birthday','Festival','Wedding','Housewarming','Baby','Mother’s Day','Anniversary','Father’s Day','Valentine’s Day','New Year','Corporate gifting']
   .map((nameEn,index)=>({id:'browser-occasion-'+index,nameEn}));
  const insertOccasion=f.sqlite.prepare('INSERT INTO occasions(id,slug,name_en,is_active,sort_order,created_at,updated_at) VALUES(?,?,?,1,?,1,1)');
  occasions.forEach(({id,nameEn},index)=>insertOccasion.run(id,id,nameEn,index));
  f.sqlite.exec("INSERT INTO categories(id,slug,name_en,is_active,sort_order,created_at,updated_at) VALUES('intake-category','intake-category','Fictional ceramics',1,0,1,1)");await publishCategoryContract(f.db,{actorId:'reviewer',requestId:'browser-category-v1',expectedRevision:null,now:f.now},{categoryId:'intake-category',contract:generic,reason:'Reviewed fictional category contract for an isolated browser journey'});
  const formBase={formId:'seller.product-submission',actorId:'reviewer',actorRole:'super_admin' as const,expectedPublishedVersion:0,now:f.now,reason:'Fictional optional product questions for isolated browser verification'},formDraft=await saveFormDraft(f.db,{...formBase,requestId:'browser-intake-questions',config:{formId:formBase.formId,fields:[{id:'extra_measure',key:'extra_measure',type:'number',label:'Additional measurement',required:true,order:0,status:'active'}]}});await publishFormDraft(f.db,{...formBase,draftId:formDraft.id,expectedDraftRevision:formDraft.revision,requestId:'browser-intake-question-publication'});
  const model=await getCategoryDetailGroups(f.db,null),bundle=await build({stdin:{sourcefile:'intake-browser.tsx',resolveDir:process.cwd(),loader:'tsx',contents:`import React from'react';import{createRoot}from'react-dom/client';import{ProductIntakeWorkspace}from'./components/seller/product-intake-workspace';import{usesGuidedProductEditor}from'./lib/products/guided-product-steps';import{ProductIntakeReview}from'./components/admin/product-intake-review';async function start(){const q=new URL(location.href).searchParams,categories=[{id:'intake-category',nameEn:'Fictional ceramics'}];if(location.pathname==='/staff'){const initial=await(await fetch('/api/admin/product-intakes?caseId='+q.get('caseId'))).json();createRoot(document.getElementById('root')).render(<main className="mx-auto max-w-5xl p-4"><ProductIntakeReview initial={initial} categories={categories} category={${JSON.stringify(model)}}/></main>);return;}const initial=q.get('draftId')?await(await fetch('/api/seller/product-intakes/workspace?draftId='+q.get('draftId'))).json():null;createRoot(document.getElementById('root')).render(<main className="mx-auto max-w-5xl p-4"><ProductIntakeWorkspace guided={q.has('guided')&&usesGuidedProductEditor(initial)} studio={q.has('guided')} launchPricing={q.has('guided')} profitHelperEnabled={JSON.parse(document.getElementById('profit-helper-enabled').textContent)} initial={initial} initialOfferId={q.get('offer')??undefined} categories={categories} occasions={[...${JSON.stringify(occasions)},...JSON.parse(document.getElementById("seller-occasions").textContent)]} initialCategoryModel={${JSON.stringify(model)}}/></main>);}void start();`},plugins:[intakeFramework],bundle:true,write:false,platform:'browser',format:'iife',define:{'process.env.NODE_ENV':'"production"'}}),css=await postcss([tailwind()]).process((await readFile('app/globals.css','utf8')).replace("@import 'tailwindcss';","@import 'tailwindcss' source(none);\n@source '../components';\n@source '../app';\n@source '../hooks';\n@source '../lib';\n@source inline('mx-auto max-w-5xl max-w-4xl p-4 p-5');"),{from:'app/globals.css'});
  const runtime=await import(process.env.PLAYWRIGHT_MODULE??'playwright');
  browser=await runtime.chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
  let delayedUploadId:string|undefined;
  let pausedUpload:Promise<void>|undefined;
  const owner=await browser.newPage({offline:true,serviceWorkers:'block'}),staff=await browser.newPage({offline:true,serviceWorkers:'block'}),errors:string[]=[],writes:Record<string,unknown>[]=[];let loseSave=false,loseUpload=false,failObjectWrite=false,clock=f.now+100,objectWrites=0;
  const helperSetting='product_profit_helper_enabled';
  const profitHelper=async()=> (await getEffectiveBusinessSetting(f.db,helperSetting,clock)).value;
  const saveHelper=(value:boolean,expectedVersion:number,actorId=f.roles.superAdmin)=>saveBusinessSettingChange(f.db,{
   key:helperSetting,value,actorId,expectedVersion,effectiveFrom:null,now:++clock,
   reason:'Verify the fictional seller calculator rollout',requestId:`intake-profit-helper-${expectedVersion}`,
  });
  assert.equal(await profitHelper(),false);
  await assert.rejects(()=>saveHelper(true,0,f.roles.staff),/Super Admin authority/);
  await saveHelper(true,0);
  let helperReads=0;
  const unavailablePhotos=new Set<string>();
  const objects=new Map<string,{bytes:ArrayBuffer;metadata:Record<string,string>}>(),bucket={async head(key:string){const item=objects.get(key);return item?{size:item.bytes.byteLength,customMetadata:item.metadata}:null;},async put(key:string,bytes:ArrayBuffer,options:{customMetadata:Record<string,string>}){if(failObjectWrite){failObjectWrite=false;throw new Error('Fictional interrupted object write');}objectWrites++;objects.set(key,{bytes,metadata:options.customMetadata});return {};},async get(key:string){const item=objects.get(key);return item?{size:item.bytes.byteLength,customMetadata:item.metadata,body:new Blob([item.bytes]).stream()}:null;}} as unknown as R2Bucket;
  for(const [page,actorId] of [[owner,'registered-owner'],[staff,'delegate']] as const){page.on('pageerror',(error:Error)=>errors.push(error.message));await page.route('**/*',async(route:Route)=>{
   const request=route.request(),url=new URL(request.url()),path=url.pathname,send=(body:unknown,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(body)});
   try{
    if(path==='/editor'||path==='/staff')return route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><html><head><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script id="seller-occasions" type="application/json">'+JSON.stringify(await listOwnerGiftOccasions(f.db,actorId))+'</script><script id="profit-helper-enabled" type="application/json">'+JSON.stringify(await profitHelper())+'</script><script src="/app.js"></script></body></html>'});
    if(path==='/api/seller/product-intakes/history')return send(await getProductIntakeHistory(f.db,actorId,url.searchParams.get('draftId')!,url.searchParams.get('versionId')?{versionId:url.searchParams.get('versionId')!}:{}));
    if(path==='/api/seller/product-availability'&&request.method()==='GET')return send(await getProductAvailability(f.db,actorId,url.searchParams.get('productId')!,Date.now()));
    if(path==='/api/admin/product-publications'&&request.method()==='GET')return send(await getProductPublicationReview(f.db,actorId,url.searchParams.get('caseId')!));
    if(path==='/api/forms/seller.product-submission')return send({config:await resolvePublishedForm(f.db,'seller.product-submission')});
    if(path==='/app.js')return route.fulfill({status:200,contentType:'text/javascript',body:bundle.outputFiles[0].text});if(path==='/style.css')return route.fulfill({status:200,contentType:'text/css',body:css.css});
    if(path==='/api/seller/product-intakes/workspace'&&request.method()==='GET'){
     if(url.searchParams.get('categories')==='active')return send({categories:await listActiveCategories(f.db)});
     if(url.searchParams.has('categoryId'))return send(await getCategoryDetailGroups(f.db,url.searchParams.get('categoryId')||null));
     if(url.searchParams.has('exchangePrice')){
      if(actorId!=='registered-owner')return send({error:'This seller is unavailable.'},403);
      const choices=await shopExchangeOffers(f.db,'registered',url.searchParams.get('excludeProduct')??'',
       Number(url.searchParams.get('exchangePrice')),++clock);
      return send({matches:choices.map(({label,available})=>({label,available}))});
     }
     const view=await getProductWorkspace(f.db,actorId,url.searchParams.get('draftId')!);
     // Simulate an attachment whose metadata has not arrived in the editor yet.
     return send(delayedUploadId ? {...view,uploads:view.uploads.filter(file=>file.id!==delayedUploadId)} : view);
    }
    if(path==='/api/seller/product-intakes/workspace'){
     const body=request.postDataJSON(),ctx={actorId,requestId:body.requestId as string,expectedRevision:body.expectedRevision as string|null,now:++clock};writes.push(structuredClone(body));
     if(body.action==='add_gift_occasion')return send(await addSellerGiftOccasion(f.db,ctx,'registered',body.name),201);
     if(body.action==='save'){const {action,requestId,expectedRevision,...input}=body;void action;void requestId;void expectedRevision;const result=await saveProductWorkspace(f.db,ctx,{...input,sellerId:'registered'} as Parameters<typeof saveProductWorkspace>[2]);if(loseSave){loseSave=false;return send({error:'Fictional save acknowledgement lost. Retry the same save.'},503);}return send(result);}
     if(body.action==='send'){const {action,requestId,expectedRevision,...input}=body;void action;void requestId;void expectedRevision;return send(await submitProductIntake(f.db,ctx,input as unknown as Parameters<typeof submitProductIntake>[2]));}
     return send(await confirmProductIntakeProposal(f.db,ctx,body as unknown as Parameters<typeof confirmProductIntakeProposal>[2]));
    }
    if(path==='/api/seller/price-guidance'){
     helperReads++;
     if(request.method()==='GET'){const subject={kind:url.searchParams.get('kind'),id:url.searchParams.get('id'),offerId:url.searchParams.get('offerId')} as PricingSubject;return send({...await getPriceScenarios(f.db,actorId,subject,clock),inputs:await getPrivatePriceInputs(f.db,actorId,subject)});}
     const body=request.postDataJSON();return send(await savePrivatePriceInputs(f.db,{actorId,requestId:body.requestId as string,expectedRevision:body.expectedRevision as string|null,now:++clock},body as unknown as Parameters<typeof savePrivatePriceInputs>[2]));
    }
    if(path==='/api/seller/product-intakes/media'){
     if(pausedUpload){await pausedUpload;return send({error:'Test upload interrupted.'},503);}
     const form=await new Request(request.url(),{method:'POST',headers:request.headers(),body:new Uint8Array(request.postDataBuffer()!)}).formData(),result=await uploadProductIntakeMedia(f.db,bucket,{actorId,requestId:form.get('requestId') as string,expectedRevision:null,now:++clock},{draftId:form.get('draftId') as string,file:form.get('file') as File});if(loseUpload){loseUpload=false;return send({error:'Fictional upload acknowledgement lost. Retry this file.'},503);}return send(result);
    }
    if(path.startsWith('/api/seller/product-intakes/media/')){const mediaId=path.split('/').at(-1)!;if(unavailablePhotos.has(mediaId))return send({error:'Fictional media read interrupted'},503);const file=await readProductIntakeMedia(f.db,bucket,actorId,mediaId,url.searchParams.get('caseId'));return route.fulfill({status:200,contentType:file.mimeType,body:Buffer.from(await new Response(file.body).arrayBuffer())});}
    if(path==='/api/admin/product-intakes'){
     if(request.method()==='GET')return send(await getProductIntakeReview(f.db,actorId,url.searchParams.get('caseId')!));const body=request.postDataJSON(),ctx={actorId,requestId:body.requestId as string,expectedRevision:body.expectedRevision as string,now:++clock};return send(body.action==='propose'?await proposeProductIntakeChanges(f.db,ctx,body as unknown as Parameters<typeof proposeProductIntakeChanges>[2]):await triageProductIntake(f.db,ctx,body as unknown as Parameters<typeof triageProductIntake>[2]));
    }
    return route.abort();
   }catch(error){
    if(error instanceof ProductMediaLimitError)
     return send({error:error.message,code:error.issue.code,phase:'rejected_before_write'},error.status);
    return send({error:error instanceof Error?error.message:'Fixture request failed'},typeof (error as {status?:unknown}).status==='number'?(error as {status:number}).status:503);}
  });}
  const earlierDraft=await saveProductIntakeDraft(f.db,{actorId:'registered-owner',requestId:'earlier-private-detail-draft',expectedRevision:null,now:++clock},{draftId:null,sellerId:'registered',categoryId:null,answers:{}});assert.equal((await getProductWorkspace(f.db,'registered-owner',earlierDraft.id)).versionId,null);await owner.goto('https://intake-flow.test/editor?draftId='+earlierDraft.id);await owner.getByRole('button',{name:'Get help with this product',exact:true}).last().click();await owner.getByRole('button',{name:'Send help request',exact:true}).waitFor({timeout:5000});await owner.getByRole('button',{name:'Send help request',exact:true}).click();await owner.getByText(/Your information was received for assistance/).waitFor();const draftId=new URL(owner.url()).searchParams.get('draftId')!;assert.equal(draftId,earlierDraft.id);let current=await getProductWorkspace(f.db,'registered-owner',draftId);const caseId=current.case!.caseId,firstRequested=current.case!.firstRequestedAt;console.log('Empty intake reached one native assistance case.');
  await owner.getByRole('button',{name:'1. Basics',exact:true}).click();loseSave=true;await owner.getByLabel('Product name',{exact:true}).first().fill('Fictional bowl');await owner.getByText('Fictional save acknowledgement lost. Retry the same save.',{exact:true}).waitFor();const lostPayload=writes.at(-1)!;await owner.getByLabel('Product name',{exact:true}).first().fill('Fictional bowl, corrected');await owner.getByRole('button',{name:'Retry same save',exact:true}).click();await owner.getByRole('status').filter({hasText:/^Saved$/}).waitFor();assert.ok(writes.filter(value=>value.requestId===lostPayload.requestId).length>=2);assert.deepEqual(writes.filter(value=>value.requestId===lostPayload.requestId)[1],lostPayload);
  await owner.getByLabel('Category',{exact:true}).selectOption('intake-category');await owner.getByRole('button',{name:'Add actual offer',exact:true}).click();let row=owner.getByRole('group',{name:/^Offer 1/});await row.getByLabel('Selling price (NPR)',{exact:true}).fill('12.');await owner.getByRole('button',{name:'Add option type',exact:true}).click();await owner.getByLabel('Option type 1',{exact:true}).fill('Colour');await owner.getByRole('button',{name:'Add a choice',exact:true}).click();await owner.getByLabel('Choice 1',{exact:true}).fill('Red');await owner.getByRole('button',{name:'Add a choice',exact:true}).click();await owner.getByLabel('Choice 2',{exact:true}).fill('Blue');await row.getByLabel('Colour',{exact:true}).selectOption({label:'Red'});await owner.getByRole('button',{name:'Add actual offer',exact:true}).click();row=owner.getByRole('group',{name:/^Offer 2/});await row.getByLabel('Colour',{exact:true}).selectOption({label:'Blue'});await row.getByLabel('Selling price (NPR)',{exact:true}).fill('800');await owner.getByLabel('Cost per item or pack (NPR)').fill('876.54');await owner.getByText('Saved costs and goals',{exact:true}).click();await owner.getByRole('button',{name:'Save cost and goal',exact:true}).click();await owner.getByText(/Private save confirmed/).waitFor();
  await owner.getByRole('button',{name:'2. Photos & details',exact:true}).click();await owner.getByLabel('Additional measurement (optional)',{exact:true}).fill('12.');loseUpload=true;const png=await sharp({create:{width:240,height:180,channels:3,background:'#bca68e'}}).png().toBuffer();await owner.getByLabel('Cover photo',{exact:true}).setInputFiles({name:'fictional-cover.png',mimeType:'image/png',buffer:png});await owner.getByRole('button',{name:'Retry this file',exact:true}).click();await owner.getByText('Cover photo · attached',{exact:true}).waitFor();await owner.getByLabel('Find a product detail',{exact:true}).fill('Materials');await owner.getByLabel('Materials',{exact:true}).fill('Clay');await owner.getByRole('status').filter({hasText:/^Saved$/}).waitFor();assert.equal(objectWrites,1);const coverPhoto=owner.getByRole('group',{name:'Photo: fictional-cover.png'}).locator('img');assert.ok(await coverPhoto.evaluate(async(image:HTMLImageElement)=>{await image.decode();return image.naturalWidth>0;}));const coverId=(await getProductWorkspace(f.db,'registered-owner',draftId)).mediaIds[0];const privateImage='/api/seller/product-intakes/media/'+encodeURIComponent(coverId);const imageProof=await owner.evaluate(async(path:string)=>{const result=await fetch(path,{cache:'no-store'});return{status:result.status,type:result.headers.get('content-type'),bytes:(await result.arrayBuffer()).byteLength};},privateImage);assert.equal(imageProof.status,200);assert.match(imageProof.type??'',/^image\//);assert.ok(imageProof.bytes>0);await assert.rejects(readProductIntakeMedia(f.db,bucket,'maker-user',decodeURIComponent(new URL(privateImage,'https://intake-flow.test').pathname.split('/').at(-1)!),null),'A different native owner read the protected image');
  const category=await getCategoryDetailGroups(f.db,'intake-category');await publishCategoryContract(f.db,{actorId:'reviewer',requestId:'browser-category-v2',expectedRevision:String(category.revision),now:++clock},{categoryId:'intake-category',contract:{...generic,labels:{materials:'Reviewed material description'}},reason:'Clarify a label without changing the saved product field identity'});await owner.evaluate(()=>window.dispatchEvent(new Event('focus')));await owner.getByLabel('Reviewed material description',{exact:true}).waitFor();assert.equal(await owner.getByLabel('Reviewed material description',{exact:true}).inputValue(),'Clay');
  await owner.getByRole('status').filter({hasText:/^Saved$/}).waitFor();failObjectWrite=true;await owner.getByLabel('Additional product photos',{exact:true}).setInputFiles({name:'fictional-extra.png',mimeType:'image/png',buffer:png});await owner.getByRole('button',{name:'Retry this file',exact:true}).waitFor();const interrupted=f.sqlite.prepare("SELECT id,request_id AS requestId FROM product_intake_media WHERE state='uploading'").get();assert.ok(interrupted);await owner.reload();await owner.getByRole('button',{name:'2. Photos & details',exact:true}).click();await owner.getByLabel('Retry original file: fictional-extra.png',{exact:true}).setInputFiles({name:'wrong-original.png',mimeType:'image/png',buffer:png});await owner.getByLabel('Choose original file again',{exact:true}).setInputFiles({name:'fictional-extra.png',mimeType:'image/png',buffer:png});await owner.getByText('Upload completed. Its attachment is saved when the workspace status says Saved.',{exact:true}).waitFor();await owner.getByRole('status').filter({hasText:/^Saved$/}).waitFor();assert.equal(f.sqlite.prepare('SELECT state FROM product_intake_media WHERE id=?').get(interrupted.id)?.state,'ready');assert.equal(objectWrites,2);
  await owner.getByRole('button',{name:'Get help with this product',exact:true}).last().click();await owner.getByRole('button',{name:'Replace version and ask for help',exact:true}).click();await owner.getByText(/Your information was received for assistance/).waitFor();current=await getProductWorkspace(f.db,'registered-owner',draftId);assert.equal(current.case!.caseId,caseId);assert.equal(current.case!.firstRequestedAt,firstRequested);assert.equal(current.offers.offers[0].price,'12.');assert.equal(current.offers.offers[1].price,'800');assert.ok(!JSON.stringify(writes).includes('876.54'));assert.ok(!JSON.stringify(await getProductIntakeReview(f.db,'delegate',caseId)).includes('876.54'));
  const chosen=new URL(owner.url()).searchParams.get('offer');await owner.reload();await owner.getByLabel('Offer for preview and price helper',{exact:true}).waitFor();assert.equal(await owner.getByLabel('Offer for preview and price helper',{exact:true}).inputValue(),chosen);assert.equal(await owner.getByLabel('Product name',{exact:true}).first().inputValue(),'Fictional bowl, corrected');console.log('Save/upload recovery, variant reload and category refresh verified.');
  const updatedQuestions=await saveFormDraft(f.db,{...formBase,expectedPublishedVersion:1,now:++clock,requestId:'browser-intake-questions-v2',config:{formId:formBase.formId,fields:[{id:'extra_measure',key:'extra_measure',type:'number',label:'Additional dimension',required:true,order:0,status:'active'}]}});await publishFormDraft(f.db,{...formBase,expectedPublishedVersion:1,now:++clock,draftId:updatedQuestions.id,expectedDraftRevision:updatedQuestions.revision,requestId:'browser-intake-publish-v2'});await owner.reload();await owner.getByRole('button',{name:'2. Photos & details',exact:true}).click();assert.equal(await owner.getByLabel('Additional measurement (optional)',{exact:true}).inputValue(),'12.');await owner.getByRole('button',{name:'Compare updated questions',exact:true}).click();await owner.getByRole('button',{name:'Use updated questions and matching answers',exact:true}).click();await owner.getByRole('status').filter({hasText:/^Saved$/}).waitFor();assert.equal(await owner.getByLabel('Additional dimension (optional)',{exact:true}).inputValue(),'12.');current=await getProductWorkspace(f.db,'registered-owner',draftId);assert.equal(current.formContext?.version,2);assert.equal(current.submitted?.snapshot.formContext?.version,1);await owner.getByRole('button',{name:'1. Basics',exact:true}).click();
  await staff.goto('https://intake-flow.test/staff?caseId='+caseId);await staff.getByLabel('Information needed or next step',{exact:true}).fill('Please clarify the exact product name from your recorded message.');await staff.getByRole('button',{name:'Request the specific missing information',exact:true}).click();await staff.getByText('The first response and next step are recorded.',{exact:true}).waitFor();await staff.getByLabel('Find a product detail',{exact:true}).fill('Product name');await staff.getByLabel('Product name',{exact:true}).fill('Owner clarified bowl');await staff.getByLabel('Where these actual facts came from',{exact:true}).fill('Exact correction from the fictional owner’s recorded message.');await staff.getByRole('button',{name:'Send these proposed changes to the owner',exact:true}).click();await staff.getByText(/The proposed changes are waiting for the owner/).waitFor();assert.equal((await getProductWorkspace(f.db,'registered-owner',draftId)).answers.nameEn,'Fictional bowl, corrected');assert.equal(await staff.getByLabel('Cost per item or pack (NPR)').count(),0);
  await owner.evaluate(()=>window.dispatchEvent(new Event('focus')));await owner.getByRole('button',{name:'Use proposed changes in my draft',exact:true}).click();await owner.getByText(/The proposed changes are saved in your private draft/).waitFor();assert.equal(await owner.getByLabel('Product name',{exact:true}).first().inputValue(),'Owner clarified bowl');current=await getProductWorkspace(f.db,'registered-owner',draftId);assert.equal(current.submitted?.snapshot.answers.nameEn,'Fictional bowl, corrected');assert.equal(current.case?.firstRequestedAt,firstRequested);assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM products').get()?.n,0);
  await owner.getByText('Earlier saved versions and answers',{exact:true}).click();await owner.getByRole('button',{name:'Load saved versions',exact:true}).click();await owner.getByRole('button',{name:/^Saved version /}).first().click();await owner.getByRole('heading',{name:/Earlier saved version /}).waitFor();assert.equal((await getProductWorkspace(f.db,'registered-owner',draftId)).versionId,current.versionId);await owner.getByText('Earlier saved versions and answers',{exact:true}).click();
  const screenshots=process.env.HB_PRODUCT_SCREENSHOTS??'docs/superpowers/plans/artifacts';await mkdir(screenshots,{recursive:true});await owner.setViewportSize({width:1100,height:950});await owner.screenshot({path:screenshots+'/t17-product-workspace-desktop.png',fullPage:true});await owner.setViewportSize({width:390,height:844});assert.equal(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await owner.screenshot({path:screenshots+'/t17-product-workspace-mobile.png',fullPage:true});await staff.setViewportSize({width:390,height:844});assert.equal(await staff.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await staff.screenshot({path:screenshots+'/t17-product-assistance-mobile.png',fullPage:true});assert.deepEqual(errors,[]);

  const photoCtx={actorId:'registered-owner',requestId:'guided-photo-draft',expectedRevision:null,now:++clock};
  const photoInput={draftId:null,sellerId:'registered',categoryId:null,
   answers:{nameNe:'काल्पनिक उपहार बाकस',descriptionNe:'एउटा उपहार बाकस।'},offers:{axes:[],offers:[]},
   mediaIds:[],privateReview:{}};
  const newDraft=await saveProductWorkspace(f.db,photoCtx,photoInput);
  const uploadFixture=(name:string,requestId:string)=>uploadProductIntakeMedia(f.db,bucket,{...photoCtx,requestId,now:++clock},
   {draftId:newDraft.id,file:new File([new Uint8Array(png)],name,{type:'image/png'})});
  const firstCover=await uploadFixture('original-cover.png','guided-previous-cover');
  const unused=await uploadFixture('unused-photo.png','guided-unused-photo');
  const offerId='guided-actual-offer';
  const initial=await saveProductWorkspace(f.db,{...photoCtx,requestId:'guided-attach-cover',expectedRevision:String(newDraft.revision)},
   {...photoInput,answers:{...photoInput.answers,expiresAt:'December 2027'},draftId:newDraft.id,mediaIds:[firstCover.id],offers:{axes:[],offers:[
    {id:offerId,selection:{},price:'800',compareAt:'',sku:'',mediaId:firstCover.id,stockFamilyKey:offerId,baseUnit:'piece',
     unitsPerOffer:'1',included:true,browseOnly:false,stockIntent:''},
   ]}});
  const guidedUrl='https://intake-flow.test/editor?guided=1&draftId='+newDraft.id;
  const photoCard=(name:string)=>owner.getByRole('group',{name:'Photo: '+name,exact:true});
  const photoOptions=(name:string)=>photoCard(name).getByRole('button',{name:'Photo options for '+name,exact:true});
  const photoMenu=()=>owner.getByRole('menu');
  const draftSaved=()=>owner.getByText('Draft saved',{exact:true}).waitFor();
  unavailablePhotos.add(unused.id);
  await owner.goto(guidedUrl);
  await photoCard('unused-photo.png').getByText('Photo preview unavailable.',{exact:true}).waitFor();
  unavailablePhotos.delete(unused.id);
  await photoCard('unused-photo.png').getByRole('button',{name:'Retry preview',exact:true}).click();
  assert.equal(await photoCard('unused-photo.png').locator('img').evaluate(async(img:HTMLImageElement)=>{
   await img.decode();return img.naturalWidth;
  }),240);

  await photoOptions('unused-photo.png').click();
  await photoMenu().getByRole('menuitem',{name:'Remove photo',exact:true}).click();
  await draftSaved();
  await owner.reload();
  await owner.getByRole('heading',{name:'Photos',exact:true}).waitFor();
  assert.equal(await photoCard('unused-photo.png').count(),0);
  let savedPhotos=await getProductWorkspace(f.db,photoCtx.actorId,newDraft.id);
  assert.deepEqual(savedPhotos.mediaIds,[firstCover.id]);
  assert.deepEqual(savedPhotos.removedMediaIds,[unused.id]);

  failObjectWrite=true;
  await photoOptions('original-cover.png').click();
  const choosingReplacement=owner.waitForEvent('filechooser');
  await photoMenu().getByRole('menuitem',{name:'Replace photo',exact:true}).click();
  await (await choosingReplacement).setFiles({name:'correct-cover.png',mimeType:'image/png',buffer:png});
  await owner.getByRole('button',{name:'Retry this file',exact:true}).waitFor();
  assert.equal(await photoCard('original-cover.png').getByText('Cover',{exact:true}).count(),1);
  await owner.getByRole('button',{name:'Retry this file',exact:true}).click();
  await photoCard('correct-cover.png').getByText('Cover',{exact:true}).waitFor();
  await draftSaved();
  savedPhotos=await getProductWorkspace(f.db,photoCtx.actorId,newDraft.id);
  const replacement=savedPhotos.mediaIds[0];
  assert.notEqual(replacement,firstCover.id);
  assert.equal(savedPhotos.offers.offers[0].mediaId,replacement);
  assert.deepEqual(savedPhotos.removedMediaIds,[unused.id,firstCover.id]);
  assert.equal(await photoCard('correct-cover.png').locator('img').evaluate(async(img:HTMLImageElement)=>{
   await img.decode();return img.naturalWidth;
  }),240);
  const earlier=(await getProductIntakeHistory(f.db,photoCtx.actorId,newDraft.id,{versionId:initial.versionId})).version;
  assert.deepEqual(earlier?.snapshot.mediaIds,[firstCover.id]);

  const manyPhotos=Array.from({length:8},(_,index)=>({name:'gallery-'+(index+1)+'.png',mimeType:'image/png',buffer:png}));
  await owner.getByLabel('Product photo files',{exact:true}).setInputFiles(manyPhotos);
  await owner.getByText('Only the first 7 selected photos will be added. You can attach up to 8.',{exact:true}).waitFor();
  await owner.getByText('8 of 8 photos attached',{exact:true}).waitFor();
  await draftSaved();
  savedPhotos=await getProductWorkspace(f.db,photoCtx.actorId,newDraft.id);
  assert.equal(savedPhotos.mediaIds.length,8);
  assert.deepEqual(savedPhotos.mediaIds.map(id=>savedPhotos.uploads.find(file=>file.id===id)?.originalName),
   ['correct-cover.png',...manyPhotos.slice(0,7).map(file=>file.name)]);
  assert.equal(savedPhotos.uploads.some(file=>file.originalName==='gallery-8.png'),false);

  await photoOptions('gallery-2.png').click();
  await photoMenu().getByRole('menuitem',{name:'Use as cover',exact:true}).click();
  await photoCard('gallery-2.png').getByText('Cover',{exact:true}).waitFor();
  await draftSaved();
  assert.equal((await getProductWorkspace(f.db,photoCtx.actorId,newDraft.id)).mediaIds[0],savedPhotos.mediaIds[2]);
  await photoCard('gallery-2.png').getByRole('button',{name:'Move gallery-2.png later',exact:true}).click();
  await photoCard('correct-cover.png').getByText('Cover',{exact:true}).waitFor();

  await photoCard('gallery-7.png').getByRole('button',{name:'Move gallery-7.png earlier',exact:true}).click();
  await draftSaved();
  await owner.reload();
  await owner.getByRole('button',{name:/Step 1: Photos/}).click();
  const names=await owner.getByRole('group',{name:/^Photo: /}).evaluateAll((cards:Element[])=>cards.map(card=>card.getAttribute('aria-label')));
  assert.equal(names[0],'Photo: correct-cover.png');
  assert.deepEqual(names.slice(-2),['Photo: gallery-7.png','Photo: gallery-6.png']);
  assert.equal(await photoCard('correct-cover.png').getByRole('button',{name:'Move correct-cover.png earlier',exact:true}).isDisabled(),true);
  assert.equal(await photoCard('gallery-6.png').getByRole('button',{name:'Move gallery-6.png later',exact:true}).isDisabled(),true);
  for(const width of [390,768,1024,1440]){
   await owner.setViewportSize({width,height:844});
   assert.equal(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   const options=photoOptions('correct-cover.png');
   const trigger=await options.boundingBox();
   const move=await photoCard('correct-cover.png').getByRole('button',{name:'Move correct-cover.png later',exact:true}).boundingBox();
   assert.ok(trigger&&trigger.height>=44&&trigger.width>=44);
   assert.ok(move&&move.height>=44&&move.width>=44);
   const cardHeight=(await photoCard('correct-cover.png').boundingBox())?.height;
   await options.press('Enter');
   await photoMenu().waitFor();
   await photoMenu().evaluate(async(menu:HTMLElement)=>{
    await Promise.allSettled(menu.getAnimations().map(animation=>animation.finished));
   });
   assert.equal((await photoCard('correct-cover.png').boundingBox())?.height,cardHeight);
   const menuBounds=await photoMenu().boundingBox();
   assert.ok(menuBounds&&menuBounds.x>=0&&menuBounds.x+menuBounds.width<=width);
   assert.equal(await photoMenu().getByRole('menuitem',{name:'Use as cover',exact:true}).count(),0);
   const remove=await photoMenu().getByRole('menuitem',{name:'Remove photo',exact:true}).boundingBox();
   assert.ok(remove&&remove.height>=44&&remove.width>=44);
   await owner.keyboard.press('Escape');
   await photoMenu().waitFor({state:'hidden'});
   assert.equal(await options.evaluate((button:Element)=>document.activeElement===button),true);
  }
  const reviewStep=owner.getByRole('button',{name:/Step 5: Check & send/});
  assert.equal(await reviewStep.isEnabled(),true,'Sections can be opened before earlier sections are complete');
  await reviewStep.click();
  const checkScreen=owner.getByRole('region',{name:'Check & send',exact:true});
  await checkScreen.getByText('Identify the actual product.',{exact:true}).waitFor();
  await checkScreen.getByText(/Enter a whole number of 1 or more/).waitFor();
  assert.equal(await owner.getByRole('button',{name:'Send for review',exact:true}).isDisabled(),true);
  assert.equal(await owner.getByRole('button',{name:/Ask Hastabazaar to help finish it/}).count(),0);
  await checkScreen.getByRole('button',{name:'Go to field · About it',exact:true}).click();
  const about=owner.getByRole('region',{name:'About it',exact:true});
  await about.waitFor();
  const giftOccasions=about.getByRole('region',{name:'Gift occasions',exact:true});
  const occasion = (name:string) => giftOccasions.getByRole('checkbox',{name,exact:true});
  assert.equal(await giftOccasions.getByRole('checkbox').count(),11);
  assert.equal(await giftOccasions.getByText('More occasions',{exact:true}).count(),0);
  assert.equal(await giftOccasions.locator('input:checked').count(),0);
  const newYear=occasion('New Year');
  await newYear.check();
  await draftSaved();
  assert.deepEqual((await getProductWorkspace(f.db,photoCtx.actorId,newDraft.id)).answers.occasionIds,[occasions.find(row=>row.nameEn==='New Year')?.id]);
  await owner.reload();
  await owner.getByRole('button',{name:/Step 2: About it/}).click();
  await giftOccasions.getByText('1 of 4 selected',{exact:true}).waitFor();
  assert.equal(await giftOccasions.getByRole('checkbox').count(),11);
  assert.equal(await newYear.isChecked(),true);
  await newYear.uncheck();
  for(const retired of ['Dashain & Tihar','Thank you','Congratulations','Just because','Teej','Others','Nepali New Year']){
   assert.equal(await occasion(retired).count(),0);
  }
  for(const name of ['Birthday','Festival','Wedding','Baby']) await occasion(name).check();
  await giftOccasions.getByText(/4 of 4 selected/).waitFor();
  assert.equal(await occasion('Housewarming').isDisabled(),true);
  await giftOccasions.getByRole('button',{name:'Add a gift occasion',exact:true}).click();
  await giftOccasions.getByRole('textbox',{name:'Occasion name'}).fill('Farewell gift');
  await giftOccasions.getByRole('button',{name:'Save occasion',exact:true}).click();
  await giftOccasions.getByText(/Farewell gift is available for your shop/).waitFor();
  assert.equal(await occasion('Farewell gift').isDisabled(),true);
  await occasion('Baby').uncheck();
  await occasion('Farewell gift').check();
  await draftSaved();
  await owner.reload();
  await owner.getByRole('button',{name:/Step 2: About it/}).click();
  assert.equal(await occasion('Farewell gift').isChecked(),true);
  for(const name of ['Birthday','Festival','Wedding','Farewell gift']) await occasion(name).uncheck();

  assert.equal(await about.getByLabel('Product name in Nepali',{exact:true}).count(),0);
  assert.equal(await about.getByLabel('Description in Nepali',{exact:true}).count(),0);
  await about.locator('#intake-nameEn').fill('Fictional kraft gift box');
  const description=about.locator('#intake-descriptionEn');
  const generalExample=await description.getAttribute('placeholder');
  assert.match(generalExample??'',/\[material\]/);
  assert.equal(await description.inputValue(),'');
  await description.fill('Contains one gift box with a printed card.');
  const returns=about.getByRole('radiogroup',{name:'What do you allow if a buyer changes their mind?',exact:true});
  assert.equal(await returns.getByRole('radio',{checked:true}).count(),0);
  assert.doesNotMatch(await about.locator('#studio-productMode-help').innerText(), /key ring/i);
  assert.deepEqual(await returns.locator('label').allTextContents(),[
   'No returns or exchanges','Returns only','Exchanges only','Returns and exchanges',
  ]);
  await returns.getByRole('radio',{name:'No returns or exchanges',exact:true}).check();
  const warrantyOffered=about.getByRole('combobox',{name:'Is a warranty offered?',exact:true});
  const warrantyFields=['Who gives the warranty','Warranty length','What it covers','How to claim it'];
  for(const name of warrantyFields)assert.equal(await about.getByRole('textbox',{name,exact:true}).count(),0);
  await warrantyOffered.selectOption('yes');
  const warrantyClaim=about.getByRole('textbox',{name:'How to claim it',exact:true});
  for(const name of warrantyFields)assert.equal(await about.getByRole('textbox',{name,exact:true}).isVisible(),true);
  assert.equal(await warrantyClaim.getAttribute('placeholder'),'e.g. Contact Hastabazaar support with your order number');
  await warrantyClaim.fill('Include the order number when contacting Hastabazaar.');
  await warrantyOffered.selectOption('no');
  for(const name of warrantyFields)assert.equal(await about.getByRole('textbox',{name,exact:true}).count(),0);
  await warrantyOffered.selectOption('yes');
  assert.equal(await warrantyClaim.inputValue(),'Include the order number when contacting Hastabazaar.');
  await warrantyClaim.fill('');
  await warrantyOffered.selectOption('');
  const guarantee=about.getByLabel('Is a guarantee offered?',{exact:true});
  await guarantee.selectOption('yes');
  await about.getByLabel('Guarantee length',{exact:true}).fill('30 days');
  await about.getByLabel('What you promise',{exact:true}).fill('We replace a loose handle.');
  await guarantee.selectOption('no');
  assert.equal(await about.getByLabel('What you promise',{exact:true}).count(),0);
  const productMode=about.getByLabel('What can buyers choose?',{exact:true});
  assert.equal(await productMode.inputValue(),'fixed');
  assert.equal(await about.getByLabel('Allow exchanges?',{exact:true}).count(),0);
  assert.equal(await about.getByLabel(/Eligible colours|Eligible sizes/).count(),0);

  f.sqlite.exec(`INSERT INTO categories(id,slug,name_en,is_active,sort_order,created_at,updated_at) VALUES
   ('example-pottery','lt-pottery-clay','Pottery & clay',1,0,1,1),
   ('example-jewellery','lt-jewellery','Jewellery',1,0,1,1),
   ('example-metalwork','lt-metalwork','Metalwork',1,0,1,1),
   ('example-wool','lt-wool','Wool',1,0,1,1),
   ('example-home-decor','lt-home-decor','Home decor',1,0,1,1),
   ('late-gifting','late-gifting','Fictional corporate gifting',1,0,1,1)`);
  const guidedCategory=about.getByLabel('Category',{exact:true});
  await guidedCategory.focus();
  assert.equal(await guidedCategory.inputValue(),'');
  const categoryPrompt=guidedCategory.locator('option[value=""]');
  assert.equal(await categoryPrompt.textContent(),'Choose a category');
  assert.equal(await categoryPrompt.getAttribute('hidden'),'');
  assert.equal(await categoryPrompt.getAttribute('disabled'),'');
  await guidedCategory.selectOption({label:'Pottery & clay'});
  assert.match(await description.getAttribute('placeholder')??'',/clay mug/);
  for(const [id,label,example] of [
   ['example-metalwork','Metalwork',/brass singing bowl/],
   ['example-wool','Wool',/wool garland/],
   ['example-home-decor','Home decor',/wall hanging/],
  ] as const){
   assert.equal(await guidedCategory.locator(`option[value="${id}"]`).textContent(),label);
   await guidedCategory.selectOption({label});
   assert.equal(await guidedCategory.inputValue(),id);
   assert.match(await description.getAttribute('placeholder')??'',example);
  }
  await guidedCategory.selectOption({label:'Jewellery'});
  assert.match(await description.getAttribute('placeholder')??'',/earrings/);
  await guidedCategory.selectOption({label:'Fictional corporate gifting'});
  assert.equal(await description.getAttribute('placeholder'),generalExample);
  assert.equal(await description.inputValue(),'Contains one gift box with a printed card.');
  await about.getByText(/You can still send your product for review/).waitFor();
  await owner.getByRole('button',{name:'Next: Price & stock',exact:true}).click();
  await owner.getByRole('heading',{name:'Price & stock',exact:true}).waitFor();
  await owner.getByRole('button',{name:'Save and finish later',exact:true}).waitFor();
  const readiness=owner.getByRole('region',{name:'Ready to send',exact:true});
  assert.match(await readiness.innerText(),/\b[0-4] of 4 parts\b/);
  for (const width of [390, 768, 1024, 1440]) {
   await owner.setViewportSize({width,height:844});
   assert.equal(await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth),true,`Price & stock at ${width}px`);
   const next=owner.getByRole('button',{name:'Next: Details & delivery',exact:true});
   assert.ok((await next.boundingBox())!.height>=44);
  }
  const prices=owner.getByRole('region',{name:'Price and stock',exact:true});
  assert.equal(await prices.getByRole('region',{name:'Buyer preview',exact:true}).count(),0);
  await prices.getByRole('button',{name:'Change return eligibility',exact:true}).waitFor();
  const priceBreakdown=prices.locator('dl[aria-label="Price breakdown"]').first();
  assert.match(await priceBreakdown.innerText(),/Your price[\s\S]*Customer pays[\s\S]*You receive/);
  assert.equal(await prices.getByRole('combobox',{name:'Photo buyers see',exact:true}).count(),0);
  assert.equal(await prices.getByRole('checkbox',{name:'Show this item without taking orders',exact:true}).count(),0);
  assert.equal(await prices.getByRole('button',{name:'Open Photos',exact:true}).count(),0);
  const itemOrPack=prices.getByRole('radio',{name:'By item or pack',exact:true});
  assert.equal(await itemOrPack.isChecked(),true);
  await prices.getByRole('radio',{name:'By weight (g)',exact:true}).check();
  assert.equal(await prices.getByLabel('Grams per purchase',{exact:true}).getAttribute('placeholder'),'e.g. 250');
  await prices.getByRole('radio',{name:'By volume (ml)',exact:true}).check();
  assert.equal(await prices.getByLabel('Millilitres per purchase',{exact:true}).getAttribute('placeholder'),'e.g. 100');
  await itemOrPack.check();
  for(const [label,example] of [
   ['Pieces per purchase','4'],['Selling price (NPR)','350'],
   ['Items ready to sell','8'],['Price before discount (NPR)','450'],
  ]){
   assert.equal(await prices.getByLabel(label,{exact:true}).getAttribute('placeholder'),'e.g. '+example);
  }
  assert.equal(await prices.getByLabel('Items ready to sell',{exact:true}).inputValue(),'');
  const sellingPrice=prices.getByLabel('Selling price (NPR)',{exact:true});
  const beforeDiscount=prices.getByLabel('Price before discount (NPR)',{exact:true});
  const retainedPrice=await sellingPrice.inputValue();
  await sellingPrice.fill('600');
  await beforeDiscount.fill('400');
  assert.equal(await prices.getByText('Price before discount must be higher than your selling price.',{exact:true}).count(),1);
  await beforeDiscount.fill('620');
  await prices.getByText(/No discount at the customer price of/).waitFor();
  await beforeDiscount.fill('750');
  await prices.getByText('16% off',{exact:true}).waitFor();
  await prices.getByText('Save NPR 120',{exact:true}).waitFor();
  const [sellingBox, beforeBox]=await Promise.all([sellingPrice.boundingBox(),beforeDiscount.boundingBox()]);
  assert.ok(sellingBox&&beforeBox&&Math.abs(sellingBox.y-beforeBox.y)<2&&beforeBox.x>sellingBox.x);
  await beforeDiscount.fill('');
  await sellingPrice.fill(retainedPrice);
  const stockCode=prices.getByRole('textbox',{name:'Stock code',exact:true});
  assert.equal(await stockCode.isVisible(),true);
  assert.equal(await stockCode.getAttribute('placeholder'),'e.g. MUG-BLUE-02');
  await draftSaved();
  const retainedOffer=(await getProductWorkspace(f.db,photoCtx.actorId,newDraft.id)).offers.offers[0];
  await stockCode.fill('GIFT-BOX-01');
  await draftSaved();
  const updatedOffer=(await getProductWorkspace(f.db,photoCtx.actorId,newDraft.id)).offers.offers[0];
  assert.deepEqual(updatedOffer,{...retainedOffer,sku:'GIFT-BOX-01'});
  await stockCode.fill(retainedOffer.sku);
  await draftSaved();
  await saveHelper(false,1);
  const helperReadsBeforeReload=helperReads;
  await owner.reload();
  await owner.getByRole('button',{name:/Step 3: Price & stock/}).click();
  await prices.getByLabel('Selling price (NPR)',{exact:true}).waitFor();
  assert.equal(await prices.getByText(/Profit and pricing help/).count(),0);
  assert.equal(helperReads,helperReadsBeforeReload);
  await saveHelper(true,2);
  await owner.reload();
  await owner.getByRole('button',{name:/Step 3: Price & stock/}).click();
  await prices.getByRole('heading',{name:/^Estimate my profit/}).waitFor();
  assert.equal(await prices.getByLabel('Cost per item or pack (NPR)',{exact:true}).getAttribute('placeholder'),'e.g. 500');
  assert.equal(await prices.getByLabel('Profit goal (NPR)',{exact:true}).isVisible(),false);
  await prices.getByText('Help me set a price',{exact:true}).click();
  assert.equal(await prices.getByLabel('Profit goal (NPR)',{exact:true}).getAttribute('placeholder'),'e.g. 400');
  await prices.getByText('Help me set a price',{exact:true}).click();
  await prices.getByLabel('Pieces per purchase',{exact:true}).fill('2');
  assert.equal(await prices.getByLabel('Selling price per pack (NPR)',{exact:true}).getAttribute('placeholder'),'e.g. 650');
  assert.equal(await prices.getByLabel('Packs ready to sell',{exact:true}).getAttribute('placeholder'),'e.g. 5');
  await prices.getByLabel('Packs ready to sell',{exact:true}).fill('2');
  const chooseMode=async(value:string)=>{
   await prices.getByRole('button',{name:'Change buyer choices'}).click();
   await productMode.selectOption(value);
   await owner.getByRole('button',{name:/Step 3: Price & stock/}).click();
  };
  await prices.getByText('One fixed product',{exact:true}).waitFor();
  await chooseMode('other');
  assert.equal(await prices.getByText('Choose what buyers can pick below. Each choice has its own quantity, stock and prices.',{exact:true}).isVisible(),true);
  const priceJump=prices.getByRole('link',{name:'Go to prices and stock for your choices',exact:true});
  const choicePrices=prices.getByRole('heading',{name:'Price and stock for each choice (1)',exact:true});
  assert.equal(await priceJump.getAttribute('href'),'#'+await choicePrices.getAttribute('id'));
  const optionPicker=prices.getByRole('group',{name:/^What can buyers choose\?|^Add another option/});
  const customOption=optionPicker.getByRole('button',{name:'Custom option',exact:true});
  const optionName=prices.getByRole('textbox',{name:'Option name',exact:true});
  const addCustom=prices.getByRole('button',{name:'Add custom option',exact:true});
  await customOption.click();
  assert.equal(await optionName.getAttribute('placeholder'),'e.g. Finish');
  await optionName.fill('Finish');
  await optionName.press('Enter');
  const finishes=prices.getByRole('region',{name:'Product choices',exact:true});
  await finishes.getByRole('textbox',{name:'Finish',exact:true}).fill('Matte');
  await finishes.getByRole('button',{name:'Add choice',exact:true}).click();
  await draftSaved();
  const savedFinish=(await getProductWorkspace(f.db,photoCtx.actorId,newDraft.id)).offers;
  assert.equal(savedFinish.axes[0]?.label,'Finish');
  assert.equal(savedFinish.axes[0]?.values[0]?.label,'Matte');
  await prices.getByRole('button',{name:'Remove Finish',exact:true}).click();
  const colourOption=optionPicker.getByRole('button',{name:'Add Colour',exact:true});
  await colourOption.click();
  assert.equal(await prices.getByLabel('Cost per item or pack (NPR)',{exact:true}).isVisible(),false);
  assert.equal(await colourOption.isDisabled(),true);
  await customOption.click();
  await optionName.fill('colour');
  assert.equal(await addCustom.isDisabled(),true);
  await prices.getByText('That option is already included.',{exact:true}).waitFor();
  await customOption.click();
  const firstChoice=prices.getByRole('group',{name:'Choice 1',exact:true});
  assert.equal(await firstChoice.getByRole('combobox',{name:'Photo for this choice',exact:true}).isVisible(),true);
  assert.equal(await firstChoice.getByRole('checkbox').count(),0);
  assert.equal(await firstChoice.getByLabel('Colour',{exact:true}).getAttribute('placeholder'),'e.g. Blue');
  const productColours=prices.getByRole('region',{name:'Product colours',exact:true});
  const colourName=productColours.getByRole('textbox',{name:'Colour name',exact:true});
  const addColour=productColours.getByRole('button',{name:'Add colour',exact:true});
  const firstSellingPrice=firstChoice.getByLabel('Selling price per pack (NPR)',{exact:true});
  const existingPrice=await firstSellingPrice.inputValue();
  await colourName.fill('Blue');
  await addColour.click();
  assert.equal(await firstChoice.getByLabel('Colour',{exact:true}).inputValue(),'Blue');
  assert.equal(await firstSellingPrice.inputValue(),existingPrice);
  assert.equal(await prices.getByRole('group',{name:'Choice 2',exact:true}).count(),0);
  await draftSaved();
  assert.equal((await getProductWorkspace(f.db,photoCtx.actorId,newDraft.id)).offers.axes[0]?.values[0]?.label,'Blue');
  await colourName.fill(' blue ');
  assert.equal(await addColour.isDisabled(),true);
  await productColours.getByText('That colour already has a choice.',{exact:true}).waitFor();
  await optionPicker.getByRole('button',{name:'Add Pack size',exact:true}).click();
  const colourPacks=prices.getByRole('region',{name:'Add a combination',exact:true});
  await colourPacks.getByRole('textbox',{name:'Colour name',exact:true}).fill('Cream');
  await colourPacks.getByRole('textbox',{name:'Pieces per purchase',exact:true}).fill('1');
  await colourPacks.getByRole('button',{name:'Add combination',exact:true}).click();
  const secondChoice=prices.getByRole('group',{name:'Choice 2',exact:true});
  assert.equal(await secondChoice.getByLabel('Colour',{exact:true}).inputValue(),'Cream');
  assert.equal(await secondChoice.getByLabel('Selling price (NPR)',{exact:true}).inputValue(),'');
  const unit=secondChoice.getByRole('combobox',{name:'Measure by',exact:true});
  await unit.selectOption({label:'By weight (g)'});
  assert.equal(await secondChoice.getByLabel('Grams per purchase',{exact:true}).isVisible(),true);
  await unit.selectOption({label:'By item or pack'});
  await secondChoice.getByLabel('Pieces per purchase',{exact:true}).fill('1');
  const creamSellingPrice=secondChoice.getByLabel('Selling price (NPR)',{exact:true});
  const creamPreviousPrice=secondChoice.getByLabel('Price before discount (NPR)',{exact:true});
  assert.ok(Number(existingPrice)>0);
  for(const width of [1440,390]){
   await owner.setViewportSize({width,height:844});
   await creamPreviousPrice.fill('');
   await creamSellingPrice.fill('');
   await draftSaved();
   const choices=(await getProductWorkspace(f.db,photoCtx.actorId,newDraft.id)).offers.offers;
   assert.equal(choices[0].price,existingPrice);
   assert.equal(choices[1].price,'');
   for(const [field,pattern] of [
    ['price',/Choice 2.*Enter a selling price/],
    ['compareAt',/Choice 2.*Price before discount must be higher than your selling price/],
   ] as const){
    const input=field==='price'?creamSellingPrice:creamPreviousPrice;
    if(field==='compareAt')await creamPreviousPrice.fill('450');
    await reviewStep.click();
    await readiness.getByRole('button',{name:pattern}).click();
    const expected=guidedOfferControlId(choices[1].id,field);
    await owner.waitForFunction((id:string)=>document.activeElement?.id===id,expected);
    assert.equal(await input.getAttribute('id'),expected);
    assert.equal(await input.getAttribute('aria-invalid'),'true');
    assert.ok(await input.evaluate((node:HTMLInputElement)=>document.getElementById(node.getAttribute('aria-describedby')??'')?.textContent));
    assert.equal(await firstSellingPrice.inputValue(),existingPrice);
    assert.equal(await firstSellingPrice.getAttribute('aria-invalid'),null);
    await input.fill(field==='price'?'500':'700');
    assert.equal(await input.getAttribute('aria-invalid'),null);
   }
   await draftSaved();
   const corrected=(await getProductWorkspace(f.db,photoCtx.actorId,newDraft.id)).offers.offers;
   assert.deepEqual(corrected.map(row=>[row.id,row.price,row.compareAt]),[
    [choices[0].id,existingPrice,''],[choices[1].id,'500','700'],
   ]);
  }
  assert.equal(await creamPreviousPrice.isVisible(),true);
  assert.equal(await secondChoice.getByLabel('Items ready to sell',{exact:true}).isVisible(),true);
  assert.equal(await secondChoice.getByLabel('Pieces per purchase',{exact:true}).isVisible(),true);
  assert.equal(await prices.getByText('Price before discount for each choice',{exact:false}).count(),0);
  await creamPreviousPrice.fill('700');
  await secondChoice.getByText('25% off',{exact:true}).waitFor();
  await secondChoice.getByText('Save NPR 175',{exact:true}).waitFor();
  await secondChoice.getByRole('button',{name:'Remove choice',exact:true}).click();
  assert.equal(await secondChoice.isVisible(),false);
  const removedChoices=prices.getByText('Removed choices (1)',{exact:true});
  await removedChoices.click();
  assert.equal(await creamSellingPrice.isVisible(),true);
  assert.equal(await creamPreviousPrice.inputValue(),'700');
  assert.equal(await secondChoice.getByLabel('Items ready to sell',{exact:true}).isVisible(),true);
  assert.equal(await secondChoice.getByRole('combobox',{name:'Photo for this choice',exact:true}).isVisible(),true);
  assert.equal(await secondChoice.getByRole('checkbox').count(),0);
  await secondChoice.getByRole('button',{name:'Use this choice',exact:true}).click();
  assert.equal(await creamPreviousPrice.inputValue(),'700');
  await secondChoice.getByText('25% off',{exact:true}).waitFor();
  assert.equal(await firstChoice.getByLabel('Price before discount (NPR)',{exact:true}).inputValue(),'');
  await secondChoice.getByLabel('Items ready to sell',{exact:true}).fill('0');
  await secondChoice.getByText('Enter at least 1 before sending for review.',{exact:true}).waitFor();
  await secondChoice.getByLabel('Items ready to sell',{exact:true}).fill('5');
  assert.equal(await prices.getByRole('region',{name:'Buyer preview',exact:true}).count(),0);
  for(const width of [1440,1024,768,390]){
   await owner.setViewportSize({width,height:844});
   assert.equal(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`Choice cards at ${width}px`);
   const [sellingBox,previousBox]=await Promise.all([creamSellingPrice.boundingBox(),creamPreviousPrice.boundingBox()]);
   assert.ok(sellingBox&&previousBox&&sellingBox.height>=44&&previousBox.height>=44);
   if(width===1440) assert.ok(previousBox.x>sellingBox.x&&Math.abs(previousBox.y-sellingBox.y)<2);
   if(width===390) assert.ok(previousBox.y>sellingBox.y&&Math.abs(previousBox.x-sellingBox.x)<2);
  }
  await owner.getByText('Step 3 of 5 · Price & stock',{exact:true}).waitFor();
  assert.equal(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await draftSaved();
  await owner.reload();
  await owner.getByRole('button',{name:/Step 3: Price & stock/}).click();
  assert.equal(await secondChoice.getByLabel('Colour',{exact:true}).inputValue(),'Cream');
  assert.equal(await creamPreviousPrice.inputValue(),'700');
  await secondChoice.getByText('25% off',{exact:true}).waitFor();
  await creamPreviousPrice.fill('');
  await owner.getByRole('button',{name:'Next: Details & delivery',exact:true}).click();
  await draftSaved();
  const savedAfterPrice=await getProductWorkspace(f.db,photoCtx.actorId,newDraft.id);
  assert.equal(savedAfterPrice.categoryId,'late-gifting');
  assert.equal(savedAfterPrice.offers.axes.length,2,'Next must save offers before leaving Price & stock');
  assert.equal(savedAfterPrice.answers.inventoryQuantity,'7','The recorded stock fact must match the included option quantities');
  const productDetails=owner.getByRole('region',{name:'Product details',exact:true});
  for(const width of [768,1024,1440,390]){
   await owner.setViewportSize({width,height:844});
   assert.equal(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`Details & delivery at ${width}px`);
   assert.ok((await productDetails.getByRole('button',{name:/^Made to order: I make it/}).boundingBox())!.height>=44);
  }
  for(const [label,example] of [
   ['Materials','Cotton, wood'],['Made in','Nepal'],['Size','20 × 15 × 5 cm'],
   ['Care','Wipe with a dry cloth'],['What comes in one purchase?','1 cup and 1 saucer'],
  ]){
   const input=productDetails.getByRole('textbox',{name:label,exact:true});
   assert.equal(await input.getAttribute('placeholder'),'e.g. '+example);
   assert.equal(await input.inputValue(),'');
  }
  assert.equal(await productDetails.getByLabel('Add another detail',{exact:true}).count(),0);
  assert.match(await productDetails.getByRole('textbox',{name:'The story behind this product',exact:true}).getAttribute('placeholder')??'',/workshop/);
  assert.equal(await productDetails.getByRole('combobox',{name:'Is a warranty offered?',exact:true}).count(),0);
  const productDates=productDetails.getByRole('region',{name:'Product dates',exact:true});
  assert.equal(await productDates.getByText('December 2027',{exact:true}).isVisible(),true);
  const madeOn=productDates.getByLabel('Made on',{exact:true});
  const useBefore=productDates.getByLabel('Use before',{exact:true});
  for(const input of [madeOn,useBefore]){
   assert.equal(await input.getAttribute('type'),'date');
   assert.equal(await input.getAttribute('required'),null);
  }
  assert.equal(await useBefore.getAttribute('min'),null);
  await useBefore.fill('2027-12-01');
  assert.equal(await useBefore.inputValue(),'2027-12-01');
  assert.equal(await madeOn.getAttribute('max'),'2027-12-01');
  await madeOn.fill('2026-12-01');
  assert.equal(await useBefore.getAttribute('min'),'2026-12-01');
  await useBefore.fill('2026-11-30');
  assert.equal(await useBefore.inputValue(),'2027-12-01');
  await madeOn.fill('2027-12-02');
  assert.equal(await madeOn.inputValue(),'2026-12-01');
  await useBefore.fill('');
  assert.equal(await useBefore.inputValue(),'');
  assert.equal(await madeOn.getAttribute('max'),'9999-12-31');
  await useBefore.fill('2026-12-01');
  assert.equal(await useBefore.inputValue(),'2026-12-01');
  await useBefore.fill('2027-12-01');
  assert.equal(await productDates.getByText('December 2027',{exact:true}).count(),0);

  await productDetails.getByLabel('Height (cm)',{exact:true}).fill('7.62');
  await productDetails.getByRole('button',{name:'Add capacity',exact:true}).click();
  await productDetails.getByLabel('Holds (ml)',{exact:true}).fill('150');
  await productDetails.getByRole('combobox',{name:'Measure in',exact:true}).selectOption('in');
  assert.equal(await productDetails.getByLabel('Height (in)',{exact:true}).inputValue(),'3');
  assert.equal(await productDetails.getByLabel('Holds (ml)',{exact:true}).inputValue(),'150');
  await productDetails.getByRole('checkbox',{name:/Handmade: colour can vary/}).check();
  await productDetails.getByRole('button',{name:/^Made to order: I make it/}).click();
  await productDetails.getByLabel('Making and packing time (days)',{exact:true}).fill('2');
  await productDetails.getByText(/Made for you after you order\. Ready to send in about 2 days/).waitFor();
  assert.ok((await productDetails.getByLabel('Making and packing time (days)',{exact:true}).boundingBox())!.y
   < (await productDetails.getByLabel('Materials',{exact:true}).boundingBox())!.y);
  await owner.getByLabel('What comes in one purchase?').fill('One boxed gift');
  assert.equal(await owner.getByRole('checkbox',{name:'This product is new and unused.'}).count(),0);
  assert.equal(await productDetails.getByRole('combobox',{name:'Condition',exact:true}).count(),0);
  await owner.getByRole('button',{name:'Next: Check & send',exact:true}).click();
  const customerPage = owner.getByRole('region',{name:'How customers will see your product page',exact:true});
  await customerPage.getByRole('heading',{name:'Fictional kraft gift box',exact:true}).waitFor();
  await customerPage.getByRole('heading',{name:'The details',exact:true}).waitFor();
  assert.equal(await customerPage.getByText('Condition',{exact:true}).count(),0);
  assert.equal(await customerPage.getByText('New and unused',{exact:true}).count(),0);
  await customerPage.getByText('Each piece is made by hand, so its colour can vary slightly from the photo.',{exact:true}).waitFor();
  await customerPage.getByText('Made for you after you order. Ready to send in about 2 days',{exact:true}).first().waitFor();
  await customerPage.getByText('Questions go to Hastabazaar support.',{exact:true}).waitFor();
  assert.equal(await customerPage.getByText('Platform SKU',{exact:true}).count(),0);
  for(const name of ['Add to cart','Buy now'])
   assert.equal(await customerPage.getByRole('button',{name,exact:true}).isDisabled(),true);
  assert.ok((await customerPage.getByRole('button',{name:'Computer',exact:true}).boundingBox())!.height>=44);
  await customerPage.getByRole('button',{name:'Phone',exact:true}).click();
  assert.equal(await customerPage.getByRole('button',{name:'Phone',exact:true}).getAttribute('aria-pressed'),'true');
  for(const width of [768,1024,1440,390]){
   await owner.setViewportSize({width,height:844});
   assert.equal(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`Check & send at ${width}px`);
  }
  await owner.getByRole('button',{name:/Step 3: Price & stock/}).click();
  const creamStock=secondChoice.getByLabel('Items ready to sell',{exact:true});
  await creamStock.fill('0');
  await owner.getByRole('button',{name:/Step 5: Check & send/}).click();
  assert.equal(await owner.getByRole('button',{name:'Send for review',exact:true}).isDisabled(),true);
  await draftSaved();
  const zeroStockDraft=await getProductWorkspace(f.db,photoCtx.actorId,newDraft.id);
  const zeroStockMessage='Choice 2 (Cream · Single item) needs at least 1 item ready to sell.';
  await assert.rejects(submitProductIntake(f.db,{...photoCtx,requestId:'reject-zero-stock',expectedRevision:String(zeroStockDraft.revision),now:++clock},
   {draftId:newDraft.id,versionId:zeroStockDraft.versionId!,intent:'review',note:''}),{message:zeroStockMessage});
  assert.equal((await getProductWorkspace(f.db,photoCtx.actorId,newDraft.id)).case,null);
  await checkScreen.getByRole('button',{name:zeroStockMessage,exact:true}).click();
  await owner.waitForFunction(()=>document.activeElement instanceof HTMLInputElement&&document.activeElement.value==='0');
  assert.equal(await creamStock.evaluate((input:Element)=>document.activeElement===input),true);
  await creamStock.fill('5');
  await owner.getByRole('button',{name:/Step 5: Check & send/}).click();
  await checkScreen.getByText(/You can send it for review without asking for help/).waitFor();
  await checkScreen.getByRole('button',{name:/Stuck\? Ask Hastabazaar/}).click();
  await owner.getByText('This sends a help request only.',{exact:true}).waitFor();
  await owner.getByRole('button',{name:'Send help request',exact:true}).click();
  await checkScreen.getByText('Help requested. Review hasn’t started.',{exact:true}).waitFor();
  const helpDraft=await getProductWorkspace(f.db,photoCtx.actorId,newDraft.id);
  assert.equal(helpDraft.categoryReviewPending,false);
  assert.ok(helpDraft.case);
  assert.equal(helpDraft.case.state,'details_needed');
  assert.equal(helpDraft.publication,null);
  // A reply to a help request is not product approval. The seller can still submit the exact version.
  await triageProductIntake(f.db,{actorId:'reviewer',requestId:'answer-help-before-review',expectedRevision:String(helpDraft.case.revision),now:++clock},
   {caseId:helpDraft.case.caseId,versionId:helpDraft.case.versionId,outcome:'reviewing',sellerMessage:'The category looks right. Please send it for review.'});
  await owner.reload();
  await checkScreen.getByText('Help requested. Review hasn’t started.',{exact:true}).waitFor();
  await checkScreen.getByText(/The category looks right/).waitFor();
  assert.equal(await owner.getByRole('button',{name:'Sent for review',exact:true}).count(),0);
  await owner.getByRole('button',{name:'Confirm stock & send for review',exact:true}).click();
  await owner.getByRole('button',{name:'Sent for review',exact:true}).waitFor();
  await checkScreen.getByText('Your product is in review.',{exact:true}).waitFor();
  await checkScreen.getByText(/You don’t need to send it again/).waitFor();
  for(const width of [1440,390]){
   await owner.setViewportSize({width,height:844});
   assert.equal(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`Category review at ${width}px`);
  }
  assert.equal(await owner.getByRole('region',{name:'Assistance progress'}).count(),0);
  const categoryDraft=await getProductWorkspace(f.db,photoCtx.actorId,newDraft.id);
  assert.equal(categoryDraft.categoryId,'late-gifting');
  assert.equal(categoryDraft.answers.nameNe,photoInput.answers.nameNe);
  assert.equal(categoryDraft.answers.descriptionNe,photoInput.answers.descriptionNe);
  assert.equal(categoryDraft.answers.descriptionEn,'Contains one gift box with a printed card.');
  assert.deepEqual(categoryDraft.answers.occasionIds??[],[]);
  assert.equal(categoryDraft.answers.returnEligible,'no');
  assert.equal(categoryDraft.answers.condition,'new');
  assert.match(String(categoryDraft.answers.colour),/Blue, Cream\nEach piece is made by hand/);
  assert.equal(categoryDraft.answers.dimensions,'Height 3 in · Holds 150 ml');
  assert.equal(categoryDraft.answers.manufacturedAt,'2026-12-01');
  assert.equal(categoryDraft.answers.expiresAt,'2027-12-01');
  assert.equal(categoryDraft.answers.madeToOrder,'yes');
  assert.equal(categoryDraft.answers.preparationDays,'2');
  assert.equal(categoryDraft.case?.state,'details_needed');
  assert.equal(categoryDraft.guidance.publicationReady,false);
  const submittedCase=categoryDraft.case;
  assert.ok(submittedCase);
  assert.equal(submittedCase.caseId,helpDraft.case?.caseId);
  assert.equal(submittedCase.versionId,helpDraft.versionId);
  const received=f.sqlite.prepare("SELECT detail_json AS detail FROM product_intake_events WHERE case_id=? AND kind='received' AND json_extract(detail_json,'$.intent')='review'").all(submittedCase.caseId);
  assert.equal(received.length,1);
  assert.ok(typeof received[0].detail==='string');
  assert.equal(JSON.parse(received[0].detail).intent,'review');
  assert.equal(JSON.parse(received[0].detail).confirmedInitialStock,true);
  const waitingCounts=()=>categoryDraft.offers.offers.map(row=>f.sqlite.prepare('SELECT available FROM offer_stock WHERE offer_id=?').get(row.id)?.available);
  assert.deepEqual(waitingCounts(),[undefined,undefined]);
  assert.equal(categoryDraft.categoryReviewPending,true);
  assert.equal(categoryDraft.submitted?.snapshot.mediaIds.length,8);
  assert.equal(categoryDraft.submitted?.snapshot.offers.offers[0]?.stockIntent,'2');
  assert.deepEqual(categoryDraft.submitted?.snapshot.offers.axes.map(axis=>axis.label),['Colour','Pack size']);
  assert.deepEqual(categoryDraft.submitted?.snapshot.offers.offers.map(row=>[row.unitsPerOffer,row.price,row.stockIntent]),
   [['2','800','2'],['1','500','5']]);
  assert.equal(categoryDraft.submitted?.snapshot.answers.unitContents,'One boxed gift');
  await owner.reload();
  await checkScreen.getByText('Your product is in review.',{exact:true}).waitFor();
  assert.equal(await owner.getByRole('button',{name:'Sent for review',exact:true}).isDisabled(),true);

  const blockedReview={actorId:'reviewer',requestId:'category-review-before-policy',expectedRevision:String(submittedCase.revision),now:++clock};
  const triageInput={caseId:submittedCase.caseId,versionId:submittedCase.versionId,outcome:'reviewing' as const,sellerMessage:'Continue reviewing the original product submission.'};
  await assert.rejects(triageProductIntake(f.db,blockedReview,triageInput),/A Super Admin needs to check this category/);
  await publishCategoryContract(f.db,{actorId:'reviewer',requestId:'late-gifting-policy',expectedRevision:null,now:++clock},
   {categoryId:'late-gifting',contract:generic,reason:'Review the active fictional category for the original seller submission'});
  await owner.reload();
  await checkScreen.getByText('Your product is in review.',{exact:true}).waitFor();
  assert.equal(await checkScreen.getByText(/You don’t need to send it again/).count(),0);
  f.sqlite.exec(`INSERT INTO users(id,email,display_name,status,created_at,updated_at) VALUES('support-only','support-only@local.hastabazaar.test','Fictional support','active',1,1);
   INSERT INTO user_roles(user_id,role,assigned_at) VALUES('support-only','admin',1);
   INSERT INTO staff_permission_profiles(user_id,permissions_json,version,updated_by,updated_at) VALUES('support-only','["support.manage"]',1,'reviewer',1);`);
  const triageContext={...blockedReview,requestId:'continue-queued-category-review',now:++clock};
  await assert.rejects(triageProductIntake(f.db,{...triageContext,actorId:'support-only'},triageInput),/Product review permission/);
  const started=await triageProductIntake(f.db,triageContext,triageInput);
  assert.deepEqual(await triageProductIntake(f.db,triageContext,triageInput),started);
  const staffCandidate=await getProductPublicationReview(f.db,'reviewer',submittedCase.caseId);
  assert.equal(staffCandidate.candidate.workspaceVersionId,submittedCase.versionId);
  assert.equal(staffCandidate.candidate.snapshot.answers.unitContents,'One boxed gift');
  assert.deepEqual(waitingCounts(),[2,5]);
  assert.equal(staffCandidate.operationalStock.filter(row=>row.needsReconfirmation).length,0);
  for(const row of categoryDraft.offers.offers){
   const events=f.sqlite.prepare('SELECT actor_id FROM offer_stock_events WHERE offer_id=?').all(row.id);
   assert.deepEqual(events.map(event=>event.actor_id),[photoCtx.actorId]);
  }
  assert.equal(f.sqlite.prepare("SELECT COUNT(*) AS n FROM product_intake_events WHERE case_id=? AND kind='received'").get(submittedCase.caseId)?.n,2);
  assert.equal((await getProductWorkspace(f.db,photoCtx.actorId,newDraft.id)).publication?.currentVersionId,null);

  const sizeOffer={...newGuidedOffer(),price:'800',compareAt:'1000',stockIntent:'4'};
  const sizeDraft=await saveProductWorkspace(f.db,{...photoCtx,requestId:'size-choice-draft',now:++clock},
   {...photoInput,offers:{axes:[],offers:[sizeOffer,newGuidedOffer(),newGuidedOffer()]}});
  await owner.goto('https://intake-flow.test/editor?guided=1&draftId='+sizeDraft.id);
  await owner.getByRole('button',{name:/Step 3: Price & stock/}).click();
  await chooseMode('other');
  await prices.getByRole('button',{name:'Remove blank choices (2)',exact:true}).click();
  await prices.getByText('Removed 2 blank choices.',{exact:true}).waitFor();
  assert.equal(await choicePrices.isVisible(),true);
  assert.equal(await firstChoice.getByLabel('Selling price (NPR)',{exact:true}).inputValue(),'800');
  await draftSaved();
  assert.deepEqual((await getProductWorkspace(f.db,photoCtx.actorId,sizeDraft.id)).offers.offers,[sizeOffer]);
  await firstChoice.getByRole('button',{name:'Remove choice',exact:true}).click();
  assert.equal(await firstChoice.getByLabel('Selling price (NPR)',{exact:true}).isVisible(),true,'The last saved price must stay visible after removal');
  assert.equal(await firstChoice.getByLabel('Price before discount (NPR)',{exact:true}).inputValue(),'1000');
  await draftSaved();
  await owner.reload();
  await owner.getByRole('button',{name:/Step 3: Price & stock/}).click();
  assert.equal(await firstChoice.getByLabel('Selling price (NPR)',{exact:true}).inputValue(),'800');
  assert.equal(await firstChoice.getByLabel('Price before discount (NPR)',{exact:true}).isVisible(),true);
  await firstChoice.getByRole('button',{name:'Use this choice',exact:true}).click();
  assert.equal(await prices.getByLabel('Price before discount (NPR)',{exact:true}).inputValue(),'1000');
  await chooseMode('size');
  const sizePanel=prices.getByRole('region',{name:'Product sizes',exact:true});
  await sizePanel.getByRole('textbox',{name:'Size name',exact:true}).fill('Small');
  await sizePanel.getByRole('button',{name:'Add size',exact:true}).click();
  assert.equal(await firstChoice.getByLabel('Size',{exact:true}).inputValue(),'Small');
  assert.equal(await firstChoice.getByLabel('Items ready to sell',{exact:true}).inputValue(),'4');
  assert.equal(await secondChoice.count(),0);

  await colourOption.click();
  const colourSize=prices.getByRole('region',{name:'Colours and sizes',exact:true});
  await readiness.getByRole('button',{name:'Choice 1 (Small) still needs Colour.',exact:true}).click();
  const firstChoiceColour=firstChoice.getByLabel('Colour',{exact:true});
  const firstChoiceColourId=await firstChoiceColour.getAttribute('id');
  await owner.waitForFunction((id:string|null)=>document.activeElement?.id===id,firstChoiceColourId);
  await colourSize.getByRole('textbox',{name:'Colour names',exact:true}).fill('White, Blue');
  await colourSize.getByRole('button',{name:'Add colours',exact:true}).click();
  await colourSize.getByRole('textbox',{name:'Size names',exact:true}).fill('Large');
  await colourSize.getByRole('button',{name:'Add sizes',exact:true}).click();
  await colourSize.getByText(/Some choices already have details/).waitFor();
  await colourSize.getByText('Add just one colour and size',{exact:true}).click();
  const selectColour=colourSize.getByRole('combobox',{name:'Colour',exact:true});
  const selectSize=colourSize.getByRole('combobox',{name:'Size',exact:true});
  const addPair=colourSize.getByRole('button',{name:'Add this colour and size',exact:true});
  await selectColour.selectOption({label:'White'});
  await selectSize.selectOption({label:'Small'});
  await addPair.click();
  assert.equal(await firstChoice.getByLabel('Colour',{exact:true}).inputValue(),'White');
  assert.equal(await firstChoice.getByLabel('Selling price (NPR)',{exact:true}).inputValue(),'800');
  await selectSize.selectOption({label:'Large'});
  await addPair.click();
  assert.equal(await secondChoice.getByLabel('Colour',{exact:true}).inputValue(),'White');
  assert.equal(await secondChoice.getByLabel('Size',{exact:true}).inputValue(),'Large');
  assert.equal(await secondChoice.getByLabel('Items ready to sell',{exact:true}).inputValue(),'');
  await selectColour.selectOption({label:'Blue'});
  await addPair.click();
  const thirdChoice=prices.getByRole('group',{name:'Choice 3',exact:true});
  assert.equal(await thirdChoice.getByLabel('Size',{exact:true}).inputValue(),'Large');
  assert.equal(await addPair.isDisabled(),true);
  await colourSize.getByRole('button',{name:'Rename Large',exact:true}).click();
  const largeSize='Large (24 × 16 cm)';
  await colourSize.getByRole('textbox',{name:'New size name',exact:true}).fill(largeSize);
  await colourSize.getByRole('button',{name:'Save name',exact:true}).click();
  assert.equal(await secondChoice.getByLabel('Size',{exact:true}).inputValue(),largeSize);
  assert.equal(await thirdChoice.getByLabel('Size',{exact:true}).inputValue(),largeSize);
  for(const width of [390,768,1024,1440]){
   await owner.setViewportSize({width,height:844});
   assert.equal(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`Colour and Size picker at ${width}px`);
   assert.ok((await addPair.boundingBox())!.height>=44);
  }
  await draftSaved();
  await owner.reload();
  await owner.getByRole('button',{name:/Step 3: Price & stock/}).click();
  assert.equal(await secondChoice.getByLabel('Colour',{exact:true}).inputValue(),'White');
  assert.equal(await secondChoice.getByLabel('Size',{exact:true}).inputValue(),largeSize);

  await optionPicker.getByRole('button',{name:'Add Pack size',exact:true}).click();
  const packs=colourSize.getByRole('region',{name:'Pack sizes',exact:true});
  assert.equal(await customOption.isEnabled(),true,'Custom option should explain the limit when three choices are in use');
  await customOption.click();
  const customLimit=prices.getByRole('region',{name:'You can add up to 3 ways for buyers to choose',exact:true});
  await customLimit.getByText('This product already uses Size, Colour, and Pack size.',{exact:true}).waitFor();
  assert.equal(await optionName.isVisible(),false);
  assert.equal(await firstChoice.getByLabel('Selling price (NPR)',{exact:true}).inputValue(),'800');
  for(const width of [390,768,1024,1440]){
   await owner.setViewportSize({width,height:844});
   assert.equal(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`Custom option help at ${width}px`);
   assert.ok((await customOption.boundingBox())!.height>=44);
  }
  await customOption.click();
  assert.equal(await customLimit.isVisible(),false);
  const packColour=packs.getByRole('combobox',{name:'Colour',exact:true});
  const packSize=packs.getByRole('combobox',{name:'Size',exact:true});
  const addPack=packs.getByRole('button',{name:'Add this choice',exact:true});
  await packs.getByRole('button',{name:'Another pack size',exact:true}).click();
  await packColour.selectOption({label:'White'});
  await packSize.selectOption({label:largeSize});
  await packs.getByRole('textbox',{name:'Pieces per purchase',exact:true}).fill('4');
  await addPack.click();
  const whitePack=prices.getByRole('group',{name:'Choice 4',exact:true});
  assert.equal(await whitePack.getByLabel('Pieces per purchase',{exact:true}).inputValue(),'4');
  assert.equal(await whitePack.getByLabel('Colour',{exact:true}).inputValue(),'White');
  await colourSize.getByRole('textbox',{name:'Colour names',exact:true}).fill('Red');
  await colourSize.getByRole('button',{name:'Add colours',exact:true}).click();
  await packs.getByRole('button',{name:'Pack of 2',exact:true}).click();
  await packColour.selectOption({label:'Red'});
  await packSize.selectOption({label:'Small'});
  await addPack.click();
  const redPack=prices.getByRole('group',{name:'Choice 5',exact:true});
  await redPack.getByLabel('Selling price per pack (NPR)',{exact:true}).fill('900');
  await redPack.getByLabel('Packs ready to sell',{exact:true}).fill('3');
  await colourSize.getByRole('button',{name:'Remove Red from Colour',exact:true}).click();
  assert.equal(await colourSize.getByRole('button',{name:'Rename Red',exact:true}).count(),0);
  assert.equal(await redPack.isVisible(),false);
  await removedChoices.click();
  assert.equal(await redPack.getByLabel('Colour',{exact:true}).inputValue(),'');
  assert.equal(await redPack.getByLabel('Selling price per pack (NPR)',{exact:true}).inputValue(),'900');
  assert.equal(await redPack.getByLabel('Packs ready to sell',{exact:true}).inputValue(),'3');
  assert.equal(await redPack.getByRole('button',{name:'Use this choice',exact:true}).isVisible(),true);
  assert.equal(await whitePack.getByLabel('Colour',{exact:true}).inputValue(),'White');
  await draftSaved();
  await owner.reload();
  await owner.getByRole('button',{name:/Step 3: Price & stock/}).click();
  assert.equal(await colourSize.getByRole('button',{name:'Rename Red',exact:true}).count(),0);
  assert.equal(await redPack.isVisible(),false);
  await removedChoices.click();
  assert.equal(await redPack.getByLabel('Selling price per pack (NPR)',{exact:true}).inputValue(),'900');

  const packDraft=await saveProductWorkspace(f.db,{...photoCtx,requestId:'pack-choice-draft',now:++clock},photoInput);
  await owner.goto('https://intake-flow.test/editor?guided=1&draftId='+packDraft.id);
  await owner.getByRole('button',{name:/Step 3: Price & stock/}).click();
  await chooseMode('other');
  await optionPicker.getByRole('button',{name:'Add Pack size',exact:true}).click();
  const packSizes=prices.getByRole('region',{name:'Pack sizes',exact:true});
  await packSizes.getByRole('textbox',{name:'Pieces per purchase',exact:true}).fill('4');
  await packSizes.getByRole('button',{name:'Add pack size',exact:true}).click();
  await firstChoice.getByText('Pack of 4',{exact:true}).waitFor();
  assert.equal(await secondChoice.count(),0);
  await packSizes.getByRole('combobox',{name:'Pack measured by',exact:true}).selectOption('gram');
  await packSizes.getByRole('textbox',{name:'Grams per purchase',exact:true}).fill('250');
  await packSizes.getByRole('button',{name:'Add pack size',exact:true}).click();
  await secondChoice.getByText('250 g',{exact:true}).waitFor();
  await draftSaved();
  // A pack-only listing can offer another product without adding invented colours or sizes.
  await owner.getByRole('button',{name:/Step 2: About it/}).click();
  await returns.getByRole('radio',{name:'Exchanges only',exact:true}).check();
  await draftSaved();
  const packTerms=(await getProductWorkspace(f.db,photoCtx.actorId,packDraft.id)).answers;
  assert.equal(packTerms.exchangeShopProduct,'yes');
  assert.equal(packTerms.exchangeSizes,undefined);
  assert.equal(packTerms.exchangeColours,undefined);
  assert.equal(await about.getByLabel(/Eligible colours|Eligible sizes/).count(),0);

  const bulkDraft=await saveProductWorkspace(f.db,{...photoCtx,requestId:'colour-size-list-draft',now:++clock},photoInput);
  await owner.goto('https://intake-flow.test/editor?guided=1&draftId='+bulkDraft.id);
  await owner.getByRole('button',{name:/Step 3: Price & stock/}).click();
  await chooseMode('both');
  await colourSize.getByRole('textbox',{name:'Colour names',exact:true}).fill('Brick Red, Indigo, Mustard');
  await colourSize.getByRole('button',{name:'Add colours',exact:true}).click();
  await colourSize.getByRole('textbox',{name:'Size names',exact:true}).fill('Extra small (12 × 8 cm), Small (16 × 10 cm), Medium (20 × 13 cm), '+largeSize);
  await colourSize.getByRole('button',{name:'Add sizes',exact:true}).click();
  await colourSize.getByRole('button',{name:'Add all 12 to price and stock',exact:true}).click();
  await prices.getByRole('heading',{name:'Price and stock for each choice (12)',exact:true}).waitFor();
  await firstChoice.getByLabel('Selling price (NPR)',{exact:true}).fill('425');
  await firstChoice.getByLabel('Items ready to sell',{exact:true}).fill('6');
  await colourSize.getByRole('button',{name:'Rename Extra small (12 × 8 cm)',exact:true}).click();
  await colourSize.getByRole('textbox',{name:'New size name',exact:true}).fill('Mini (12 × 8 cm)');
  await colourSize.getByRole('button',{name:'Save name',exact:true}).click();
  await draftSaved();
  const bulkSaved=(await getProductWorkspace(f.db,photoCtx.actorId,bulkDraft.id)).offers;
  assert.equal(bulkSaved.offers.filter(row=>row.included).length,12);
  const mini=bulkSaved.axes.find(axis=>axis.label==='Size')!.values.find(value=>value.label==='Mini (12 × 8 cm)')!;
  assert.equal(bulkSaved.offers.filter(row=>Object.values(row.selection).includes(mini.id)).length,3);
  assert.equal(bulkSaved.offers[0].price,'425');
  assert.equal(bulkSaved.offers[0].stockIntent,'6');

  await optionPicker.getByRole('button',{name:'Add Pack size',exact:true}).click();
  await packs.getByRole('button',{name:'Single item',exact:true}).click();
  await packs.getByText(/You’ve already added these choices/).waitFor();
  await packs.getByRole('button',{name:'Pack of 2',exact:true}).click();
  await packColour.selectOption({label:'Indigo'});
  await packs.getByRole('button',{name:'Add 4 choices',exact:true}).click();
  await prices.getByRole('heading',{name:'Price and stock for each choice (16)',exact:true}).waitFor();
  await packColour.selectOption({label:'Mustard'});
  await packSize.selectOption({label:largeSize});
  await addPack.click();
  const mustardPack=prices.getByRole('group',{name:'Choice 17',exact:true});
  await mustardPack.getByText(`Mustard · ${largeSize} · Pack of 2`,{exact:true}).waitFor();
  await mustardPack.getByLabel('Selling price per pack (NPR)',{exact:true}).fill('780');
  await mustardPack.getByLabel('Packs ready to sell',{exact:true}).fill('2');
  await draftSaved();
  await owner.reload();
  await owner.getByRole('button',{name:/Step 3: Price & stock/}).click();
  assert.equal(await firstChoice.getByLabel('Selling price (NPR)',{exact:true}).inputValue(),'425');
  assert.equal(await firstChoice.getByLabel('Items ready to sell',{exact:true}).inputValue(),'6');
  assert.equal(await mustardPack.getByLabel('Selling price per pack (NPR)',{exact:true}).inputValue(),'780');
  assert.equal(await mustardPack.getByLabel('Packs ready to sell',{exact:true}).inputValue(),'2');
  for(const width of [390,768,1024,1440]){
   await owner.setViewportSize({width,height:844});
   assert.equal(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,`Pack size picker at ${width}px`);
   assert.ok((await packs.getByRole('button',{name:'Pack of 2',exact:true}).boundingBox())!.height>=44);
   assert.ok((await packSize.boundingBox())!.height>=44);
  }
  // A listing with sizes, colours and packs can combine all three exchange options.
  await owner.getByRole('button',{name:/Step 2: About it/}).click();
  await returns.getByRole('radio',{name:'Returns and exchanges',exact:true}).check();
  const shopOption=about.locator('#studio-exchangeShopProduct');
  assert.equal(await shopOption.isChecked(),false);
  await shopOption.check();
  await draftSaved();
  const bulkTerms=(await getProductWorkspace(f.db,photoCtx.actorId,bulkDraft.id)).answers;
  assert.equal(bulkTerms.returnEligible,'yes');
  assert.equal(bulkTerms.exchangeEligible,'yes');
  assert.equal(bulkTerms.exchangeShopProduct,'yes');
  assert.equal(bulkTerms.exchangeColours,'all');
  assert.equal(bulkTerms.exchangeSizes,'all');
  await about.locator('#studio-exchangeSizes').selectOption('');
  await draftSaved();
  const colourAndShop=(await getProductWorkspace(f.db,photoCtx.actorId,bulkDraft.id)).answers;
  assert.equal(colourAndShop.exchangeColours,'all');
  assert.equal(colourAndShop.exchangeShopProduct,'yes');
  assert.ok(!colourAndShop.exchangeSizes);
  const dispatchRule='State the preparation time before accepting orders.';
  await publishCategoryContract(f.db,{actorId:'reviewer',requestId:'guided-dispatch-policy',expectedRevision:null,now:++clock},
   {categoryId:'example-pottery',contract:{...generic,orderingRules:[{field:'preparationDays',reason:dispatchRule}]},reason:'Review the dispatch guidance for the fictional category'});
  const deliveryDraft=await saveProductWorkspace(f.db,{...photoCtx,requestId:'guided-dispatch-rule-draft',now:++clock},
   {...photoInput,categoryId:'example-pottery',answers:{...photoInput.answers,madeToOrder:'no',preparationDays:'3'}});
  await owner.goto('https://intake-flow.test/editor?guided=1&draftId='+deliveryDraft.id);
  await owner.getByRole('button',{name:/Step 4: Details & delivery/}).click();
  const delivery=productDetails.getByRole('region',{name:'Delivery & returns',exact:true});
  const readyDays=delivery.getByRole('textbox',{name:'Ready to send in (days)',exact:true});
  assert.equal(await readyDays.inputValue(),'3');
  await delivery.getByText(dispatchRule,{exact:false}).waitFor();
  assert.equal(await productDetails.getByText(dispatchRule,{exact:false}).count(),1);
  assert.equal(await productDetails.getByRole('button',{name:/Go to field for Ready to send in/}).count(),0);
  assert.equal(await readyDays.evaluate((input:Element)=>document.getElementById(input.getAttribute('aria-describedby')??'')?.textContent?.includes('Needed before customers can order')),true);
  await delivery.getByRole('button',{name:/^Made to order: I make it/}).click();
  const makingDays=delivery.getByRole('textbox',{name:'Making and packing time (days)',exact:true});
  assert.equal(await makingDays.inputValue(),'3');
  await delivery.getByText(dispatchRule,{exact:false}).waitFor();
  await makingDays.fill('4');
  await draftSaved();
  assert.equal((await getProductWorkspace(f.db,photoCtx.actorId,deliveryDraft.id)).answers.preparationDays,'4');
  // A delayed file list can leave the browser unaware of an existing video.
  // The real draft guard must reject the pair without changing the saved version.
  function clipBox(type:string,bytes:Uint8Array){
   const box=Buffer.alloc(8+bytes.length);
   box.writeUInt32BE(box.length);box.write(type,4);box.set(bytes,8);
   return box;
  }
  const mediaHeader=Buffer.alloc(100);
  mediaHeader.writeUInt32BE(1000,12);mediaHeader.writeUInt32BE(10000,16);
  const track=clipBox('trak',clipBox('mdia',Buffer.concat([
   clipBox('mdhd',mediaHeader),clipBox('hdlr',Buffer.concat([Buffer.alloc(8),Buffer.from('vide'),Buffer.alloc(12)])),
  ])));
  const brokenVideo=Buffer.concat([clipBox('ftyp',Buffer.from('isom0000isom')),
   clipBox('moov',Buffer.concat([clipBox('mvhd',mediaHeader),track])),clipBox('mdat',Buffer.alloc(8))]);
  // Record real frames locally so a valid container with no decodable picture
  // cannot pass the replacement check. Chromium writes fragmented MP4 files
  // with unknown duration, so supply the known clip length for the server.
  const videoBytes=Buffer.from(await owner.evaluate(async()=>{
   const canvas=document.createElement('canvas');
   canvas.width=64;canvas.height=64;
   const context=canvas.getContext('2d')!;
   const stream=canvas.captureStream(12);
   const recorder=new MediaRecorder(stream,{mimeType:'video/mp4;codecs=vp9'});
   const final=new Promise<Blob>(resolve=>{recorder.ondataavailable=event=>resolve(event.data);});
   recorder.start();
   for(const shade of ['red','blue','green']){
    context.fillStyle=shade;
    context.fillRect(0,0,64,64);
    await new Promise(resolve=>setTimeout(resolve,125));
   }
   recorder.stop();
   const blob=await final;
   stream.getTracks().forEach(track=>track.stop());
   return [...new Uint8Array(await blob.arrayBuffer())];
  }));
  for(const header of ['mdhd','mvhd']){
   const start=videoBytes.indexOf(header)+4;
   assert.ok(start>3);
   const wide=videoBytes[start]===1;
   const scale=videoBytes.readUInt32BE(start+(wide?20:12));
   if(wide)videoBytes.writeBigUInt64BE(BigInt(scale),start+24);
   else videoBytes.writeUInt32BE(scale,start+16);
  }
  for(const width of [390,1440]){
   const context=(operation:string)=>({...photoCtx,requestId:'guided-media-'+width+'-'+operation,now:++clock});
   const entry=await saveProductWorkspace(f.db,context('create'),photoInput);
   const clip=await uploadProductIntakeMedia(f.db,bucket,context('clip'),{
    draftId:entry.id,file:new File([new Uint8Array(videoBytes)],'original.mp4',{type:'video/mp4'}),
   });
   const cover=await uploadProductIntakeMedia(f.db,bucket,context('cover'),{
    draftId:entry.id,file:new File([new Uint8Array(png)],'cover.png',{type:'image/png'}),
   });
   const baseline=await saveProductWorkspace(f.db,{...context('attach'),expectedRevision:String(entry.revision)},
    {...photoInput,draftId:entry.id,mediaIds:[cover.id,clip.id]});
   const readDraft=()=>getProductWorkspace(f.db,photoCtx.actorId,entry.id);
   const saves=()=>writes.filter(body=>body.action==='save'&&body.draftId===entry.id);
   const videoRow=(name:string)=>owner.getByRole('group',{name:'Video: '+name,exact:true});
   const removeVideo={name:'Remove from this draft',exact:true};
   const original=videoRow('original.mp4'),replacementClip=videoRow('second.mp4');
   await owner.setViewportSize({width,height:844});
   delayedUploadId=clip.id;
   await owner.goto('https://intake-flow.test/editor?guided=1&draftId='+entry.id);
   await owner.getByRole('button',{name:/Step 1: Photos/}).click();
   await photoCard('cover.png').waitFor();
   const rejected=owner.waitForResponse((response:import('playwright').Response)=>
    response.url().endsWith('/api/seller/product-intakes/workspace')&&response.status()===413);
   await owner.locator('input[type=file][accept="video/mp4"]').setInputFiles({
    name:'second.mp4',mimeType:'video/mp4',buffer:videoBytes,
   });
   const error=await (await rejected).json();
   assert.equal(error.code,'product_video_count');
   assert.equal(error.phase,'rejected_before_write');
   assert.equal((await readDraft()).versionId,baseline.versionId);
   assert.equal(saves().length,1);
   const mediaMessage=owner.locator('#guided-media-error');
   await mediaMessage.waitFor();
   assert.match(await mediaMessage.innerText(),/2 videos.*remove/i);
   delayedUploadId=undefined;
   await owner.evaluate(()=>window.dispatchEvent(new Event('focus')));
   await original.getByText('original.mp4').waitFor();
   await replacementClip.getByText('second.mp4').waitFor();
   await owner.getByRole('button',{name:/Step 3: Price & stock/}).click();
   await owner.getByRole('button',{name:'Fix photos or video',exact:true}).click();
   await mediaMessage.waitFor();
   await owner.waitForFunction(()=>document.activeElement?.id==='guided-media-error');
   assert.equal(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   await original.getByRole('button',removeVideo).click();
   await mediaMessage.waitFor({state:'hidden'});
   await draftSaved();
   const recovered=await readDraft();
   const secondId=recovered.uploads.find(file=>file.originalName==='second.mp4')?.id;
   assert.ok(secondId);
   assert.deepEqual(recovered.mediaIds,[cover.id,secondId]);
   assert.ok(recovered.uploads.some(file=>file.id===clip.id),'The previous upload must be retained');
   assert.equal(saves().length,2);
   assert.notEqual(saves()[0].requestId,saves()[1].requestId);
   await owner.reload();
   await owner.getByRole('button',{name:/Step 1: Photos/}).click();
   await replacementClip.getByRole('button',removeVideo).waitFor();
   await photoCard('cover.png').waitFor();
   assert.equal(await mediaMessage.count(),0);
   const videoFiles=owner.locator('input[type=file][accept="video/mp4"]');
   const changeVideo=owner.getByLabel('Change video',{exact:true});
   assert.equal(await videoFiles.count(),1);
   assert.equal(await changeVideo.count(),1);
   assert.equal(await owner.getByText('Add a video',{exact:false}).count(),0);
   assert.match(await replacementClip.innerText(),/Video uploaded/);
   await changeVideo.setInputFiles({name:'empty.mp4',mimeType:'video/mp4',buffer:Buffer.alloc(0)});
   const invalidVideo=owner.getByRole('alert').filter({hasText:'empty.mp4'});
   await invalidVideo.waitFor();
   await owner.getByText('Your original video is still here.',{exact:true}).waitFor();
   assert.match(await invalidVideo.innerText(),/This file is empty\. Choose another video\./);
   assert.match(await replacementClip.innerText(),/Video uploaded/);
   assert.equal((await readDraft()).versionId,recovered.versionId);
   const anotherVideo=Buffer.concat([videoBytes,clipBox('free',Buffer.alloc(4))]);
   const retryFile=owner.getByLabel('Choose another file',{exact:true});
   await retryFile.setInputFiles({name:'undecodable.mp4',mimeType:'video/mp4',buffer:brokenVideo});
   await owner.getByRole('alert').filter({hasText:'could not play the video'}).waitFor();
   assert.equal((await readDraft()).versionId,recovered.versionId);
   await owner.getByText('Your original video is still here.',{exact:true}).waitFor();
   await retryFile.setInputFiles({name:'final.mp4',mimeType:'video/mp4',buffer:anotherVideo});
   await invalidVideo.waitFor({state:'hidden'});
   const finalClip=videoRow('final.mp4');
   await finalClip.getByRole('button',removeVideo).waitFor();
   await finalClip.locator('video').scrollIntoViewIfNeeded();
   assert.equal(await finalClip.locator('video').evaluate(async (video: HTMLVideoElement) => {
    await video.play();
    video.pause();
    return video.videoWidth;
   }),64);
   await draftSaved();
   const replaced=await readDraft();
   const finalId=replaced.uploads.find(file=>file.originalName==='final.mp4')?.id;
   assert.ok(finalId);
   assert.deepEqual(replaced.mediaIds,[cover.id,finalId]);
   assert.ok(replaced.uploads.some(file=>file.id===secondId),'Replacing a file must preserve upload history');
   assert.equal(replaced.uploads.some(file=>file.originalName==='empty.mp4'),false);
   await owner.reload();
   await owner.getByRole('button',{name:/Step 1: Photos/}).click();
   await finalClip.getByRole('button',removeVideo).waitFor();
   assert.match(await finalClip.innerText(),/Video uploaded/);
   assert.equal(await videoFiles.count(),1);
   assert.equal(await changeVideo.count(),1);
   assert.equal(await replacementClip.getByRole('button',removeVideo).count(),0);
   const photos=owner.getByLabel('Product photo files',{exact:true});
   await photos.setInputFiles({name:'empty.png',mimeType:'image/png',buffer:Buffer.alloc(0)});
   const invalid=owner.getByRole('alert').filter({hasText:'empty.png'});
   await invalid.waitFor();
   assert.match(await invalid.innerText(),/This file is empty\. Choose another photo\./);
   assert.equal(await owner.getByRole('button',{name:'Leave out',exact:true}).isVisible(),true);
   await owner.getByLabel('Choose another file',{exact:true}).setInputFiles({name:'corrected.png',mimeType:'image/png',buffer:png});
   await invalid.waitFor({state:'hidden'});
   await photoCard('corrected.png').waitFor();
   await draftSaved();
   const fixed=await readDraft();
   assert.equal(fixed.uploads.some(file=>file.originalName==='empty.png'),false);
   assert.deepEqual(fixed.mediaIds.map(id=>fixed.uploads.find(item=>item.id===id)?.originalName),['cover.png','final.mp4','corrected.png']);
  }

  // A first submission can confirm every sellable option on the saved version once.
  const stockDraft=await saveProductWorkspace(f.db,{...photoCtx,requestId:'starting-stock-draft',now:++clock},photoInput);
  const mediaIds:string[]=[];
  for(let i=0;i<3;i++){
   const photo=await uploadProductIntakeMedia(f.db,bucket,{...photoCtx,requestId:'starting-stock-photo-'+i,now:++clock},
    {draftId:stockDraft.id,file:new File([new Uint8Array(png)],'stock-'+i+'.png',{type:'image/png'})});
   mediaIds.push(photo.id);
  }
  const startingOffers=structuredClone(categoryDraft.offers);
  for(const row of startingOffers.offers){row.id=crypto.randomUUID();row.mediaId=null;}
  const reviewDraft=await saveProductWorkspace(f.db,{...photoCtx,requestId:'starting-stock-saved',expectedRevision:String(stockDraft.revision),now:++clock},
   {...photoInput,draftId:stockDraft.id,categoryId:'intake-category',answers:categoryDraft.answers,offers:startingOffers,mediaIds});
  const stockVersion=await getProductWorkspace(f.db,photoCtx.actorId,reviewDraft.id);
  assert.equal(stockVersion.guidance.reviewReady,true,JSON.stringify(stockVersion.guidance.publication));
  await owner.setViewportSize({width:390,height:844});
  await owner.goto('https://intake-flow.test/editor?guided=1&draftId='+reviewDraft.id);
  await owner.getByRole('button',{name:/Step 5: Check & send/}).click();
  const startStock=checkScreen.getByRole('group',{name:'Starting stock'});
  await startStock.getByText('2 packs of 2',{exact:true}).waitFor();
  await startStock.getByText('5 items',{exact:true}).waitFor();
  assert.equal(await startStock.getByRole('checkbox').count(),0);
  assert.equal(await owner.getByRole('button',{name:'Send for review',exact:true}).count(),0);
  const combined=owner.getByRole('button',{name:'Confirm stock & send for review',exact:true});
  assert.equal(await combined.isEnabled(),true);
  // Even a complete draft must not submit the earlier media during an upload.
  for(const file of [{name:'pending.png',mimeType:'image/png',buffer:png},
   {name:'pending.mp4',mimeType:'video/mp4',buffer:videoBytes}]){
   await owner.getByRole('button',{name:/Step 1: Photos/}).click();
   let resume!:()=>void;
   pausedUpload=new Promise<void>(resolve=>{resume=resolve;});
   const request=owner.waitForRequest('**/api/seller/product-intakes/media');
   const input=file.mimeType==='video/mp4'?owner.locator('input[type=file][accept="video/mp4"]'):owner.getByLabel('Product photo files',{exact:true});
   await input.setInputFiles(file);
   await request;
   await owner.getByRole('button',{name:/Step 5: Check & send/}).click();
   const send=owner.getByRole('button',{name:'Send for review',exact:true});
   assert.equal(await send.isDisabled(),true);
   assert.equal(await owner.getByRole('button',{name:'Save and finish later'}).isDisabled(),true);
   await checkScreen.getByRole('button',{name:/Wait for your photos and video/}).waitFor();
   resume();
   pausedUpload=undefined;
   await checkScreen.getByRole('button',{name:/Retry this file or leave it out/}).waitFor();
   assert.equal(await send.isDisabled(),true);
   await owner.getByRole('button',{name:'Fix photos or video',exact:true}).click();
   await owner.getByRole('button',{name:'Leave out',exact:true}).click();
   await owner.getByRole('button',{name:/Step 5: Check & send/}).click();
   assert.equal(await combined.isEnabled(),true);
   assert.equal((await getProductWorkspace(f.db,photoCtx.actorId,reviewDraft.id)).case,null);
  }
  assert.equal(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await startStock.screenshot({path:screenshots+'/seller-initial-stock-mobile.png'});
  assert.equal(await startStock.getByRole('button',{name:'Send without stock'}).isVisible(),false);
  const readStock=()=>startingOffers.offers.map(row=>f.sqlite.prepare('SELECT available FROM offer_stock WHERE offer_id=?').get(row.id)?.available);
  assert.deepEqual(readStock(),[undefined,undefined]);
  await combined.click();
  await checkScreen.getByText('Starting stock confirmed.',{exact:true}).waitFor();
  assert.deepEqual(readStock(),[2,5]);
  await owner.reload();
  await checkScreen.getByText('Starting stock confirmed.',{exact:true}).waitFor();
  assert.equal(await combined.count(),0);
  const submitted=await getProductWorkspace(f.db,photoCtx.actorId,reviewDraft.id);
  const review=await getProductPublicationReview(f.db,'reviewer',submitted.case!.caseId);
  assert.equal(await getPublicOfferSet(f.db,review.productId),null);
  const approve={caseId:submitted.case!.caseId,versionId:review.candidate.versionId,expectedCaseRevision:String(review.caseRevision),
   action:'approve_and_publish' as const,reason:'Reviewed both choices, the seller counts and photos.',checks:{sameItem:true,accurateCover:true,eligibilityEvidence:[]}};
  const reviewer={actorId:'reviewer',requestId:'approve-starting-counts',expectedRevision:String(review.revision),now:++clock};
  // The fixture starts with a disabled seller. A stock count cannot lift that restriction.
  await assert.rejects(reviewProductPublication(f.db,reviewer,approve),{status:409});
  assert.deepEqual(readStock(),[2,5]);
  assert.equal(f.sqlite.prepare("DELETE FROM seller_restrictions WHERE seller_id='registered' AND reason_code='fixture'").run().changes,1);
  const published=await reviewProductPublication(f.db,reviewer,approve);
  assert.deepEqual(await reviewProductPublication(f.db,reviewer,approve),published);
  assert.deepEqual(readStock(),[2,5]);
  const availability=await getProductAvailability(f.db,photoCtx.actorId,review.productId);
  assert.equal(availability.startingCounts,undefined);
  const buyerView=await getPublicOfferSet(f.db,review.productId,++clock);
  assert.ok(buyerView);
  for(const [index,row] of startingOffers.offers.entries()){
   assert.equal(availability.offers.find(item=>item.offerId===row.id)?.needsReconfirmation,0);
   assert.equal(buyerView.offers.find(item=>item.id===row.id)?.available,[2,5][index]);
   assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM offer_stock_events WHERE offer_id=?').get(row.id)?.n,1);
  }
  // An older fixed item with both exchange switches on must not need invented variants.
  Object.assign(f.db,{[VARIANT_PRICING_CAPABILITY]:true});
  const beforeTerms=await getSellerReadiness(f.db,'registered',++clock);
  assert.deepEqual(beforeTerms.blockers.filter(item=>item.capability==='newOrders').map(item=>item.sourceId),['terms']);
  const terms=await getRegisteredSellerTerms(f.db,++clock);
  const acceptance=await prepareSellerCommissionAcceptance(f.db,{sellerId:'registered',actorId:photoCtx.actorId,
   context:terms.context,requestId:'keyring-accept-current-terms',now:++clock,mode:'approved_seller'});
  // Keep the profile marker and the seller's acceptance history together, as in the agreement route.
  await f.db.batch([
   f.db.prepare("UPDATE seller_profiles SET seller_agreement_version=?,seller_agreement_accepted_at=?,updated_at=? WHERE id=? AND user_id=? AND status='approved'")
    .bind(terms.agreementVersion,clock,clock,'registered',photoCtx.actorId),
   ...acceptance.statements,
  ]);
  assert.equal((await getSellerReadiness(f.db,'registered',++clock)).newOrders,true);
  async function fixedRing(sku:string,nameEn:string,legacy:boolean){
   const start=await saveProductWorkspace(f.db,{...photoCtx,requestId:sku+'-create',now:++clock},photoInput);
   const photos:string[]=[];
   for(let i=0;i<3;i++){
    const photo=await uploadProductIntakeMedia(f.db,bucket,{...photoCtx,requestId:sku+'-photo-'+i,now:++clock},
     {draftId:start.id,file:new File([new Uint8Array(png)],'ring-'+i+'.png',{type:'image/png'})});
    photos.push(photo.id);
   }
   const offer={...newGuidedOffer(),price:'300',stockIntent:'20',sku};
   const draft=await saveProductWorkspace(f.db,{...photoCtx,requestId:sku+'-save',expectedRevision:String(start.revision),now:++clock},
    {...photoInput,draftId:start.id,categoryId:'intake-category',answers:{...categoryDraft.answers,
     nameEn,descriptionEn:'One pink crochet key ring with a handmade flower doll.',
     unitContents:'One key ring',packQuantity:'1',inventoryQuantity:'20',colour:'Pink',size:'7 cm',returnEligible:'no',
     ...(legacy?{exchangeEligible:'yes',exchangeColours:'all',exchangeSizes:'all'}:{exchangeEligible:'no'})},
     offers:{axes:[],offers:[offer]},mediaIds:photos});
   return {draft,offer,photos};
  }
  const {draft:ring,offer:ringOffer,photos:ringPhotos}=await fixedRing('KEYRING-PINK','Handmade Crochet Flower Doll Keyring',true);
  assert.equal((await getProductWorkspace(f.db,photoCtx.actorId,ring.id)).guidance.reviewReady,false);
  await owner.goto('https://intake-flow.test/editor?guided=1&draftId='+ring.id);
  for(const width of [390,820,1440]){
   await owner.setViewportSize({width,height:844});
   for(const action of [/Show me where/,/Go to field · About it/,/Choose a return and exchange policy/]){
    await reviewStep.click();
    assert.doesNotMatch(await checkScreen.innerText(),/Colour or size exchange/);
    if(process.env.HB_PRODUCT_SCREENSHOTS && action.source==='Show me where')
     await owner.screenshot({path:screenshots+'/warning-'+width+'.png'});
    await checkScreen.getByRole('button',{name:action}).click();
    await owner.waitForFunction(()=>document.activeElement?.id==='studio-returnEligible');
    if(process.env.HB_PRODUCT_SCREENSHOTS && action.source==='Show me where')
     await owner.screenshot({path:screenshots+'/destination-'+width+'.png',animations:'disabled'});
    assert.ok(await returns.evaluate((el:HTMLElement)=>{
     const rect=el.getBoundingClientRect();
     return el.dataset.reviewTarget==='true'&&rect.top>=0&&rect.bottom<=innerHeight
       &&[...el.querySelectorAll('label')].every(label=>{
        const box=label.getBoundingClientRect();
        return label.contains(document.elementFromPoint(box.left+box.width/2,box.top+box.height/2));
       });
    }));
    assert.equal(await productMode.inputValue(),'fixed');
    assert.equal(await returns.getByRole('radio',{checked:true}).count(),0);
    await about.getByText(/old colour or size exchange/).waitFor();
   }
  }
  await returns.getByRole('radio',{name:'No returns or exchanges'}).check();
  await draftSaved();
  for(const width of [390,820,1440]){
   await owner.setViewportSize({width,height:844});
   await owner.reload();
   await owner.getByRole('button',{name:/Step 2: About it/}).click();
   assert.equal(await productMode.inputValue(),'fixed');
   assert.equal(await returns.getByRole('radio',{checked:true}).inputValue(),'no');
   assert.equal(await about.getByLabel(/Allow exchanges|Eligible colours|Eligible sizes/).count(),0);
   await owner.getByRole('button',{name:/Step 3: Price & stock/}).click();
   assert.equal(await prices.getByLabel('Selling price (NPR)',{exact:true}).inputValue(),'300');
   assert.equal(await prices.getByLabel('Items ready to sell',{exact:true}).inputValue(),'20');
   assert.equal(await optionPicker.count(),0);
   await owner.getByRole('button',{name:/Step 4: Details & delivery/}).click();
   assert.equal(await productDetails.getByLabel('Colour name buyers see',{exact:true}).inputValue(),'Pink');
   assert.equal(await productDetails.getByRole('textbox',{name:'Size',exact:true}).inputValue(),'7 cm');
   assert.equal(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   await reviewStep.click();
   assert.equal(await checkScreen.getByText(/two eligible|Choose a return and exchange policy/).count(),0);
   assert.equal(await combined.isEnabled(),true);
  }
  const readyRing=await getProductWorkspace(f.db,photoCtx.actorId,ring.id);
  assert.equal(readyRing.guidance.reviewReady,true,JSON.stringify(readyRing.guidance.publication));
  assert.deepEqual(readyRing.offers,{axes:[],offers:[ringOffer]});
  assert.equal(readyRing.answers.exchangeEligible,'no');
  assert.equal(readyRing.answers.exchangeShopProduct,undefined);
  assert.equal(readyRing.answers.exchangeColours,undefined);
  assert.equal(readyRing.answers.exchangeSizes,undefined);
  assert.equal(readyRing.answers.returnEligible,'no');
  assert.equal(readyRing.answers.colour,'Pink');
  assert.equal(readyRing.answers.size,'7 cm');
  assert.deepEqual(readyRing.mediaIds,ringPhotos);
  await combined.click();
  await checkScreen.getByText('Starting stock confirmed.',{exact:true}).waitFor();
  const sentRing=await getProductWorkspace(f.db,photoCtx.actorId,ring.id);
  const ringReview=await getProductPublicationReview(f.db,'reviewer',sentRing.case!.caseId);
  await reviewProductPublication(f.db,{...reviewer,requestId:'approve-keyring',expectedRevision:String(ringReview.revision),now:++clock},
   {...approve,caseId:sentRing.case!.caseId,versionId:ringReview.candidate.versionId,expectedCaseRevision:String(ringReview.caseRevision),
    reason:'Reviewed one fixed key ring, its price, photos and stock.'});
  const shopRing=await getPublicOfferSet(f.db,ringReview.productId,++clock);
  assert.ok(shopRing);
  assert.deepEqual(shopRing.axes,[]);
  assert.equal(shopRing.details?.colour,'Pink');
  assert.equal(shopRing.details?.size,'7 cm');
  assert.equal(shopRing.details?.exchangeEligible,'no');
  assert.equal(shopRing.details?.exchangeShopProduct,undefined);
  const single=selectionSummary(shopRing,restoreSelection(shopRing,{})).selected;
  assert.ok(single);
  assert.equal(single.id,ringOffer.id);
  assert.equal(single.available,20);
  assert.equal(single.orderable,true);
  assert.equal(single.pricePaisa,31500);
  await addOfferCartLine(f.db,'keyring-cart',{productId:shopRing.productId,offerId:single.id,versionId:shopRing.versionId,
   publicVersionId:shopRing.publicVersionId,pricePaisa:single.pricePaisa,quantity:1,requestId:'keyring-add-fixed'},++clock);
  const ringCart=await getCart(f.db,'keyring-cart');
  assert.equal(ringCart.itemCount,1);
  assert.equal(ringCart.hasUnavailableItems,false);
  assert.equal(ringCart.items[0].selectedOffer?.id,ringOffer.id);
  assert.equal(ringCart.items[0].pricePaisa,31500);

  // Exercise all four choices on a second listing. Only explicit consent can enable a shop swap.
  const secondRing=await fixedRing('KEYRING-ROSE','Handmade Rose Doll Keyring',false);
  const matchButton=prices.getByRole('button',{name:'Check matching products',exact:true});
  const matchLabel='Handmade Crochet Flower Doll Keyring · 20 in stock';
  const matchItem=prices.getByText(matchLabel,{exact:true});
  await owner.goto('https://intake-flow.test/editor?guided=1&draftId='+secondRing.draft.id);
  await owner.getByRole('button',{name:/Step 2: About it/}).click();
  assert.equal(await returns.getByRole('radio',{checked:true}).inputValue(),'no');
  for(const [choice,returnValue,exchangeValue] of [
   ['yes','yes','no'],['both','yes','yes'],['no','no','no'],['exchanges','no','yes'],
  ] as const){
   await returns.locator('input[value="'+choice+'"]').check();
   await draftSaved();
   const saved=await getProductWorkspace(f.db,photoCtx.actorId,secondRing.draft.id);
   assert.equal(saved.answers.returnEligible,returnValue);
   assert.equal(saved.answers.exchangeEligible,exchangeValue);
   assert.equal(saved.answers.exchangeShopProduct,exchangeValue==='yes'?'yes':undefined);
   assert.equal(saved.answers.exchangeSizes,undefined);
   assert.equal(saved.answers.exchangeColours,undefined);
   assert.deepEqual(saved.offers,{axes:[],offers:[secondRing.offer]});
   assert.equal(saved.guidance.reviewReady,true);
   await owner.reload();
   await owner.getByRole('button',{name:/Step 2: About it/}).click();
   assert.equal(await returns.getByRole('radio',{checked:true}).inputValue(),choice);
   if(choice==='both'){
    // The returnable buyer price is higher, even with the same seller price.
    await owner.getByRole('button',{name:/Step 3: Price & stock/}).click();
    await matchButton.click();
    await prices.getByText(/No match in stock right now/).waitFor();
    assert.equal(await matchItem.count(),0);
    await owner.getByRole('button',{name:/Step 2: About it/}).click();
   }
  }
  const policy=about.getByRole('region',{name:'Returns, exchanges and cover',exact:true});
  const swapSummary='Exchanges only · Same-price exchange in your shop';
  for(const width of [390,820,1440]){
   await owner.setViewportSize({width,height:844});
   assert.equal(await productMode.inputValue(),'fixed');
   assert.equal(await returns.getByRole('radio',{checked:true}).inputValue(),'exchanges');
   assert.equal(await policy.getByLabel(/Eligible colours|Eligible sizes/).count(),0);
   assert.match(await policy.innerText(),/another product from your shop at the same price/i);
   assert.match(await policy.innerText(),/in stock/i);
   assert.equal(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   if(process.env.HB_PRODUCT_SCREENSHOTS){
    await policy.evaluate((el:HTMLElement)=>el.scrollIntoView({block:'center',behavior:'instant'}));
    await owner.screenshot({path:screenshots+'/keyring-policy-'+width+'.png',animations:'disabled'});
   }
   await owner.getByRole('button',{name:/Step 3: Price & stock/}).click();
   assert.equal(await prices.getByLabel('Selling price (NPR)',{exact:true}).inputValue(),'300');
   assert.equal(await prices.getByLabel('Items ready to sell',{exact:true}).inputValue(),'20');
   assert.equal(await optionPicker.count(),0);
   await prices.getByText(swapSummary,{exact:true}).waitFor();
   await matchButton.click();
   await matchItem.waitFor();
   assert.equal(await owner.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
   if(process.env.HB_PRODUCT_SCREENSHOTS){
    await matchButton.evaluate((el:HTMLElement)=>el.scrollIntoView({block:'center',behavior:'instant'}));
    await owner.screenshot({path:screenshots+'/keyring-matches-'+width+'.png',animations:'disabled'});
   }
   await owner.getByRole('button',{name:/Step 4: Details & delivery/}).click();
   await productDetails.getByText(swapSummary,{exact:true}).waitFor();
   assert.equal(await productDetails.getByLabel('Colour name buyers see',{exact:true}).inputValue(),'Pink');
   assert.equal(await productDetails.getByRole('textbox',{name:'Size',exact:true}).inputValue(),'7 cm');
   await reviewStep.click();
   assert.ok((await checkScreen.innerText()).includes(swapSummary));
   assert.equal(await combined.isEnabled(),true);
   await owner.getByRole('button',{name:/Step 2: About it/}).click();
  }
  await reviewStep.click();
  await combined.click();
  await checkScreen.getByText('Starting stock confirmed.',{exact:true}).waitFor();
  const submittedRing=await getProductWorkspace(f.db,photoCtx.actorId,secondRing.draft.id);
  const swapReview=await getProductPublicationReview(f.db,'reviewer',submittedRing.case!.caseId);
  await reviewProductPublication(f.db,{...reviewer,requestId:'approve-keyring-swap',expectedRevision:String(swapReview.revision),now:++clock},
   {...approve,caseId:submittedRing.case!.caseId,versionId:swapReview.candidate.versionId,expectedCaseRevision:String(swapReview.caseRevision),
    reason:'Checked the fixed rose key ring and the seller’s same-price exchange policy.'});
  const swapRing=await getPublicOfferSet(f.db,swapReview.productId,++clock);
  assert.ok(swapRing);
  assert.equal(swapRing.details?.exchangeEligible,'yes');
  assert.equal(swapRing.details?.exchangeShopProduct,'yes');
  assert.equal(swapRing.details?.exchangeSizes,undefined);
  assert.equal(swapRing.details?.exchangeColours,undefined);
  assert.equal(swapRing.offers.length,1);
  assert.equal(swapRing.offers[0].pricePaisa,single.pricePaisa);
  assert.equal(swapRing.offers[0].available,20);
  assert.equal(swapRing.offers[0].orderable,true);
  assert.equal((await getPublicOfferSet(f.db,ringReview.productId,++clock))?.details?.exchangeShopProduct,undefined);

  // A new private edit of a published item must neither match itself nor alter the public promise.
  await owner.reload();
  const editPolicy=owner.getByRole('region',{name:'Product basics',exact:true}).locator('#studio-returnEligible');
  assert.equal(await editPolicy.getByRole('radio',{checked:true}).inputValue(),'exchanges');
  await matchButton.click();
  await matchItem.waitFor();
  assert.equal(await prices.getByText(/Handmade Rose Doll Keyring · .* in stock/).count(),0);
  await editPolicy.getByRole('radio',{name:'No returns or exchanges',exact:true}).check();
  await owner.getByRole('status').filter({hasText:/^Saved$/}).waitFor();
  await owner.reload();
  assert.equal(await editPolicy.getByRole('radio',{checked:true}).inputValue(),'no');
  assert.equal(await matchButton.count(),0);
  assert.equal((await getPublicOfferSet(f.db,swapReview.productId,++clock))?.details?.exchangeShopProduct,'yes');
  assert.deepEqual(errors,[]);
 }finally{await browser?.close();f.dispose();}
});
