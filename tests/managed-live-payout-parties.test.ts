import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {deliveredLiveFinancialFixture} from './helpers/live-financial-lifecycle-fixture';
import {getLiveManagedPayoutPreview,prepareLiveManagedPayout} from '../lib/managed-commerce/live-payout-operations';
import {readLiveManagedFinance,recoverLiveManagedFinanceAction,runLiveManagedFinanceAction} from '../lib/managed-commerce/live-finance-api';
import * as transfers from '../lib/payments/payout-transfers';

const update=readFileSync('drizzle/0181_single_super_admin_reviews.sql','utf8');
const partyChecks=update.slice(update.indexOf('DROP TRIGGER registered_actual_execution_packet;'),update.indexOf('DROP TRIGGER refund_execution_packet_required;'));
const payoutPolicyMigration=readFileSync(new URL('../drizzle/0174_single_super_admin_conflict_decisions.sql',import.meta.url),'utf8')+partyChecks;

for(const staff of [false,true])void test(staff
 ? 'the assigned Pay sellers Admin prepares, approves and records payment for an unrelated maker'
 : 'the actual managed seller who is Super Admin can approve their own exact payout', async () => {
 const f=await deliveredLiveFinancialFixture();try{
 f.sqlite.exec(payoutPolicyMigration);
 const actorId=staff?'maker-pay-admin':f.ownerId;
 if(staff){
  f.sqlite.prepare("INSERT INTO users(id,email,display_name,status,created_at,updated_at) VALUES(?,'maker-pay-admin@local.hastabazaar.test','Fictional Admin','active',1,1)").run(actorId);
  f.sqlite.prepare("INSERT INTO user_roles(user_id,role,assigned_at) VALUES(?,'admin',1)").run(actorId);
  f.sqlite.prepare("INSERT INTO staff_permission_profiles(user_id,permissions_json,version,updated_by,updated_at) VALUES(?,?,1,'reviewer',1)").run(actorId,JSON.stringify(['job.payouts']));
 }else f.sqlite.prepare("INSERT INTO user_roles(user_id,role,assigned_at) VALUES(?,'super_admin',1)").run(actorId);
 const {preview}=await readLiveManagedFinance(f.db,actorId,f.sellerId,Date.now());
 const ctx=(id:string,revision:string|null=null)=>({...f.ctx(id,revision),actorId});
 const requestId='own-live-native';
 const payout=await runLiveManagedFinanceAction(f.db,actorId,f.sellerId,{sourceFormId:'system.managed-live-finance',action:'prepare',requestId,expectedRevision:null,
  input:{scheduledFor:Date.now(),expectedAmountPaisa:preview.amountPaisa,expectedSnapshot:preview.snapshotDigest,reason:'Review the exact original verified live earnings and beneficiary.'}});
 assert.deepEqual(await recoverLiveManagedFinanceAction(f.db,actorId,f.sellerId,requestId),payout);
 const packet=await transfers.preparePayoutTransfer(f.db,ctx('own-live-packet'),{model:'managed',payoutId:payout.id,accountVersionId:f.sources.accountVersionId,reason:'Prepare the exact funded instruction for the verified beneficiary.'});
 await transfers.approvePayoutTransfer(f.db,ctx('own-live-approval','0'),{packetId:packet.id,reason:'Approve this exact original payout from the verified company source.'});
 assert.deepEqual({...f.sqlite.prepare('SELECT state,approved_by FROM payout_transfer_packets WHERE id=?').get(packet.id)},{state:'approved',approved_by:actorId});
 await transfers.startPayoutTransfer(f.db,ctx('own-live-start','1'),{packetId:packet.id,reason:'Start one manual instruction for the approved exact payout.'});
 await transfers.recordPayoutTransferOutcome(f.db,ctx('own-live-paid','2'),{packetId:packet.id,outcome:'paid',amountPaisa:preview.amountPaisa,
  bankAt:Date.now()-1,transactionIdentity:'FICTIONAL-OWN-LIVE-BANK-TRANSACTION',evidenceReference:'FICTIONAL-OWN-LIVE-BANK-DEBIT',
  completedTransferConfirmed:true,exactBeneficiaryConfirmed:true,reason:'Record the exact confirmed bank debit against the retained beneficiary.'});
 assert.deepEqual({...f.sqlite.prepare('SELECT state,started_by,recorded_by FROM payout_transfer_packets WHERE id=?').get(packet.id)},{state:'paid',started_by:actorId,recorded_by:actorId});
 }finally{f.dispose();}
});

void test('original buyer with the Pay sellers job cannot prepare the payout of their own selected purchase',async()=>{
 const f=await deliveredLiveFinancialFixture();try{
 f.sqlite.exec(payoutPolicyMigration);
 f.sqlite.prepare("INSERT INTO user_roles(user_id,role,assigned_at) VALUES(?,'admin',1)").run(f.buyerId);
 f.sqlite.prepare("INSERT INTO staff_permission_profiles(user_id,permissions_json,version,updated_by,updated_at) VALUES(?,'[\"job.payouts\"]',1,'reviewer',1)").run(f.buyerId);
 f.sqlite.prepare('UPDATE orders SET customer_id=? WHERE id=?').run(f.ownerId,f.orderId);
 const preview=await getLiveManagedPayoutPreview(f.db,f.sellerId,Date.now());
 await assert.rejects(()=>prepareLiveManagedPayout(f.db,{...f.ctx('buyer-cannot-prepare-live'),actorId:f.buyerId},{sellerId:f.sellerId,scheduledFor:Date.now(),expectedAmountPaisa:preview.amountPaisa,expectedSnapshot:preview.snapshotDigest,reason:'A staff role must not override personal interest in this exact original purchase.'}),e=>e instanceof Error&&'status' in e&&e.status===403);
 assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM managed_payouts').get()!.n,0);
 }finally{f.dispose();}
});
void test('native original buyer role cannot forge bank approval around application party checks',async()=>{
 const f=await deliveredLiveFinancialFixture();try{
 f.sqlite.exec(payoutPolicyMigration);
 const preview=await getLiveManagedPayoutPreview(f.db,f.sellerId,Date.now()),native=await prepareLiveManagedPayout(f.db,f.ctx('native-party-source'),{sellerId:f.sellerId,scheduledFor:Date.now(),expectedAmountPaisa:preview.amountPaisa,expectedSnapshot:preview.snapshotDigest,reason:'An eligible independent reviewer prepares this exact actual native source.'});
 const packet=await transfers.preparePayoutTransfer(f.db,f.ctx('native-party-packet'),{model:'managed',payoutId:native.id,accountVersionId:f.sources.accountVersionId,reason:'Prepare the exact original bank instruction with current independently verified sources.'});
 f.sqlite.prepare("INSERT INTO user_roles(user_id,role,assigned_at) VALUES(?,'admin',1)").run(f.buyerId);
 f.sqlite.prepare("INSERT INTO staff_permission_profiles(user_id,permissions_json,version,updated_by,updated_at) VALUES(?,'[\"job.payouts\"]',1,'reviewer',1)").run(f.buyerId);
 f.sqlite.prepare('UPDATE orders SET customer_id=? WHERE id=?').run(f.ownerId,f.orderId);
 assert.throws(()=>f.sqlite.prepare("UPDATE payout_transfer_packets SET state='approved',revision=revision+1,approved_by=?,approved_at=? WHERE id=?").run(f.buyerId,Date.now(),packet.id),/managed_live.*party|managed_live.*independent/);
 }finally{f.dispose();}
});
void test('Admin with the Pay sellers job cannot approve their original bank packet even when a different eligible reviewer prepared it',async()=>{
 const f=await deliveredLiveFinancialFixture();try{
 f.sqlite.exec(payoutPolicyMigration);
 const preview=await getLiveManagedPayoutPreview(f.db,f.sellerId,Date.now()),native=await prepareLiveManagedPayout(f.db,f.ctx('party-safe-native'),{sellerId:f.sellerId,scheduledFor:Date.now(),expectedAmountPaisa:preview.amountPaisa,expectedSnapshot:preview.snapshotDigest,reason:'An eligible independent reviewer prepares the exact original actual source.'});
 const packet=await transfers.preparePayoutTransfer(f.db,f.ctx('party-safe-packet'),{model:'managed',payoutId:native.id,accountVersionId:f.sources.accountVersionId,reason:'Prepare the actual original instruction independently of its customer.'});
 f.sqlite.prepare("INSERT INTO user_roles(user_id,role,assigned_at) VALUES(?,'admin',1)").run(f.buyerId);
 f.sqlite.prepare("INSERT INTO staff_permission_profiles(user_id,permissions_json,version,updated_by,updated_at) VALUES(?,'[\"job.payouts\"]',1,'reviewer',1)").run(f.buyerId);
 f.sqlite.prepare('UPDATE orders SET customer_id=? WHERE id=?').run(f.ownerId,f.orderId);
 await assert.rejects(()=>transfers.approvePayoutTransfer(f.db,{...f.ctx('buyer-cannot-approve','0'),actorId:f.buyerId},{packetId:packet.id,reason:'The original customer is still personally interested despite a staff role.'}),e=>e instanceof Error&&'status' in e&&e.status===403);
 assert.equal(f.sqlite.prepare('SELECT state FROM payout_transfer_packets WHERE id=?').get(packet.id)!.state,'prepared');
 }finally{f.dispose();}
});

