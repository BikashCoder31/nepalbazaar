import assert from 'node:assert/strict';
import test from 'node:test';
import { chooseOption, optionChoices, restoreSelection, selectionSummary } from '../lib/products/buyer-offer-selection';
import { summarizePublicOffers } from '../lib/products/offer-price-display';
import type { PublicOffer, PublicOfferSet } from '../lib/products/public-offers';

const axes = [
  { id: 'tone', label: 'Colour', values: ['Natural', 'Indigo', 'Rose'].map(label => ({ id: label.toLowerCase(), label })) },
  { id: 'fit', label: 'Size', values: ['Small', 'Medium', 'Large'].map(label => ({ id: label.toLowerCase(), label })) },
];

function offer(colour: string, size: string, available: number, pricePaisa: number): PublicOffer {
  return {
    id: colour + '-' + size, versionId: 'v1', sku: '', mediaId: colour, pricePaisa, compareAtPricePaisa: null,
    selection: axes.map((axis, index) => {
      const valueId = index ? size : colour;
      return { axisId: axis.id, name: axis.label, valueId, value: axis.values.find(row => row.id === valueId)!.label };
    }),
    available, orderable: available > 0, availability: available ? 'available' : 'out_of_stock', baseUnit: 'piece', unitsPerOffer: 1,
  };
}

const offers = [
  offer('natural', 'medium', 4, 75000), offer('natural', 'large', 3, 85000),
  offer('indigo', 'small', 0, 57000), offer('indigo', 'medium', 2, 67000),
  offer('rose', 'small', 3, 60000),
];
const set: PublicOfferSet = { productId: 'bag', versionId: 'v1', publicVersionId: 'p1', axes, offers, orderable: true, display: summarizePublicOffers(offers) };

void test('a colour picks the only orderable size, keeps a compatible size, or prompts for a new one', () => {
  const indigo = restoreSelection(set, { colour: 'indigo' });
  assert.equal(selectionSummary(set, indigo).selected?.id, 'indigo-medium');
  assert.deepEqual(optionChoices(set, axes[1], indigo.choices, true).map(option => [option.label, option.note]), [
    ['Small', 'Sold out'], ['Medium', ''], ['Large', 'Not offered'],
  ]);
  const natural = chooseOption(set, indigo.choices, 'tone', 'natural');
  assert.equal(selectionSummary(set, natural).selected?.id, 'natural-medium');
  const rose = chooseOption(set, natural.choices, 'tone', 'rose');
  assert.equal(selectionSummary(set, rose).selected?.id, 'rose-small');
  const changed = selectionSummary(set, chooseOption(set, rose.choices, 'tone', 'natural'));
  assert.equal(changed.selected, null);
  assert.equal(changed.guidance, 'Choose size to continue.');
  assert.equal(changed.display.pricePaisa, 75000);
  assert.equal(changed.display.from, true);
  assert.equal(selectionSummary(set, chooseOption(set, rose.choices, 'tone', 'indigo')).selected?.id, 'indigo-medium');
});

void test('an exact cart link wins even when a different choice was saved or the requested choice is now sold out', () => {
  const saved = JSON.stringify({ choices: restoreSelection(set, { colour: 'rose' }).choices, offerId: 'rose-small' });
  assert.equal(selectionSummary(set, restoreSelection(set, {}, saved)).selected?.id, 'rose-small');
  const linked = selectionSummary(set, restoreSelection(set, { offer: 'indigo-small', colour: 'rose' }, saved));
  assert.equal(linked.selected?.id, 'indigo-small');
  assert.equal(linked.display.pricePaisa, 57000);
  assert.match(linked.guidance ?? '', /Sold out/);
  assert.equal(restoreSelection(set, { colour: 'indigo' }, saved).retainedOfferId, 'indigo-medium');
  assert.equal(restoreSelection(set, { offer: 'natural-large' }, 'not JSON').retainedOfferId, 'natural-large');
  assert.equal(restoreSelection(set, { colour: 'removed' }, saved).missing, true);
});

void test('removed exact options cannot select a different offer with the same colour and size', () => {
  const remembered = JSON.stringify({ choices: restoreSelection(set, { colour: 'rose' }).choices, offerId: 'old-rose' });
  for (const requested of [{ offer: 'old-rose' }, {}]) {
    const result = selectionSummary(set, restoreSelection(set, requested, remembered));
    assert.equal(result.selected, null);
    assert.equal(result.display.pricePaisa, null);
    assert.equal(result.missing, true);
    assert.match(result.guidance ?? '', /Choose again/);
  }
  assert.equal(selectionSummary(null, restoreSelection(null, { offer: 'old-rose' })).missing, true);
});
