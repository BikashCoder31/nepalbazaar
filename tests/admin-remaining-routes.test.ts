import {createStaffApplicationNotice} from './helpers/second-maker-notification';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { completeVersionFixture } from './helpers/complete-version-fixture';
import { publishedOfferFixture } from './helpers/public-offer-fixture';
import { payoutTransferFixture } from './helpers/payout-transfer-fixture';
import { installFixtureTables } from './helpers/delivery-partner-fixture';
import { installFixtureCustomerCodSchema } from './helpers/customer-cod-fixture';
import { ACTOR_INTENT_HEADER } from '../lib/http/actor-intent';
import { MailDeliveryError, type DeliveryMailService } from '../lib/email/delivery-attempts';
import { deliverBusinessEmails } from '../lib/operations/business-notifications';

// Request objects go directly to the imported handlers. The capture service requires the local origin.
const origin = 'http://localhost:3018';
const state = { subject: '', courier: undefined as {origin:string;token:string}|undefined, db: null as D1Database | null, databaseReads: 0, mediaReads: 0,
  mail: undefined as DeliveryMailService | undefined,
  bucket: undefined as { get: (key:string)=>Promise<unknown> } | undefined };
Object.assign(globalThis, { adminRouteFixture: state });
registerHooks({
  resolve(specifier, context, next) {
    const fixtures: Record<string,string> = {
      'cloudflare:workers': `const s=globalThis.adminRouteFixture;export const env={
        APP_ORIGIN:"${origin}",HASTABAZAAR_RUNTIME_ENV:"local_staging",NODE_ENV:"development",
        get NCM_API_BASE_URL(){return s.courier?.origin},get NCM_API_TOKEN(){return s.courier?.token},
        get EMAIL(){return s.mail},get DB(){s.databaseReads++; return s.db},get MEDIA(){s.mediaReads++; if(s.bucket)return s.bucket; throw Error("Unexpected private media read")}
      }`,
      '@/app/auth': 'export async function getAuthenticatedUser(){const userId=globalThis.adminRouteFixture.subject;return userId?{userId,email:userId+"@local.hastabazaar.test",mailboxVerified:false}:null} export const requireAuthenticatedUser=getAuthenticatedUser',
      'next/navigation':'export function redirect(url){throw Error(url)}',
    };
    return fixtures[specifier] ? {url:'data:text/javascript,'+encodeURIComponent(fixtures[specifier]),shortCircuit:true} : next(specifier,context);
  },
});

const routes = [
  ['/api/admin/delivery-partners/ncm/dispatch', ['POST'], () => import('../app/api/admin/delivery-partners/ncm/dispatch/route')],
  ['/api/admin/delivery-partners/ncm/review', ['POST'], () => import('../app/api/admin/delivery-partners/ncm/review/route')],
  ['/api/admin/delivery-partners/ncm', ['POST'], () => import('../app/api/admin/delivery-partners/ncm/route')],
  ['/api/admin/delivery-partners', ['POST'], () => import('../app/api/admin/delivery-partners/route')],
  ['/api/admin/order-emails/retry', ['POST'], () => import('../app/api/admin/order-emails/retry/route')],
  ['/api/admin/customers/[id]/cod-confirmation', ['POST'], () => import('../app/api/admin/customers/[id]/cod-confirmation/route')],
  ['/api/admin/sellers/[id]/checklist', ['POST'], () => import('../app/api/admin/sellers/[id]/checklist/route')],
  ['/api/admin/seller-documents/[id]', ['GET'], () => import('../app/api/admin/seller-documents/[id]/route')],
  ['/api/admin/seller-documents/[id]/verify', ['GET', 'POST'], () => import('../app/api/admin/seller-documents/[id]/verify/route')],
  ['/api/admin/sellers/[id]/public-profile/media/[mediaId]', ['GET'], () => import('../app/api/admin/sellers/[id]/public-profile/media/[mediaId]/route')],
  ['/admin/products/preview/[id]/media/[mediaId]', ['GET'], () => import('../app/admin/products/preview/[id]/media/[mediaId]/route')],
  ['/api/admin/product-concerns/media/[id]', ['GET'], () => import('../app/api/admin/product-concerns/media/[id]/route')],
  ['/api/admin/homepage/banner-products', ['GET'], () => import('../app/api/admin/homepage/banner-products/route')],
  ['/api/admin/payments/files/[id]', ['GET'], () => import('../app/api/admin/payments/files/[id]/route')],
  ['/api/admin/payments/orders/[orderId]/release', ['GET', 'POST'], () => import('../app/api/admin/payments/orders/[orderId]/release/route')],
  ['/api/admin/platform-service-fee-refunds', ['GET', 'POST'], () => import('../app/api/admin/platform-service-fee-refunds/route')],
  ['/api/admin/business-emails', ['POST'], () => import('../app/api/admin/business-emails/route')],
  ['/api/admin/email-delivery/resend', ['POST'], () => import('../app/api/admin/email-delivery/resend/route')],
  ['/api/admin/system-health/incidents/[id]', ['GET'], () => import('../app/api/admin/system-health/incidents/[id]/route')],
  ['/admin/system-health/checks', ['GET'], () => import('../app/admin/system-health/checks/route')],
] as const;
function request(path:string,body?:unknown, actor='reviewer') {
  return new Request(origin+path,{method:body===undefined?'GET':'POST',
    headers:{origin,'content-type':'application/json',[ACTOR_INTENT_HEADER]:actor},
    body:body===undefined?undefined:JSON.stringify(body)});
}

void test('protected staff handlers reject signed-out requests without accessing private data',async t=>{
  state.subject='';
  const context={params:Promise.resolve({id:'private-case',orderId:'order',mediaId:'image'})};
  for(const [path,methods,load] of routes) {
    for(const method of methods) {
      await t.test(method+' '+path,async()=>{
        state.databaseReads=0;
        state.mediaReads=0;
        const handlers:Partial<Record<'GET'|'POST',(request:Request,ctx:typeof context)=>Promise<Response>>>=await load();
        const action=handlers[method];
        assert.ok(action);
        const result=await action(request(path,method==='POST'?{}:undefined),context);
        assert.ok([401,403,404].includes(result.status),'Received '+result.status+' for '+path);
        assert.doesNotMatch(await result.text(),/private-case|@local\.hastabazaar\.test|mock-secret/);
        assert.equal(state.mediaReads,0);
        assert.equal(state.databaseReads,0);
      });
    }
  }
});

void test('manual email recovery requires the current actor, waits until due and captures the original job once',async t=>{
  const now=Date.now();
  const f=await completeVersionFixture(now-60_000);
  try {
    state.db=f.db;
    state.subject='reviewer';
    const { POST:resend }=await import('../app/api/admin/email-delivery/resend/route');
    const { POST:orders }=await import('../app/api/admin/order-emails/retry/route');
    const { POST:business }=await import('../app/api/admin/business-emails/route');
    await createStaffApplicationNotice(f.db, now);
    const id=f.sqlite.prepare("SELECT id FROM notification_messages WHERE channel='email' AND business_event_key=template_key AND template_key='business.seller_application.submitted' AND audience_role='staff'").get()?.id;
    assert.equal(typeof id,'string');
    const target=String(id);
    const retry=(actor='reviewer')=>resend(request('/api/admin/email-delivery/resend',{kind:'business',id:target},actor));
    const failed=await deliverBusinessEmails(f.db,{transport:'capture',async send(){
      throw new MailDeliveryError('temporary','delivery_failed');
    }},origin,{jobId:target,limit:1,now});
    assert.equal(failed.failed,1);
    let captured=0;
    state.mail={transport:'capture',async send(_message,context){
      await context?.beforeHandoff();
      captured++;
      return {outcome:'captured',transport:'capture',receipt:'local-only'};
    }};
    assert.equal((await orders(request('/api/admin/order-emails/retry',{},'previous'))).status,403);
    assert.equal((await business(request('/api/admin/business-emails',{},'previous'))).status,403);
    assert.equal((await retry('previous')).status,403);
    const waiting=await retry();
    assert.equal(waiting.status,202,await waiting.clone().text());
    const scheduled=await waiting.json() as {state:string;nextAt:number};
    assert.equal(scheduled.state,'scheduled');
    assert.ok(scheduled.nextAt>now);
    assert.equal(captured,0);
    t.mock.method(Date,'now',()=>scheduled.nextAt+1);
    const sent=await retry();
    assert.equal(sent.status,200,await sent.clone().text());
    assert.deepEqual(await sent.json(),{state:'processed'});
    assert.equal((await retry()).status,409);
    assert.equal(captured,1);
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM audit_logs WHERE subject_id=? AND actor_id='reviewer' AND action LIKE 'business.email.processing.%'").get(target)?.n,2);
    for (const [path,action] of [['/api/admin/order-emails/retry',orders],['/api/admin/business-emails',business]] as const) {
      const result=await action(request(path,{}));
      assert.equal(result.status,200,await result.clone().text());
      assert.equal((await result.json() as {failed:number}).failed,0);
    }
  } finally {state.subject='';state.db=null;state.mail=undefined;f.dispose();}
});

void test('homepage banner search follows published product visibility, permissions and the saved product name',async()=>{
  const f=await publishedOfferFixture();
  try {
    state.db=f.db;
    state.subject='reviewer';
    const { GET }=await import('../app/api/admin/homepage/banner-products/route');
    const id=encodeURIComponent(f.productId);
    const find=(query:string)=>GET(request('/api/admin/homepage/banner-products?'+query));
    const result=await find('id='+id+'&id='+id);
    assert.equal(result.status,200,await result.clone().text());
    assert.equal(result.headers.get('cache-control'),'no-store');
    const expected=f.sqlite.prepare('SELECT p.id,p.name_en AS nameEn,s.trading_name AS tradingName FROM products p JOIN seller_profiles s ON s.id=p.seller_id WHERE p.id=?').get(f.productId);
    assert.ok(expected);
    assert.deepEqual(await result.json(),{products:[{...expected}]});
    const search=await find('q='+encodeURIComponent(String(expected.nameEn)));
    assert.deepEqual(await search.json(),{products:[{...expected}]});
    assert.equal((await find('id=%20')).status,400);
    state.subject='delegate';
    assert.equal((await find('id='+id)).status,403);
    state.subject='reviewer';
    f.sqlite.prepare('UPDATE categories SET is_active=0 WHERE id=(SELECT category_id FROM products WHERE id=?)').run(f.productId);
    assert.deepEqual(await (await find('id='+id)).json(),{products:[]});
  } finally {state.subject='';state.db=null;f.dispose();}
});

void test('a courier settings change reaches dispatch, a repeat booking keeps one label, and one action needs one review',async t=>{
  const {manualOrderFixture}=await import('./helpers/manual-payment-fixture');
  const {installNcmFixtureTables}=await import('./helpers/ncm-fixture-tables');
  const {ncmConnectionFingerprint}=await import('../lib/shipping/nepal-can-move');
  const {readDispatchParcels}=await import('../app/admin/orders/dispatch/read-dispatch');
  const {recordNcmComment}=await import('../lib/delivery/ncm-progress');
  const {POST:settings}=await import('../app/api/admin/delivery-partners/ncm/route');
  const {POST:dispatch}=await import('../app/api/admin/delivery-partners/ncm/dispatch/route');
  const {POST:review}=await import('../app/api/admin/delivery-partners/ncm/review/route');
  const f=await manualOrderFixture({method:'cod'});
  try {
    const courier={origin:'http://127.0.0.1:1',token:'isolated-courier'};
    let creations=0;
    const pickups:{branch:string;ticket_type:string;message:string}[]=[];
    let reference='';
    let packageName='';
    const unexpected:string[]=[];
    t.mock.method(globalThis,'fetch',async(url:URL,init:RequestInit)=>{
      if(url.origin===courier.origin){
        if(url.pathname==='/api/v1/shipping-rate')return Response.json({charge:'110.25'});
        if(url.pathname==='/api/v1/order/create'){
          creations++;
          assert.ok(typeof init.body==='string');
          const order=JSON.parse(init.body) as {vref_id:string;package:string};
          reference=order.vref_id;
          packageName=order.package;
          return Response.json({Message:'Order Successfully Created',orderid:747});
        }
        if(url.pathname==='/api/v2/vendor/ticket/create/new'){
          assert.equal(init.method,'POST');
          assert.ok(typeof init.body==='string');
          pickups.push(JSON.parse(init.body));
          return Response.json({ticket:774},{status:201});
        }
        if(url.pathname==='/api/v2/vendor/order/label/747')return Response.json({
          orderid:747,from_branch:'KATHMANDU',to_branch:'GODAWARI',receiver:{name:'Test Receiver'},
          description:{vendor_orderid:reference,package:packageName}});
      }
      unexpected.push(String(url));
      throw Error('Unexpected outbound request');
    });
    state.courier=courier;
    state.db=f.db;
    state.subject='reviewer';
    state.mail={transport:'capture',async send(_message,context){
      await context?.beforeHandoff();
      return {outcome:'captured',transport:'capture',receipt:'local-only'};
    }};
    installFixtureTables(f.sqlite);
    installNcmFixtureTables(f.sqlite);
    f.sqlite.exec(`ALTER TABLE products ADD COLUMN packed_weight_grams INTEGER;
      ALTER TABLE shipping_jobs ADD COLUMN delivery_failure_reason TEXT;
      CREATE TABLE seller_parcel_weights (order_id TEXT,seller_id TEXT,weight_grams INTEGER,
      item_count INTEGER,recorded_by TEXT,recorded_at INTEGER,request_id TEXT,PRIMARY KEY(order_id,seller_id));
      INSERT INTO delivery_partners(id,name,status,booking_mode,collects_cod,created_at,updated_at)
      VALUES('ncm','Nepal Can Move','in_use','api',1,1,1)`);
    const item = f.sqlite.prepare('SELECT seller_id,COUNT(*) AS itemCount FROM order_items WHERE order_id=? GROUP BY seller_id LIMIT 1')
      .get(f.orderId)!;
    const sellerId = String(item.seller_id);
    f.sqlite.prepare("UPDATE orders SET status='ready_for_pickup',shipping_address_json=? WHERE id=?")
      .run(JSON.stringify({recipientName:'Test Receiver',phone:'9800000000',district:'Lalitpur',municipality:'Godawari',locality:'Test Road',
        landmark:'Fictional gate',deliveryNotes:'Leave with the test receiver'}),f.orderId);
    f.sqlite.prepare("UPDATE order_items SET fulfillment_status='ready_for_pickup' WHERE order_id=?").run(f.orderId);
    f.sqlite.prepare('INSERT INTO seller_parcel_weights VALUES(?,?,?,?,?,?,?)').run(f.orderId,sellerId,550,Number(item.itemCount),'reviewer',1,'fixture-weight');
    f.sqlite.prepare(`INSERT INTO seller_operational_addresses
      (id,seller_id,purpose,province,district,municipality,locality,created_at,updated_at)
      VALUES('test-pickup',?,'pickup','Bagmati','Kathmandu','Kathmandu','Fixture pickup',1,1)
      ON CONFLICT(seller_id,purpose) DO UPDATE SET updated_at=1`).run(sellerId);
    const pickup = f.sqlite.prepare("SELECT id FROM seller_operational_addresses WHERE seller_id=? AND purpose='pickup'").get(sellerId)!;
    f.sqlite.prepare("INSERT INTO ncm_pickup_branches VALUES(?,'ncm',1,'KATHMANDU',1)").run(pickup.id!);
    const fingerprint=await ncmConnectionFingerprint(courier);
    f.sqlite.prepare(`INSERT INTO ncm_partner_settings(partner_id,connection_fingerprint,assigned_branches_json,
      branches_json,connected_at,package_name,updated_at) VALUES('ncm',?,?,?,1,'Original package',1)`)
      .run(fingerprint,JSON.stringify(['KATHMANDU']),JSON.stringify([{name:'GODAWARI',district:'Lalitpur',areas:['Godawari']}]));
    const path='/api/admin/delivery-partners/ncm';
    const input={action:'settings',partnerId:'ncm',requestId:'courier-new-package',revision:1,deliveryType:'Door2Door',packageName:'Handmade paper'};
    assert.equal((await settings(request(path,input,'previous'))).status,403);
    const updated=await settings(request(path,input));
    assert.equal(updated.status,200,await updated.clone().text());
    assert.equal((await settings(request(path,input))).status,200);
    assert.equal(f.sqlite.prepare('SELECT revision FROM ncm_partner_settings').get()?.revision,2);
    const filter={orderId:f.orderId,sellerId};
    const [before]=await readDispatchParcels(f.db,filter);
    const selected={selection:{...filter,jobId:before.jobId,version:before.version},partnerId:'ncm'};
    const prepare=await dispatch(request(path+'/dispatch',{action:'prepare',...selected}));
    assert.equal(prepare.status,200,await prepare.clone().text());
    const {draft}=await prepare.json() as {draft:{chargePaisa:number;codPaisa:number;destinationBranch:string;reviewKey:string}};
    assert.equal(draft.chargePaisa,11025);
    assert.equal(draft.codPaisa,f.order.grandTotalPaisa);
    assert.equal(draft.destinationBranch,'GODAWARI');
    const book=()=>dispatch(request(path+'/dispatch',{...selected,action:'book',requestId:'test-review-booking',
      reviewKey:draft.reviewKey,destinationBranch:draft.destinationBranch,formVersion:1,customAnswers:[]}));
    const booked=await book();
    assert.equal(booked.status,200,await booked.clone().text());
    assert.deepEqual(await (await book()).json(),{ok:true,trackingNumber:'747'});
    assert.equal(creations,1);
    assert.equal(pickups.length,1);
    assert.equal(pickups[0].branch,'KATHMANDU');
    assert.equal(pickups[0].ticket_type,'Pickup');
    assert.ok(pickups[0].message.includes('NCM order 747, Ref '+reference));
    assert.doesNotMatch(pickups[0].message,/Fictional gate|Leave with the test receiver/);
    assert.equal(packageName,input.packageName);
    const [after]=await readDispatchParcels(f.db,filter);
    assert.ok(after.jobId);
    assert.equal(after.lane,'booked');
    const saved=f.sqlite.prepare('SELECT label_json,response_json FROM ncm_bookings WHERE job_id=?').get(after.jobId);
    assert.match(String(saved?.label_json),/Handmade paper/);
    assert.equal(JSON.parse(String(saved?.response_json)).ticket,'774');
    await recordNcmComment(f.db,{booking:{jobId:after.jobId,actorId:'reviewer',partnerId:'ncm',ncmOrderId:'747'},
      eventId:'courier-comment-1',payload:{comment_id:'1',comment_type:'Action',comment:'Please confirm the pickup time.'},now:Date.now()});
    const event=f.sqlite.prepare("SELECT id FROM parcel_operation_events WHERE action='ncm_attention' AND shipping_job_id=?").get(after.jobId);
    assert.ok(event);
    const confirm=(actor='reviewer')=>review(request(path+'/review',{eventId:event.id,requestId:'review-courier-action'},actor));
    assert.equal((await confirm('previous')).status,403);
    assert.equal((await confirm()).status,200);
    assert.equal((await confirm()).status,200);
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='ncm.review_completed' AND subject_id=?").get(event.id)?.n,1);
    assert.deepEqual(unexpected,[]);
  } finally {state.db=null;state.subject='';state.mail=undefined;state.courier=undefined;f.dispose();}
});

void test('a product report gives staff the retained photo while unrelated cases and roles are refused',async()=>{
  const {reportProductConcern}=await import('../lib/products/priority-concerns');
  const {GET}=await import('../app/api/admin/product-concerns/media/[id]/route');
  const f=await publishedOfferFixture();
  try {
    state.db=f.db;
    state.subject='reviewer';
    const productId=f.productId;
    const publicVersionId=String(f.sqlite.prepare('SELECT current_version_id FROM product_publication_heads WHERE product_id=?').get(productId)?.current_version_id);
    const report=await reportProductConcern(f.db,{actorId:'registered-owner',requestId:'check-report-photo',
      expectedRevision:null,now:Date.now()},{productId,publicVersionId,kind:'misleading',note:'The photo needs checking against this product description.'});
    const photo=f.sqlite.prepare(`SELECT m.id,m.object_key,m.mime_type FROM product_priority_report_media r
      JOIN product_priority_events e ON e.id=r.event_id JOIN product_media m ON m.id=r.media_id WHERE e.case_id=? LIMIT 1`).get(report.id);
    assert.ok(photo);
    const id=String(photo.id);
    let reads=0;
    state.bucket={async get(key:string){reads++;assert.equal(key,photo.object_key);return {body:'review',size:6};}};
    const read=(caseId:string)=>GET(request('/api/admin/product-concerns/media/'+id+'?caseId='+caseId),{params:Promise.resolve({id})});
    const file=await read(report.id);
    assert.equal(file.status,200,await file.clone().text());
    assert.equal(file.headers.get('content-type'),photo.mime_type);
    assert.match(file.headers.get('cache-control')??'',/private, no-store/);
    assert.equal(await file.text(),'review');
    assert.equal((await read('missing-case')).status,404);
    state.subject='customer';
    assert.equal((await read(report.id)).status,403);
    assert.equal(reads,1);
  } finally {state.db=null;state.subject='';state.bucket=undefined;f.dispose();}
});

void test('finance can open the exact claim file, release a held paid order once and recover the original result',async()=>{
  const {PDFDocument}=await import('pdf-lib');
  const {manualOrderFixture}=await import('./helpers/manual-payment-fixture');
  const {uploadPaymentClaimFile}=await import('../lib/payments/payment-claim-files');
  const {recordBankReceipt,allocateBankReceipt}=await import('../lib/payments/manual-receipts');
  const {GET:file}=await import('../app/api/admin/payments/files/[id]/route');
  const release=await import('../app/api/admin/payments/orders/[orderId]/release/route');
  const f=await manualOrderFixture();
  try {
    state.db=f.db;
    state.subject='reviewer';
    assert.ok(f.sqlite.prepare('PRAGMA database_list').all().every(row=>row.file===''));
    f.sqlite.exec("UPDATE users SET auth_subject=id WHERE id IN ('customer','reviewer')");
    const document=await PDFDocument.create();
    document.addPage([200,200]).drawText('Isolated evidence');
    const bytes=new Uint8Array(await document.save({useObjectStreams:false}));
    const objects=new Map<string,ArrayBuffer>();
    const bucket={async get(key:string){
      const value=objects.get(key);
      return value?{body:value,arrayBuffer:async()=>value.slice(0)}:null;
    },async put(key:string,value:ArrayBuffer){objects.set(key,value.slice(0));return{};}};
    state.bucket=bucket;
    const {id}=await uploadPaymentClaimFile(f.db,bucket as unknown as R2Bucket,{actorId:'customer',authSubject:'customer',
      requestId:crypto.randomUUID(),expectedRevision:null,now:Date.now()},f.orderId,new File([bytes],'order.pdf',{type:'application/pdf'}));
    const read=(actor:string)=>file(request('/api/admin/payments/files/'+id,undefined,actor),{params:Promise.resolve({id})});
    assert.equal((await read('previous')).status,403);
    const opened=await read('reviewer');
    assert.equal(opened.status,200,await opened.clone().text());
    assert.match(opened.headers.get('cache-control')??'',/no-store/);
    assert.deepEqual(new Uint8Array(await opened.arrayBuffer()),bytes);
    const context=(requestId:string,expectedRevision:string|null)=>({actorId:'reviewer',requestId,expectedRevision,now:Date.now()});
    const receipt=await recordBankReceipt(f.db,context('isolated-receipt',null),{accountVersionId:f.accountVersionId,
      transactionIdentity:'TEST-BANK-CREDIT',bankAt:Date.now()-1000,amountMinor:f.order.grandTotalPaisa,currency:'NPR',
      payerReference:'Test customer',payerUserId:'customer',evidenceReference:'TEST-CREDIT-EVIDENCE',completedCreditConfirmed:true,
      conflictUserIds:[],reason:'Confirm the exact order credit in the isolated account.'});
    f.sqlite.exec("UPDATE users SET status='suspended' WHERE id='customer'");
    await allocateBankReceipt(f.db,context('isolated-allocation','0'),{receiptId:receipt.id,orderId:f.orderId,
      amountPaisa:f.order.grandTotalPaisa,expectedWindowRevision:0,matchingBasis:'Original customer and receipt match this order.',exceptionApproval:null});
    const window=()=>f.sqlite.prepare('SELECT revision,released_at FROM manual_payment_windows WHERE order_id=?').get(f.orderId);
    assert.equal(window()?.released_at,null);
    const args={params:Promise.resolve({orderId:f.orderId})};
    const path='/api/admin/payments/orders/'+f.orderId+'/release';
    const wire={action:'release',requestId:crypto.randomUUID(),expectedRevision:String(window()?.revision),
      input:{orderId:f.orderId,reason:'Check the paid order and confirm it can proceed to the seller.'}};
    f.sqlite.exec("UPDATE users SET status='active' WHERE id='customer'");
    const post=(actor='reviewer')=>release.POST(request(path,wire,actor),args);
    assert.equal((await post('previous')).status,403);
    assert.equal(window()?.released_at,null);
    const saved=await post();
    assert.equal(saved.status,200,await saved.clone().text());
    const original=await saved.json() as {outcome:unknown};
    const released=window();
    assert.ok(released?.released_at);
    const receiptUrl=path+'?attempt='+wire.requestId;
    assert.deepEqual(await (await release.GET(request(receiptUrl),args)).json(),{outcome:original.outcome});
    assert.deepEqual(await (await post()).json(),original);
    assert.deepEqual(window(),released);
  } finally {state.db=null;state.subject='';state.bucket=undefined;f.dispose();}
});

void test('seller document verification reopens its saved decision and keeps profile photos private until publication',async()=>{
  const {readyMaker}=await import('./helpers/company-store-lifecycle-fixture');
  const {companyStoreMakerFixture}=await import('./helpers/company-store-maker-fixture');
  const verify=await import('../app/api/admin/seller-documents/[id]/verify/route');
  const f=await companyStoreMakerFixture();
  try {
    assert.ok(f.sqlite.prepare('PRAGMA database_list').all().every(row=>row.file===''));
    f.sqlite.exec("UPDATE users SET auth_subject=id WHERE id='reviewer'");
    state.db=f.db;
    state.subject='reviewer';
    const doc=f.sqlite.prepare("SELECT id FROM seller_documents WHERE seller_id='maker' AND kind='representative_identity'").get();
    assert.ok(doc);
    const id=String(doc.id);
    const args={params:Promise.resolve({id})};
    const path='/api/admin/seller-documents/'+id+'/verify';
    const decision={sellerId:f.sellerId,reason:'Reviewed the original identity evidence independently.',
      commandId:'original-identity-review',decision:'verify'};
    const save=()=>verify.POST(request(path,decision),args);
    const first=await save();
    assert.equal(first.status,200,await first.clone().text());
    const outcome=await first.json();
    const get=(actor='reviewer')=>verify.GET(request(path+'?commandId='+decision.commandId,undefined,actor),args);
    assert.equal((await get('previous')).status,403);
    assert.deepEqual(await (await get()).json(),outcome);
    assert.deepEqual(await (await save()).json(),outcome);
    assert.equal(f.sqlite.prepare("SELECT count(*) n FROM audit_logs WHERE action='seller.document.verified' AND subject_id=?").get(id)?.n,1);
  } finally { state.db=null;state.subject='';f.sqlite.close(); }
  const maker=await readyMaker();
  try {
    const { PNG }=await import('pngjs');
    const {savePublicProfileMedia,getPublishedProfileMedia}=await import('../lib/sellers/public-profile-media');
    const {GET}=await import('../app/api/admin/sellers/[id]/public-profile/media/[mediaId]/route');
    assert.ok(maker.sqlite.prepare('PRAGMA database_list').all().every(row=>row.file===''));
    maker.sqlite.exec("UPDATE users SET auth_subject=id WHERE id='reviewer'");
    state.db=maker.db;
    state.subject='reviewer';
    const image=new PNG({width:2,height:2});
    image.data.fill(255);
    const bytes=new Uint8Array(PNG.sync.write(image));
    const stored=new Map<string,unknown>();
    const bucket={async put(key:string,value:unknown){stored.set(key,value);return{};}} as unknown as R2Bucket;
    state.bucket={async get(key:string){assert.ok(stored.has(key));return {body:stored.get(key)};}};
    const mediaId=await savePublicProfileMedia(maker.db,bucket,{sellerId:maker.sellerId,actorId:maker.actorId,kind:'profile_image',
      file:new File([bytes],'shop.png',{type:'image/png'}),requestId:'isolated-shop-photo',now:maker.now+10});
    const read=(id:string)=>GET(request('/api/admin/sellers/'+id+'/public-profile/media/'+mediaId),{params:Promise.resolve({id,mediaId})});
    const file=await read(maker.sellerId);
    assert.equal(file.status,200);
    assert.match(file.headers.get('cache-control')??'',/private, no-store/);
    assert.deepEqual(new Uint8Array(await file.arrayBuffer()),bytes);
    assert.equal(await getPublishedProfileMedia(maker.db,mediaId,Date.now()),null);
    assert.equal((await read('unrelated-shop')).status,404);
  } finally {state.db=null;state.subject='';state.bucket=undefined;maker.sqlite.close();}
});

void test('system checks and incident history are scoped to the current reviewer and local environment',async()=>{
  const {captureDatabaseHealthScope}=await import('../lib/db/health-context');
  const {createIncident}=await import('../lib/operations/incident-review');
  const {GET:checks}=await import('../app/admin/system-health/checks/route');
  const {GET:read}=await import('../app/api/admin/system-health/incidents/[id]/route');
  const f=await completeVersionFixture();
  try {
    state.db=f.db;
    state.subject='reviewer';
    // Health reads enumerate all runtime bindings. A bucket must exist but no private file should be opened.
    state.bucket={async get(){throw Error('Health should not read private media');}};
    captureDatabaseHealthScope(f.db,{HASTABAZAAR_RUNTIME_ENV:'local_staging',APP_ORIGIN:origin,NODE_ENV:'development'});
    const item=await createIncident(f.db,{actorId:'reviewer',requestId:'test-product-issue',expectedRevision:null,now:Date.now()},
      {environment:'local_staging',serviceKey:'forms.product',failureSignature:'product-save-blocked',title:'Product saving blocked',
        impactSummary:'Product submissions cannot be saved in this form.',impactClass:'ordinary',severity:'high'});
    const id=item.incidentId;
    const response=await read(request('/api/admin/system-health/incidents/'+id),{params:Promise.resolve({id})});
    assert.equal(response.status,200,await response.clone().text());
    const result=await response.json() as {environment:string;incident:{id:string}};
    assert.equal(result.environment,'local_staging');
    assert.equal(result.incident.id,id);
    const path='/admin/system-health/checks';
    assert.equal((await checks(request(path,undefined,'previous'))).status,403);
    const report=await checks(request(path));
    assert.equal(report.status,200,await report.clone().text());
    assert.match(report.headers.get('cache-control')??'',/private, no-store/);
    const status=await report.json() as {checks:unknown[];checkedAt:number};
    assert.ok(status.checkedAt>0&&status.checks.length>0);
  } finally {state.db=null;state.subject='';state.bucket=undefined;f.dispose();}
});

void test('a lawful fee decision can be recovered once without recording a refund as paid',async()=>{
  const {refundPacketFixture}=await import('./helpers/refund-funding-fixture');
  const {GET,POST}=await import('../app/api/admin/platform-service-fee-refunds/route');
  const f=await refundPacketFixture({serviceFee:true});
  try {
    state.db=f.db;
    state.subject='reviewer';
    const path='/api/admin/platform-service-fee-refunds';
    const body={sourceFormId:'system.platform-service-fee-refund',orderId:f.orderId,amountPaisa:1000,
      legalBasis:'Test record of the approved remedy for the original service fee.',caseReference:'TEST-FEE-CASE',
      evidenceReference:'TEST-DECISION-EVIDENCE',requestId:'test-authorize-fee'};
    const save=()=>POST(request(path,body));
    const first=await save();
    assert.equal(first.status,200,await first.clone().text());
    const result=await first.json();
    assert.deepEqual(await (await save()).json(),result);
    const lookup=()=>GET(request(path+'?order='+f.orderId+'&attempt='+body.requestId));
    assert.deepEqual(await (await lookup()).json(),{outcome:result});
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='platform_service_fee.refunded'").get()?.n,0);
    state.subject='customer';
    assert.equal((await lookup()).status,403);
    assert.equal((await save()).status,403);
  } finally {state.db=null;state.subject='';f.dispose();}
});

void test('private seller evidence is confined to the approved file and rechecked before returning bytes',async()=>{
  const f=await payoutTransferFixture();
  try {
    f.sqlite.exec("UPDATE users SET auth_subject='reviewer' WHERE id='reviewer'");
    state.db=f.db;
    state.subject='reviewer';
    const {GET}=await import('../app/api/admin/seller-documents/[id]/route');
    const read=(actor='reviewer',id='payout-identity')=>GET(request('/api/admin/seller-documents/'+id,undefined,actor),
      {params:Promise.resolve({id})});
    let reads=0;
    let duringRead=()=>{};
    state.bucket={async get(key:string){
      reads++;
      assert.equal(key,'private/seller-documents/payout-seller/payout-identity');
      duringRead();
      return {body:'fixture-evidence',httpEtag:'"fixture"'};
    }};
    assert.equal((await read('previous')).status,403);
    assert.equal((await read('reviewer','missing')).status,404);
    assert.equal(reads,0);
    const document=await read();
    assert.equal(document.status,200,await document.clone().text());
    assert.match(document.headers.get('cache-control')??'',/private, no-store/);
    assert.equal(document.headers.get('content-type'),'image/png');
    assert.equal(document.headers.get('x-content-type-options'),'nosniff');
    assert.equal(await document.text(),'fixture-evidence');
    duringRead=()=>{state.subject='';};
    const expired=await read();
    assert.equal(expired.status,401);
    assert.doesNotMatch(await expired.text(),/fixture-evidence/);
    state.subject='reviewer';
    assert.throws(()=>f.sqlite.exec("UPDATE seller_documents SET object_key='private/replaced' WHERE id='payout-identity'"),
      /seller_document_version_immutable/);
    duringRead=()=>{f.sqlite.exec("DELETE FROM user_roles WHERE user_id='reviewer' AND role='super_admin'");};
    const revoked=await read();
    assert.equal(revoked.status,403);
    assert.doesNotMatch(await revoked.text(),/fixture-evidence/);
    assert.equal(reads,3);
  } finally {state.subject='';state.db=null;state.bucket=undefined;f.dispose();}
});

void test('seller checklist requests queue one private notice per channel, with retries and a 24 hour wait',async()=>{
  const f=await payoutTransferFixture();
  try {
    f.sqlite.exec("UPDATE users SET auth_subject='reviewer' WHERE id='reviewer'");
    f.sqlite.prepare("UPDATE seller_profiles SET support_phone='' WHERE id=?").run(f.sellerId);
    state.db=f.db;
    state.subject='reviewer';
    const {POST}=await import('../app/api/admin/sellers/[id]/checklist/route');
    const send=(remind=false,actor='reviewer')=>POST(request('/api/admin/sellers/'+f.sellerId+'/checklist',{
      itemId:'pickup_phone',note:'Please add the phone number for the courier to arrange pickup.',
      requestId:remind?'checklist-follow-up':'checklist-first-request',remind,
    },actor),{params:Promise.resolve({id:f.sellerId})});
    assert.equal((await send(false,'other')).status,403);
    for(let i=0;i<2;i++){
      const saved=await send();
      assert.equal(saved.status,200,await saved.text());
    }
    const early=await send(true);
    assert.equal(early.status,409);
    assert.match(await early.text(),/24 hours/);
    const notices=f.sqlite.prepare("SELECT channel FROM notification_messages WHERE related_id=? AND recipient_user_id='payout-owner' AND status='queued' ORDER BY channel").all(f.sellerId+':pickup_phone');
    assert.deepEqual(notices.map(row=>row.channel),['email','in_app']);
  } finally {state.subject='';state.db=null;f.dispose();}
});

void test('delivery partner and customer cash confirmation changes save once and reject an old actor',async()=>{
  const f=await completeVersionFixture();
  try {
    state.db=f.db;
    state.subject='reviewer';
    installFixtureTables(f.sqlite);
    installFixtureCustomerCodSchema(f.sqlite);
    const {POST:save}=await import('../app/api/admin/delivery-partners/route');
    const {POST:hold}=await import('../app/api/admin/customers/[id]/cod-confirmation/route');
    const partner={id:'fixture',name:'Fixture partner',status:'in_use',bookingMode:'manual',collectsCod:true,
      trackingPattern:'https://tracking.test/{number}',makeDefault:true,expectedRevision:null,requestId:'partner-save-1'};
    const add=()=>save(request('/api/admin/delivery-partners',partner));
    for(let i=0;i<2;i++){
      const result=await add();
      assert.equal(result.status,200,await result.text());
    }
    assert.equal(f.sqlite.prepare("SELECT name FROM delivery_partners WHERE default_slot=1").get()?.name,partner.name);
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='delivery_partner.saved'").get()?.n,1);
    const change=(enabled:boolean,requestId:string)=>hold(request('/api/admin/customers/customer/cod-confirmation',
      {enabled,requestId,reason:'Confirm the delivery with this buyer first.'}),{params:Promise.resolve({id:'customer'})});
    const saved=()=>f.sqlite.prepare("SELECT cod_confirmation_required flag FROM users WHERE id='customer'").get()?.flag;
    for(let i=0;i<2;i++){
      const result=await change(true,'hold-confirm-1');
      assert.equal(result.status,200,await result.text());
      assert.equal(saved(),1);
    }
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM audit_logs WHERE action='customer.cod_confirmation.changed'").get()?.n,1);
    state.subject='delegate';
    assert.equal((await add()).status,403);
    assert.equal((await change(false,'hold-confirm-2')).status,403);
    assert.equal(saved(),1);
    state.subject='reviewer';
    assert.equal((await change(false,'hold-confirm-2')).status,200);
    assert.equal(saved(),0);
  } finally {state.subject='';state.db=null;f.dispose();}
});

