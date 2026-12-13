import {buildFormAnswerInsert,listFormAnswersForSubjectPage} from '../lib/db/repositories/form-answers';
import {saveFormDraft,publishFormDraft} from '../lib/db/repositories/form-catalog';
import {authorizeFormAnswerRead} from '../lib/forms/access';
import sharpImport from 'sharp';
import type {SharpConstructor} from '../node_modules/sharp/dist/index.d.mts';
import {readProductIntakeMedia} from '../lib/products/intake-media';
import assert from 'node:assert/strict';
import test from 'node:test';
import {completeVersionFixture} from './helpers/complete-version-fixture';
import {getProductWorkspace,saveProductWorkspace} from '../lib/products/intake-workspace';
import {classifyProduct} from '../lib/db/repositories/catalog-admin';
import {archiveSellerProduct,setProductInventory,reviewProduct} from '../lib/db/repositories/products';
async function api(){const path='../lib/products/legacy-workspace',m=await import(path).catch(()=>null);assert.equal(typeof m?.openLegacyProductWorkspace,'function','Existing products need an observed-source workspace without a fabricated approved baseline.');return m!;}
async function fixture(){const f=await completeVersionFixture();f.sqlite.exec(`DELETE FROM seller_restrictions WHERE seller_id='registered';INSERT INTO categories(id,slug,name_en,is_active,sort_order,created_at,updated_at) VALUES('legacy-cat','fictional-legacy','Fictional category',1,0,1,1);INSERT INTO products(id,seller_id,category_id,slug,sku,name_en,description_en,price_paisa,inventory_quantity,producer,materials,preparation_days,variations,status,review_note,review_request_id,created_at,updated_at) VALUES('legacy-p','registered','legacy-cat','keep-this-url','KEEP-THIS-SKU','Observed existing cup','The observed row may include an old direct edit.',80000,7,'Fictional maker','Clay',0,'Blue or plain; descriptive text only','published','Previous recorded note','old-mixed-review',1,2);INSERT INTO product_media(id,product_id,object_key,original_name,mime_type,size_bytes,alt_en,sort_order,created_at) VALUES('old-photo','legacy-p','legacy/fictional-cup.png','fictional-cup.png','image/png',100,'Original fictional cup',0,1);`);return f;}
void test('opening an existing product preserves its observed source, URL, SKU, stock, files and orders without inventing approval or variants',async()=>{
 const m=await api(),f=await fixture();try{
  const product=JSON.stringify(f.sqlite.prepare("SELECT * FROM products WHERE id='legacy-p'").get()),orders=JSON.stringify(f.sqlite.prepare('SELECT * FROM orders ORDER BY id').all());await assert.rejects(m.inspectLegacyProduct(f.db,'foreign','legacy-p'));const source=await m.inspectLegacyProduct(f.db,'registered-owner','legacy-p'),ctx={actorId:'registered-owner',requestId:'open-original-product',expectedRevision:null,now:f.now},input={productId:'legacy-p',sourceFingerprint:source.sourceFingerprint,retainObserved:true};
  const opened=await m.openLegacyProductWorkspace(f.db,ctx,input),work=await getProductWorkspace(f.db,'registered-owner',opened.id);assert.equal(work.answers.nameEn,'Observed existing cup');assert.equal(work.answers.preparationDays,'');assert.equal(work.answers.variations,'Blue or plain; descriptive text only');assert.equal(work.offers.offers.length,0);assert.equal(work.legacy?.baseline,'unreconciled_observation');assert.equal(work.legacy?.media[0].id,'old-photo');assert.equal(work.publication,null);assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM product_publication_heads').get()!.n,0);assert.equal(JSON.stringify(f.sqlite.prepare("SELECT * FROM products WHERE id='legacy-p'").get()),product);assert.equal(JSON.stringify(f.sqlite.prepare('SELECT * FROM orders ORDER BY id').all()),orders);assert.equal(f.sqlite.prepare("SELECT object_key FROM product_media WHERE id='old-photo'").get()!.object_key,'legacy/fictional-cup.png');
  const changed=await saveProductWorkspace(f.db,{...ctx,requestId:'later-private-legacy-work',expectedRevision:String(work.revision)},{draftId:work.id,sellerId:'registered',categoryId:work.categoryId,answers:{...work.answers,nameEn:'Later private correction'},offers:work.offers,mediaIds:[],privateReview:work.privateReview});assert.equal((await m.openLegacyProductWorkspace(f.db,{...ctx,now:f.now+1},input)).id,opened.id);assert.equal((await getProductWorkspace(f.db,'registered-owner',opened.id)).versionId,changed.versionId);assert.equal((await getProductWorkspace(f.db,'registered-owner',opened.id)).answers.nameEn,'Later private correction');assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM product_legacy_observations').get()!.n,1);
  await assert.rejects(reviewProduct(f.db,{productId:'legacy-p',actorId:'reviewer',action:'approve',reason:'The direct-row moderation path cannot bypass the preserved workspace.',requestId:'old-path-cannot-approve',now:f.now+2}),/workspace|frozen|reconcil/i);
 }finally{f.dispose();}
});
void test('source or ownership changes before the import batch leave no orphan workspace or false observation',async()=>{
 const m=await api(),f=await fixture();try{
  const source=await m.inspectLegacyProduct(f.db,'registered-owner','legacy-p');f.setBeforeBatch(()=>f.sqlite.exec("UPDATE products SET name_en='Changed during the import' WHERE id='legacy-p'"));await assert.rejects(m.openLegacyProductWorkspace(f.db,{actorId:'registered-owner',requestId:'raced-source-import',expectedRevision:null,now:f.now},{productId:'legacy-p',sourceFingerprint:source.sourceFingerprint,retainObserved:true}));assert.equal(f.sqlite.prepare("SELECT COUNT(*) AS n FROM product_intake_drafts WHERE owner_id='registered-owner'").get()!.n,0);assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM product_legacy_observations').get()!.n,0);
  const fresh=await m.inspectLegacyProduct(f.db,'registered-owner','legacy-p');f.setBeforeBatch(()=>f.sqlite.exec("DELETE FROM user_roles WHERE user_id='registered-owner'"));await assert.rejects(m.openLegacyProductWorkspace(f.db,{actorId:'registered-owner',requestId:'raced-owner-import',expectedRevision:null,now:f.now+1},{productId:'legacy-p',sourceFingerprint:fresh.sourceFingerprint,retainObserved:true}));assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM product_legacy_observations').get()!.n,0);
 }finally{f.dispose();}
});

void test('explicit reuse validates and retains an immutable private copy while preserving the original file and later private edits',async()=>{
 const m=await api();assert.equal(typeof m.reuseLegacyProductMedia,'function');const f=await fixture();try{
  const sharp=sharpImport as SharpConstructor,bytes=new Uint8Array(await sharp({create:{width:64,height:48,channels:3,background:'#cbb9a5'}}).png().toBuffer()).buffer;f.sqlite.prepare("UPDATE product_media SET size_bytes=? WHERE id='old-photo'").run(bytes.byteLength);
  const stored=new Map<string,{bytes:ArrayBuffer;customMetadata:Record<string,string>}>([['legacy/fictional-cup.png',{bytes,customMetadata:{}}]]);let puts=0;const bucket={async get(key:string){const row=stored.get(key);return row?{body:new Blob([row.bytes]).stream(),size:row.bytes.byteLength,customMetadata:row.customMetadata}:null;},async head(key:string){const row=stored.get(key);return row?{size:row.bytes.byteLength,customMetadata:row.customMetadata}:null;},async put(key:string,value:ArrayBuffer,options:{customMetadata:Record<string,string>}){puts++;stored.set(key,{bytes:value,customMetadata:options.customMetadata});throw new Error('Fictional lost acknowledgement after the private copy was stored.');}} as unknown as R2Bucket;
  const source=await m.inspectLegacyProduct(f.db,'registered-owner','legacy-p'),ctx={actorId:'registered-owner',requestId:'legacy-copy-workspace',expectedRevision:null,now:f.now},opened=await m.openLegacyProductWorkspace(f.db,ctx,{productId:'legacy-p',sourceFingerprint:source.sourceFingerprint,retainObserved:true}),copyCtx={...ctx,requestId:'reuse-original-photo',now:f.now+1},input={draftId:opened.id,mediaId:'old-photo'};await assert.rejects(m.reuseLegacyProductMedia(f.db,bucket,{...copyCtx,actorId:'foreign'},input));
  const copied=await m.reuseLegacyProductMedia(f.db,bucket,copyCtx,input);assert.notEqual(copied.id,'old-photo');const work=await getProductWorkspace(f.db,'registered-owner',opened.id);const later=await saveProductWorkspace(f.db,{...ctx,requestId:'private-edit-after-file-copy',expectedRevision:String(work.revision),now:f.now+2},{draftId:work.id,sellerId:'registered',categoryId:work.categoryId,answers:{...work.answers,nameEn:'Preserve this later private edit'},offers:work.offers,mediaIds:[],privateReview:work.privateReview});assert.deepEqual(await m.reuseLegacyProductMedia(f.db,bucket,{...copyCtx,now:f.now+3},input),copied);assert.equal(puts,1);assert.equal(stored.size,2);assert.deepEqual(stored.get('legacy/fictional-cup.png')!.bytes,bytes);assert.equal((await getProductWorkspace(f.db,'registered-owner',work.id)).versionId,later.versionId);assert.equal((await readProductIntakeMedia(f.db,bucket,'registered-owner',copied.id,null)).sizeBytes,bytes.byteLength);assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM product_legacy_media_copies').get()!.n,1);
 }finally{f.dispose();}
});

void test('linked products reject old direct stock, archive, classification and unpublish mutations',async()=>{
 const m=await api(),f=await fixture();try{const source=await m.inspectLegacyProduct(f.db,'registered-owner','legacy-p');await m.openLegacyProductWorkspace(f.db,{actorId:'registered-owner',requestId:'link-before-old-actions',expectedRevision:null,now:f.now},{productId:'legacy-p',sourceFingerprint:source.sourceFingerprint,retainObserved:true});const before=JSON.stringify(f.sqlite.prepare("SELECT * FROM products WHERE id='legacy-p'").get());
  await assert.rejects(archiveSellerProduct(f.db,{productId:'legacy-p',sellerId:'registered',actorId:'registered-owner',now:f.now+1}),/workspace|availability/i);
  await assert.rejects(setProductInventory(f.db,{productId:'legacy-p',sellerId:'registered',actorId:'registered-owner',quantity:99,reason:'Old direct stock write must not bypass retained offer counts.',now:f.now+1}),/workspace|offer/i);
  await assert.rejects(classifyProduct(f.db,{productId:'legacy-p',categoryId:'legacy-cat',occasionIds:[],actorId:'reviewer',requestId:'old-classification',now:f.now+1}),/workspace|version|candidate/i);
  await assert.rejects(reviewProduct(f.db,{productId:'legacy-p',actorId:'reviewer',action:'unpublish',reason:'Use independent availability instead of changing the publication row.',requestId:'old-unpublish',now:f.now+1}),/workspace|version|publication/i);assert.equal(JSON.stringify(f.sqlite.prepare("SELECT * FROM products WHERE id='legacy-p'").get()),before);
 }finally{f.dispose();}
});

void test('retained product form history keeps original labels, values and owner boundaries after workspace import',async()=>{
 const f=await fixture(),m=await api();try{
  const formId='seller.product-submission',base={formId,actorId:'reviewer',actorRole:'super_admin' as const,expectedPublishedVersion:0,reason:'Retain fictional original packaging answers.',now:f.now},field={id:'pack_note',key:'pack_note',type:'short_text' as const,label:'Original packaging question',required:false,order:0,status:'active' as const};
  const draft=await saveFormDraft(f.db,{...base,requestId:'legacy-form-question',config:{formId,fields:[field]}});await publishFormDraft(f.db,{...base,draftId:draft.id,expectedDraftRevision:draft.revision,requestId:'legacy-form-published'});
  await buildFormAnswerInsert(f.db,{formId,requestId:'legacy-original-answer',versionId:draft.id,subjectType:'product',subjectId:'legacy-p',actorId:'registered-owner',answers:{formId,version:1,answers:[{fieldId:'pack_note',label:field.label,type:'short_text',value:'Original paper sleeve.'}]},now:f.now+1}).run();
  const before=JSON.stringify(f.sqlite.prepare('SELECT * FROM form_answer_sets').all()),source=await m.inspectLegacyProduct(f.db,'registered-owner','legacy-p');await m.openLegacyProductWorkspace(f.db,{actorId:'registered-owner',requestId:'history-import',expectedRevision:null,now:f.now+2},{productId:'legacy-p',sourceFingerprint:source.sourceFingerprint,retainObserved:true});
  const second=await saveFormDraft(f.db,{...base,expectedPublishedVersion:1,requestId:'legacy-question-retired',config:{formId,fields:[{...field,status:'archived' as const}]}});await publishFormDraft(f.db,{...base,expectedPublishedVersion:1,draftId:second.id,expectedDraftRevision:second.revision,requestId:'legacy-question-retired-published'});
  const history=await listFormAnswersForSubjectPage(f.db,{subjectType:'product',subjectId:'legacy-p',formId});assert.equal(history.answers.length,1);const answer=history.answers[0];assert.equal(answer.answers.answers[0].label,'Original packaging question');assert.equal(answer.answers.answers[0].value,'Original paper sleeve.');assert.deepEqual(answer.historicalFieldIds,['pack_note']);assert.equal(await authorizeFormAnswerRead(f.db,{id:'registered-owner',role:'seller'},answer),true);assert.equal(await authorizeFormAnswerRead(f.db,{id:'managed-owner',role:'seller'},answer),false);assert.equal(JSON.stringify(f.sqlite.prepare('SELECT * FROM form_answer_sets').all()),before);
 }finally{f.dispose();}
});

void test('Super Admin can approve an older listing at its selling price with the unverified discount omitted',async()=>{
 const f=await fixture();try{
  f.sqlite.exec("UPDATE products SET status='under_review',compare_at_price_paisa=100000 WHERE id='legacy-p'");
  const input={productId:'legacy-p',actorId:'reviewer',action:'approve' as const,reason:'Reviewed the listing at its submitted selling price.',requestId:'legacy-omit-discount',now:f.now,omitOriginalPricePaisa:100000};
  await assert.rejects(reviewProduct(f.db,{...input,actorId:'delegate'}),/permission/i);
  await assert.rejects(reviewProduct(f.db,{...input,omitOriginalPricePaisa:110000}),/previous price changed/i);
  assert.equal(await reviewProduct(f.db,input),'approved');
  assert.equal(await reviewProduct(f.db,{...input,action:'publish',omitOriginalPricePaisa:undefined,requestId:'legacy-publish-regular'}),'published');
  const row=f.sqlite.prepare("SELECT status,price_paisa,compare_at_price_paisa FROM products WHERE id='legacy-p'").get();
  assert.equal(row?.price_paisa,80000);
  assert.equal(row?.compare_at_price_paisa,null);
  const audit=f.sqlite.prepare('SELECT previous_json,next_json FROM audit_logs WHERE request_id=?').get(input.requestId);
  assert.equal(JSON.parse(String(audit?.previous_json)).compareAtPricePaisa,100000);
  assert.equal(JSON.parse(String(audit?.next_json)).compareAtPricePaisa,null);
 }finally{f.dispose();}
});
