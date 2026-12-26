import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { productPublicationFixture } from './helpers/product-publication-fixture';

const state = { db: null as D1Database | null, subject: '', reads: 0, auth: 0,
  bucket: undefined as { get: (key:string) => Promise<unknown> } | undefined };
Object.assign(globalThis, { adminRecordPageFixture: state });
const react = JSON.stringify(import.meta.resolve('react'));
registerHooks({
  resolve(name, context, next) {
    const mocks: Record<string, string> = {
      'cloudflare:workers': `const s=globalThis.adminRecordPageFixture;
        export const env={APP_ORIGIN:'http://localhost:3018',NODE_ENV:'development',HASTABAZAAR_RUNTIME_ENV:'local_staging',
          get DB(){s.reads++;return s.db},get MEDIA(){if(s.bucket)return s.bucket;throw Error('Unexpected private media access')}}`,
      '@/app/auth': `export async function getAuthenticatedUser(){
        const s=globalThis.adminRecordPageFixture;s.auth++;return s.subject?{userId:s.subject,mailboxVerified:false}:null
      }
      export async function requireAuthenticatedUser(){const user=await getAuthenticatedUser();if(!user)throw Error('Sign in required');return user}`,
      'next/navigation': `export function notFound(){throw Error('Not found')}
        export function redirect(path){throw Error(path)}
        export function useRouter(){} export function usePathname(){} export function useSearchParams(){} export function useParams(){}`,
      'next/link': `import React from ${react};export default function Link({prefetch,scroll,children,...rest}){return React.createElement('a',rest,children)}`,
      'next/image': `import React from ${react};export default function Image(props){return React.createElement('img',props)}`,
    };
    return mocks[name] ? {url:'data:text/javascript,'+encodeURIComponent(mocks[name]),shortCircuit:true}:next(name,context);
  },
});
const pages = [
  ['/admin/reminders/[id]', () => import('../app/admin/reminders/[id]/page')],
  ['/admin/operational-notices/[type]/[id]', () => import('../app/admin/operational-notices/[type]/[id]/page')],
  ['/admin/orders/dispatch/ncm-label', () => import('../app/admin/orders/dispatch/ncm-label/page')],
  ['/admin/order-responses/[id]', () => import('../app/admin/order-responses/[id]/page')],
  ['/admin/cases/complaints/[id]', () => import('../app/admin/cases/complaints/[id]/page')],
  ['/admin/seller-document-change-requests/[id]', () => import('../app/admin/seller-document-change-requests/[id]/page')],
  ['/admin/seller-protected-changes/[id]', () => import('../app/admin/seller-protected-changes/[id]/page')],
  ['/admin/seller-profile-corrections/[id]', () => import('../app/admin/seller-profile-corrections/[id]/page')],
  ['/admin/products/concerns/[id]', () => import('../app/admin/products/concerns/[id]/page')],
  ['/admin/products/preview/[id]', () => import('../app/admin/products/preview/[id]/page')],
  ['/admin/products/intakes/[id]', () => import('../app/admin/products/intakes/[id]/page')],
  ['/admin/payments/exceptions/[id]', () => import('../app/admin/payments/exceptions/[id]/page')],
  ['/admin/payments/orders/[id]', () => import('../app/admin/payments/orders/[id]/page')],
  ['/admin/payouts/[id]', () => import('../app/admin/payouts/[id]/page')],
  ['/admin/payments/recoveries/[id]', () => import('../app/admin/payments/recoveries/[id]/page')],
  ['/admin/payments/recoveries/claims/[id]', () => import('../app/admin/payments/recoveries/claims/[id]/page')],
  ['/admin/financial-notices/[type]/[id]', () => import('../app/admin/financial-notices/[type]/[id]/page')],
  ['/admin/team/tasks/[id]', () => import('../app/admin/team/tasks/[id]/page')],
  ['/admin/riders/form-history', () => import('../app/admin/riders/form-history/page')],
] as const;

void test('record-specific pages require an identity before accessing private data',async t=>{
  const id='fixture-record';
  const context={params:Promise.resolve({id,type:'review'}), searchParams:Promise.resolve({jobId:id,id,kind:'remittance',source:'publication'})};
  for(const [path,load] of pages){
    await t.test(path,async()=>{
      state.reads=state.auth=0;
      const page=await load();
      await assert.rejects(async()=>page.default(context),path==='/admin/products/preview/[id]'?/^Error: Not found$/:/^Error: Sign in required$/);
      assert.ok(state.auth>0);
      assert.equal(state.reads,0);
    });
  }
});

void test('review preview uses the exact seller submission and refuses unrelated accounts and missing cases',async()=>{
  const f=await productPublicationFixture();
  try {
    state.db=f.db;
    state.subject='reviewer';
    const {default:preview}=await import('../app/admin/products/preview/[id]/page');
    const open=(id:string)=>preview({params:Promise.resolve({id}),searchParams:Promise.resolve({source:'publication'})});
    const page=await open(f.sent.caseId);
    const main=page.props.children[1];
    const product=main.props.children.props.product;
    assert.equal(product.nameEn,'Fictional new cup');
    assert.ok(product.media.length);
    const {default:intake}=await import('../app/admin/products/intakes/[id]/page');
    const review=await intake({params:Promise.resolve({id:f.sent.caseId})});
    assert.equal(review.props.children[2].props.initial.id,f.sent.caseId);
    const image=new URL(product.media[0].src,'http://localhost:3018');
    assert.equal(image.pathname,'/admin/products/preview/'+f.sent.caseId+'/media/photo');
    assert.equal(image.searchParams.get('version'),f.attached.versionId);
    assert.equal(image.searchParams.get('source'),'publication');
    let reads=0;
    state.bucket={async get(key){
      reads++;
      assert.equal(key,'private/fictional-cup.png');
      return {size:100,body:new Uint8Array(100),customMetadata:{contentDigest:'fixture-digest',uploadId:'photo'}};
    }};
    const {GET}=await import('../app/admin/products/preview/[id]/media/[mediaId]/route');
    const file=(url:URL)=>GET(new Request(url),{params:Promise.resolve({id:f.sent.caseId,mediaId:'photo'})});
    const response=await file(image);
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'private, no-store');
    assert.equal(response.headers.get('content-type'),'image/png');
    assert.equal((await response.arrayBuffer()).byteLength,100);
    const stale=new URL(image);
    stale.searchParams.set('version','different');
    assert.equal((await file(stale)).status,404);
    await assert.rejects(open('missing'),/Not found/);
    state.subject='customer';
    await assert.rejects(open(f.sent.caseId),/Not found/);
    assert.equal((await file(image)).status,404);
    assert.equal(reads,1);
  } finally {state.db=null;state.subject='';state.bucket=undefined;f.dispose();}
});

function record(id:string,type='') {
  return { params: Promise.resolve({ id, type }) };
}
function destination(href:string) {
  return (error:unknown) => error instanceof Error && error.message===href;
}
function releaseRecordFixture() {
  state.db=null;
  state.subject='';
}

void test('staff coverage notice and review task open exact controls, then refuse lost authority',async()=>{
  const { completeVersionFixture }=await import('./helpers/complete-version-fixture');
  const { processTeamGovernanceDue,executeTeamGovernance }=await import('../lib/operations/team-governance');
  const {default:notice}=await import('../app/admin/operational-notices/[type]/[id]/page');
  const {default:task}=await import('../app/admin/team/tasks/[id]/page');
  const f=await completeVersionFixture(Date.now());
  try {
    state.db=f.db;
    state.subject='reviewer';
    const check=await processTeamGovernanceDue(f.db,{now:f.now,limit:60});
    assert.deepEqual(check.failures,[]);
    const id=f.sqlite.prepare("SELECT id FROM team_governance_tasks WHERE kind='access_review' AND subject_user_id='delegate'").get()?.id;
    assert.ok(id);
    await assert.rejects(task(record(String(id))),destination('/admin/team?tab=people&task='+id+'#person-delegate'));
    await executeTeamGovernance(f.db,{actorId:'reviewer',requestId:'desk-coverage',expectedRevision:null,now:f.now},{
      action:'save_duty',sourceId:'products',primaryId:'delegate',backupIds:['reviewer'],reason:'Cover the product review queue while the reviewer is away.',
    });
    const event=f.sqlite.prepare("SELECT id FROM team_governance_events WHERE request_id='desk-coverage'").get()?.id;
    assert.ok(event);
    const open=()=>notice(record(String(event),'team_governance_event'));
    state.subject='delegate';
    await assert.rejects(task(record(String(id))),destination('Not found'));
    await assert.rejects(open(),destination('/admin/team?tab=coverage#duty-products'));
    f.sqlite.exec("UPDATE staff_permission_profiles SET permissions_json='[]',version=version+1 WHERE user_id='delegate'");
    await assert.rejects(open(),destination('Not found'));
  } finally { releaseRecordFixture();f.dispose(); }
});

void test('an independent seller price concern opens the same priority record and cannot be read by a buyer',async()=>{
  const { publishedOfferFixture }=await import('./helpers/public-offer-fixture');
  const { reportProductConcern }=await import('../lib/products/priority-concerns');
  const {default:open}=await import('../app/admin/products/concerns/[id]/page');
  const f=await publishedOfferFixture();
  try {
    state.db=f.db;
    state.subject='reviewer';
    const ctx={actorId:'registered-owner',requestId:'price-review-request',expectedRevision:null,now:Date.now()};
    const input={productId:f.productId,kind:'price_error' as const,
      publicVersionId:String(f.sqlite.prepare('SELECT current_version_id FROM product_publication_heads WHERE product_id=?').get(f.productId)?.current_version_id),
      note:'The listed price needs a check against the submitted price.'};
    const report=await reportProductConcern(f.db,ctx,input);
    assert.deepEqual(await reportProductConcern(f.db,ctx,input),report);
    const view=await open(record(report.id));
    const initial=view.props.children[1].props.initial;
    assert.equal(initial.id,report.id);
    assert.equal(initial.productId,f.productId);
    assert.equal(initial.staff,true);
    state.subject='customer';
    await assert.rejects(open(record(report.id)),destination('/staff-access-denied'));
  } finally { releaseRecordFixture();f.dispose(); }
});

void test('the recorded cash exception opens its own incoming queue and the manual order stays protected',async()=>{
  const { manualOrderFixture }=await import('./helpers/manual-payment-fixture');
  const { recordCompanyCashReceipt }=await import('../lib/payments/cash-receipts');
  const {default:exception}=await import('../app/admin/payments/exceptions/[id]/page');
  const {default:order}=await import('../app/admin/payments/orders/[id]/page');
  const f=await manualOrderFixture();
  try {
    state.db=f.db;
    state.subject='reviewer';
    const now=Date.now();
    await recordCompanyCashReceipt(f.db,{actorId:'reviewer',requestId:'review-test-cash',expectedRevision:null,now},{
      handoverIdentity:'TEST-ONLY-CASH',collectorName:'Fixture courier',collectorUserId:null,
      custodyReference:'FIXTURE-CASH-REFERENCE',amountPaisa:10000,occurredAt:now,evidenceReference:'FIXTURE-ONLY-HANDOVER',
      actualHandoverConfirmed:true,reason:'Check the recorded handover before allocating the fixture balance.',
    });
    const id=f.sqlite.prepare('SELECT id FROM manual_payment_exceptions').get()?.id;
    assert.ok(id);
    await assert.rejects(exception(record(String(id))),destination('/admin/payments?view=incoming#'+id));
    const panel=await order(record(f.orderId));
    assert.equal(panel.props.actorId,'reviewer');
    assert.equal(panel.props.exact,true);
    assert.ok(JSON.stringify(panel.props.workspace).includes(f.orderId));
    state.subject='delegate';
    await assert.rejects(exception(record(String(id))),destination('/staff-access-denied'));
    const help = new URLSearchParams({job:'/admin/payments/orders/'+f.orderId,staff:'delegate'});
    await assert.rejects(order(record(f.orderId)),destination('/staff-access-denied?'+help));
    const assign=f.sqlite.prepare("UPDATE staff_permission_profiles SET permissions_json=?,version=version+1 WHERE user_id='delegate'");
    assign.run('["job.cash"]');
    const cash=await order(record(f.orderId));
    assert.equal(cash.props.actorId,'delegate');
    assert.equal(cash.props.canRelease,false);
    assert.equal(cash.props.superAdmin,false);
    assert.equal(cash.props.exact,true);
    assert.ok(JSON.stringify(cash.props.workspace.orders).includes(f.orderId));
    await assert.rejects(order(record('missing-payment')),destination('Not found'));
    assign.run('["job.orders"]');
    const release=await order(record(f.orderId));
    assert.ok(release.props.review);
    assert.equal(release.props.workspace,undefined);
    assign.run('[]');
    await assert.rejects(order(record(f.orderId)),destination('/staff-access-denied?'+help));
  } finally { releaseRecordFixture();f.dispose(); }
});

void test('a seller repayment claim reopens the approved case without allocating money',async()=>{
  const { approvedSellerRecoveryFixture }=await import('./helpers/seller-recovery-fixture');
  const { submitRecoveryRepaymentClaim,ensureRecoveryRepaymentWork }=await import('../lib/payments/recovery-repayments');
  const { getSellerRecoveryReview }=await import('../lib/payments/seller-recovery');
  const {default:claim}=await import('../app/admin/payments/recoveries/claims/[id]/page');
  const {default:review}=await import('../app/admin/payments/recoveries/[id]/page');
  const f=await approvedSellerRecoveryFixture();
  try {
    state.db=f.db;
    state.subject='reviewer';
    const balance=async()=> (await getSellerRecoveryReview(f.db,'reviewer',f.recoveryId)).position;
    const before=await balance();
    const result=await submitRecoveryRepaymentClaim(f.db,{...f.ctx('review-repayment-claim','1'),actorId:'registered-owner'},{
      caseId:f.recoveryId,amountPaisa:f.originalPaidPaisa+1000,paymentReference:'FIXTURE-ONLY-REPAYMENT',
      claimedAt:Date.now()-1000,accountVersionId:f.accountVersionId,evidenceReference:null,
      note:'This test transfer needs independent review before it can be matched.',
    });
    await ensureRecoveryRepaymentWork(f.db,result.claimId);
    await assert.rejects(claim(record(result.claimId)),destination('/admin/payments/recoveries/'+f.recoveryId));
    const panel=await review(record(f.recoveryId));
    assert.equal(panel.props.actorId,'reviewer');
    assert.ok(JSON.stringify(panel.props.workspace).includes(result.claimId));
    assert.deepEqual(await balance(),before);
    state.subject='customer';
    await assert.rejects(claim(record(result.claimId)),destination('/staff-access-denied'));
    await assert.rejects(review(record(f.recoveryId)),destination('/staff-access-denied'));
  } finally { releaseRecordFixture();f.dispose(); }
});

void test('a customer complaint reaches the correct review, then a first-review reminder expires when the question changes',async t=>{
  const { commerceOrderFixture }=await import('./helpers/commerce-order-fixture');
  const { createCustomerComplaint, getCustomerComplaintDetail, updateComplaintAsAdmin }=await import('../lib/db/repositories/complaints');
  const { createCustomerReturnRequest, reviewReturnAsAdmin }=await import('../lib/db/repositories/returns');
  const { processReminderDispatch }=await import('../lib/operations/reminder-dispatch');
  const {default:complaint}=await import('../app/admin/cases/complaints/[id]/page');
  const {default:reminder}=await import('../app/admin/reminders/[id]/page');
  const f=await commerceOrderFixture();
  try {
    state.db=f.database;
    state.subject='owner';
    await f.deliver();
    const startedAt=Date.now();
    const intake=await createCustomerComplaint(f.database,{...f.access,receiptTokenHash:null,orderItemId:null,
      category:'other',subject:'Missing care instructions',detail:'The order arrived without the printed care instructions.',
      locale:'en-NP',requestId:'order-care-complaint',now:startedAt});
    const opened=await complaint(record(intake.id));
    const details=JSON.stringify(opened);
    assert.match(details,/Missing care instructions/);
    assert.match(details,/View order and delivery/);
    assert.ok(details.includes('/admin/orders/'+f.orderId+'?returnTo='));
    const replyHeading='Reply to the customer';
    assert.ok(details.includes(replyHeading));
    assert.ok(details.includes('Complaint form answer history'));
    for (const secondary of ['Saved answers','Plan a follow-up or ask for details','Case history','Contact details and who is helping']) {
      assert.ok(details.includes(secondary));
      assert.ok(details.indexOf(replyHeading) < details.indexOf(secondary));
    }
    await updateComplaintAsAdmin(f.database,{complaintId:intake.id,actorId:'owner',actorRole:'super_admin',
      action:'investigate',note:'Private note about the seller call.',
      publicMessageEn:'We are checking the care instructions.',publicMessageNe:'We are checking the care instructions.',
      requestId:'order-care-update',now:startedAt+1});
    const updated=JSON.stringify(await complaint(record(intake.id)));
    assert.match(updated,/Last update to the customer/);
    assert.match(updated,/Private note about the seller call/);
    const customerView=await getCustomerComplaintDetail(f.database,intake.id,f.access.orderNumber,null,f.access.customerId);
    assert.equal(customerView?.events.at(-1)?.publicMessageEn,'We are checking the care instructions.');
    assert.doesNotMatch(JSON.stringify(customerView),/Private note about the seller call/);
    f.sqlite.exec(`INSERT INTO users(id,auth_subject,email,display_name,status,created_at,updated_at)
      VALUES('support-only','support-only','support-only@local.hastabazaar.test','Fictional support','active',1,1);
      INSERT INTO user_roles(user_id,role,assigned_at) VALUES('support-only','admin',1);
      INSERT INTO staff_permission_profiles(user_id,permissions_json,version,updated_by,updated_at)
        VALUES('support-only','["support.manage"]',1,'owner',1);`);
    state.subject='support-only';
    const supportOnly=JSON.stringify(await complaint(record(intake.id)));
    assert.ok(supportOnly.includes(replyHeading));
    assert.doesNotMatch(supportOnly,/View order and delivery|\/admin\/orders\//);
    state.subject='owner';
    const itemId=String(f.sqlite.prepare('SELECT id FROM order_items').get()!.id);
    const request=await createCustomerReturnRequest(f.database,{...f.access,receiptTokenHash:null,orderItemId:itemId,quantity:1,
      reason:'defective',requestedResolution:'refund',detail:'The handle was cracked when the item arrived.',
      locale:'en-NP',idempotencyKey:'return-record-review',evidence:[],now:startedAt});
    const now=startedAt+24*3600000;
    t.mock.method(Date,'now',()=>now);
    f.sqlite.function('strftime',{varargs:true},(...args)=>String(args[0])==='%s'
      ? String(Math.floor(now/1000)) : (now%60000/1000).toFixed(3).padStart(6,'0'));
    assert.deepEqual((await processReminderDispatch(f.database,{now,limit:50})).failures,[]);
    const id=f.sqlite.prepare("SELECT id FROM operational_reminder_milestones WHERE source_id=? AND milestone='first_review'").get(request.id)?.id;
    assert.ok(id);
    await assert.rejects(reminder(record(String(id))),destination('/admin/cases/returns/'+request.id));
    await reviewReturnAsAdmin(f.database,{returnRequestId:request.id,actorId:'owner',actorRole:'super_admin',
      action:'request_changes',note:'Ask for a closer description of the damaged handle.',
      publicMessageEn:'Please describe the crack in the handle.',publicMessageNe:'कृपया ह्यान्डलको चिरा वर्णन गर्नुहोस्।',
      requestId:'order-care-question',now});
    await assert.rejects(reminder(record(String(id))),destination('Not found'));
    state.subject='checkout-buyer';
    await assert.rejects(complaint(record(intake.id)),destination('/staff-access-denied'));
  } finally { releaseRecordFixture();await f.dispose(); }
});

void test('a registered seller can report a delay and only staff can open the private order response',async()=>{
  const { actionableOrderFixture }=await import('./helpers/order-response-fixture');
  const { handlePreparationCommand }=await import('../lib/orders/response-http');
  const {default:open}=await import('../app/admin/order-responses/[id]/page');
  const f=await actionableOrderFixture();
  try {
    state.db=f.db;
    state.subject='reviewer';
    const detail='Waiting for a replacement handle from the supplier.';
    const body={action:'report',requestId:'supplier-delay-review',expectedRevision:null,input:{
      portionId:String(f.rows[0].portionId),itemIds:[String(f.rows[0].id)],kind:'delay',detail,proposedReadyAt:f.releasedAt+3600000}};
    const request=new Request('http://localhost:3018/api/seller/order-responses',{method:'POST',
      headers:{origin:'http://localhost:3018','content-type':'application/json'},body:JSON.stringify(body)});
    assert.equal((await handlePreparationCommand(request,f.db,'registered-owner','seller')).status,200);
    const view=await open(record(f.orderId));
    assert.ok(JSON.stringify(view).includes(detail));
    state.subject='registered-owner';
    await assert.rejects(open(record(f.orderId)),destination('/staff-access-denied'));
  } finally { releaseRecordFixture();f.dispose(); }
});

void test('reading a prepared payout keeps its amount and approval state intact',async()=>{
  const { payoutTransferFixture }=await import('./helpers/payout-transfer-fixture');
  const {default:open}=await import('../app/admin/payouts/[id]/page');
  const f=await payoutTransferFixture();
  try {
    state.db=f.db;
    state.subject='reviewer';
    const read=async()=>(await open(record(f.payoutId))).props.children[1].props.payout;
    const payout=await read();
    assert.equal(payout.id,f.payoutId);
    const original=f.sqlite.prepare("SELECT status,amount_paisa FROM payouts WHERE id=?").get(f.payoutId);
    assert.equal(original?.status,'approved');
    assert.equal(payout.status,original.status);
    assert.equal(payout.amountPaisa,20000);
    assert.deepEqual(await read(),payout);
    state.subject='customer';
    await assert.rejects(open(record(f.payoutId)),destination('/staff-access-denied'));
  } finally { releaseRecordFixture();f.dispose(); }
});

void test('the financial notice page reopens issued staff notices without disclosing evidence or account numbers',async()=>{
  const { deliveredLiveFinancialFixture }=await import('./helpers/live-financial-lifecycle-fixture');
  const {default:open}=await import('../app/admin/financial-notices/[type]/[id]/page');
  const f=await deliveredLiveFinancialFixture();
  try {
    assert.ok(f.sqlite.prepare('PRAGMA database_list').all().every(row=>row.file===''));
    f.sqlite.exec("UPDATE users SET auth_subject=id WHERE id='reviewer'");
    state.db=f.db;
    state.subject='reviewer';
    for(const type of ['managed_live_financial_scope','managed_live_clearance','company_funding_statement']){
      const notice=f.sqlite.prepare("SELECT related_id id FROM notification_messages WHERE related_type=? AND audience_role='staff' AND recipient_user_id='reviewer' ORDER BY created_at DESC LIMIT 1").get(type);
      assert.ok(notice);
      const page=await open(record(String(notice.id),type));
      assert.equal(page.props.record.recordId,notice.id);
      assert.doesNotMatch(JSON.stringify(page.props.record),/evidenceReference|TEST-ACTUAL|FICTIONAL-PRIVATE|accountNumber/);
    }
  } finally { releaseRecordFixture();f.dispose(); }
});

void test('a seller document change leads to its own protected case, leaving approval with the Super Admin',async()=>{
  const { companyStoreMakerFixture }=await import('./helpers/company-store-maker-fixture');
  const { verifySellerDocument,requestDocumentChange }=await import('../lib/sellers/document-review');
  const {default:review}=await import('../app/admin/seller-document-change-requests/[id]/page');
  const {default:restricted}=await import('../app/admin/seller-protected-changes/[id]/page');
  const f=await companyStoreMakerFixture();
  try {
    assert.ok(f.sqlite.prepare('PRAGMA database_list').all().every(row=>row.file===''));
    f.sqlite.exec("UPDATE users SET auth_subject=id WHERE id IN ('reviewer','maker-user')");
    state.db=f.db;
    state.subject='reviewer';
    const doc=f.sqlite.prepare("SELECT id FROM seller_documents WHERE seller_id='maker' AND kind='representative_identity'").get();
    assert.ok(doc);
    const source={sellerId:f.sellerId,documentId:String(doc.id)};
    await verifySellerDocument(f.db,{...source,actorId:'reviewer',reason:'Inspected the identity evidence for the original document.',now:f.now});
    const id=await requestDocumentChange(f.db,{...source,actorId:f.actorId,
      reason:'My identification document has been renewed.',now:f.now+1000});
    const change=f.sqlite.prepare('SELECT id FROM seller_protected_change_cases WHERE source_request_id=?').get(id);
    assert.ok(change);
    const link=(await review(record(id))).props.children[0].props.href;
    assert.equal(link,'/admin/seller-protected-changes/'+change.id);
    const view=await restricted(record(String(change.id)));
    assert.equal(view.props.workspace.record.sellerId,f.sellerId);
    assert.equal(view.props.workspace.record.id,change.id);
    assert.equal(f.sqlite.prepare('SELECT status FROM seller_document_change_requests WHERE id=?').get(id)?.status,'submitted');
    state.subject=f.actorId;
    await assert.rejects(review(record(id)),destination('/staff-access-denied'));
    await assert.rejects(restricted(record(String(change.id))),destination('/staff-access-denied'));
  } finally { releaseRecordFixture();f.sqlite.close(); }
});

void test('a public profile correction opens the matching shop, highlights the request and keeps the return path',async()=>{
  const { readyMaker }=await import('./helpers/company-store-lifecycle-fixture');
  const { activateManagedMakerForSimulation }=await import('../lib/managed-commerce/activation');
  const { requestStaffPublicProfileCorrection }=await import('../lib/sellers/public-profile');
  const {default:open}=await import('../app/admin/seller-profile-corrections/[id]/page');
  const f=await readyMaker();
  try {
    assert.ok(f.sqlite.prepare('PRAGMA database_list').all().every(row=>row.file===''));
    f.sqlite.exec("UPDATE users SET auth_subject=id WHERE id IN ('reviewer','maker-user')");
    state.db=f.db;
    state.subject='reviewer';
    await activateManagedMakerForSimulation(f.db,f.activation);
    const id=await requestStaffPublicProfileCorrection(f.db,{actorId:'reviewer',sellerId:f.sellerId,
      fields:['publicCity'],baseVersion:0,requestId:'confirm-public-city',now:f.now+10,nextUpdateAt:f.now+60000,
      reason:'Please confirm the city customers should see on the shop page.'});
    const returnTo='/admin/sellers?reviewType=seller_document';
    const args={...record(id),searchParams:Promise.resolve({returnTo})};
    await assert.rejects(open(args),(error:Error)=>{
      const link=new URL(error.message,'http://localhost:3018');
      assert.equal(link.pathname,'/admin/sellers/'+f.sellerId);
      assert.equal(link.searchParams.get('correction'),id);
      assert.equal(link.searchParams.get('returnTo'),returnTo);
      assert.equal(link.hash,'#shop-correction-'+id);
      return true;
    });
    state.subject=f.actorId;
    await assert.rejects(open(args),destination('/staff-access-denied'));
  } finally { releaseRecordFixture();f.sqlite.close(); }
});

void test('dispatch prints the saved label only for a matching booked parcel and authorized staff',async()=>{
  const { manualOrderFixture }=await import('./helpers/manual-payment-fixture');
  const { installFixtureTables }=await import('./helpers/delivery-partner-fixture');
  const { installNcmFixtureTables }=await import('./helpers/ncm-fixture-tables');
  const { prepareSellerParcels }=await import('../lib/operations/parcels');
  const {default:open}=await import('../app/admin/orders/dispatch/ncm-label/page');
  const f=await manualOrderFixture({method:'cod'});
  try {
    state.db=f.db;
    state.subject='reviewer';
    installFixtureTables(f.sqlite);
    installNcmFixtureTables(f.sqlite);
    f.sqlite.exec(`ALTER TABLE shipping_jobs ADD COLUMN delivery_failure_reason TEXT;
      INSERT INTO delivery_partners(id,name,status,booking_mode,collects_cod,created_at,updated_at)
      VALUES('ncm','Nepal Can Move','in_use','api',1,1,1)`);
    f.sqlite.prepare("UPDATE orders SET status='ready_for_pickup' WHERE id=?").run(f.orderId);
    f.sqlite.prepare("UPDATE order_items SET fulfillment_status='ready_for_pickup' WHERE order_id=?").run(f.orderId);
    await prepareSellerParcels(f.db,{orderId:f.orderId,actorId:'reviewer',requestId:'parcel-label-review',now:Date.now()});
    const job=f.sqlite.prepare('SELECT j.id,o.order_number FROM shipping_jobs j JOIN orders o ON o.id=j.order_id WHERE j.order_id=?').get(f.orderId);
    assert.ok(job);
    const jobId=String(job.id);
    const label={tracking:'747',orderNumber:job.order_number,vendorReference:'parcel-747',from:'Kathmandu',to:'Lalitpur',
      sender:['Sender shop'],receiver:['Parcel recipient'],description:'Handmade paper lantern',handling:'Fragile',deliveryType:'Door2Door'};
    f.sqlite.prepare("UPDATE shipping_jobs SET tracking_code=? WHERE id=?").run(label.tracking,jobId);
    f.sqlite.prepare("UPDATE shipping_parcels SET delivery_partner_id='ncm' WHERE shipping_job_id=?").run(jobId);
    f.sqlite.prepare(`INSERT INTO ncm_bookings(job_id,partner_id,actor_id,vendor_reference,ncm_order_id,state,label_json)
      VALUES(?,'ncm','reviewer',?,?,'booked',?)`).run(jobId,label.vendorReference,label.tracking,JSON.stringify(label));
    const args={searchParams:Promise.resolve({jobId})};
    const page=JSON.stringify(await open(args));
    assert.match(page,/Handmade paper lantern/);
    assert.match(page,/Parcel recipient/);
    assert.ok(page.includes(String(job.order_number)));
    state.subject='customer';
    await assert.rejects(open(args),destination('/staff-access-denied'));
    state.subject='reviewer';
    f.sqlite.prepare("UPDATE shipping_jobs SET tracking_code='748' WHERE id=?").run(jobId);
    await assert.rejects(open(args),destination('Not found'));
  } finally { releaseRecordFixture();f.dispose(); }
});
