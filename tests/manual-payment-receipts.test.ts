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
  const input={orderId:f.orderId,amountPaisa:f.order.grandTotalPaisa,paymentDate:new Date(f.now).toISOString().slice(0,10),bankReference:'FICTIONAL-CUSTOMER-REFERENCE',note:'Fictional claimed transfer; this is not independent bank receipt evidence.',evidenceIds:[]};
  await m.submitPaymentClaim(f.db,context,input);await m.submitPaymentClaim(f.db,context,input);
  assert.equal(f.sqlite.prepare('SELECT payment_status FROM orders WHERE id=?').get(f.orderId)!.payment_status,'unpaid');
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM manual_payment_claims').get()!.n,1);
  await assert.rejects(m.submitPaymentClaim(f.db,{...context,actorId:'foreign',requestId:'foreign-payment-claim'},input));
  const credit={accountVersionId:f.accountVersionId,transactionIdentity:'FICTIONAL-CREDIT-UNIQUE-001',bankAt:f.now,amountMinor:f.order.grandTotalPaisa,currency:'NPR',payerReference:'Fictional buyer with exact order reference',payerUserId:'customer',evidenceReference:'FICTIONAL-INDEPENDENT-COMPLETED-CREDIT',completedCreditConfirmed:true,conflictUserIds:[],reason:'Independently match the actual completed fictional company bank credit.'};
  await assert.rejects(m.recordBankReceipt(f.db,{actorId:'delegate',requestId:'unauthorized-bank-credit',expectedRevision:null,now:Date.now()},credit));
  const receipt=await m.recordBankReceipt(f.db,{actorId:'reviewer',requestId:'record-bank-credit',expectedRevision:null,now:Date.now()},credit);
  await m.allocateBankReceipt(f.db,{actorId:'reviewer',requestId:'allocate-bank-credit',expectedRevision:'0',now:Date.now()},{receiptId:receipt.id,orderId:f.orderId,amountPaisa:f.order.grandTotalPaisa,expectedWindowRevision:1,matchingBasis:'Exact fictional unique order reference and independent credit.',exceptionApproval:null});
  assert.equal(f.sqlite.prepare('SELECT payment_status FROM orders WHERE id=?').get(f.orderId)!.payment_status,'paid');
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM manual_receipt_uses').get()!.n,1);
  assert.equal(f.sqlite.prepare('SELECT status FROM orders WHERE id=?').get(f.orderId)!.status,'confirmed');
  assert.ok(f.sqlite.prepare('SELECT released_at FROM manual_payment_windows').get()!.released_at);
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
