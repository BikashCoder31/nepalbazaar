import assert from 'node:assert/strict';
import test from 'node:test';
import { customerRequestTimeline, requestProgressForRecord } from '../components/commerce/customer-request-presentation';
import { readCareQueue } from '../lib/admin/care-queue';
import { cancellationPreview, cancelSelectedParcels } from '../lib/cancellation/repository';
import {
  addCustomerComplaintReply,
  createCustomerComplaint,
  getOperationsComplaintDetail,
  updateComplaintAsAdmin,
  type ComplaintAdminAction,
} from '../lib/db/repositories/complaints';
import { readOwnedCustomerRequest } from '../lib/returns/customer-aftercare-context';
import { commerceOrderFixture } from './helpers/commerce-order-fixture';
import { publishCareForm } from './helpers/published-care-form';

void test('staff can answer a parcel delay after cancellation without exposing private notes or changing the order', async () => {
  const fixture = await commerceOrderFixture();
  try {
    const { database: db, sqlite, access } = fixture;
    assert.ok(sqlite.prepare('PRAGMA database_list').all().every(row => row.file === ''));
    const scope = { ...access, receiptTokenHash: null };
    const original = 'Could you check where my parcel is?';
    const { id } = await createCustomerComplaint(db, {
      ...scope, orderItemId: null, category: 'delivery', subject: 'Parcel delay', detail: original,
      locale: 'en-NP', requestId: 'parcel-delay-open', now: Date.now(),
    });
    const sellerIds = ['seller-a'];
    const preview = await cancellationPreview(db, access, sellerIds);
    await cancelSelectedParcels(db, access, {
      sellerIds, fingerprint: preview.fingerprint, note: 'Cancel this fictional order before dispatch.',
      requestId: 'cancel-before-support-reply', now: Date.now(),
    });
    const snapshot = () => sqlite.prepare(`SELECT status, payment_status,
        (SELECT COUNT(*) FROM shipping_jobs WHERE order_id=orders.id) AS jobs,
        (SELECT COUNT(*) FROM refund_obligations WHERE order_id=orders.id) AS refunds
      FROM orders WHERE id=?`).get(fixture.orderId);
    const cancelled = snapshot();
    assert.equal(cancelled?.status, 'cancelled');
    const pending = await getOperationsComplaintDetail(db, id);
    assert.equal(pending?.status, 'open');
    assert.equal(pending.assignedTo, 'owner');
    assert.equal(pending.staffFollowup?.firstActionAt, null);

    const { validated: form } = await publishCareForm(db, 'owner', 'staff.complaint-case-action');
    const note = 'Staff only. Reviewed fictional cancellation evidence.';
    let time = Date.now();
    const command = (action: ComplaintAdminAction, message: string) => ({
      complaintId: id, actorId: 'owner', actorRole: 'super_admin' as const, action,
      note, publicMessageEn: message, publicMessageNe: message,
      ...(action === 'resolve' ? { resolutionEn: message, resolutionNe: message } : {}),
      requestId: 'delay-case-' + action, now: ++time, form,
    });
    async function conversation() {
      const view = await readOwnedCustomerRequest(db, access.customerId, 'complaint', id);
      assert.ok(view?.context);
      assert.equal(JSON.stringify(view).includes(note), false);
      const events = view.context.events.filter(event => event.kind === 'complaint' && event.caseId === id);
      return {
        actor: requestProgressForRecord(view.record).actor,
        messages: customerRequestTimeline(view.record, events).map(line => line.message),
      };
    }
    assert.equal(await readOwnedCustomerRequest(db, 'unrelated-buyer', 'complaint', id), null);
    const update = command('investigate', 'We are checking your order history.');
    await updateComplaintAsAdmin(db, update);
    await updateComplaintAsAdmin(db, update);
    assert.deepEqual(await conversation(), { actor: 'hastabazaar', messages: [update.publicMessageEn, original] });
    const detail = await getOperationsComplaintDetail(db, id);
    assert.equal(detail?.staffFollowup?.firstActionAt, update.now);
    assert.ok(detail?.events.some(event => event.internalNote === note));

    const question = 'Did you get a cancellation message?';
    await updateComplaintAsAdmin(db, command('request_customer', question));
    assert.equal((await readCareQueue(db, 'waiting')).rows[0]?.id, id);
    assert.equal((await conversation()).actor, 'you');
    const reply = 'I have now received the cancellation message.';
    await addCustomerComplaintReply(db, {
      ...scope, complaintId: id, message: reply, locale: 'en-NP', requestId: 'delay-case-customer-reply', now: ++time,
    });
    assert.equal((await readCareQueue(db, 'staff')).rows[0]?.reply, 1);
    assert.equal((await conversation()).actor, 'hastabazaar');
    const resolution = 'Your order was cancelled before dispatch. No parcel will arrive.';
    await updateComplaintAsAdmin(db, command('resolve', resolution));
    assert.deepEqual(await conversation(), {
      actor: 'done', messages: [resolution, reply, question, update.publicMessageEn, original],
    });
    assert.equal((await readCareQueue(db, 'open')).rows.length, 0);
    assert.equal((await readCareQueue(db, 'closed')).rows[0]?.id, id);
    await updateComplaintAsAdmin(db, command('close', 'We have closed your parcel request.'));
    assert.equal((await getOperationsComplaintDetail(db, id))?.status, 'closed');
    const alerts = sqlite.prepare(`SELECT channel, subject_en, body_en FROM notification_messages
      WHERE related_type='complaint' AND related_id=? AND audience_role='customer'`).all(id);
    assert.ok(alerts.some(row => row.channel === 'in_app'));
    assert.ok(alerts.some(row => row.channel === 'email'));
    assert.equal(JSON.stringify(alerts).includes(note), false);
    assert.deepEqual(snapshot(), cancelled);
  } finally {
    await fixture.dispose();
  }
});
