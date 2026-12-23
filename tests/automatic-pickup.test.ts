import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { ncmRateFixture } from './helpers/ncm-rate-fixture';
import type { NcmDeliveryQuote } from '../lib/checkout/reviewed-quote';
import { transitionSellerFulfillment } from '../lib/db/repositories/fulfillment';
import { confirmFirstCodReview, getFirstCodReview } from '../lib/orders/first-cod-review';
import { bookReadyNcmParcels, requestReadyPickup } from '../lib/delivery/automatic-ncm';
import { automaticPickupView, changeAutomaticPickup, pickupRevisionForReady } from '../lib/delivery/pickup-policy';

const sellerId = 'registered';
const actorId = 'registered-owner';
const readyId = 'fictional-seller-ready';

// Two independent shop fees. The first parcel is just over the fictional tariff's included weight.
async function checkout(t: TestContext) {
  const f = await ncmRateFixture(t);
  const { db, sqlite } = f;
  const { env } = await import('cloudflare:workers');
  assert.ok(sqlite.prepare('PRAGMA database_list').all().every(row => row.file === ''));
  Reflect.deleteProperty(env, 'NCM_AUTO_BOOK_STAFF_ID');
  const tariff = 'HB_NCM_WEIGHT_TARIFF';
  const previous = Object.getOwnPropertyDescriptor(env, tariff);
  t.after(() => {
    if (previous) Object.defineProperty(env, tariff, previous);
    else Reflect.deleteProperty(env, tariff);
  });
  Reflect.set(env, tariff, JSON.stringify({ includedGrams: 1500, extraBpsPerKg: 5000, maxGrams: 15000 }));
  const weigh = sqlite.prepare('UPDATE products SET packed_weight_grams=? WHERE id=?');
  weigh.run(1501, f.productId);
  weigh.run(300, 'demo-birgunj-cup');
  const preview = await import('../app/api/checkout/ncm-quote/route');
  const order = await import('../app/api/checkout/route');
  const prices = await preview.POST(f.preview());
  assert.equal(prices.status, 200, await prices.clone().text());
  const { quotes, deliveryPaisa } = await prices.json() as { quotes: NcmDeliveryQuote[]; deliveryPaisa: number };
  assert.deepEqual(quotes.map(row => [row.sellerId, row.amountPaisa]), [[sellerId, 17_008], ['secondary', 21_000]]);
  const reviewedQuote = { ...f.body.reviewedQuote, ncmQuotes: quotes, deliveryPaisa, payablePaisa: 138_008 };
  const accepted = await order.POST(f.request({ ...f.body, reviewedQuote }));
  assert.equal(accepted.status, 201, await accepted.clone().text());
  const { orderNumber } = await accepted.json() as { orderNumber: string };
  const orderId = String(sqlite.prepare('SELECT id FROM orders WHERE order_number=?').get(orderNumber)!.id);
  if (await getFirstCodReview(db, orderId)) await confirmFirstCodReview(db, {
    actorId: 'reviewer', orderId, reason: 'Confirmed this fictional COD order.', now: Date.now(), requestId: 'fictional-cod',
  });
  const seller = { orderId, sellerId, actorId };
  await transitionSellerFulfillment(db, {
    ...seller, action: 'start_packing', requestId: 'fictional-pack', now: Date.now(), note: 'Packing the first shop parcel.',
  });
  const ready = (pickupPolicyRevision?: string, packedParcelWeightGrams = 1501) =>
    transitionSellerFulfillment(db, {
      ...seller, action: 'ready_for_pickup', requestId: readyId, now: Date.now(), note: 'Packed and weighed.',
      pickupPolicyRevision, packedParcelWeightGrams,
    });

  // The existing fixture intercepts every GET. Intercept POSTs here too, including failed attempts.
  const rates = globalThis.fetch;
  const posts: string[] = [];
  const bookings: Array<{ fbranch: string; branch: string; cod_charge: string; weight: number }> = [];
  const tickets: Array<{ branch: string; message: string }> = [];
  globalThis.fetch = async (input, init) => {
    if (init?.method !== 'POST') return rates(input, init);
    const url = new URL(input instanceof Request ? input.url : input);
    posts.push(url.pathname);
    assert.equal(url.origin, f.options.NCM_API_BASE_URL);
    assert.ok(typeof init.body === 'string');
    if (url.pathname === '/api/v1/order/create') {
      bookings.push(JSON.parse(init.body));
      return Response.json({ orderid: 800 + bookings.length });
    }
    assert.equal(url.pathname, '/api/v2/vendor/ticket/create/new');
    tickets.push(JSON.parse(init.body));
    return Response.json({ ticket: 900 + tickets.length }, { status: 201 });
  };
  const runJob = () => bookReadyNcmParcels(db, env);
  const setEnabled = async (enabled: boolean, expectedRevision: string | null = null) => {
    const { pickup } = await changeAutomaticPickup(db, env, 'reviewer', {
      action: 'automatic-pickup', partnerId: 'ncm', requestId: crypto.randomUUID(), enabled, expectedRevision,
    });
    assert.equal(pickup.enabled, enabled, pickup.blockedReason ?? undefined);
    assert.ok(pickup.revision);
    return pickup.revision;
  };
  const send = (revision: string) => requestReadyPickup(db, env, readyId, { ...seller, revision });
  const ensureManual = () => {
    assert.deepEqual(posts, []);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM ncm_bookings').get()!.n, 0);
  };
  return { ...f, env, seller, ready, bookings, tickets, runJob, ensureManual, setEnabled, send };
}

void test('with no pickup opt-in the seller can pack and the scheduled job leaves the parcel in Dispatch', async t => {
  const f = await checkout(t);
  assert.equal((await automaticPickupView(f.db, f.env, 'ncm')).enabled, false);
  assert.equal(await pickupRevisionForReady(f.db, f.env), undefined);
  await f.ready();
  assert.deepEqual(await f.runJob(), { booked: 0, review: 0 });
  await f.send(await f.setEnabled(true));
  f.ensureManual();
});

void test('the seller endpoint uses the saved decision and a repeated submission returns the original result', async t => {
  const f = await checkout(t);
  const { POST } = await import('../app/api/seller/orders/[id]/fulfillment/route');
  const id = f.seller.orderId;
  f.sqlite.prepare('UPDATE users SET auth_subject=? WHERE id=?').run(actorId, actorId);
  globalThis.publicCheckoutActor = {userId:actorId, authSubject:actorId, email:'seller@local.hastabazaar.test'};
  const items = f.sqlite.prepare('SELECT id FROM order_items WHERE order_id=? AND seller_id=?').all(id, sellerId);
  const submit = (extra = {}) => POST(new Request('https://public-checkout.test/api/seller/orders/' + id + '/fulfillment', {
    method:'POST', headers: {'content-type':'application/json', 'X-Hastabazaar-Actor':actorId},
    body: JSON.stringify({action:'ready_for_pickup', itemIds:items.map(row => row.id), requestId:readyId,
      packedParcelWeightGrams:1501, ...extra}),
  }), {params:Promise.resolve({id})});
  assert.equal((await submit({pickupPolicyRevision:crypto.randomUUID()})).status, 400);
  f.ensureManual();
  await f.setEnabled(true);
  const first = await submit();
  assert.equal(first.status, 200, await first.clone().text());
  assert.deepEqual(await (await submit()).json(), await first.json());
  assert.equal(f.bookings.length, 1);
  assert.equal(f.tickets.length, 1);
});

void test('only the matching ready action books its own shop once, even on retry', async t => {
  const f = await checkout(t);
  const revision = await f.setEnabled(true);
  assert.equal(await pickupRevisionForReady(f.db, f.env), revision);
  await f.ready(revision);
  assert.deepEqual(await f.runJob(), { booked: 0, review: 0 });
  await requestReadyPickup(f.db, f.env, readyId, { ...f.seller, revision, sellerId: 'secondary' });
  await requestReadyPickup(f.db, f.env, readyId, { ...f.seller, revision, actorId: 'reviewer' });
  f.ensureManual();

  await Promise.all([f.send(revision), f.send(revision)]);
  await f.send(revision);
  await f.runJob();
  assert.equal(f.bookings.length, 1);
  const [parcel] = f.bookings;
  assert.equal(parcel.fbranch, 'POKHARA');
  assert.equal(parcel.branch, 'TINKUNE');
  assert.equal(parcel.weight, 1.501);
  assert.equal(parcel.cod_charge, '970.08');
  assert.equal(f.tickets.length, 1);
  assert.equal(f.tickets[0].branch, parcel.fbranch);
  assert.match(f.tickets[0].message, /NCM order 801/);
  const saved = f.sqlite.prepare('SELECT actor_id, state FROM ncm_bookings').all();
  assert.deepEqual(saved.map(row => [row.actor_id, row.state]), [['reviewer', 'booked']]);
});

void test('turning pickup off and on never revives a parcel packed under the earlier opt-in', async t => {
  const f = await checkout(t);
  const initial = await f.setEnabled(true);
  await f.ready(initial);
  const off = await f.setEnabled(false, initial);
  assert.equal(await pickupRevisionForReady(f.db, f.env), undefined);
  await f.send(initial);
  const current = await f.setEnabled(true, off);
  assert.notEqual(initial, current);
  await f.send(initial);
  await f.send(current);
  await f.runJob();
  f.ensureManual();
});

for (const change of ['route fee', 'packed weight'] as const) {
  void test(`a changed ${change} sends the parcel to staff without increasing the buyer’s bill`, async t => {
    const f = await checkout(t);
    const revision = await f.setEnabled(true);
    await f.ready(revision, change === 'packed weight' ? 2000 : 1501);
    // Both fresh rate requests can agree with each other while disagreeing with checkout.
    if (change === 'route fee') f.charges.set('POKHARA', '190.00');
    f.requests.length = 0;
    await f.send(revision);
    assert.ok(f.requests.includes('POKHARA'));
    const reviews = f.sqlite.prepare(`SELECT COUNT(*) AS n FROM audit_logs review
      JOIN audit_logs ready ON ready.id=review.subject_id
      WHERE review.action='ncm.manual_review' AND ready.request_id=? AND ready.subject_id=?`);
    assert.equal(reviews.get(readyId, f.seller.orderId)!.n, 1);
    f.charges.set('POKHARA', '170.00');
    f.requests.length = 0;
    await f.send(revision);
    await f.runJob();
    assert.deepEqual(f.requests, []);
    assert.equal(reviews.get(readyId, f.seller.orderId)!.n, 1);
    f.ensureManual();
    const bill = f.sqlite.prepare('SELECT grand_total_paisa FROM orders WHERE id=?').get(f.seller.orderId);
    assert.equal(bill?.grand_total_paisa, 138_008);
  });
}

void test('an enabling Super Admin who loses that role cannot start a booking', async t => {
  const f = await checkout(t);
  const revision = await f.setEnabled(true);
  await f.ready(revision);
  const revoked = f.sqlite.prepare("UPDATE user_roles SET role='admin' WHERE user_id='reviewer' AND role='super_admin'").run();
  assert.equal(revoked.changes, 1);
  assert.ok((await automaticPickupView(f.db, f.env, 'ncm')).blockedReason);
  assert.equal(await pickupRevisionForReady(f.db, f.env), undefined);
  await f.send(revision);
  await f.runJob();
  f.ensureManual();
});

void test('switching off during order creation keeps the tracking number and stops the pickup ticket', async t => {
  const f = await checkout(t);
  const revision = await f.setEnabled(true);
  await f.ready(revision);
  const courier = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const response = await courier(input, init);
    if (init?.method === 'POST' && f.bookings.length === 1 && !f.tickets.length)
      await f.setEnabled(false, revision);
    return response;
  };
  await f.send(revision);
  await f.send(revision);
  await f.runJob();
  assert.equal((await automaticPickupView(f.db, f.env, 'ncm')).enabled, false);
  assert.equal(f.bookings.length, 1);
  assert.equal(f.tickets.length, 0);
  const saved = f.sqlite.prepare('SELECT ncm_order_id, state, response_json FROM ncm_bookings').get();
  assert.equal(saved?.ncm_order_id, '801');
  assert.equal(saved.state, 'booked');
  assert.equal(JSON.parse(String(saved.response_json)).pickup, 'review');
});
