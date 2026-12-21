import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

void test('checkout shows each parcel weight and only the extra fee already included in delivery', async () => {
  await import('./helpers/public-checkout-runtime');
  const { CheckoutParcelWeight } = await import('../components/commerce/checkout-form');
  const route = {sellerId:'shop',originBranch:'A',destinationBranch:'B',amountPaisa:15_050};
  const render = (packedWeightGrams?: number, basePaisa = route.amountPaisa) =>
    renderToStaticMarkup(createElement(CheckoutParcelWeight, {
      quote: packedWeightGrams === undefined ? route : {...route,packedWeightGrams,basePaisa},
    }));
  assert.equal(render(), '');
  assert.match(render(750), /Estimated packed weight 750 g/);
  assert.doesNotMatch(render(750), /NPR|extra weight/);
  assert.match(render(1000), /Estimated packed weight 1 kg/);
  assert.match(render(1250,10_000), /Estimated packed weight 1\.25 kg\. Delivery includes NPR 50\.50 for extra weight\./);
  assert.match(render(1001,15_049), /1\.001 kg\. Delivery includes NPR 0\.01/);
});

void test('customer checkout shows only the arrival estimate, not delivery calculation details', async () => {
  const source = await readFile(
    new URL('../components/commerce/checkout-form.tsx', import.meta.url),
    'utf8',
  );

  assert.match(source, /Estimated arrival:/);
  assert.doesNotMatch(source, /first store/i);
  assert.doesNotMatch(source, /additional store/i);
  assert.doesNotMatch(source, /Destination rate:/i);
  assert.doesNotMatch(source, /longest item preparation time/i);
  assert.doesNotMatch(source, /baseChargePaisa/);
  assert.doesNotMatch(source, /rateBand/);
  assert.doesNotMatch(source, /storeCount/);
});

void test('seller and staff order views retain protected delivery calculation details', async () => {
  const [sellerSource, staffSource] = await Promise.all([
    readFile(new URL('../app/seller/orders/order-detail.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/admin/orders/[id]/page.tsx', import.meta.url), 'utf8'),
  ]);

  for (const source of [sellerSource, staffSource]) {
    assert.match(source, /deliveryPricing/);
    assert.match(source, /baseChargePaisa/);
    assert.match(source, /first store/i);
    assert.match(source, /additional store/i);
    assert.match(source, /originalStoreCount/);
    assert.match(source, /currentStoreCount/);
  }
});
