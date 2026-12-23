import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { ncmRateFixture } from './helpers/ncm-rate-fixture';
import { NcmQuoteError, ncmRateCheckout } from '../lib/delivery/ncm-checkout';
import type { NcmDeliveryQuote } from '../lib/checkout/reviewed-quote';
import { getOrderReceipt } from '../lib/db/repositories/orders';
import { getCart } from '../lib/db/repositories/cart';
import { addOfferCartLine } from '../lib/cart/offer-cart';
import { correctAdminPackedWeight, readAdminPackedWeight } from '../lib/products/admin-packed-weight';
import { readPackedParcelPrefill } from '../lib/shipping/packed-weight-storage';

// Use a fictional tariff and the fixture's in-memory database and GET-only courier.
async function weightedCart(t: TestContext) {
  const f = await ncmRateFixture(t);
  const { env } = await import('cloudflare:workers');
  const key = 'HB_NCM_WEIGHT_TARIFF';
  const prior = Object.getOwnPropertyDescriptor(env, key);
  t.after(() => {
    if (prior) Object.defineProperty(env, key, prior);
    else Reflect.deleteProperty(env, key);
  });
  Reflect.set(env, key, JSON.stringify({ includedGrams: 1500, extraBpsPerKg: 5000, maxGrams: 15000 }));
  const service = ncmRateCheckout(env)!;
  const first = { sellerId: 'registered', productId: f.productId, quantity: 1 };
  const second = { sellerId: 'secondary', productId: 'demo-birgunj-cup', quantity: 1 };
  const update = f.sqlite.prepare('UPDATE products SET packed_weight_grams=? WHERE id=?');
  const weigh = (productId: string, grams: number | null) => {
    assert.equal(update.run(grams, productId).changes, 1);
  };
  const quote = (lines: typeof first[]) =>
    service.quote(f.db, lines.map(line => line.sellerId), f.body.address, true, lines);
  return { ...f, first, second, weigh, quote };
}

void test('one NCM route lookup still prices each shop by its own combined packed weight', async t => {
  const { first, second, weigh, quote, sqlite, requests } = await weightedCart(t);
  sqlite.exec("UPDATE ncm_pickup_branches SET branch='POKHARA'");
  weigh(first.productId, 500);
  weigh(second.productId, 1251);
  const result = await quote([{ ...second, quantity: 2 }, first, { ...first, quantity: 2 }]);
  assert.deepEqual(requests, ['POKHARA']);
  assert.deepEqual(result.quotes.map(q => [q.sellerId, q.packedWeightGrams, q.basePaisa, q.amountPaisa]), [
    ['registered', 1500, 17_000, 17_000],
    ['secondary', 2502, 17_000, 25_517],
  ]);
  assert.equal(result.deliveryPaisa, 42_517);
});

void test('NCM rejects missing weights, wrong shops, invalid quantities and parcels over the limit', async t => {
  const { first, second, weigh, quote, requests } = await weightedCart(t);
  weigh(first.productId, 7500);
  weigh(second.productId, null);
  await assert.rejects(quote([first, second]), { reason: 'bag', sellerIds: ['secondary'] });
  weigh(second.productId, 1000);
  await assert.rejects(quote([{ ...first, productId: second.productId }]), NcmQuoteError);
  for (const quantity of [0, 1.5, -1, Number.MAX_SAFE_INTEGER]) {
    await assert.rejects(quote([{ ...first, quantity }]), NcmQuoteError);
  }
  const pair = [{ ...first, quantity: 2 }];
  assert.equal((await quote(pair)).quotes[0].packedWeightGrams, 15000);
  weigh(first.productId, 7501);
  await assert.rejects(quote(pair), { reason: 'bag', sellerIds: ['registered'] });
  assert.deepEqual(requests, ['POKHARA']);
});

void test('NCM checks unchanged-price weights at commit and drops fractional paisa only once per parcel', async t => {
  const { first, weigh, quote, db } = await weightedCart(t);
  weigh(first.productId, 1499);
  const saved = await quote([first]);
  assert.equal(saved.deliveryPaisa, 17_000);
  await db.batch(saved.guards());
  weigh(first.productId, 1500);
  assert.equal((await quote([first])).deliveryPaisa, saved.deliveryPaisa);
  await assert.rejects(db.batch(saved.guards()));
  for (const [grams, expected] of [[1501, 17_008], [1502, 17_017], [2500, 25_500]]) {
    weigh(first.productId, grams);
    assert.equal((await quote([first])).deliveryPaisa, expected);
  }
});

void test('NCM checkout rechecks the preview, saves both shop fees and replays without repricing', async t => {
  const f = await weightedCart(t);
  const preview = await import('../app/api/checkout/ncm-quote/route');
  const checkout = await import('../app/api/checkout/route');
  f.weigh(f.first.productId, 1501);
  f.weigh(f.second.productId, 1500);
  const response = await preview.POST(f.preview());
  assert.equal(response.status, 200, await response.clone().text());
  const { quotes, deliveryPaisa } = await response.json() as { quotes: NcmDeliveryQuote[]; deliveryPaisa: number };
  assert.deepEqual(quotes.map(q => [q.sellerId, q.packedWeightGrams, q.basePaisa, q.amountPaisa]), [
    ['registered', 1501, 17_000, 17_008],
    ['secondary', 1500, 21_000, 21_000],
  ]);
  assert.equal(deliveryPaisa, 38_008);
  const reviewedQuote = { ...f.body.reviewedQuote, ncmQuotes: quotes, deliveryPaisa, payablePaisa: 138_008 };
  const submit = () => checkout.POST(f.request({ ...f.body, reviewedQuote }));
  const counts = () => f.sqlite.prepare(`SELECT (SELECT COUNT(*) FROM orders) AS orders,
    (SELECT COUNT(*) FROM payments) AS payments, (SELECT COUNT(*) FROM cart_items) AS items,
    (SELECT COUNT(*) FROM cart_offer_lines) AS offers`).get();
  const before = counts();
  f.weigh(f.first.productId, 2501);
  const stale = await submit();
  assert.equal(stale.status, 409, await stale.clone().text());
  assert.equal((await stale.json() as { code: string }).code, 'quote_changed');
  assert.deepEqual(counts(), before);
  f.weigh(f.first.productId, 1501);
  const accepted = await submit();
  assert.equal(accepted.status, 201, await accepted.clone().text());
  const order = await accepted.json() as { orderNumber: string; grandTotalPaisa: number };
  assert.equal(order.grandTotalPaisa, 138_008);
  const after = counts();
  const calls = f.requests.length;
  f.charges.clear();
  f.weigh(f.first.productId, null);
  assert.deepEqual(await (await submit()).json(), order);
  assert.equal(f.requests.length, calls);
  assert.deepEqual(counts(), after);
  const receipt = await getOrderReceipt(f.db, order.orderNumber, null, 'customer');
  assert.equal(receipt?.deliveryChargePaisa, 38_008);
  assert.deepEqual(receipt?.shopDeliveryFees?.map(row => row.amountPaisa).sort((a, b) => a - b), [17_008, 21_000]);
});

void test('two sizes share one parcel and freeze the quoted grams even after staff corrections', async t => {
  const f = await weightedCart(t);
  const {env} = await import('cloudflare:workers');
  const medium = f.cart.items[0];
  f.weigh(f.first.productId,500);
  f.weigh(f.second.productId,1000);
  const correct = async (grams: number) => {
    const before = await readAdminPackedWeight(f.db,'reviewer',f.productId);
    const choice = before?.choices?.find(row => row.offerId === 'medium');
    assert.ok(before && choice);
    return correctAdminPackedWeight(f.db,'reviewer',f.productId,{
      offerId:choice.offerId,versionId:choice.versionId,grams,expectedGrams:choice.grams,
      expectedUpdatedAt:before.updatedAt,reason:'The boxed medium cup was weighed again.',requestId:'correct-medium-'+grams,
    },env);
  };
  await correct(1000);
  await addOfferCartLine(f.db,f.cartHash,{productId:f.productId,offerId:'large',
    versionId:medium.offerVersionId!,publicVersionId:medium.publicVersionId!,pricePaisa:100000,quantity:1,
    requestId:'large-cup-in-same-parcel'},Date.now());
  const cart = await getCart(f.db,f.cartHash);
  const lines = cart.items.filter(item => item.sellerId==='registered');
  assert.equal(lines.length,2);
  assert.equal(lines.find(item=>item.offerId==='medium')?.selectedOffer?.packedWeightGrams,1000);
  assert.equal(lines.find(item=>item.offerId==='large')?.selectedOffer?.packedWeightGrams,500);
  const atLimit = await f.quote(lines);
  assert.equal(atLimit.quotes[0].packedWeightGrams,1500);
  assert.equal(atLimit.deliveryPaisa,17000);
  await f.db.batch(atLimit.guards());
  await correct(1001);
  const refreshed = await getCart(f.db,f.cartHash);
  assert.equal(refreshed.items.find(item=>item.offerId==='medium')?.selectedOffer?.packedWeightGrams,1001);
  await assert.rejects(f.db.batch(atLimit.guards()));
  const stale = {...medium,offerVersionId:'old-version'};
  await assert.rejects(f.quote([stale]),{reason:'bag'});
  const wrongProduct = {...medium,productId:f.second.productId,sellerId:f.second.sellerId};
  await assert.rejects(f.quote([wrongProduct]),{reason:'bag'});
  const extra = await f.quote(lines.map(item => item.offerId==='medium' ? {...item,quantity:2}:item));
  assert.equal(extra.quotes[0].packedWeightGrams,2502);
  assert.equal(extra.deliveryPaisa,25517);

  const preview = await import('../app/api/checkout/ncm-quote/route');
  const response = await preview.POST(f.preview());
  assert.equal(response.status,200,await response.clone().text());
  const {quotes,deliveryPaisa} = await response.json() as {quotes:NcmDeliveryQuote[];deliveryPaisa:number};
  assert.equal(quotes[0].packedWeightGrams,1501);
  assert.equal(quotes[0].amountPaisa,17008);
  const reviewedQuote = {...f.body.reviewedQuote,ncmQuotes:quotes,deliveryPaisa,payablePaisa:cart.itemSubtotalPaisa+deliveryPaisa,
    lines:cart.items.map(({id,sellerId,quantity,pricePaisa,offerId,offerVersionId,publicVersionId,revision}) =>
      ({id,sellerId,quantity,pricePaisa,...(offerId?{offerId,offerVersionId,publicVersionId,revision}:{})}))};
  const checkout = await import('../app/api/checkout/route');
  const result = await checkout.POST(f.request({...f.body,reviewedQuote}));
  assert.equal(result.status,201,await result.clone().text());
  const {orderNumber} = await result.json() as {orderNumber:string};
  const orderId = String(f.sqlite.prepare('SELECT id FROM orders WHERE order_number=?').get(orderNumber)?.id);
  const prefill = () => readPackedParcelPrefill(f.db,orderId,'registered');
  assert.equal(await prefill(),1501);
  await correct(2000);
  f.weigh(f.productId,250);
  f.weigh(f.second.productId,3000);
  assert.equal(await readPackedParcelPrefill(f.db,orderId,'secondary'),1000);
  assert.equal(await prefill(),1501);
  f.sqlite.prepare(`UPDATE order_items SET fulfillment_status='cancelled' WHERE order_id=? AND id IN
    (SELECT order_item_id FROM order_item_offer_snapshots WHERE offer_id='large')`).run(orderId);
  assert.equal(await prefill(),1001);
});
