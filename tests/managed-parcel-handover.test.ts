import {orderStory,orderAnswerLinks} from '../lib/admin/order-story';
import assert from 'node:assert/strict';
import test from 'node:test';
import { orderedLiveMakerFixture } from './helpers/ordered-live-maker-fixture';
import { transitionAdminFulfillment, transitionCompanyPreparation } from '../lib/db/repositories/fulfillment';
import { listParcels, operateParcel, prepareSellerParcels, type ParcelOperation } from '../lib/operations/parcels';
import { getOfferStock } from '../lib/products/offer-inventory';
import { getOrderReceipt } from '../lib/db/repositories/orders';
import { readCustomerOrderParcels } from '../lib/orders/customer-parcels';
import { customerParcelState, parcelCashLeft } from '../lib/orders/customer-parcel-state';
import { orderPresentation } from '../lib/commerce/order-presentation';

async function packedOrder() {
  const f = await orderedLiveMakerFixture();
  try {
    assert.ok(f.sqlite.prepare('PRAGMA database_list').all().every(row => row.file === ''));
    const { orderId, sellerId } = f;
    const actorId = 'reviewer';
    const customerParcel = async (withCash = true) => {
      const [parcel] = (await readCustomerOrderParcels(f.db, [orderId], { withCash })).get(orderId) ?? [];
      assert.ok(parcel);
      return parcel;
    };
    assert.equal(customerParcelState(await customerParcel()).actor, 'hastabazaar');
    assert.equal(customerParcelState({ status: 'packing' }).actor, 'seller');
    f.sqlite.prepare(`INSERT INTO form_config_versions(id,form_id,version,status,config_json,reason,created_by,created_at,updated_by,updated_at,published_by,published_at,last_request_id)
      VALUES('pack-v1','staff.order-fulfillment',1,'published',?,'Test',?,1,?,1,?,1,'pack-publish')`)
      .run(JSON.stringify({formId:'staff.order-fulfillment',fields:[]}), actorId, actorId, actorId);
    for (const action of ['start_packing', 'ready_for_pickup'] as const) {
      const requestId = 'maker-test-' + action;
      await transitionCompanyPreparation(f.db, {
        orderId, sellerId, actorId, action, requestId, now: Date.now(), note: 'Prepare the fictional parcel.',
        form: { requestId, versionId: 'pack-v1', answers: { formId: 'staff.order-fulfillment', version: 1, answers: [] } },
      });
    }
    assert.equal(customerParcelState(await customerParcel()).actor, 'courier');
    return { ...f, actorId, customerParcel };
  } catch (e) { f.dispose(); throw e; }
}

async function readyParcel() {
  const f = await packedOrder();
  try {
    const { orderId, actorId } = f;
    await prepareSellerParcels(f.db, { orderId, actorId, requestId: 'maker-test-setup', now: Date.now() });
    const [parcel] = await listParcels(f.db, orderId);
    const command = (action: string, version: number): ParcelOperation => ({
      jobId: parcel.id, actorId, requestId: 'maker-test-' + action, action, version,
      now: Date.now(), note: 'Local test of the managed parcel.',
    });
    await operateParcel(f.db, { ...command('assign', parcel.version), method: 'courier',
      courierName: 'Fictional Courier', trackingCode: 'TEST-ITEM-1' });
    const dispatch = command('dispatch', parcel.version + 1);
    const deliver = command('deliver', parcel.version + 2);
    const collect = { ...command('collect', parcel.version + 3), amountPaisa: parcel.codDuePaisa, reference: 'TEST-CASH' };
    const stock = async () => {
      const row = await getOfferStock(f.db, f.offerId);
      assert.ok(row);
      const hold = f.sqlite.prepare(`SELECT state FROM offer_stock_reservations r
        JOIN order_items i ON i.offer_reservation_id=r.id WHERE i.id=?`).get(f.orderItemId);
      return [row.available, row.reserved, hold?.state];
    };
    return { ...f, stock, dispatch, deliver, collect };
  } catch (e) { f.dispose(); throw e; }
}

void test('dispatch consumes a managed option once, even with retries and separate delivery and collection', async () => {
  const f = await readyParcel();
  try {
    const before = await f.stock();
    assert.deepEqual(before.slice(1), [1, 'reserved']);
    await assert.rejects(operateParcel(f.db, { ...f.dispatch, actorId: f.buyerId }));
    assert.deepEqual(await f.stock(), before);
    await operateParcel(f.db, f.dispatch);
    const after = [before[0], 0, 'consumed'];
    assert.deepEqual(await f.stock(), after);
    await operateParcel(f.db, f.dispatch);
    await operateParcel(f.db, f.deliver);
    const receipt = () => getOrderReceipt(f.db, f.order.orderNumber, null, f.buyerId);
    assert.equal((await receipt())?.paymentStatus, 'pending');
    assert.equal(parcelCashLeft(await f.customerParcel()), f.collect.amountPaisa);
    assert.equal((await f.customerParcel()).stageTimes['with-courier'], f.dispatch.now);
    assert.match(orderPresentation('delivered', 'pending').paymentLabel, /confirm payment/);
    await operateParcel(f.db, f.collect);
    await operateParcel(f.db, f.collect);
    assert.deepEqual(await f.stock(), after);
    const story=await orderStory(f.db,f.orderId,[],true);
    for(const label of ['Booked a courier','Handed the parcel to the courier','Delivered the parcel','Recorded cash paid by the customer']) {
      assert.equal(story.filter(event=>event.label===label).length,1,label);
    }
    assert.ok(story.every((event,index)=>!index||event.createdAt<=story[index-1].createdAt));
    assert.deepEqual(await orderStory(f.db,'missing',[],true),[]);
    assert.deepEqual(await orderAnswerLinks(f.db,'missing'),[]);
    const paid = await receipt();
    assert.equal(paid?.paymentStatus, 'paid');
    assert.equal((await f.customerParcel()).collectedPaisa, f.collect.amountPaisa);
    assert.equal(parcelCashLeft(await f.customerParcel()), 0);
    const publicRead = await f.customerParcel(false);
    assert.equal(publicRead.collectedPaisa, null);
    assert.equal(publicRead.codPaisa, null);
    assert.equal(paid?.documents.filter(d => d.kind === 'payment_receipt').length, 1);
    assert.equal(paid?.documents.filter(d => d.kind === 'commercial_invoice').length, 1);
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM offer_stock_events WHERE kind='consume' AND offer_id=?").get(f.offerId)?.n, 1);
  } finally { f.dispose(); }
});

void test('an older delivered parcel closes its leftover hold only on a successful collection', async () => {
  const f = await readyParcel();
  try {
    // Reproduce the previous handover writer, in this in-memory fixture only.
    const before = await f.stock();
    f.sqlite.prepare("UPDATE orders SET status='delivered',delivered_at=? WHERE id=?").run(Date.now(), f.orderId);
    f.sqlite.prepare("UPDATE order_items SET fulfillment_status='delivered' WHERE id=?").run(f.orderItemId);
    f.sqlite.prepare("UPDATE shipping_jobs SET status='delivered' WHERE id=?").run(f.collect.jobId);
    f.sqlite.prepare('UPDATE shipping_parcels SET delivered_at=?,version=? WHERE shipping_job_id=?')
      .run(Date.now(), f.collect.version, f.collect.jobId);
    await assert.rejects(operateParcel(f.db, { ...f.collect, amountPaisa: f.collect.amountPaisa! + 1 }));
    assert.deepEqual(await f.stock(), before);
    assert.equal((await listParcels(f.db, f.orderId))[0].collectedPaisa, 0);
    await operateParcel(f.db, f.collect);
    await operateParcel(f.db, f.collect);
    assert.deepEqual(await f.stock(), [before[0], 0, 'consumed']);
    assert.equal((await listParcels(f.db, f.orderId))[0].collectedPaisa, f.collect.amountPaisa);
  } finally { f.dispose(); }
});

void test('partial cash collection leaves only the balance to pay and keeps one stock movement', async () => {
  const f = await readyParcel();
  try {
    await operateParcel(f.db, f.dispatch);
    await operateParcel(f.db, f.deliver);
    const amount = f.collect.amountPaisa!;
    await operateParcel(f.db, { ...f.collect, amountPaisa: amount - 100 });
    assert.equal(parcelCashLeft(await f.customerParcel()), 100);
    const receipt = () => getOrderReceipt(f.db, f.order.orderNumber, null, f.buyerId);
    assert.equal((await receipt())?.paymentStatus, 'pending');
    await operateParcel(f.db, { ...f.collect, requestId: 'last-collection', version: f.collect.version + 1,
      reference: 'LAST-CASH', amountPaisa: 100 });
    assert.equal(parcelCashLeft(await f.customerParcel()), 0);
    assert.equal((await receipt())?.paymentStatus, 'paid');
    assert.equal(f.sqlite.prepare("SELECT COUNT(*) n FROM offer_stock_events WHERE kind='consume' AND offer_id=?").get(f.offerId)?.n, 1);
  } finally { f.dispose(); }
});

void test('older whole-order handovers close the original hold on dispatch and never deduct it again', async () => {
  const f = await packedOrder();
  try {
    // Model an older order from before delivery was allocated per seller.
    f.sqlite.prepare("UPDATE orders SET delivery_rate_snapshot_json=json_remove(delivery_rate_snapshot_json,'$.unitAllocationPolicy') WHERE id=?").run(f.orderId);
    const before = await getOfferStock(f.db, f.offerId);
    assert.equal(before?.reserved, 1);
    for (const action of ['dispatch', 'deliver'] as const) {
      await transitionAdminFulfillment(f.db, { orderId: f.orderId, actorId: f.actorId, action,
        trackingCode: 'LEGACY-TEST-1', requestId: 'legacy-' + action, note: 'Check original parcel handover.', now: Date.now() });
      const after = await getOfferStock(f.db, f.offerId);
      assert.equal(after?.available, before?.available);
      assert.equal(after?.reserved, 0);
    }
  } finally { f.dispose(); }
});
