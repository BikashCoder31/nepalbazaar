import assert from 'node:assert/strict';
import test from 'node:test';
import { ncmRateFixture } from './helpers/ncm-rate-fixture';
import { reviewedRoutes } from './helpers/ncm-demo-checkout-fixture';
import { ncmRateCheckout } from '../lib/delivery/ncm-checkout';
import { suggestNcmBranch } from '../lib/delivery/ncm-settings';
import { cancellationPreview, cancelSelectedParcels } from '../lib/cancellation/repository';
import { getOrderReceipt } from '../lib/db/repositories/orders';
import { getOperationsOrderDetail, getSellerOrderDetail } from '../lib/db/repositories/fulfillment';
import { bookReadyNcmParcels } from '../lib/delivery/automatic-ncm';
import { confirmFirstCodReview, getFirstCodReview } from '../lib/orders/first-cod-review';
import { prepareSellerParcels } from '../lib/operations/parcels';
import { explainShopDelivery } from '../lib/checkout/delivery-presentation';

void test('NCM district aliases work in both directions without guessing across districts or unclear branches', () => {
  const address = { district: 'TANAHU', municipality: 'Test town' };
  const branch = { name: 'A', district: 'Tanahun', areas: ['Test town'] };
  assert.equal(suggestNcmBranch([branch], address), 'A');
  assert.equal(suggestNcmBranch([branch], { ...address, district: 'Kapilvastu' }), null);
  assert.equal(suggestNcmBranch([branch, { ...branch, name: 'B', district: 'TANAHU' }], address), null);
  const unknown = { ...branch, district: 'Unknown district' };
  assert.equal(suggestNcmBranch([unknown], { ...address, district: ' UNKNOWN DISTRICT ' }), 'A');
  assert.equal(suggestNcmBranch([unknown], { ...address, district: 'Unknown' }), null);
});

void test('NCM quotes Tanahun and Kapilvastu using the courier spelling and refuses ambiguous or mismatched routes before rates', async t => {
  const f = await ncmRateFixture(t);
  const { env } = await import('cloudflare:workers');
  const service = ncmRateCheckout(env)!;
  const branches = [
    { name: 'FIXTURE-A', district: 'TANAHU', areas: ['Test town'] },
    { name: 'FIXTURE-B', district: 'KAPILBASTU', areas: ['Test town'] },
  ];
  const save = f.sqlite.prepare("UPDATE ncm_partner_settings SET branches_json=? WHERE partner_id='ncm'");
  save.run(JSON.stringify(branches));
  const destinations: string[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    assert.equal(url.origin, f.options.NCM_API_BASE_URL);
    assert.equal(url.pathname, '/api/v1/shipping-rate');
    assert.equal(init?.method, 'GET');
    destinations.push(url.searchParams.get('destination')!);
    return Response.json({charge:'170.05'});
  };
  const quote = (district: string) => service.quote(f.db, ['registered'], { district, municipality: 'Test town', locality: 'Test street' });
  for (const [district, branch] of [['Tanahun','FIXTURE-A'], ['Kapilvastu','FIXTURE-B']]) {
    const result = await quote(district);
    assert.equal(result.deliveryPaisa, 17005);
    assert.equal(result.snapshot.shipments[0].destinationBranch, branch);
  }
  await assert.rejects(quote('Kaski'), /district, town and tole/);
  save.run(JSON.stringify([...branches, { ...branches[0], name: 'FIXTURE-C', district: 'Tanahun' }]));
  await assert.rejects(quote('Tanahun'), /district, town and tole/);
  assert.deepEqual(destinations, ['FIXTURE-A', 'FIXTURE-B']);
});

void test('checkout points to only the affected shops for pickup issues and separates delivery address failures', async t => {
  const f = await ncmRateFixture(t);
  const { POST } = await import('../app/api/checkout/ncm-quote/route');
  const check = async (reason: string, sellerIds?: string[]) => {
    const response = await POST(f.preview());
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const { error, ...detail } = await response.json() as {error:string};
    assert.deepEqual(detail, {code:'ncm_quote_unavailable',reason,...(sellerIds ? {sellerIds} : {})});
    assert.match(error, reason === 'pickup' ? /pickup address/ : reason === 'courier' ? /refresh the delivery areas/ : /district, town and tole/);
  };
  f.sqlite.exec("UPDATE seller_operational_addresses SET updated_at=updated_at+1 WHERE seller_id='secondary' AND purpose='pickup'");
  await check('pickup', ['secondary']);
  f.sqlite.exec("UPDATE seller_profiles SET support_phone='invalid' WHERE id='registered'");
  await check('pickup', ['registered','secondary']);
  f.sqlite.exec("UPDATE ncm_partner_settings SET branches_json='[]'");
  await check('courier');
  f.sqlite.prepare('UPDATE ncm_partner_settings SET branches_json=?').run(JSON.stringify([
    {name:'TEST',district:'Other',areas:['Other']},
  ]));
  await check('address');
  assert.deepEqual(f.requests, []);
});

void test('two NCM pickups share one destination and keep separate fees on the receipt, COD parcels and partial cancellation', async t => {
  const f = await ncmRateFixture(t);
  const preview = await import('../app/api/checkout/ncm-quote/route');
  const checkout = await import('../app/api/checkout/route');
  const getFees = () => preview.POST(f.preview());
  const submit = () => checkout.POST(f.request(f.body));
  const read = await getFees();
  assert.equal(read.status, 200, await read.clone().text());
  assert.equal(read.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await read.json(), { quotes: reviewedRoutes, deliveryPaisa: 38000 });
  const before = f.sqlite.prepare('SELECT COUNT(*) n FROM orders').get()!.n;
  f.charges.set('POKHARA', '210.00');
  f.charges.set('BIRGUNJ', '170.00');
  const swapped = await submit();
  assert.equal(swapped.status, 409, await swapped.clone().text());
  assert.equal((await swapped.json() as {code:string}).code, 'quote_changed');
  f.charges.delete('BIRGUNJ');
  assert.equal((await submit()).status, 503);
  assert.equal((await getFees()).status, 503);
  assert.equal(f.sqlite.prepare('SELECT COUNT(*) n FROM orders').get()!.n, before);
  f.charges.set('POKHARA', '170.00');
  f.charges.set('BIRGUNJ', '210.00');
  const accepted = await submit();
  assert.equal(accepted.status, 201, await accepted.clone().text());
  const result = await accepted.json() as {orderNumber: string; grandTotalPaisa: number};
  assert.equal(result.grandTotalPaisa, 138000);
  f.charges.clear();
  const calls = f.requests.length;
  assert.deepEqual(await (await submit()).json(), result);
  assert.equal(f.requests.length, calls);
  const orderId = String(f.sqlite.prepare('SELECT id FROM orders WHERE order_number=?').get(result.orderNumber)!.id);
  const readReceipt = () => getOrderReceipt(f.db, result.orderNumber, null, 'customer');
  const receipt = await readReceipt();
  assert.equal(receipt?.shopDeliveryFees?.length, 2);
  assert.deepEqual(receipt?.shopDeliveryFees?.map(row => row.amountPaisa).sort((a,b) => a-b), [17000,21000]);
  assert.doesNotMatch(JSON.stringify(receipt), /pickupFingerprint|9811111123|Fictional Birgunj workshop/);
  const staff = await getOperationsOrderDetail(f.db, orderId);
  const seller = await getSellerOrderDetail(f.db, orderId, 'secondary');
  assert.equal(staff?.shopDeliveryFees?.length, 2);
  assert.deepEqual(seller?.shopDeliveryFees?.map(row => row.amountPaisa), [21000]);
  const preparation = { orderId, actorId:'reviewer', requestId:'ncm-price-parcels', now:Date.now() };
  await prepareSellerParcels(f.db, preparation);
  await prepareSellerParcels(f.db, preparation);
  const dues = f.sqlite.prepare(`SELECT j.seller_id,p.cod_due_paisa FROM shipping_jobs j JOIN shipping_parcels p
    ON p.shipping_job_id=j.id WHERE j.order_id=? ORDER BY j.seller_id`).all(orderId);
  assert.deepEqual(dues.map(row => [row.seller_id,row.cod_due_paisa]), [['registered',97000],['secondary',41000]]);
  const access = {orderNumber: result.orderNumber, customerId:'customer'};
  const sellerIds = ['registered'];
  const change = await cancellationPreview(f.db, access, sellerIds);
  assert.equal(change.next.delivery, 21000);
  assert.equal(change.next.total, 41000);
  await cancelSelectedParcels(f.db, access, {sellerIds, fingerprint:change.fingerprint,
    now:Date.now(), requestId:'ncm-fee-cancel-one', note:'Cancel the first fictional shipment only.'});
  const after = await readReceipt();
  assert.equal(after?.deliveryChargePaisa, 21000);
  assert.deepEqual(after?.shopDeliveryFees?.map(row => row.amountPaisa), [21000]);
  assert.equal(after?.grandTotalPaisa, 41000);
});

void test('same pickup branch gets one lookup and two parcel fees, and missing or unclear routes stop checkout', async t => {
  const f = await ncmRateFixture(t);
  const {env} = await import('cloudflare:workers');
  const service = ncmRateCheckout(env)!;
  const {address} = f.body;
  const quote = () => service.quote(f.db, ['secondary','registered','registered'], address);
  f.sqlite.exec("UPDATE ncm_pickup_branches SET branch='POKHARA'");
  f.charges.set('POKHARA','170.05');
  const summary = await quote();
  assert.equal(summary.deliveryPaisa, 34010);
  assert.deepEqual(summary.quotes.map(row => row.amountPaisa), [17005,17005]);
  assert.deepEqual(f.requests, ['POKHARA']);
  assert.match(explainShopDelivery(3), /3 delivery fees/);
  assert.match(explainShopDelivery(1), /one delivery fee/);
  f.sqlite.exec("UPDATE ncm_pickup_branches SET branch='BIRGUNJ'");
  await assert.rejects(f.db.batch(summary.guards()));
  f.sqlite.exec("UPDATE seller_operational_addresses SET updated_at=99 WHERE seller_id='secondary'");
  await assert.rejects(quote(), /pickup address/);
  f.sqlite.exec(`UPDATE ncm_partner_settings SET branches_json='[{"name":"A","district":"Kathmandu","areas":[]},{"name":"B","district":"Kathmandu","areas":[]}]'`);
  await assert.rejects(quote(), /district, town and tole/);
  assert.equal(f.requests.length, 1);
});

void test('a reviewed COD order with two shops creates two NCM orders and two pickup tickets to one destination', async t => {
  const f = await ncmRateFixture(t);
  const { POST } = await import('../app/api/checkout/route');
  const { env } = await import('cloudflare:workers');
  const accepted = await POST(f.request(f.body));
  assert.equal(accepted.status, 201, await accepted.clone().text());
  const { orderNumber } = await accepted.json() as {orderNumber:string};
  const orderId = String(f.sqlite.prepare('SELECT id FROM orders WHERE order_number=?').get(orderNumber)!.id);
  if (await getFirstCodReview(f.db, orderId)) await confirmFirstCodReview(f.db, {
    actorId:'reviewer', orderId, reason:'Verify the fictional delivery call.', now:Date.now(), requestId:'fees-cod',
  });
  await prepareSellerParcels(f.db, {orderId,actorId:'reviewer',requestId:'fees-parcels',now:Date.now()});
  const rates = globalThis.fetch;
  const jobs: Array<{vref_id:string; cod_charge:string; branch:string; fbranch:string; address:string}> = [];
  const tickets: Array<{branch:string; message:string}> = [];
  globalThis.fetch = async (input, init) => {
    if (init?.method !== 'POST') return rates(input,init);
    const url = new URL(input instanceof Request ? input.url : input);
    assert.equal(url.origin, f.options.NCM_API_BASE_URL);
    assert.ok(typeof init.body === 'string');
    if (url.pathname === '/api/v1/order/create') {
      jobs.push(JSON.parse(init.body));
      return Response.json({orderid: 800 + jobs.length});
    }
    assert.equal(url.pathname, '/api/v2/vendor/ticket/create/new');
    tickets.push(JSON.parse(init.body));
    return Response.json({ticket: 900 + tickets.length}, {status:201});
  };
  assert.deepEqual(await bookReadyNcmParcels(f.db, env), {booked:0,review:0});
  // Supply the two separate packing events in this memory-only fixture.
  f.sqlite.prepare("UPDATE order_items SET fulfillment_status='ready_for_pickup' WHERE order_id=?").run(orderId);
  f.sqlite.prepare("UPDATE orders SET status='ready_for_pickup' WHERE id=?").run(orderId);
  for (const {sellerId} of reviewedRoutes) {
    const actor = f.sqlite.prepare('SELECT user_id FROM seller_profiles WHERE id=?').get(sellerId)!.user_id;
    const requestId = 'packed-' + sellerId, now = Date.now();
    f.sqlite.prepare(`INSERT INTO seller_parcel_weights(order_id,seller_id,weight_grams,item_count,recorded_by,recorded_at,request_id)
      VALUES(?,?,510,1,?,?,?)`).run(orderId,sellerId,actor,now,requestId);
    f.sqlite.prepare(`INSERT INTO audit_logs(id,actor_id,action,subject_type,subject_id,reason,next_json,request_id,created_at)
      VALUES(?,?,'order.seller.ready_for_pickup','order',?,'Packed and weighed',?,?,?)`).run(
      'event-' + sellerId,actor,orderId,JSON.stringify({sellerId,packedParcelWeightGrams:510,automaticPickup:1}),requestId,now);
  }
  assert.deepEqual(await bookReadyNcmParcels(f.db, env), {booked:2,review:0});
  assert.deepEqual(await bookReadyNcmParcels(f.db, env), {booked:0,review:0});
  assert.equal(new Set(jobs.map(row => row.vref_id)).size, 2);
  assert.equal(new Set(jobs.map(row => row.address)).size, 1);
  assert.equal(jobs.length, 2);
  assert.equal(tickets.length, 2);
  for (const [i,job] of jobs.entries()) {
    assert.equal(job.branch, 'TINKUNE');
    assert.equal(Number(job.cod_charge), job.fbranch === 'POKHARA' ? 970 : 410);
    const ticket = tickets.find(row => row.branch === job.fbranch);
    assert.ok(ticket);
    assert.ok(ticket.message.includes('NCM order ' + (801 + i)));
    assert.match(ticket.message, job.fbranch === 'POKHARA' ? /Pokhara workshop/ : /Birgunj workshop/);
  }
});
