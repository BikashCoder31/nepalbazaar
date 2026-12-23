import { checkoutCommitClock } from '../lib/checkout/commit-policy-guards';
import { commandReceipt } from '../lib/workflows/contracts';
import { addOfferCartLine } from '../lib/cart/offer-cart';
import { createManualBankOrder } from '../lib/db/repositories/orders';
import { getPublicOfferSet } from '../lib/products/public-offers';
import { getCustomerManualPayment, reviewPaymentClaim, submitPaymentClaim } from '../lib/payments/manual-receipts';
import { paymentReceiptBucket, uploadClaimReceipt } from './helpers/payment-claim-receipt';
import assert from 'node:assert/strict';
import test from 'node:test';
import {manualOrderFixture} from './helpers/manual-payment-fixture';
import {recordCompanyCashReceipt} from '../lib/payments/cash-receipts';
import {getManualPaymentWorkspace} from '../lib/payments/manual-payment-workspace';

async function payment(){const path='../lib/payments/manual-receipts',loadedFixtureModule=await import(path).catch(()=>null);assert.equal(typeof loadedFixtureModule?.submitPaymentClaim,'function','Claims, independently verified bank receipts and allocations must be separate authoritative records.');return loadedFixtureModule!;}

void test('authorized cash handover needs actual custody, independent eligible authority and a unique retained receipt',async()=>{
 const f=await manualOrderFixture();try{const now=Date.now(),context={actorId:'reviewer',requestId:'actual-cash-handover',expectedRevision:null,now},input={handoverIdentity:'FICTIONAL-CASH-HANDOVER-001',collectorName:'Fictional external carrier collector',collectorUserId:null,custodyReference:'FICTIONAL-AUTHORIZED-COMPANY-CASH-CUSTODY',amountPaisa:52000,occurredAt:now,evidenceReference:'FICTIONAL-INDEPENDENT-SIGNED-HANDOVER',actualHandoverConfirmed:true,reason:'Independently count and verify this actual fictional authorized company cash handover.'};
 await assert.rejects(recordCompanyCashReceipt(f.db,{...context,actorId:'delegate'},input));await assert.rejects(recordCompanyCashReceipt(f.db,context,{...input,actualHandoverConfirmed:false}));const saved=await recordCompanyCashReceipt(f.db,context,input);assert.deepEqual(await recordCompanyCashReceipt(f.db,context,input),saved);assert.deepEqual(await recordCompanyCashReceipt(f.db,{...context,requestId:'repeat-same-physical-handover'},input),saved);await assert.rejects(recordCompanyCashReceipt(f.db,{...context,requestId:'changed-physical-handover'},{...input,amountPaisa:52001}));assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM company_money_receipts WHERE kind='cash_handover'").get()!.n,1);assert.equal(f.sqlite.prepare("SELECT amount_minor,account_version_id FROM company_money_receipts WHERE id=?").get(saved.id)!.account_version_id,null);
 }finally{f.dispose();}
});

void test('known third-party money requires an explicit eligible Super Admin authority decision before allocation',async()=>{
 const m=await payment(),f=await manualOrderFixture();try{const context=(requestId:string,expectedRevision:string|null)=>({actorId:'reviewer',requestId,expectedRevision,now:Date.now()}),receipt=await m.recordBankReceipt(f.db,context('third-party-actual-credit',null),{accountVersionId:f.accountVersionId,transactionIdentity:'FICTIONAL-THIRD-PARTY-CREDIT',bankAt:f.now,amountMinor:f.order.grandTotalPaisa,currency:'NPR',payerReference:'Independently identified fictional third-party payer',payerUserId:'foreign',evidenceReference:'FICTIONAL-ACTUAL-THIRD-PARTY-BANK-CREDIT',completedCreditConfirmed:true,conflictUserIds:[],reason:'Verify actual completed company credit without assuming the payer owns this order.'}),input={receiptId:receipt.id,orderId:f.orderId,amountPaisa:f.order.grandTotalPaisa,expectedWindowRevision:0,matchingBasis:'Original customer and actual payer independently corroborated.',exceptionApproval:null};
 await assert.rejects(m.allocateBankReceipt(f.db,context('third-party-without-authority','0'),input),/authority/);await m.allocateBankReceipt(f.db,context('third-party-with-authority','0'),{...input,exceptionApproval:{reason:'Independently verify the authenticated customer and identified payer agreement for this exact order.',evidenceReference:'FICTIONAL-AUTHENTICATED-CUSTOMER-AND-PAYER-AUTHORITY',customerAuthorityConfirmed:true}});assert.equal(f.sqlite.prepare('SELECT payment_status FROM orders WHERE id=?').get(f.orderId)!.payment_status,'paid');
 }finally{f.dispose();}
});

void test('customer claim never marks paid, ordinary Finance must match a real credit, and one eligible Super Admin can allocate it',async()=>{
 const m=await payment(),f=await manualOrderFixture();try{
  const context={actorId:'customer',requestId:'manual-payment-claim',expectedRevision:null,now:Date.now()};
  const input={orderId:f.orderId,amountPaisa:f.order.grandTotalPaisa,paymentDate:new Date(f.now).toISOString().slice(0,10),bankReference:'FICTIONAL-CUSTOMER-REFERENCE',note:'Fictional claimed transfer; this is not independent bank receipt evidence.',evidenceIds:[await uploadClaimReceipt(f)]};
  await m.submitPaymentClaim(f.db,context,input);await m.submitPaymentClaim(f.db,context,input);
  assert.equal(f.sqlite.prepare('SELECT payment_status FROM orders WHERE id=?').get(f.orderId)!.payment_status,'unpaid');
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM manual_payment_claims').get()!.n,1);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM company_money_receipts').get()!.n,0);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM manual_payment_allocations').get()!.n,0);
  await assert.rejects(m.submitPaymentClaim(f.db,{...context,actorId:'foreign',requestId:'foreign-payment-claim'},input));
  const credit={accountVersionId:f.accountVersionId,transactionIdentity:'FICTIONAL-CREDIT-UNIQUE-001',bankAt:f.now,amountMinor:f.order.grandTotalPaisa,currency:'NPR',payerReference:'Fictional buyer with exact order reference',payerUserId:'customer',evidenceReference:'FICTIONAL-INDEPENDENT-COMPLETED-CREDIT',completedCreditConfirmed:true,conflictUserIds:[],reason:'Independently match the actual completed fictional company bank credit.'};
  await assert.rejects(m.recordBankReceipt(f.db,{actorId:'delegate',requestId:'unauthorized-bank-credit',expectedRevision:null,now:Date.now()},credit));
  const receipt=await m.recordBankReceipt(f.db,{actorId:'reviewer',requestId:'record-bank-credit',expectedRevision:null,now:Date.now()},credit);
  await m.allocateBankReceipt(f.db,{actorId:'reviewer',requestId:'allocate-bank-credit',expectedRevision:'0',now:Date.now()},{receiptId:receipt.id,orderId:f.orderId,amountPaisa:f.order.grandTotalPaisa,expectedWindowRevision:1,matchingBasis:'Exact fictional unique order reference and independent credit.',exceptionApproval:null});
  assert.equal(f.sqlite.prepare('SELECT payment_status FROM orders WHERE id=?').get(f.orderId)!.payment_status,'paid');
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM manual_receipt_uses').get()!.n,1);
  assert.equal(f.sqlite.prepare('SELECT status FROM orders WHERE id=?').get(f.orderId)!.status,'confirmed');
  assert.ok(f.sqlite.prepare('SELECT released_at FROM manual_payment_windows').get()!.released_at);
  const before = f.sqlite.prepare('SELECT total_changes() n').get()!.n;
  assert.equal((await m.submitPaymentClaim(f.db,context,input)).revision,0,'Saved reports still replay after payment');
  await assert.rejects(m.submitPaymentClaim(f.db,{...context,requestId:'after-paid',expectedRevision:'0'},input),{status:409});
  await assert.rejects(uploadClaimReceipt(f),{status:409});
  assert.equal(f.sqlite.prepare('SELECT total_changes() n').get()!.n,before);
 }finally{f.dispose();}
});

void test('a disclosed Super Admin records and allocates a separate customer bank credit', async () => {
 const m = await payment();
 const f = await manualOrderFixture({companyAccountConflicts: ['reviewer', 'delegate']});
 try {
  const {db, sqlite, orderId, accountVersionId} = f;
  const context = (requestId: string, expectedRevision: string | null = null, actorId = 'reviewer') =>
   ({requestId, expectedRevision, actorId, now: Date.now()});
  const credit = {
   accountVersionId, transactionIdentity: 'FICTIONAL-COMPANY-OFFICER-CREDIT', bankAt: f.now,
   amountMinor: f.order.grandTotalPaisa, currency: 'NPR', payerReference: 'Independent fictional customer transfer',
   payerUserId: 'customer', evidenceReference: 'FICTIONAL-ACCOUNT-STATEMENT-CREDIT', completedCreditConfirmed: true,
   conflictUserIds: [], reason: 'Corroborate the actual completed bank credit with the original customer order reference.',
  };
  sqlite.prepare("UPDATE staff_permission_profiles SET permissions_json='[\"payment.receipt.verify\"]',version=version+1 WHERE user_id='delegate'").run();
  await assert.rejects(m.recordBankReceipt(db, context('disclosed-ordinary-finance', null, 'delegate'), credit), /personal interest/);
  await assert.rejects(m.recordBankReceipt(db, context('disclosed-own-transfer'), {...credit, payerUserId: 'reviewer'}), /personal interest/);
  await assert.rejects(m.recordBankReceipt(db, context('disclosed-explicit-receipt-conflict'), {...credit, conflictUserIds: ['reviewer']}), /personal interest/);
  const record = context('disclosed-company-officer-credit');
  const receipt = await m.recordBankReceipt(db, record, credit);
  assert.deepEqual(await m.recordBankReceipt(db, record, credit), receipt);
  assert.deepEqual(await m.recordBankReceipt(db, context('disclosed-same-bank-credit'), credit), receipt);
  assert.deepEqual(sqlite.prepare('SELECT user_id FROM company_receipt_conflicts WHERE receipt_id=? ORDER BY user_id').all(receipt.id).map(row => row.user_id), ['customer', 'delegate', 'reviewer']);
  assert.equal(sqlite.prepare('SELECT payer_user_id FROM company_money_receipts WHERE id=?').get(receipt.id)!.payer_user_id, 'customer');

  sqlite.prepare("INSERT INTO user_roles(user_id,role,assigned_at) VALUES('foreign','super_admin',?)").run(f.now);
  const separatelyConflicted = await m.recordBankReceipt(db, context('another-reviewer-recorded-interest', null, 'foreign'), {
   ...credit, transactionIdentity: 'FICTIONAL-EXPLICIT-RECEIPT-INTEREST', conflictUserIds: ['reviewer'],
  });
  const input = {
   receiptId: receipt.id, orderId, amountPaisa: credit.amountMinor, expectedWindowRevision: 0,
   matchingBasis: 'Original order reference corroborates the independently identified customer payment.', exceptionApproval: null,
  };
  await assert.rejects(m.allocateBankReceipt(db, context('disclosed-direct-receipt-interest', '0'), {...input, receiptId: separatelyConflicted.id}), /order or receipt interest/);
  await assert.rejects(m.allocateBankReceipt(db, context('disclosed-ordinary-allocation', '0', 'delegate'), input), /order or receipt interest/);
  const workspace = await getManualPaymentWorkspace(db, 'reviewer', orderId);
  assert.equal(workspace.receipts.find(row => row.id === receipt.id)?.canAllocateBankCredit, true);
  assert.equal(workspace.receipts.find(row => row.id === separatelyConflicted.id)?.canAllocateBankCredit, false);
  assert.equal(workspace.accounts.find(row => row.id === accountVersionId)?.canRecordBankCredit, true);
  const delegatedWorkspace = await getManualPaymentWorkspace(db, 'delegate', orderId);
  assert.equal(delegatedWorkspace.accounts.find(row => row.id === accountVersionId)?.canRecordBankCredit, false);
  assert.equal(delegatedWorkspace.receipts.find(row => row.id === receipt.id)?.canAllocateBankCredit, false);

  const allocate = context('disclosed-customer-credit-allocation', '0');
  const result = await m.allocateBankReceipt(db, allocate, input);
  assert.deepEqual(await m.allocateBankReceipt(db, allocate, input), result);
  assert.equal(sqlite.prepare('SELECT payment_status FROM orders WHERE id=?').get(orderId)!.payment_status, 'paid');
  const allocation = sqlite.prepare('SELECT actor_id,amount_paisa FROM manual_payment_allocations WHERE receipt_id=?').all(receipt.id);
  assert.deepEqual(allocation.map(row => ({...row})), [{actor_id: 'reviewer', amount_paisa: credit.amountMinor}]);
  assert.equal(sqlite.prepare("SELECT COUNT(*) n FROM audit_logs WHERE request_id='disclosed-customer-credit-allocation'").get()!.n, 1);
 } finally {
  f.dispose();
 }
});

void test('a bank report and its corrections require an owned receipt for this order and preserve each revision', async t => {
  const f = await manualOrderFixture();
  t.after(() => f.dispose());
  const { db, sqlite, orderId, productId } = f;
  const storage = paymentReceiptBucket();
  const original = await uploadClaimReceipt(f, 'original.pdf', storage);
  const input = {
    orderId, amountPaisa: f.order.grandTotalPaisa, paymentDate: new Date(f.now).toISOString().slice(0, 10),
    bankReference: 'FICTIONAL-TRANSFER-001', evidenceIds: [original], note: '',
  };
  const context = (requestId: string, expectedRevision: string | null) =>
    ({ actorId: 'customer', requestId, expectedRevision, now: Date.now() });

  // This buyer has another genuine order. A real receipt for it must still be refused here.
  const offers = (await getPublicOfferSet(db, productId))!;
  await addOfferCartLine(db, 'other-transfer-cart', {
    productId, offerId: 'medium', versionId: offers.versionId, publicVersionId: offers.publicVersionId,
    pricePaisa: 80000, quantity: 1, requestId: 'other-transfer-add',
  }, Date.now());
  const second = await createManualBankOrder(db, 'other-transfer-cart', 'other-transfer-token',
    {...f.input, idempotencyKey: crypto.randomUUID()}, Date.now(), 'customer');
  const otherId = String(sqlite.prepare('SELECT id FROM orders WHERE order_number=?').get(second.orderNumber)!.id);
  assert.notEqual(otherId, orderId);
  const unrelated = await uploadClaimReceipt({...f, orderId:otherId}, 'other-order.pdf', storage);

  // A historical metadata row with the wrong uploader must not count as the buyer's file.
  const foreign = 'payment-file-' + 'a'.repeat(64);
  sqlite.prepare(`INSERT INTO manual_payment_claim_files
    (id,order_id,uploaded_by,object_key,original_name,mime_type,size_bytes,created_at)
    SELECT ?,order_id,'foreign',?,original_name,mime_type,size_bytes,created_at
    FROM manual_payment_claim_files WHERE id=?`)
    .run(foreign, `private/payment-claims/${orderId}/${foreign}`, original);
  const unchanged = () => sqlite.prepare('SELECT total_changes() AS n').get()!.n;
  const refuseIncomplete = async (revision: string | null) => {
    const before = unchanged();
    for (const invalid of [
      {bankReference:''}, {bankReference:'\u200b'}, {evidenceIds:[]}, {evidenceIds:[unrelated]},
      {evidenceIds:[original,foreign]}, {evidenceIds:[' '+original]}, {evidenceIds:[original.toUpperCase()]},
    ]) {
      await assert.rejects(submitPaymentClaim(db, context(crypto.randomUUID(), revision), {...input,...invalid}),
        {status:400, message:/receipt|reference/i});
      assert.equal(unchanged(),before,'A refused report cannot write a claim, receipt, notice or approval');
    }
  };
  await refuseIncomplete(null);
  const first = await submitPaymentClaim(db, context('first-report',null), input);
  const before = (await getCustomerManualPayment(db,'customer',orderId))!.claim!;
  const review = await reviewPaymentClaim(db, {...context('request-correction','0'), actorId:'reviewer'}, {
    orderId, action:'needs_information', expectedWindowRevision:1, reason:'Please check the reference on your receipt.',
  });
  await refuseIncomplete(String(review.revision));
  const corrected = {...input, bankReference:'FICTIONAL-TRANSFER-002'};
  const revised = await submitPaymentClaim(db, context('keep-file',String(review.revision)), corrected);
  const replacement = await uploadClaimReceipt(f, 'corrected.pdf', storage);
  const latest = {...corrected, evidenceIds:[replacement]};
  const replace = context('replace-file',String(revised.revision));
  const result = await submitPaymentClaim(db,replace,latest);
  assert.equal(result.id,first.id);
  assert.deepEqual(await submitPaymentClaim(db,replace,latest),result);
  const current = (await getCustomerManualPayment(db,'customer',orderId))!;
  assert.equal(current.state,'under_review');
  assert.equal(current.claim!.firstSubmittedAt,before.firstSubmittedAt);
  assert.equal(current.claim!.bankReference,corrected.bankReference);
  assert.deepEqual(current.claim!.evidenceFiles,[{id:replacement,name:'corrected.pdf'}]);
  const history = sqlite.prepare(`SELECT revision,state,actor_id,snapshot_json FROM manual_payment_claim_events
    WHERE claim_id=? ORDER BY revision`).all(first.id);
  assert.deepEqual(history.map(row=>[row.revision,row.state,row.actor_id]),[
    [0,'submitted','customer'],[1,'needs_information','reviewer'],[2,'clarified','customer'],[3,'clarified','customer'],
  ]);
  assert.deepEqual(history.filter(row=>row.actor_id==='customer').map(row=>JSON.parse(String(row.snapshot_json))),
    [input,corrected,latest]);
  assert.equal(sqlite.prepare(`SELECT COUNT(*) AS n FROM audit_logs WHERE subject_id=? AND actor_id='customer'
    AND action='manual.payment.claim.submitted'`).get(orderId)!.n,3);
  for (const id of [original,replacement]) assert.ok(storage.objects.has(`private/payment-claims/${orderId}/${id}`));
  assert.equal(sqlite.prepare('SELECT payment_status FROM orders WHERE id=?').get(orderId)!.payment_status,'unpaid');
  assert.equal(sqlite.prepare('SELECT COUNT(*) n FROM manual_payment_allocations').get()!.n,0);
});

void test('a retained report without evidence can still be read and retried but new corrections require both fields', async t => {
  const f = await manualOrderFixture();
  t.after(() => f.dispose());
  const { db, sqlite, orderId, now } = f;
  const old = {
    orderId, paymentDate:new Date(now).toISOString().slice(0,10), amountPaisa:10000,
    bankReference:null, note:'Fictional historical transfer', evidenceIds:[],
  };
  const ctx = {actorId:'customer', requestId:'historical-claim', expectedRevision:null, now};
  const receipt = await commandReceipt(db,ctx,{
    action:'manual.payment.claim.submitted', subjectType:'manual_payment', subjectId:orderId,
  },old);
  assert.equal(receipt.replayed,false);
  const clock = checkoutCommitClock(db);
  const saved = {id:'retained-report',revision:0};
  // Reproduce a pre-requirement report, event and command receipt without weakening current validation.
  await db.batch([
    db.prepare(`INSERT INTO manual_payment_claims (id,order_id,customer_id,claimed_amount_paisa,payment_date,
      bank_reference,note,evidence_ids_json,first_submitted_at,current_state,revision,updated_at)
      VALUES(?,?,'customer',?,?,NULL,?,'[]',${clock},'submitted',0,${clock})`)
      .bind(saved.id,orderId,old.amountPaisa,old.paymentDate,old.note),
    db.prepare(`INSERT INTO manual_payment_claim_events
      (id,claim_id,order_id,revision,state,snapshot_json,actor_id,occurred_at,request_id)
      VALUES('retained-event',?,?,0,'submitted',?,'customer',${clock},?)`)
      .bind(saved.id,orderId,JSON.stringify(old),ctx.requestId),
    db.prepare("UPDATE manual_payment_windows SET revision=1,last_event_id='retained-event' WHERE order_id=?").bind(orderId),
    receipt.insert(saved),
  ]);
  const before = sqlite.prepare('SELECT total_changes() n').get()!.n;
  assert.deepEqual(await submitPaymentClaim(db,ctx,old),saved);
  const retained = (await getCustomerManualPayment(db,'customer',orderId))!.claim!;
  assert.equal(retained.bankReference,null);
  assert.deepEqual(retained.evidenceFiles,[]);
  const correction = {...ctx, expectedRevision:'0', requestId:'complete-legacy-report'};
  await assert.rejects(submitPaymentClaim(db,correction,old),{status:400});
  await assert.rejects(submitPaymentClaim(db,correction,{...old,bankReference:'FIXED'}),{status:400});
  assert.equal(sqlite.prepare('SELECT total_changes() n').get()!.n,before);
  const corrected = {...old,bankReference:'FIXED',evidenceIds:[await uploadClaimReceipt(f)]};
  assert.deepEqual(await submitPaymentClaim(db,correction,corrected),{id:saved.id,revision:1});
  assert.deepEqual(await submitPaymentClaim(db,ctx,old),saved);
  assert.equal(sqlite.prepare("SELECT snapshot_json FROM manual_payment_claim_events WHERE id='retained-event'").get()!.snapshot_json,JSON.stringify(old));
});
