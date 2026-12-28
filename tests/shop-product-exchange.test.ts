import assert from 'node:assert/strict';
import test from 'node:test';
import {
  advanceReturnAsAdmin, createCustomerReturnRequest, getCustomerReturnDetail, getSellerReturnDetail, reviewReturnAsAdmin,
} from '../lib/db/repositories/returns';
import { getOrderItemOfferSnapshot } from '../lib/products/offer-order-contract';
import { prepareOrderStockSettlement } from '../lib/products/order-stock-settlement';
import { getPublicOfferSet } from '../lib/products/public-offers';
import { VARIANT_PRICING_CAPABILITY } from '../lib/products/variant-pricing';
import { readCustomerAftercareContext } from '../lib/returns/customer-aftercare-context';
import { exchangeDeadline, readExchange, savedExchange } from '../lib/returns/exchanges';
import { getReturnHandling, recordReturnHandling, type HandlingInput } from '../lib/returns/handling';
import { shopProductExchangeFixture } from './helpers/shop-product-exchange-fixture';

type RingOrder = Awaited<ReturnType<typeof shopProductExchangeFixture>>;

async function deliver(f: RingOrder) {
  const { db, sqlite, orderId, itemId } = f;
  await db.batch(await prepareOrderStockSettlement(db, {
    orderId, itemIds: [itemId], action: 'consume', actorId: 'reviewer',
    requestId: 'dispatch-flower-ring', reason: 'Fictional dispatch of one flower key ring.',
  }));
  const delivered = Date.now();
  sqlite.prepare("UPDATE order_items SET fulfillment_status='delivered' WHERE id=?").run(itemId);
  sqlite.prepare(`INSERT INTO order_item_status_events
    (id,order_item_id,from_status,to_status,note,actor_id,request_id,created_at)
    VALUES('delivered',?,'shipped','delivered','Fictional delivery','reviewer','ring-delivery',?)`).run(itemId, delivered);
  const access = { orderNumber: f.order.orderNumber, customerId: 'customer', receiptTokenHash: null };
  const request = {
    ...access, orderItemId: itemId, quantity: 1, reason: 'change_of_mind' as const,
    requestedResolution: 'replacement' as const, exchange: { id: 'bear-ring', version: f.target.versionId },
    detail: 'I would like the bear key ring instead of the unused flower key ring.',
    locale: 'en-NP' as const, idempotencyKey: 'flower-to-bear-exchange', evidence: [], now: Date.now(),
  };
  return { delivered, access, request };
}

void test('enabling same-shop swaps later does not change an earlier fixed-item order', async () => {
  const f = await shopProductExchangeFixture({ allowExchange: false });
  try {
    const { request } = await deliver(f);
    const revised = await f.original.changePromise();
    assert.equal(revised?.details?.exchangeShopProduct, 'yes');
    assert.equal((await getOrderItemOfferSnapshot(f.db, f.itemId))?.promises?.exchangeEligible, 'no');
    assert.equal(await readExchange(f.db, f.itemId, Date.now()), null);
    await assert.rejects(createCustomerReturnRequest(f.db, request), /no longer available/);
    assert.equal(f.sqlite.prepare('SELECT COUNT(*) AS n FROM return_requests').get()?.n, 0);
    const report = await createCustomerReturnRequest(f.db, {
      ...request, exchange: undefined, reason: 'damaged', detail: 'The key ring was damaged when I received it.',
    });
    assert.ok(report.id);
    assert.ok(!(await savedExchange(f.db, report.id)));
  } finally { f.dispose(); }
});

for (const returnable of [false, true]) {
  void test(`no exchanges, returns ${returnable ? 'on' : 'off'} for a product with available sizes`, async () => {
    const f = await shopProductExchangeFixture({ variant: 'both', returnable, allowExchange: false });
    try {
      const { access, request } = await deliver(f);
      assert.ok(!(await readCustomerAftercareContext(f.db, access))?.items[0].exchange);
      for (const exchange of [request.exchange, { id: 'flower-large', version: f.original.versionId }]) {
        await assert.rejects(createCustomerReturnRequest(f.db, { ...request, exchange }), /no longer available/);
      }
      const refund = await createCustomerReturnRequest(f.db, {
        ...request, requestedResolution: 'refund', exchange: undefined, detail: 'I changed my mind and would like a refund.',
      });
      assert.equal(refund.eligibilityDecision, returnable ? 'eligible' : 'ineligible');
    } finally { f.dispose(); }
  });
}

for (const variant of ['sizes', 'shop', 'both'] as const) for (const returnable of [false, true]) {
  const swapSize = variant === 'sizes' || (variant === 'both' && !returnable);
  const choice = swapSize ? 'a larger flower key ring' : 'a bear key ring';
  void test(`exchanges (${variant}), returns ${returnable ? 'on' : 'off'} can swap the medium ring for ${choice}`, async () => {
    const f = await shopProductExchangeFixture({ variant, returnable, otherShop: true });
    const { db, sqlite, itemId } = f;
    try {
      const { access, request } = await deliver(f);
      const purchased = await getOrderItemOfferSnapshot(db, itemId);
      assert.equal(purchased?.selection[0].value, 'Medium');
      assert.equal(purchased.promises?.exchangeSizes, variant === 'shop' ? undefined : 'all');
      assert.equal(purchased.promises?.exchangeShopProduct, variant === 'sizes' ? undefined : 'yes');
      const line = sqlite.prepare('SELECT return_eligible_snapshot FROM order_items WHERE id=?').get(itemId);
      assert.equal(line?.return_eligible_snapshot, Number(returnable));
      const preview = (await readCustomerAftercareContext(db, access))?.items[0].exchange;
      assert.ok(preview);
      const allowed = [
        ...(variant === 'sizes' ? [] : ['bear-ring', 'medium']),
        ...(variant === 'shop' ? [] : ['flower-large']),
      ];
      assert.deepEqual(preview.choices.map(row => row.id).sort(), allowed.sort());
      if (variant === 'both') {
        assert.equal(preview.shopProduct, true);
        assert.equal(preview.variants, true);
        assert.match(preview.choices.find(row => row.id === 'flower-large')!.label, /Flower key ring.*Large/);
        for (const row of preview.choices) assert.equal(Boolean(row.otherProduct), row.id !== 'flower-large');
      }
      const larger = { id: 'flower-large', version: f.original.versionId };
      const forbidden = [
        { id: 'flower-ring', version: f.original.versionId },
        { id: 'other-ring', version: f.foreign!.versionId },
        ...(variant === 'shop' ? [larger] : []),
        ...(variant === 'sizes' ? [request.exchange] : []),
      ];
      for (const exchange of forbidden) {
        await assert.rejects(createCustomerReturnRequest(db, { ...request, exchange }), /no longer available/);
      }
      const exchange = swapSize ? larger : request.exchange;
      const result = await createCustomerReturnRequest(db, {
        ...request, exchange, detail: 'Please change my unused key ring to ' + choice + '.',
      });
      assert.equal(result.eligibilityDecision, 'eligible');
      const saved = await savedExchange(db, result.id);
      assert.equal(saved?.id, exchange.id);
      assert.equal(saved.label, preview.choices.find(row => row.id === exchange.id)!.label);
      await reviewReturnAsAdmin(db, {
        returnRequestId: result.id, actorId: 'reviewer', actorRole: 'super_admin', action: 'approve',
        note: 'Reviewed the customer’s chosen key ring at the same price.', publicMessageEn: 'Your exchange is approved.',
        publicMessageNe: 'साटफेर स्वीकृत भयो।', responsibility: 'buyer', outcome: 'replacement',
        requestId: 'approve-key-ring-exchange', now: Date.now(),
      });
      const hold = sqlite.prepare(`SELECT offer_id,product_id FROM return_stock_actions
        WHERE case_id=? AND kind='replacement_reserve'`).get(result.id);
      assert.equal(hold?.offer_id, exchange.id);
      assert.equal(hold.product_id, swapSize ? f.productId : f.target.productId);
    } finally { f.dispose(); }
  });
}

void test('a fixed key ring swaps only for another same-price item from the same shop, through delivery', async () => {
  const f = await shopProductExchangeFixture({ otherShop: true });
  const { db, sqlite, itemId } = f;
  try {
    const purchased = await getOrderItemOfferSnapshot(db, itemId);
    assert.equal(purchased?.promises?.exchangeShopProduct, 'yes');
    assert.deepEqual(purchased.selection, []);
    assert.equal(sqlite.prepare('SELECT return_eligible_snapshot FROM order_items WHERE id=?').get(itemId)?.return_eligible_snapshot, 0);
    assert.equal(await readExchange(db, itemId, Date.now()), null);
    const { delivered, access, request } = await deliver(f);
    const revised = await f.original.changePromise();
    assert.equal(revised?.details?.exchangeEligible, 'no');
    assert.equal(await readCustomerAftercareContext(db, { ...access, customerId: 'foreign' }), null);
    const context = await readCustomerAftercareContext(db, access);
    const preview = context?.items[0].exchange;
    assert.ok(preview);
    assert.equal(preview.shopProduct, true);
    assert.equal(preview.unitPricePaisa, 80_000);
    assert.equal(preview.deadline, exchangeDeadline(delivered, context!.policy!.generalDays));
    assert.equal(preview.deliveryPaisa, 0);
    // Only the medium cup costs the same as the flower ring. The other seller's item also costs NPR 800.
    assert.deepEqual(preview.choices.map(choice => choice.id).sort(), ['bear-ring', 'medium']);
    const bear = preview.choices.find(choice => choice.id === 'bear-ring')!;
    assert.match(bear.label, /Bear key ring/);
    assert.equal(bear.available, 3);
    assert.match(preview.choices.find(choice => choice.id === 'medium')!.label, /cup.*Medium/i);
    const cup = await getPublicOfferSet(db, f.cupId);
    assert.ok(cup && f.foreign);
    for (const [id, version] of [
      ['flower-ring', revised!.versionId], ['other-ring', f.foreign.versionId],
      ['small', cup.versionId], ['large', cup.versionId], ['bear-ring', 'stale-version'],
    ]) {
      await assert.rejects(createCustomerReturnRequest(db, { ...request, exchange: { id, version } }), /no longer available/);
    }
    await assert.rejects(createCustomerReturnRequest(db, { ...request, now: preview.deadline + 1 }), /deadline/);
    // A new price addition changes today's buyer price while both seller prices stay at NPR 800.
    Object.assign(db, { [VARIANT_PRICING_CAPABILITY]: true });
    assert.equal((await getPublicOfferSet(db, f.target.productId))?.offers[0].pricePaisa, 84_000);
    assert.deepEqual((await readExchange(db, itemId, Date.now()))?.choices, []);
    await assert.rejects(createCustomerReturnRequest(db, request), /no longer available/);
    Object.assign(db, { [VARIANT_PRICING_CAPABILITY]: false });
    const setStock = (available: number) => sqlite.prepare(
      "UPDATE offer_stock SET available=?,revision=revision+1 WHERE offer_id='bear-ring'",
    ).run(available);
    const stock = (offerId: string) => ({ ...sqlite.prepare(
      'SELECT available,reserved FROM offer_stock WHERE offer_id=?',
    ).get(offerId)! });
    setStock(0);
    await assert.rejects(createCustomerReturnRequest(db, request), /no longer available/);
    setStock(3);
    const result = await createCustomerReturnRequest(db, request);
    assert.equal(result.eligibilityDecision, 'eligible');
    assert.equal((await createCustomerReturnRequest(db, request)).duplicate, true);
    const receipt = await savedExchange(db, result.id);
    assert.equal(receipt?.productId, f.target.productId);
    assert.equal(receipt.unitPricePaisa, 80_000);
    assert.equal(receipt.id, 'bear-ring');
    assert.equal(receipt.sku, f.target.offers[0].sku);
    assert.equal(receipt.label, bear.label);
    assert.equal((await getSellerReturnDetail(db, result.id, 'registered'))?.exchangeLabel, bear.label);
    assert.equal((await getCustomerReturnDetail(db, result.id, access.orderNumber, null, 'customer'))?.exchangeLabel, bear.label);
    assert.deepEqual(stock('flower-ring'), { available: 2, reserved: 0 });
    assert.deepEqual(stock('bear-ring'), { available: 3, reserved: 0 });
    const review = {
      returnRequestId: result.id, actorId: 'reviewer', actorRole: 'super_admin' as const, action: 'approve' as const,
      note: 'The requested bear key ring has the same price and seller.', publicMessageEn: 'Your exchange is approved.',
      publicMessageNe: 'साटफेर स्वीकृत भयो।', responsibility: 'buyer' as const, outcome: 'replacement' as const,
      requestId: 'bear-ring-review', now: Date.now(),
    };
    // A competing buyer gets the remaining stock between the review read and commit.
    f.setBeforeBatch(() => { setStock(0); });
    await assert.rejects(reviewReturnAsAdmin(db, review), /stock changed|no longer available/);
    assert.equal((await getReturnHandling(db, result.id))?.caseStatus, 'requested');
    assert.deepEqual(stock('bear-ring'), { available: 0, reserved: 0 });
    setStock(3);
    await reviewReturnAsAdmin(db, review);
    await reviewReturnAsAdmin(db, review);
    assert.deepEqual(stock('bear-ring'), { available: 2, reserved: 1 });
    let step = 0;
    async function act(fields: Pick<HandlingInput, 'action'> & Partial<HandlingInput>) {
      const row = (await getReturnHandling(db, result.id))!;
      return recordReturnHandling(db, {
        actorId: 'reviewer', expectedRevision: String(row.revision), requestId: 'ring-step-' + ++step, now: Date.now(),
      }, {
        caseId: result.id, occurredAt: row.now, publicMessage: 'We recorded the key ring exchange.',
        privateNote: 'Verified the flower and bear key rings.', evidenceReference: 'FICTIONAL-RINGS', ...fields,
      });
    }
    await act({ action: 'cancel_replacement' });
    assert.deepEqual(stock('bear-ring'), { available: 3, reserved: 0 });
    await reviewReturnAsAdmin(db, { ...review, requestId: 'bear-ring-reapprove' });
    await act({ action: 'receive', quantity: 1 });
    await act({ action: 'inspect', quantity: 1, disposition: 'restock' });
    assert.deepEqual(stock('flower-ring'), { available: 3, reserved: 0 });
    const prepare = () => act({
      action: 'prepare_replacement', customerAgreementReference: 'BEAR-RING-AGREED', promisedAt: Date.now() + 86_400_000,
    });
    await act({ action: 'cancel_replacement', shipmentId: (await prepare()).shipmentId! });
    assert.deepEqual(stock('bear-ring'), { available: 3, reserved: 0 });
    await reviewReturnAsAdmin(db, { ...review, requestId: 'bear-ring-final' });
    const shipmentId = (await prepare()).shipmentId!;
    assert.deepEqual(stock('bear-ring'), { available: 2, reserved: 1 });
    await act({ action: 'dispatch_replacement', shipmentId, carrierReference: 'BEAR-RING-SENT' });
    await act({ action: 'deliver_replacement', shipmentId });
    await advanceReturnAsAdmin(db, {
      returnRequestId: result.id, actorId: 'reviewer', actorRole: 'super_admin', action: 'resolve_replacement',
      note: 'Buyer received the agreed bear key ring.', publicMessageEn: 'Your exchange is complete.',
      publicMessageNe: 'साटफेर पूरा भयो।', reference: 'BEAR-RING-SENT', restockQuantity: 0,
      requestId: 'ring-exchange-complete', now: Date.now(),
    });
    assert.equal((await getReturnHandling(db, result.id))?.caseStatus, 'resolved');
    assert.deepEqual(stock('bear-ring'), { available: 2, reserved: 0 });
    assert.deepEqual(stock('flower-ring'), { available: 3, reserved: 0 });
    const actions = sqlite.prepare('SELECT kind,offer_id,product_id FROM return_stock_actions WHERE case_id=?').all(result.id);
    assert.deepEqual(actions.map(row => String(row.kind)).sort((a, b) => a.localeCompare(b)), [
      'replacement_dispatch', 'replacement_release', 'replacement_release',
      'replacement_reserve', 'replacement_reserve', 'replacement_reserve', 'restock',
    ]);
    for (const row of actions) {
      assert.equal(row.product_id, row.kind === 'restock' ? f.productId : f.target.productId);
      assert.equal(row.offer_id, row.kind === 'restock' ? 'flower-ring' : 'bear-ring');
    }
    assert.deepEqual(await getOrderItemOfferSnapshot(db, itemId), purchased);
    assert.deepEqual(await savedExchange(db, result.id), receipt);
    assert.equal(sqlite.prepare('SELECT COUNT(*) AS n FROM refunds WHERE return_request_id=?').get(result.id)?.n, 0);
  } finally { f.dispose(); }
});
