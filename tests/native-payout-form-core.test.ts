import assert from 'node:assert/strict';
import test from 'node:test';
import { payoutTransferFixture } from './helpers/payout-transfer-fixture';
import { operatePayout, prepareSellerPayout } from '../lib/db/repositories/payouts';
import { validateSellerFormSubmission } from '../lib/forms/submission';
import { approvePayoutTransfer, preparePayoutTransfer, startPayoutTransfer } from '../lib/payments/payout-transfers';
import { getPayoutFinanceWorkspace } from '../lib/payments/payout-workspace';
import { resolveRuntimeEnvironment } from '../lib/staging/environment';
import { sellerPayoutRequestReadiness } from '../lib/payments/payout-request-readiness';

void test('payouts accept an attested owner-reviewed bank version after the verifier’s Super Admin role ends', async () => {
  const f = await payoutTransferFixture();
  try {
    const actorId = 'payout-owner';
    const versionId = 'owner-attested-beneficiary';
    const now = Date.now();
    f.sqlite.prepare("INSERT INTO user_roles(user_id,role,assigned_at) VALUES(?,'super_admin',?)").run(actorId,now);
    f.sqlite.prepare(`INSERT INTO seller_beneficiary_versions(id,seller_id,case_id,document_id,details_json,identity_revision,
      ownership_basis,verification_reference,review_reason,verified_by,verified_at)
      SELECT ?,seller_id,case_id,document_id,details_json,identity_revision,ownership_basis,verification_reference,review_reason,?,?
      FROM seller_beneficiary_versions WHERE seller_id=?`).run(versionId,actorId,now,f.sellerId);
    f.sqlite.prepare('UPDATE seller_profiles SET payout_account_reference=? WHERE id=?').run('BENEFICIARY:'+versionId,f.sellerId);
    assert.equal((await sellerPayoutRequestReadiness(f.db,f.sellerId,now)).ready,false,'A same-owner signer alone is missing its retained attestation.');
    f.sqlite.prepare(`INSERT INTO seller_protected_change_events(id,case_id,actor_id,action,reason,payload_json,created_at)
      SELECT 'owner-review-attestation',case_id,verified_by,'verified',review_reason,
        json_object('actorRole','super_admin','beneficiaryVersionId',id,'documentId',document_id,'identityRevision',identity_revision),verified_at
      FROM seller_beneficiary_versions WHERE id=?`).run(versionId);
    f.sqlite.prepare("DELETE FROM user_roles WHERE user_id=? AND role='super_admin'").run(actorId);
    assert.equal((await sellerPayoutRequestReadiness(f.db,f.sellerId,now)).beneficiaryVersionId,versionId);
    f.sqlite.prepare(`INSERT INTO seller_ledger_entries(id,seller_id,type,amount_paisa,available_at,description,created_at)
      VALUES('owner-review-earning',?,'sale',3000,1,'Fictional newly eligible earning',1)`).run(f.sellerId);
    const payout = await prepareSellerPayout(f.db,{sellerId:f.sellerId,actorId:'reviewer',actorRole:'super_admin',
      note:'Approve the exact original eligible balance against retained bank proof.',requestId:'owner-bank-source-payout',now});
    const packet = await preparePayoutTransfer(f.db,f.ctx('owner-bank-source-packet'),{model:'registered',payoutId:payout.id,
      accountVersionId:f.accountVersionId,reason:'Use the exact beneficiary with retained role and document attestation.'});
    assert.equal(f.sqlite.prepare('SELECT beneficiary_version_id FROM payout_transfer_packets WHERE id=?').get(packet.id)?.beneficiary_version_id,versionId);
  } finally { f.dispose(); }
});

void test('a current Super Admin can approve their own registered payout against the retained beneficiary and funding', async () => {
  const f = await payoutTransferFixture();
  try {
    const actorId = 'payout-owner';
    const environment = resolveRuntimeEnvironment({ runtimeEnvironment:'local_staging', nodeEnvironment:'development', appOrigin:'http://localhost:3018' });
    f.sqlite.exec(`INSERT INTO user_roles(user_id,role,assigned_at) VALUES('payout-owner','admin',1),('payout-owner','super_admin',2);
      INSERT INTO seller_ledger_entries(id,seller_id,type,amount_paisa,available_at,description,created_at)
      VALUES('own-registered-earning','payout-seller','sale',3000,1,'A newly eligible fictional earning',1);`);
    const ctx = (id: string, revision: string | null = null) => ({ ...f.ctx(id, revision), actorId });
    const payout = await prepareSellerPayout(f.db, { sellerId:f.sellerId, actorId, actorRole:'super_admin',
      note:'Approve the original verified balance of this seller.', requestId:'own-registered-payout', now:Date.now() });
    assert.deepEqual({ ...f.sqlite.prepare('SELECT status,approved_by,amount_paisa FROM payouts WHERE id=?').get(payout.id) },
      { status:'approved', approved_by:actorId, amount_paisa:3000 });
    assert.ok((await getPayoutFinanceWorkspace(f.db, actorId, environment)).candidates.some(row => row.id === payout.id));
    const packet = await preparePayoutTransfer(f.db, ctx('own-registered-packet'), { model:'registered', payoutId:payout.id,
      accountVersionId:f.accountVersionId, reason:'Review the exact verified source and beneficiary for this payout.' });
    f.sqlite.exec("DELETE FROM user_roles WHERE user_id='payout-owner' AND role='super_admin'");
    assert.equal((await getPayoutFinanceWorkspace(f.db, actorId, environment)).packets.some(row => row.id === packet.id), false);
    const approval = { packetId:packet.id, reason:'Approve only the retained payout amount and verified bank beneficiary.' };
    await assert.rejects(approvePayoutTransfer(f.db, ctx('own-registered-approval','0'), approval), { status:403 });
    f.sqlite.exec("INSERT INTO user_roles(user_id,role,assigned_at) VALUES('payout-owner','super_admin',3)");
    assert.deepEqual(await approvePayoutTransfer(f.db, ctx('own-registered-approval','0'), approval), { id:packet.id, revision:1 });
    assert.deepEqual(await approvePayoutTransfer(f.db, ctx('own-registered-approval','0'), approval), { id:packet.id, revision:1 });
    await startPayoutTransfer(f.db, ctx('own-registered-start','1'), { packetId:packet.id, reason:'Record only the original manual bank instruction.' });
    assert.deepEqual({ ...f.sqlite.prepare('SELECT state,amount_paisa,approved_by FROM payout_transfer_packets WHERE id=?').get(packet.id) },
      { state:'processing', amount_paisa:3000, approved_by:actorId });
  } finally { f.dispose(); }
});

void test('actual registered payout preparation and one eligible SA approval retain exact native core replay and original earnings', async () => {
  const f = await payoutTransferFixture();
  try {
    f.sqlite.exec(`INSERT INTO users(id,email,display_name,status,created_at,updated_at) VALUES('native-core-preparer','native-core-preparer@local.hastabazaar.test','Fictional eligible preparer','active',1,1);
      INSERT INTO user_roles(user_id,role,assigned_at) VALUES('native-core-preparer','admin',1);
      INSERT INTO staff_permission_profiles(user_id,permissions_json,version,updated_by,updated_at) VALUES('native-core-preparer','["payout.prepare"]',1,'reviewer',1);
      INSERT INTO seller_ledger_entries(id,seller_id,type,amount_paisa,available_at,description,created_at) VALUES('native-core-second-earned','payout-seller','sale',20000,1,'Independent second fictional original earning, separate from the already reserved source',1);`);
    const form = await validateSellerFormSubmission(f.db, 'staff.payout-1', 1, []);
    const requestId = 'native-core-registered-prepare';
    const input = { sellerId: f.sellerId, actorId: 'native-core-preparer', actorRole: 'admin' as const,
      note: 'Prepare the exact original independently earned registered balance.', requestId, now: Date.now(),
      form: { formId:'staff.payout-1' as const, requestId, versionId: form.versionId, answers: form.answers } };
    const prepared = await prepareSellerPayout(f.db, input);
    assert.equal((await prepareSellerPayout(f.db, input)).id, prepared.id);
    await assert.rejects(prepareSellerPayout(f.db, { ...input, note: 'Changed original preparation content must not replay.' }));
    const action = await validateSellerFormSubmission(f.db, 'staff.payout-2', 1, []);
    const approvalId = 'native-core-registered-approval';
    const command = { payoutId: prepared.id, actorId: 'reviewer', actorRole: 'super_admin' as const, action: 'approve' as const,
      note: 'One independent eligible SA approves the exact unchanged original preparation.', requestId: approvalId, now: Date.now(),
      form: { formId: 'staff.payout-2' as const, requestId: approvalId, versionId: action.versionId, answers: action.answers } };
    await operatePayout(f.db, command); await operatePayout(f.db, command);
    assert.equal(f.sqlite.prepare('SELECT status FROM payouts WHERE id=?').get(prepared.id)?.status, 'approved');
    assert.equal(f.sqlite.prepare('SELECT status FROM payouts WHERE id=?').get(f.payoutId)?.status, 'approved', 'The unaffected original reservation remains valid.');
    assert.equal(f.sqlite.prepare("SELECT amount_paisa FROM seller_ledger_entries WHERE id='payout-earned'").get()?.amount_paisa, 20000);
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM form_config_versions WHERE form_id IN('staff.payout-1','staff.payout-2')").get()?.n, 0);
    await assert.rejects(operatePayout(f.db, { ...command, actorId: 'payout-owner' }));
  } finally { f.dispose(); }
});
