import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {orderStory} from '../lib/admin/order-story';
import {manualOrderFixture} from './helpers/manual-payment-fixture';
import {recordBankReceipt} from '../lib/payments/manual-receipts';
import {recordCompanyCashReceipt} from '../lib/payments/cash-receipts';
import {reconcileCodReceipt} from '../lib/payments/cod-reconciliation';
import {operateParcel,listParcels,listAdminOrderParcels} from '../lib/operations/parcels';
void test('a remittance reference remains pending; actual net cash and approved evidenced company carrier costs reconcile gross collection without fictional cash',async()=>{
 const loadedFixtureModule=await import('../lib/payments/cod-reconciliation').catch(()=>null);assert.equal(typeof loadedFixtureModule?.reconcileCodReceipt,'function','COD needs separate actual receipt, collector allocation and approved deduction records.');
 const f=await manualOrderFixture({method:'cod'});try{const total=f.order.grandTotalPaisa,fee=2000,jobId='fictional-cod-job',now=Date.now();
 f.sqlite.prepare("UPDATE orders SET status='delivered',payment_status='paid' WHERE id=?").run(f.orderId);
 const seller=f.sqlite.prepare('SELECT seller_id FROM order_items WHERE order_id=?').get(f.orderId)!;
 f.sqlite.prepare("INSERT INTO shipping_jobs(id,order_id,seller_id,direction,status,created_by,created_request_id,created_at,updated_at) VALUES(?,?,?,'outbound','delivered','reviewer','fictional-cod-job-create',?,?)").run(jobId,f.orderId,seller.seller_id,now,now);
 f.sqlite.prepare("INSERT INTO shipping_parcels(shipping_job_id,cod_due_paisa,collected_paisa,remitted_paisa,method,courier_name,delivered_at,created_at) VALUES(?,?,?,0,'courier','Fictional courier',?,?)").run(jobId,total,total,now,now);
 f.sqlite.prepare("INSERT INTO parcel_cash_records(id,shipping_job_id,kind,amount_paisa,evidence_reference,status,created_by,created_at) VALUES('fictional-actual-collection',?,'collection',?,'FICTIONAL-COLLECTION-EVIDENCE','posted','reviewer',?)").run(jobId,total,now);
 await operateParcel(f.db,{jobId,actorId:'reviewer',action:'propose_remittance',version:0,requestId:'fictional-cod-remittance-claim',now,note:'Carrier claimed net bank remittance; this is not verified company receipt.',amountPaisa:total-fee,reference:'FICTIONAL-CARRIER-REMITTANCE-CLAIM'});
 assert.equal(f.sqlite.prepare('SELECT remitted_paisa n FROM shipping_parcels WHERE shipping_job_id=?').get(jobId)!.n,0);const record=f.sqlite.prepare("SELECT id,status FROM parcel_cash_records WHERE kind='remittance'").get()!;assert.equal(record.status,'pending');
 f.sqlite.prepare("INSERT INTO parcel_courier_costs(id,shipping_job_id,amount_paisa,evidence_reference,created_by,note,created_at) VALUES('fictional-carrier-cost',?,?,'FICTIONAL-CARRIER-INVOICE','reviewer','Company-paid cost under original carrier terms',?)").run(jobId,fee,now);
 const receipt=await recordBankReceipt(f.db,{actorId:'reviewer',requestId:'fictional-cod-actual-credit',expectedRevision:null,now:Date.now()},{accountVersionId:f.accountVersionId,transactionIdentity:'FICTIONAL-COD-NET-BANK-CREDIT',bankAt:now,amountMinor:total-fee,currency:'NPR',payerReference:'Fictional carrier independently matched to parcel',payerUserId:null,evidenceReference:'FICTIONAL-COMPLETED-CARRIER-CREDIT',completedCreditConfirmed:true,conflictUserIds:[],reason:'Independently verify the actual company net credit from the carrier.'});
 const matches = async (superAdmin: boolean, orderId = f.orderId) =>
   (await orderStory(f.db, orderId, [], superAdmin)).filter(event => event.toStatus === 'cod.company_receipt.reconciled');
 assert.deepEqual(await matches(true), []);
 const command={actorId:'reviewer',requestId:'fictional-cod-reconciliation',expectedRevision:'1',now:Date.now()},input={jobId,receiptId:receipt.id,expectedReceiptRevision:0,amountPaisa:total-fee,cashRecordId:String(record.id),deductions:[{courierCostId:'fictional-carrier-cost',amountPaisa:fee,termsEvidence:'FICTIONAL-ORIGINAL-CARRIER-COMPANY-COST-TERMS'}],evidenceReference:'FICTIONAL-PARCEL-BANK-ALLOCATION',reason:'Match actual cash and separately approved company carrier costs to this parcel.'};
 await assert.rejects(loadedFixtureModule!.reconcileCodReceipt(f.db,{...command,actorId:'delegate'},input));await loadedFixtureModule!.reconcileCodReceipt(f.db,command,input);await loadedFixtureModule!.reconcileCodReceipt(f.db,command,input);
 assert.equal(f.sqlite.prepare('SELECT remitted_paisa n FROM shipping_parcels WHERE shipping_job_id=?').get(jobId)!.n,total-fee);assert.equal(f.sqlite.prepare('SELECT SUM(amount_minor) n FROM company_money_receipts').get()!.n,total-fee);const state=f.sqlite.prepare('SELECT * FROM cod_reconciliation_balances WHERE shipping_job_id=?').get(jobId)!;assert.equal(state.actual_cash_paisa,total-fee);assert.equal(state.approved_deductions_paisa,fee);assert.equal(state.remaining_paisa,0);assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM cod_company_receipt_allocations').get()!.n,1);
 const settled = (await listAdminOrderParcels(f.db,f.orderId)).find(parcel => parcel.id===jobId)!;
 assert.equal(settled.actualCashPaisa,total-fee);
 assert.equal(settled.approvedDeductionsPaisa,fee);
 assert.equal(settled.remainingPaisa,0);
 assert.equal('actualCashPaisa' in (await listParcels(f.db,f.orderId))[0],false);
 await assert.rejects(operateParcel(f.db,{jobId,actorId:'reviewer',action:'propose_remittance',version:settled.version,
   requestId:'fictional-already-settled',now:Date.now(),note:'A fee is not a new receipt.',amountPaisa:fee,reference:'FICTIONAL-REPEAT-REPORT'}));
 assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM parcel_cash_records WHERE kind='remittance'").get()!.n,1);
 assert.equal((await listAdminOrderParcels(f.db,f.orderId))[0].version,settled.version);
 await assert.rejects(loadedFixtureModule!.reconcileCodReceipt(f.db,{...command,requestId:'fictional-double-cod-credit',expectedRevision:'2'},{...input,expectedReceiptRevision:1}));
 const receiptEvent = f.sqlite.prepare(`SELECT a.created_at AS at,u.display_name AS name FROM audit_logs a
   JOIN users u ON u.id=a.actor_id WHERE a.subject_type='shipping_job' AND a.subject_id=? AND a.action='cod.company_receipt.reconciled'`).get(jobId)!;
 for (const superAdmin of [false, true]) {
   const events = await matches(superAdmin);
   assert.equal(events.length, 1);
   assert.equal(events[0].label, 'Matched the cash received to the order');
   assert.equal(events[0].by, receiptEvent.name);
   assert.equal(events[0].createdAt, receiptEvent.at);
   assert.equal(events[0].note, '');
   assert.ok(!JSON.stringify(events).includes(input.evidenceReference));
   assert.deepEqual(await matches(superAdmin, 'different-order'), []);
 }
 }finally{f.dispose();}
});

for (const retainedClaim of [true, false]) void test(retainedClaim
 ? 'one Super Admin reconciles their own retained rider claim after parcel reassignment'
 : 'one Super Admin records a new receipt-backed remittance for their own rider cash', async () => {
 const fixture = await manualOrderFixture({method: 'cod'});
 try {
  const {db, sqlite, orderId} = fixture;
  sqlite.exec(readFileSync(new URL('../drizzle/0174_single_super_admin_conflict_decisions.sql', import.meta.url), 'utf8'));
  const now = Date.now();
  const amount = fixture.order.grandTotalPaisa;
  const jobId = 'own-rider-cash-job';
  const claimId = retainedClaim ? 'own-rider-cash-claim' : null;
  const seller = sqlite.prepare('SELECT seller_id FROM order_items WHERE order_id=?').get(orderId)!;

  sqlite.prepare("UPDATE orders SET status='delivered',payment_status='paid' WHERE id=?").run(orderId);
  sqlite.prepare("INSERT INTO user_roles(user_id,role,assigned_at) VALUES('reviewer','rider',?)").run(now);
  sqlite.prepare(`INSERT INTO shipping_jobs(id,order_id,seller_id,direction,status,created_by,created_request_id,created_at,updated_at)
    VALUES(?,?,?,'outbound','delivered','reviewer','own-rider-cash-job-create',?,?)`).run(jobId, orderId, seller.seller_id, now, now);
  sqlite.prepare(`INSERT INTO shipping_parcels(shipping_job_id,cod_due_paisa,collected_paisa,method,rider_user_id,delivered_at,created_at)
    VALUES(?,?,?,'own_rider',?,?,?)`).run(jobId, amount, amount, claimId ? 'delegate' : 'reviewer', now, now);
  sqlite.prepare(`INSERT INTO parcel_cash_records(id,shipping_job_id,kind,amount_paisa,evidence_reference,status,created_by,created_at,rider_user_id)
    VALUES('own-rider-original-collection',?,'collection',?,'FICTIONAL-CUSTOMER-COLLECTION','posted','reviewer',?,'reviewer')`).run(jobId, amount, now);
  if (claimId) sqlite.prepare(`INSERT INTO parcel_cash_records(id,shipping_job_id,kind,amount_paisa,evidence_reference,status,created_by,created_at,rider_user_id)
    VALUES(?,?,'remittance',?,'FICTIONAL-ORIGINAL-RIDER-CLAIM','pending','reviewer',?,'reviewer')`).run(claimId, jobId, amount, now);
  sqlite.prepare(`INSERT INTO rider_cash_obligations(id,collection_record_id,shipping_job_id,rider_user_id,amount_paisa,due_at,policy_snapshot_json,created_at)
    VALUES('own-rider-cash-obligation','own-rider-original-collection',?,'reviewer',?,?,'{}',?)`).run(jobId, amount, now, now);

  const handoverContext = {actorId: 'reviewer', requestId: 'own-rider-company-handover', expectedRevision: null, now};
  const handover = {
   handoverIdentity: 'FICTIONAL-OWN-RIDER-CASH-HANDOVER', collectorName: 'Fictional rider and Super Admin',
   collectorUserId: 'reviewer', custodyReference: 'FICTIONAL-CASH-CUSTODY', amountPaisa: amount, occurredAt: now,
   evidenceReference: 'FICTIONAL-HANDOVER-EVIDENCE', actualHandoverConfirmed: true,
   reason: 'Record the actual transfer from the rider to authorized company custody.',
  };
  await assert.rejects(recordCompanyCashReceipt(db, {...handoverContext, actorId: 'delegate'}, handover), /Current staff permission/);
  await assert.rejects(recordCompanyCashReceipt(db, handoverContext, {...handover, actualHandoverConfirmed: false}), /actual authorized company cash handover/);
  await assert.rejects(recordCompanyCashReceipt(db, handoverContext, {...handover, occurredAt: now + 1}), /actual authorized company cash handover/);
  const receipt = await recordCompanyCashReceipt(db, handoverContext, handover);
  assert.deepEqual(await recordCompanyCashReceipt(db, handoverContext, handover), receipt);
  const originalReceipt = sqlite.prepare('SELECT collector_user_id,created_by,amount_minor FROM company_money_receipts WHERE id=?').get(receipt.id)!;
  assert.deepEqual({...originalReceipt}, {collector_user_id: 'reviewer', created_by: 'reviewer', amount_minor: amount});
  assert.equal(sqlite.prepare('SELECT user_id FROM company_receipt_conflicts WHERE receipt_id=?').get(receipt.id)!.user_id, 'reviewer');

  const command = {actorId: 'reviewer', requestId: 'reconcile-own-rider-cash', expectedRevision: '0', now};
  const input = {
   jobId, receiptId: receipt.id, expectedReceiptRevision: receipt.revision, amountPaisa: amount, cashRecordId: claimId,
   deductions: [], evidenceReference: 'FICTIONAL-EXACT-RIDER-ALLOCATION', reason: 'Match exact recorded company cash to the original rider claim.',
  };
  await assert.rejects(reconcileCodReceipt(db, {...command, actorId: 'delegate'}, input), /Current staff permission/);
  await assert.rejects(reconcileCodReceipt(db, command, {...input, receiptId: null}), /actual company receipt/);
  if (claimId) {
   await assert.rejects(reconcileCodReceipt(db, command, {...input, amountPaisa: amount - 1}), /exact pending claim/);
   sqlite.prepare("UPDATE parcel_cash_records SET rider_user_id='delegate' WHERE id=?").run(claimId);
   await assert.rejects(reconcileCodReceipt(db, command, input), /verified NPR receipt eligible for this parcel/);
   sqlite.prepare("UPDATE parcel_cash_records SET rider_user_id='reviewer' WHERE id=?").run(claimId);
  }
  const result = await reconcileCodReceipt(db, command, input);
  assert.deepEqual(await reconcileCodReceipt(db, command, input), result);
  await assert.rejects(reconcileCodReceipt(db, command, {...input, reason: 'A changed reason requires a fresh reviewed attempt.'}), /different command content/);
  await assert.rejects(reconcileCodReceipt(db, {...command, requestId: 'repeat-allocated-rider-cash', expectedRevision: '1'}, {...input, expectedReceiptRevision: 1}));

  const nativeAllocation = sqlite.prepare('SELECT cash_record_id FROM cod_company_receipt_allocations WHERE shipping_job_id=?').all(jobId);
  assert.equal(nativeAllocation.length, 1);
  const postedId = String(nativeAllocation[0].cash_record_id);
  if (claimId) assert.equal(postedId, claimId);
  const claim = sqlite.prepare('SELECT status,created_by,rider_user_id,approved_by,evidence_reference FROM parcel_cash_records WHERE id=?').get(postedId)!;
  assert.deepEqual({...claim}, {
   status: 'posted', created_by: 'reviewer', rider_user_id: 'reviewer', approved_by: 'reviewer',
   evidence_reference: claimId ? 'FICTIONAL-ORIGINAL-RIDER-CLAIM' : `company-receipt-allocation:${result.id}`,
  });
  assert.equal(sqlite.prepare('SELECT remitted_paisa FROM shipping_parcels WHERE shipping_job_id=?').get(jobId)!.remitted_paisa, amount);
  assert.equal(sqlite.prepare('SELECT remaining_paisa FROM cod_reconciliation_balances WHERE shipping_job_id=?').get(jobId)!.remaining_paisa, 0);
  const riderAllocations = sqlite.prepare('SELECT amount_paisa,allocated_by FROM rider_remittance_allocations WHERE remittance_record_id=?').all(postedId);
  assert.deepEqual(riderAllocations.map(row => ({...row})), [{amount_paisa: amount, allocated_by: 'reviewer'}]);
  const audit = sqlite.prepare(`SELECT actor_id,reason,json_extract(next_json,'$.riderUserId') AS rider_user_id,
   json_extract(next_json,'$.actorIsRider') AS actor_is_rider FROM audit_logs WHERE action='cod.company_receipt.reconciled' AND subject_id=?`).all(jobId);
  assert.deepEqual(audit.map(row => ({...row})), [{actor_id: 'reviewer', reason: input.reason, rider_user_id: 'reviewer', actor_is_rider: 1}]);
  const match = (event: {toStatus: string}) => event.toStatus === 'cod.company_receipt.reconciled';
  assert.equal((await orderStory(db, orderId, [], true)).filter(match).length, 1);
  assert.equal((await orderStory(db, orderId, [], false)).filter(match).length, 0);
 } finally {
  fixture.dispose();
 }
});
