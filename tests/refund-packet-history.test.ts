import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import { PNG } from 'pngjs';
import { checkoutCommitClock } from '../lib/checkout/commit-policy-guards';
import { recordRefundBankSubmission } from '../lib/payments/refund-advice';
import { uploadFinanceEvidence } from '../lib/payments/refund-evidence';
import { getRefundFinanceWorkspace } from '../lib/payments/refund-workspace';
import { refundPacketFixture } from './helpers/refund-funding-fixture';

for (const operator of ['reviewer', 'delegate'] as const)
void test('Only eligible staff can pay a refund and see its bank proof · ' + operator, async () => {
  const f = await refundPacketFixture({ freeDelivery: false });
  try {
    const { m } = f;
    if (operator === 'delegate') {
      // Legacy fixtures omit the owner's new migration. Use its exact refund trigger here.
      const upgrade = readFileSync('drizzle/0181_single_super_admin_reviews.sql','utf8');
      f.sqlite.exec(upgrade.slice(upgrade.indexOf('DROP TRIGGER refund_execution_packet_required;')));
      const enable = f.sqlite.prepare('UPDATE staff_permission_profiles SET permissions_json=?,version=version+1 WHERE user_id=?');
      assert.equal(enable.run(JSON.stringify(['job.refunds']), operator).changes, 1);
      const workspace = await getRefundFinanceWorkspace(f.db, operator, undefined, f.obligationId);
      assert.equal(workspace.superAdmin, false);
      assert.equal(workspace.destinations[0].privateReview?.details.accountNumber, 'TEST-REFUND-001');
      f.sqlite.prepare("INSERT INTO user_roles(user_id,role,assigned_at) VALUES('customer','admin',?)").run(Date.now());
      f.sqlite.prepare("INSERT INTO staff_permission_profiles(user_id,permissions_json,version,updated_by,updated_at) VALUES('customer',?,1,'reviewer',?)").run(JSON.stringify(['job.refunds']), Date.now());
      const own = await getRefundFinanceWorkspace(f.db, 'customer', undefined, f.obligationId);
      assert.equal(own.destinations[0].privateReview, undefined);
      await assert.rejects(m.prepareRefundPacket(f.db, {...f.ctx('refund-own-order', '0'), actorId:'customer'}, {
        obligationId:f.obligationId, destinationVersionId:f.destinationId, fundingStatementId:f.fundingId,
        reason:'A normal Admin must never prepare their own refund.',
      }), /personal|conflict|own order/);
    }
    const context = (...args:Parameters<typeof f.ctx>) => ({...f.ctx(...args), actorId:operator});
    const packet = await m.prepareRefundPacket(f.db, context('history-prepare', '0'), {
      obligationId: f.obligationId,
      destinationVersionId: f.destinationId,
      fundingStatementId: f.fundingId,
      reason: 'Prepare the exact original fictional refund and verified beneficiary.',
    });
    await m.approveRefundPacket(f.db, context('history-approve', '0'), {
      packetId: packet.id,
      reason: 'Review the retained company funding and approve the exact fictional packet.',
    });
    await m.startRefundPacket(f.db, context('history-start', '1'), {
      packetId: packet.id,
      reason: 'Begin this one independently approved fictional bank instruction.',
    });
    const history = async (actorId: string) => getRefundFinanceWorkspace(f.db, actorId, undefined, f.obligationId);
    const processing = (await history('reviewer')).packets[0];
    assert.equal(processing.route, 'manual_bank');
    assert.equal(processing.privateReview?.approvedBy?.id, operator);
    assert.equal(processing.privateReview?.startedBy?.id, operator);
    assert.equal(processing.privateReview?.submission, undefined);
    assert.equal(processing.privateReview?.settlement, undefined);

    const files = new Map<string, ArrayBuffer>();
    const bucket = {
      async get(key: string) {
        const bytes = files.get(key);
        return bytes ? { arrayBuffer: async () => bytes } : null;
      },
      async put(key: string, bytes: ArrayBuffer) { files.set(key, bytes); },
    } as unknown as R2Bucket;
    const proofImage = new PNG({ width: 2, height: 2 });
    proofImage.data.fill(255);
    const acknowledgment = await uploadFinanceEvidence(f.db, bucket, context('history-upload'),
      { kind: 'obligation', id: f.obligationId },
      new File([new Uint8Array(PNG.sync.write(proofImage))], 'fictional-bank-acknowledgment.png', { type: 'image/png' }),
      'staff');
    const { acknowledgedAt } = (await f.db.prepare(`SELECT ${checkoutCommitClock(f.db)} AS acknowledgedAt`).first<{ acknowledgedAt: number }>())!;
    await recordRefundBankSubmission(f.db, context('history-bank-acknowledgment', '2'), {
      packetId: packet.id,
      acknowledgedAt,
      actualAcknowledgmentConfirmed: true,
      evidenceReference: acknowledgment.id,
      reason: 'The fictional bank accepted this exact refund instruction at the retained time.',
    });

    const { bankAt } = (await f.db.prepare(`SELECT ${checkoutCommitClock(f.db)} AS bankAt`).first<{ bankAt: number }>())!;
    const transactionIdentity = 'FICTIONAL-WORKSPACE-TRANSFER-123';
    const evidenceReference = 'FICTIONAL-WORKSPACE-INDEPENDENT-BANK-PROOF';
    await m.recordRefundPacketOutcome(f.db, context('history-settle', '2'), {
      packetId: packet.id,
      outcome: 'paid',
      completedTransferConfirmed: true,
      exactBeneficiaryConfirmed: true,
      amountPaisa: f.cashPaisa,
      bankAt,
      transactionIdentity,
      evidenceReference,
      reason: 'Reconcile the one fictional completed bank transfer against its evidence.',
    });

    const reviewed = await history('reviewer');
    assert.equal(reviewed.destinations[0].privateReview?.details.accountNumber, 'TEST-REFUND-001');
    const original = reviewed.obligations[0];
    assert.equal(original.cashPaisa, 75000);
    assert.equal(original.walletPaisa, 20000);
    assert.deepEqual(original.returnTender, {
      merchandisePaisa: 80000,
      deliveryPaisa: 15000,
      referralOffsetPaisa: 0,
      promoOffsetPaisa: 0,
    });
    const proof = reviewed.packets[0].privateReview;
    assert.ok(proof?.approvedAt && proof.startedAt && proof.recordedAt);
    assert.equal(proof.preparedBy.id, operator);
    assert.equal(proof.recordedBy?.id, operator);
    assert.equal(proof.submission?.recordedBy.id, operator);
    assert.equal(proof.submission?.acknowledgedAt, acknowledgedAt);
    assert.equal(proof.submission?.evidenceReference, acknowledgment.id);
    assert.deepEqual(proof.settlement, { bankAt, transactionIdentity });
    assert.equal(proof.evidenceReference, evidenceReference);

    f.sqlite.prepare('UPDATE staff_permission_profiles SET permissions_json=?,version=version+1 WHERE user_id=?')
      .run(JSON.stringify(['refund.approve.standard']), 'delegate');
    f.sqlite.prepare('INSERT INTO user_roles(user_id,role,assigned_at) VALUES(?,?,?)').run('customer', 'super_admin', bankAt);
    const customer = await history('customer');
    assert.deepEqual(customer.packets[0].privateReview, proof);
    assert.equal(customer.destinations[0].privateReview?.details.accountNumber, 'TEST-REFUND-001');
    const delegate = await history('delegate');
    assert.equal(delegate.packets[0].state, 'paid');
    assert.equal(delegate.packets[0].privateReview, undefined);
    assert.equal(delegate.destinations[0].privateReview, undefined);
    assert.ok(!JSON.stringify(delegate).includes(transactionIdentity));
    assert.ok(!JSON.stringify(delegate).includes(evidenceReference));
    assert.ok(!JSON.stringify(delegate).includes(acknowledgment.id));
    assert.ok(!JSON.stringify(delegate).includes('TEST-REFUND-001'));
  } finally {
    f.dispose();
  }
});
