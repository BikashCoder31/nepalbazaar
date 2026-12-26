import assert from 'node:assert/strict';
import test from 'node:test';
import { payoutTransferFixture } from './helpers/payout-transfer-fixture';
import { refundPacketFixture } from './helpers/refund-funding-fixture';
import { verifiedPayoutSources } from './helpers/verified-payout-sources';
import { nativeFinanceClone } from './helpers/native-finance-clone';
import { requestSellerPayout, getSellerFinanceSummary, operatePayout, prepareSellerPayout } from '../lib/db/repositories/payouts';
import { readPayoutSource } from '../lib/payments/payout-transfer-sources';
import { preparePayoutTransfer, approvePayoutTransfer, startPayoutTransfer, recordPayoutTransferOutcome } from '../lib/payments/payout-transfers';

async function saleFixture() {
  const f=await refundPacketFixture();
  try {
    const sellerId='registered';
    f.sqlite.exec("UPDATE seller_profiles SET applicant_type='individual',tax_mode='NONE' WHERE id='registered'; INSERT INTO seller_documents(id,seller_id,kind,object_key,original_name,mime_type,size_bytes,status,uploaded_at,reviewed_by,reviewed_at) VALUES('request-identity','registered','representative_identity','private/seller-documents/registered/request-identity','identity.png','image/png',20,'verified',1,'reviewer',1)");
    await verifiedPayoutSources(f,sellerId);
    return {...f,sellerId};
  } catch (err) {f.dispose();throw err;}
}
type Fixture = Awaited<ReturnType<typeof saleFixture>>;
function addSale(f: Fixture, availableAt: number) {
  const item = f.sqlite.prepare('SELECT order_item_id AS id FROM return_requests WHERE id=?').get(f.caseId)!;

  f.sqlite.prepare(`UPDATE seller_ledger_entries SET seller_id=?, available_at=?,
    amount_paisa=CASE WHEN type='sale' THEN 125000 ELSE -4788 END WHERE order_item_id=?`)
    .run(f.sellerId,availableAt,item.id);
}

void test('a later held sale and its commission leave the original payment available through bank confirmation', async () => {
  const f=await saleFixture();
  try {
    f.sqlite.prepare("UPDATE return_requests SET status='resolved' WHERE id=?").run(f.caseId);
    addSale(f,Date.now()+7*86400000);
    f.sqlite.exec("INSERT INTO seller_ledger_entries(id,seller_id,type,amount_paisa,available_at,description,created_at) VALUES('first-sale','registered','sale',20000,1,'First sale',1)");
    const payout=await prepareSellerPayout(f.db,{sellerId:f.sellerId,actorId:'reviewer',actorRole:'super_admin',note:'Pay the first sale only.',requestId:'prepare-first',now:Date.now()});
    const packet=await preparePayoutTransfer(f.db,f.ctx('held-prepare'),{model:'registered',payoutId:payout.id,accountVersionId:f.accountVersionId,reason:'Pay only the previously earned amount.'});
    const decision={packetId:packet.id,reason:'Confirm only the original reserved sale.'};
    await approvePayoutTransfer(f.db,f.ctx('held-approve','0'),decision);
    await startPayoutTransfer(f.db,f.ctx('held-start','1'),decision);
    await recordPayoutTransferOutcome(f.db,f.ctx('held-paid','2'),{...decision,outcome:'paid',evidenceReference:'FICTIONAL-HELD-PROOF',transactionIdentity:'FICTIONAL-HELD-TRANSFER',bankAt:Date.now()-1,amountPaisa:20000,completedTransferConfirmed:true,exactBeneficiaryConfirmed:true});
    assert.equal(f.sqlite.prepare('SELECT status FROM payouts WHERE id=?').get(payout.id)!.status,'paid');
    assert.equal((await getSellerFinanceSummary(f.db,f.sellerId,Date.now())).pendingPaisa,120212);
  } finally { f.dispose(); }
});

void test('an unpaid refund stops approval and transfer even if the refund has a later date', async () => {
  const f=await payoutTransferFixture();
  try {
    f.sqlite.prepare("UPDATE payouts SET status='prepared',approved_by=NULL,approved_at=NULL WHERE id=?").run(f.payoutId);
    f.sqlite.prepare("INSERT INTO seller_ledger_entries(id,seller_id,type,amount_paisa,available_at,description,created_at) VALUES('debt',?,'refund',-4788,?,'Fictional unpaid refund',1)").run(f.sellerId,Date.now()+86400000);
    await assert.rejects(operatePayout(f.db,{payoutId:f.payoutId,actorId:'reviewer',actorRole:'super_admin',action:'approve',note:'Check the original amount before approval.',requestId:'check-unpaid',now:Date.now()}),/refund|balance|debt/i);
    await assert.rejects(readPayoutSource(f.db,'registered',f.payoutId,'reviewer',Date.now()),/refund|balance|debt/i);
    assert.equal(f.sqlite.prepare('SELECT status FROM payouts WHERE id=?').get(f.payoutId)!.status,'prepared');
  } finally {f.dispose();}
});

void test('a requested return holds that sale until the return closes', async () => {
  const f=await saleFixture();
  try {
    f.sqlite.prepare("UPDATE return_requests SET status='requested' WHERE id=?").run(f.caseId);
    addSale(f,1);
    const balance=()=>getSellerFinanceSummary(f.db,f.sellerId,Date.now());
    assert.equal((await balance()).availablePaisa,0);
    await assert.rejects(prepareSellerPayout(f.db,{sellerId:f.sellerId,actorId:'reviewer',actorRole:'super_admin',note:'Do not include open return.',requestId:'second-prepare',now:Date.now()}),/positive|return/i);
    f.sqlite.prepare("UPDATE return_requests SET status='rejected' WHERE id=?").run(f.caseId);
    assert.equal((await balance()).availablePaisa,120212);
  } finally {f.dispose();}
});

void test('the real local database accepts all payout request checks in one transaction', async()=>{
 const f=await saleFixture();
 try {
  addSale(f,1);
  f.sqlite.prepare("UPDATE return_requests SET status='rejected' WHERE id=?").run(f.caseId);
  f.sqlite.exec("UPDATE payout_requests SET status='rejected' WHERE seller_id='registered'");
  const target=await nativeFinanceClone(f.sqlite);
  try {
   const id=await requestSellerPayout(target.db,{sellerId:f.sellerId,actorId:'registered-owner',note:'',requestId:'test-depth',now:Date.now()});
   assert.equal((await target.db.prepare('SELECT available_amount_snapshot_paisa FROM payout_requests WHERE id=?').bind(id).first())?.available_amount_snapshot_paisa,120212);
  } finally {await target.dispose();}
 } finally {f.dispose();}
});
