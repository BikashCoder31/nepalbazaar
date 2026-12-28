import assert from 'node:assert/strict';
import test from 'node:test';
import { addOfferAxis, newGuidedOffer, setOfferChoice } from '../lib/products/guided-offers';
import { canOfferExchange, changeProductMode, exchangeOptions, policyChoice, policySummary, productMode, setPolicyChoice, syncExchangeChoices } from '../lib/products/guided-product-options';
import { exchangeOfferIssues, exchangePairs, promiseIssues, publicPromises, purchasedPromises } from '../lib/products/product-promises';
import { offerPhotoIssues, offerPublicationIssues, validateOfferMatrix, type OfferMatrix } from '../lib/products/offer-contracts';
import { stepForProductField } from '../lib/products/guided-product-steps';

const ring = { ...newGuidedOffer(), sku: 'PINK-RING', price: '300', stockIntent: '20', mediaId: 'pink' };
const fixed = { axes: [], offers: [ring] };
const oldTerms = { exchangeEligible: 'yes', exchangeColours: 'all', exchangeSizes: 'all' };

function choices(kind: 'colour' | 'size' | 'both', labels: string[][]): OfferMatrix {
  const base = changeProductMode(fixed, kind)!;
  let next: OfferMatrix = { ...base, offers: labels.map(() => ({ ...newGuidedOffer(), price: '300', stockIntent: '4' })) };
  for (const [i, row] of next.offers.entries()) {
    for (const [j, axis] of next.axes.entries()) next = setOfferChoice(next, row.id, axis.id, labels[i][j]);
  }
  return next;
}

void test('one fixed key ring repairs only the impossible exchange choice when the seller edits it', () => {
  const details = { colour: 'Pink', size: '7 cm', returnEligible: 'no', warrantyOffered: 'no', guaranteeOffered: 'no' };
  const old = { ...details, ...oldTerms };
  const [issue] = exchangeOfferIssues(old, fixed);
  assert.equal(issue.field, 'exchangeEligible');
  assert.match(issue.reason, /return and exchange policy in Step 2/);
  assert.equal(policySummary(old, fixed), 'Check your exchange choice');
  assert.equal(productMode(fixed), 'fixed');
  assert.equal(changeProductMode(fixed, 'fixed'), fixed);
  assert.deepEqual(exchangeOptions(fixed), []);
  assert.equal(canOfferExchange(fixed), false);
  const updated = syncExchangeChoices(old, fixed);
  assert.deepEqual(updated, { ...details, exchangeEligible: 'no' });
  assert.deepEqual(promiseIssues(updated), []);
  assert.deepEqual(exchangeOfferIssues(updated, fixed), []);
  assert.equal(old.exchangeEligible, 'yes');
  assert.deepEqual(publicPromises(updated), { exchangeEligible: 'no', warrantyOffered: 'no', guaranteeOffered: 'no' });
  assert.deepEqual(syncExchangeChoices(details, fixed), details);
});

void test('review links identify the exchange setting or the exact row and field without using the wording', () => {
  assert.equal(stepForProductField('exchangeShopProduct'), 1);
  const sizes = choices('size', [['Small'], ['Medium'], ['Large']]);
  const exchange = exchangeOfferIssues({ exchangeEligible: 'yes', exchangeSizes: ['Small'] }, sizes);
  assert.equal(exchange[0].field, 'exchangeSizes');
  assert.equal(stepForProductField(exchange[0].field), 1);
  const second = sizes.offers[1];
  const wrong = { ...sizes, offers: sizes.offers.map(row => row === second
    ? { ...row, unitsPerOffer:'0', sku:'<>', mediaId:'missing' } : row) };
  const issues = [...offerPublicationIssues(validateOfferMatrix(wrong)), ...offerPhotoIssues(wrong, new Set())];
  assert.deepEqual(issues.map(issue => issue.field), ['sellerSku', 'packQuantity', 'offerPhoto']);
  for (const issue of issues) {
    assert.equal(issue.offerId, second.id);
    assert.equal(stepForProductField(issue.field), 2);
  }
  assert.equal(stepForProductField(offerPhotoIssues(fixed, new Set())[0].field), 3);
  assert.deepEqual(offerPhotoIssues(fixed, new Set(['pink'])), []);
});

void test('each mode sets up only the requested choices, keeps one saved offer and survives a reload', () => {
  let matrix: OfferMatrix = fixed;
  for (const mode of ['colour', 'size', 'both', 'fixed'] as const) {
    matrix = changeProductMode(matrix, mode)!;
    assert.equal(productMode(structuredClone(matrix)), mode);
    assert.deepEqual(matrix.offers, [ring]);
    assert.deepEqual(exchangeOptions(matrix), []);
  }
  assert.equal(productMode(addOfferAxis(fixed, 'Pack size')), 'other');
  assert.equal(productMode(addOfferAxis(fixed, 'Design')), 'other');
});

void test('only actual choices can be exchanged and a seller chooses whether to allow them', () => {
  const colour = choices('colour', [['Pink'], ['Red'], ['Blue']]);
  const size = choices('size', [['Small'], ['Large']]);
  const both = choices('both', [['Pink', 'Small'], ['Red', 'Large']]);
  assert.deepEqual(setPolicyChoice({}, colour, 'both'), { returnEligible: 'yes', exchangeEligible: 'yes', exchangeColours: 'all' });
  assert.deepEqual(setPolicyChoice({}, size, 'exchanges'), { returnEligible: 'no', exchangeEligible: 'yes', exchangeSizes: 'all' });
  assert.deepEqual(setPolicyChoice({}, both, 'both'), { returnEligible: 'yes', ...oldTerms });
  assert.deepEqual(syncExchangeChoices({}, both), {});
  assert.deepEqual(exchangeOfferIssues(oldTerms, both), []);
  assert.equal(canOfferExchange(both), true);
  assert.deepEqual(exchangeOptions(choices('both', [['Pink', 'Small'], ['Red', 'Small']])), ['exchangeColours']);
  const subset = { exchangeEligible: 'yes', exchangeColours: ['Pink', 'Red'] };
  assert.deepEqual(syncExchangeChoices(subset, colour), subset);
  assert.deepEqual(syncExchangeChoices(subset, size), { exchangeEligible: 'no' });
  assert.deepEqual(syncExchangeChoices(oldTerms, size), { exchangeEligible: 'yes', exchangeSizes: 'all' });
  for (const patch of [{ included: false }, { browseOnly: true }]) {
    const one = { ...size, offers: [size.offers[0], { ...size.offers[1], ...patch }] };
    assert.deepEqual(exchangeOptions(one), []);
    assert.equal(canOfferExchange(one), false);
    assert.ok(exchangeOfferIssues(setPolicyChoice({}, one, 'both'), one).length);
  }
});

void test('only an explicit seller policy can offer the fixed key ring for another item in the same shop', () => {
  const details = { colour: 'Pink', size: '7 cm', warrantyOffered: 'no' };
  const before = structuredClone(fixed);
  assert.equal(policyChoice(details), '');
  const allowed = setPolicyChoice(details, fixed, 'exchanges');
  assert.deepEqual(allowed, { ...details, returnEligible: 'no', exchangeEligible: 'yes', exchangeShopProduct: 'yes' });
  assert.equal(policyChoice(allowed), 'exchanges');
  assert.deepEqual(exchangeOfferIssues(allowed, fixed), []);
  assert.deepEqual(syncExchangeChoices(structuredClone(allowed), fixed), allowed);
  const both = setPolicyChoice(allowed, fixed, 'both');
  assert.deepEqual(both, { ...allowed, returnEligible: 'yes' });
  assert.equal(policyChoice(both), 'both');
  const returns = setPolicyChoice(both, fixed, 'yes');
  assert.equal(policyChoice(returns), 'yes');
  assert.deepEqual(returns, { ...details, returnEligible: 'yes', exchangeEligible: 'no' });
  const neither = setPolicyChoice(allowed, fixed, 'no');
  assert.equal(policyChoice(neither), 'no');
  assert.deepEqual(neither, { ...details, returnEligible: 'no', exchangeEligible: 'no' });
  assert.deepEqual(fixed, before);
  const sizes = choices('size', [['Small'], ['Large']]);
  // Switching to a size choice does not add a second kind of exchange.
  assert.deepEqual(syncExchangeChoices(allowed, sizes), allowed);
  assert.deepEqual(syncExchangeChoices(setPolicyChoice(details, sizes, 'exchanges'), fixed), neither);
  assert.deepEqual(exchangeOfferIssues(allowed, sizes), []);
  assert.ok(exchangeOfferIssues({ ...allowed, exchangeColours: 'all' }, fixed).length);
  assert.deepEqual(setPolicyChoice(neither, addOfferAxis(fixed, 'Design'), 'exchanges'), allowed);
});

void test('every selling mode supports all four policies without adding an unchosen exchange', () => {
  const colours = choices('colour', [['Pink'], ['Blue']]);
  const sizes = choices('size', [['Small'], ['Large']]);
  const both = choices('both', [['Pink', 'Small'], ['Blue', 'Large']]);
  for (const matrix of [fixed, addOfferAxis(fixed, 'Design'), addOfferAxis(fixed, 'Pack size'), colours, sizes, both]) {
    for (const policy of ['no', 'yes', 'exchanges', 'both'] as const) {
      const result = setPolicyChoice({}, matrix, policy);
      const exchanges = policy === 'exchanges' || policy === 'both';
      assert.equal(policyChoice(result), policy);
      assert.equal(result.exchangeShopProduct, exchanges && matrix !== colours && matrix !== sizes && matrix !== both ? 'yes' : undefined);
      assert.deepEqual(promiseIssues(result), []);
      assert.deepEqual(exchangeOfferIssues(result, matrix), []);
      assert.deepEqual(syncExchangeChoices(result, matrix), result);
    }
  }
  const legacy = { returnEligible:'no', exchangeEligible:'yes', exchangeColours:['Pink','Blue'] };
  assert.deepEqual(syncExchangeChoices(legacy, both), legacy);
  assert.deepEqual(setPolicyChoice(legacy, both, 'both'), { ...legacy, returnEligible:'yes' });
  assert.deepEqual(syncExchangeChoices(legacy, addOfferAxis(fixed, 'Design')), { returnEligible:'no', exchangeEligible:'no' });
});

void test('all seven combinations of colour, size and same-shop exchanges stay independent of returns', () => {
  const matrix = choices('both', [['Pink', 'Small'], ['Pink', 'Large'], ['Blue', 'Small'], ['Blue', 'Large']]);
  for (const colours of [false, true]) for (const sizes of [false, true]) for (const shop of [false, true]) {
    const terms = {
      returnEligible: 'no', exchangeEligible: 'yes', exchangeColours: colours ? 'all' : '',
      exchangeSizes: sizes ? 'all' : '', exchangeShopProduct: shop ? 'yes' : '',
    };
    if (!colours && !sizes && !shop) {
      assert.equal(promiseIssues(terms)[0].field, 'exchangeEligible');
      continue;
    }
    const withReturns = setPolicyChoice(terms, matrix, 'both');
    assert.deepEqual(withReturns, { ...terms, returnEligible: 'yes' });
    assert.deepEqual(setPolicyChoice(withReturns, matrix, 'exchanges'), terms);
    assert.deepEqual(exchangeOfferIssues(terms, matrix), []);
    assert.deepEqual(promiseIssues(terms), []);
    const options = exchangePairs(terms, matrix)[0].to;
    assert.equal(options.includes('Pink / Large'), sizes);
    assert.equal(options.includes('Blue / Small'), colours);
    assert.equal(options.includes('Blue / Large'), colours && sizes);
    const promise = purchasedPromises(terms, matrix, matrix.offers[0].id);
    assert.equal(promise.exchangeShopProduct, shop ? 'yes' : undefined);
    assert.equal(promise.exchangeColours, colours ? 'all' : undefined);
    assert.equal(promise.exchangeSizes, sizes ? 'all' : undefined);
    assert.equal(policySummary(terms,matrix).includes('in your shop'), shop);
    assert.deepEqual(setPolicyChoice(terms, matrix, 'yes'), { returnEligible: 'yes', exchangeEligible: 'no' });
  }
});

void test('a seller can opt in before adding choices and stock without promising an impossible swap', () => {
  const empty = changeProductMode(fixed, 'both')!;
  const terms = setPolicyChoice({}, empty, 'exchanges');
  assert.ok(exchangeOfferIssues(terms, empty).length);
  const first = choices('both', [['Red', 'Small']]);
  const sameSize = choices('both', [['Red', 'Small'], ['Blue', 'Small']]);
  const twoSizes = choices('both', [['Red', 'Small'], ['Blue', 'Small'], ['Blue', 'Large']]);
  assert.deepEqual(syncExchangeChoices(terms, first), terms);
  assert.ok(exchangeOfferIssues(terms, first).length);
  assert.deepEqual(syncExchangeChoices(terms, sameSize), terms);
  assert.deepEqual(exchangeOfferIssues(terms, sameSize), []);
  assert.equal(purchasedPromises(terms, sameSize, sameSize.offers[0].id).exchangeSizes, undefined);
  assert.deepEqual(syncExchangeChoices(terms, twoSizes), terms);
  assert.deepEqual(exchangeOfferIssues(terms, twoSizes), []);
  assert.equal(purchasedPromises(terms, twoSizes, twoSizes.offers[1].id).exchangeSizes, 'all');
  const noSizes = { ...terms, exchangeSizes: '' };
  assert.deepEqual(syncExchangeChoices(noSizes, twoSizes), noSizes);
  assert.deepEqual(exchangePairs(noSizes, twoSizes).map(pair => pair.to.length), [1, 1, 0]);
});

void test('the seller sees the exact matching sizes and the buyer cannot be promised a higher price swap', () => {
  const sizes = choices('size', [['Small'], ['Medium'], ['Large']]);
  const terms = setPolicyChoice({}, sizes, 'exchanges');
  const [small, medium, large] = sizes.offers;
  large.price = '400';
  assert.deepEqual(exchangePairs(terms, sizes), [
    { from: 'Small', to: ['Medium'] }, { from: 'Medium', to: ['Small'] }, { from: 'Large', to: [] },
  ]);
  assert.deepEqual(exchangeOfferIssues(terms, sizes), []);
  assert.equal(purchasedPromises(terms, sizes, small.id).exchangeEligible, 'yes');
  assert.equal(purchasedPromises(terms, sizes, medium.id).exchangeEligible, 'yes');
  assert.equal(purchasedPromises(terms, sizes, large.id).exchangeEligible, 'no');
});

void test('never combine price, stock or photos and keep the server checks for incompatible offers', () => {
  const both = choices('both', [['Pink', 'Small'], ['Pink', 'Large']]);
  const before = structuredClone(both);
  assert.equal(changeProductMode(both, 'fixed'), null);
  assert.equal(changeProductMode(both, 'colour'), null);
  assert.deepEqual(both, before);
  assert.equal(productMode(changeProductMode(both, 'size')!), 'size');
  for (const patch of [{ price: '400' }, { unitsPerOffer: '2' }, { baseUnit: 'gram' as const }]) {
    const incompatible = { ...both, offers: [both.offers[0], { ...both.offers[1], ...patch }] };
    assert.equal(canOfferExchange(incompatible), false);
    assert.ok(exchangeOfferIssues({ exchangeEligible: 'yes', exchangeSizes: 'all' }, incompatible).length);
  }
});
