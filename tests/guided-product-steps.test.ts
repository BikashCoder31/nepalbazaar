import assert from 'node:assert/strict';
import test from 'node:test';
import { groupProductStepIssues, firstProductStep } from '../lib/products/guided-product-steps';
import { addOfferAxis, addOfferValueNames, applyColourSizeChoices, draftOfferPrices, newGuidedOffer, planColourSizeChoices, renameOfferValue } from '../lib/products/guided-offers';
import { offerPriceErrors, offerPublicationIssues, validateOfferMatrix, type OfferMatrix } from '../lib/products/offer-contracts';

const stock = (...counts: string[]): OfferMatrix => ({ axes: [], offers: counts.map(stockIntent => ({ ...newGuidedOffer(), stockIntent })) });

void test('product steps use their own validation and guide an interrupted draft to its first unfinished step', () => {
  const publication = [
    { field: 'descriptionEn', reason: 'Describe what the customer receives.', code: 'missing' as const },
    { field: 'categoryId', reason: 'Choose a category.', code: 'policy' as const },
    { field: 'packQuantity', reason: 'State the actual number of pieces.', code: 'missing' as const },
    { field: 'countryOfOrigin', reason: 'Give the actual country of origin.', code: 'missing' as const },
    { field: 'eligibility:proof', reason: 'Staff checks proof.', code: 'eligibility' as const },
  ];
  const steps = groupProductStepIssues(publication, 2, stock(''));
  assert.deepEqual(steps.map(issues => issues.map(issue => issue.field)), [
    ['coverImage'], ['descriptionEn', 'categoryId'], ['packQuantity', 'inventoryQuantity'], ['countryOfOrigin'],
  ]);
  assert.equal(firstProductStep(steps), 0);
  assert.equal(firstProductStep(groupProductStepIssues(publication, 3, stock('0'))), 1);
  assert.equal(firstProductStep(groupProductStepIssues([], 3, stock('0'))), 2);
  assert.equal(groupProductStepIssues([], 3, stock('-1'))[2][0].field, 'inventoryQuantity');
  assert.equal(groupProductStepIssues([], 3, stock('8', ''))[2][0].field, 'inventoryQuantity');
  const choices = stock('8', '0');
  assert.equal(groupProductStepIssues([], 3, choices)[2][0].offerId, choices.offers[1].id);
  choices.offers[1].included = false;
  assert.deepEqual(groupProductStepIssues([], 3, choices)[2], []);
  assert.deepEqual(groupProductStepIssues([], 3, stock('1'))[2], []);
  assert.equal(groupProductStepIssues([], 9, stock('1'))[0][0].field, 'coverImage');
});

void test('active categories pending staff review can proceed, and returns stay separate from condition', () => {
  const issues = [
    { field: 'categoryId', reason: 'Category policy pending.', code: 'policy' as const },
    { field: 'condition', reason: 'Confirm the goods are new and unused.', code: 'missing' as const },
  ];
  const details = { categoryStatus: 'unmapped' as const, returnEligibility: 'no' };
  assert.equal(firstProductStep(groupProductStepIssues(issues, 3, stock('2'), details)), 3);
  assert.equal(firstProductStep(groupProductStepIssues(issues, 3, stock('2'), { ...details, categoryStatus: 'disabled' })), 1);
  const groups = groupProductStepIssues([], 3, stock('2'), { ...details, returnEligibility: '' });
  assert.equal(groups[1][0].field, 'returnEligible');
});

void test('an incomplete choice says which size is missing and identifies its field', () => {
  const matrix: OfferMatrix = {
    axes: [{ id: 'colour', label: 'Colour', values: [{ id: 'red', label: 'Brick Red' }] },
      { id: 'size', label: 'Size', values: [{ id: 'small', label: 'Small' }] }],
    offers: [{ ...newGuidedOffer(), selection: { colour: 'red' }, price: '400', stockIntent: '3' }],
  };
  const checked = validateOfferMatrix(matrix);
  assert.equal(checked.publishable, false);
  assert.deepEqual(checked.selectionIssue, {
    field: 'offers', reason: 'Choice 1 (Brick Red) still needs Size.', code: 'missing',
    offerId: matrix.offers[0].id, optionId: 'size',
  });
});
void test('price checks point to each affected choice and leave a valid first price alone', () => {
  const values = ['Red', 'Blue', 'Cream', 'Green'].map(label => ({ label, id: label.toLowerCase() }));
  const matrix: OfferMatrix = {
    axes: [{ id: 'colour', label: 'Colour', values }],
    offers: values.map(({ id }) => ({ ...newGuidedOffer(), id, selection: { colour: id }, price: '1250', compareAt: '1500', stockIntent: '8' })),
  };
  const [first, removed, missing, comparison] = matrix.offers;
  removed.included = false;
  removed.price = '';
  missing.price = '';
  comparison.compareAt = '1250.00';
  const checked = validateOfferMatrix(matrix);
  assert.equal(checked.publishable, false);
  assert.deepEqual(offerPriceErrors(first), {});
  assert.deepEqual(offerPriceErrors(removed), {});
  assert.deepEqual(groupProductStepIssues(offerPublicationIssues(checked), 3, matrix)[2], [
    { field: 'price', code: 'missing', offerId: missing.id, reason: 'Choice 3 (Cream). Enter a selling price.' },
    { field: 'compareAtPrice', code: 'invalid', offerId: comparison.id,
      reason: 'Choice 4 (Green). Price before discount must be higher than your selling price. Enter more than NPR 1,250 or leave it blank.' },
  ]);
  missing.price = '1250';
  comparison.compareAt = '';
  assert.equal(validateOfferMatrix(matrix).publishable, true);
  assert.equal(first.price, '1250');
  assert.equal(first.compareAt, '1500');
});

void test('both price fields keep strict money checks and explain how to fix invalid entries', () => {
  for (const invalid of ['0', '-4', '1,250', '1250 ', '1.234', '12.', '1e3', String(Number.MAX_SAFE_INTEGER + 1)]) {
    const offer = { ...newGuidedOffer(), price: invalid, compareAt: invalid };
    const checked = validateOfferMatrix({ axes: [], offers: [offer] });
    const errors = offerPriceErrors(offer);
    assert.equal(checked.publishable, false);
    assert.match(errors.price ?? '', /selling price above 0/);
    assert.match(errors.compareAt ?? '', /price before discount.*leave it blank/);
    assert.deepEqual(offerPublicationIssues(checked), [
      { field: 'price', code: 'invalid', offerId: offer.id, reason: `Choice 1. ${errors.price}` },
      { field: 'compareAtPrice', code: 'invalid', offerId: offer.id, reason: `Choice 1. ${errors.compareAt}` },
    ]);
    assert.equal(checked.matrix.offers[0].price, invalid);
    assert.equal(checked.matrix.offers[0].compareAt, invalid);
  }
});

void test('draft offer previews use the current selling fee before acceptance', () => {
  const terms = { route: 'registered' as const, versionId: 'test-terms', basisPoints: 1200, effectiveAt: 0, observedAt: 0, accepted: true };
  assert.deepEqual(draftOfferPrices('399', 'yes', true, terms), { yourPrice: 39900, customerPays: 43900, sellingFee: 4788, youReceive: 35112 });
  assert.equal(draftOfferPrices('400', 'yes', true, terms).customerPays, 48000);
  assert.equal(draftOfferPrices('399', 'no', true, terms).customerPays, 41900);
  assert.equal(draftOfferPrices('399', 'yes', false, terms).customerPays, 39900);
  assert.equal(draftOfferPrices('399', '', true, terms).customerPays, null);
  const current = { ...terms, accepted: false };
  const expected = { yourPrice: 20000, customerPays: 24000, sellingFee: 2400, youReceive: 17600 };
  assert.deepEqual(draftOfferPrices('200', 'yes', true, current), expected);
  assert.deepEqual(draftOfferPrices('200', 'yes', true, { ...current, route: 'sale_linked' }), expected);
  assert.equal(draftOfferPrices('200', 'yes', true, null).youReceive, null);
});

void test('sellers can save separate names and add only missing colour and size choices', () => {
  const axes = { colour: 'colour', size: 'size' };
  const draft: OfferMatrix = { axes: [{ id: axes.colour, label: 'Colour', values: [] }, { id: axes.size, label: 'Size', values: [] }], offers: [] };
  const colours = addOfferValueNames(draft, axes.colour, 'Brick Red, Indigo, Mustard').matrix;
  const named = addOfferValueNames(colours, axes.size, 'Extra small (12 × 8 cm), Small (16 × 10 cm)\nMedium (20 × 13 cm), Large (24 × 16 cm)').matrix;
  assert.equal(named.offers.length, 0);
  assert.deepEqual(named.axes.map(axis => axis.values.length), [3, 4]);

  const [colour] = named.axes[0].values;
  const [size, small] = named.axes[1].values;
  const existing = { ...newGuidedOffer(), selection: { colour: colour.id, size: size.id }, price: '450', stockIntent: '3', sku: 'POUCH-XS' };
  const removed = { ...newGuidedOffer(), selection: { colour: colour.id, size: small.id }, included: false, price: '500' };
  const draftWithPrices = { ...named, offers: [existing, removed] };
  const renamed = renameOfferValue(draftWithPrices, axes.size, size.id, 'Mini (12 × 8 cm)');
  assert.equal(renamed.matrix.axes[1].values[0].id, size.id);
  assert.deepEqual(renamed.matrix.offers, [existing, removed]);
  assert.ok(renameOfferValue(renamed.matrix, axes.size, size.id, small.label).error);

  const plan = planColourSizeChoices(renamed.matrix, axes);
  assert.equal(plan.additions.length, 10);
  const planned = applyColourSizeChoices(renamed.matrix, plan);
  assert.deepEqual(planned.offers.slice(0, 2), [existing, removed]);
  assert.ok(planned.offers.slice(2).every(offer => !offer.price && !offer.stockIntent));
  assert.equal(new Set(planned.offers.map(offer => JSON.stringify(offer.selection))).size, 12);
  assert.equal(planColourSizeChoices(planned, axes).additions.length, 0);

  const incomplete = { ...existing, selection: { colour: colour.id } };
  const withIncomplete = { ...named, offers: [incomplete] };
  assert.ok(planColourSizeChoices(withIncomplete, axes).error);
  const one = planColourSizeChoices(withIncomplete, axes, { colour: colour.id, size: size.id });
  assert.deepEqual(applyColourSizeChoices(withIncomplete, one).offers, [existing]);
});

void test('adding packs for selected colours and sizes keeps existing single-item prices and stock', () => {
  const axes = { colour: 'colour', size: 'size' };
  const draft: OfferMatrix = {
    axes: [
      { id: 'colour', label: 'Colour', values: [{ id: 'red', label: 'Red' }, { id: 'blue', label: 'Blue' }] },
      { id: 'size', label: 'Size', values: [{ id: 'small', label: 'Small' }, { id: 'large', label: 'Large' }] },
    ],
    offers: [{ ...newGuidedOffer(), selection: { colour: 'red', size: 'small' }, price: '425', stockIntent: '6', mediaId: 'cover' }],
  };
  const withPack = addOfferAxis(draft, 'Pack size');
  const pack = { baseUnit: 'piece', unitsPerOffer: '2' } as const;
  const plan = planColourSizeChoices(withPack, axes, { colour: 'red' }, pack);
  assert.equal(plan.additions.length, 2);
  const result = applyColourSizeChoices(withPack, plan);
  const newPack = result.axes[2].values.find(value => value.label === 'Pack of 2')!;
  assert.deepEqual(result.offers[0], withPack.offers[0]);
  assert.deepEqual(result.offers.slice(1).map(row => row.selection), [
    { colour: 'red', size: 'small', [result.axes[2].id]: newPack.id },
    { colour: 'red', size: 'large', [result.axes[2].id]: newPack.id },
  ]);
  assert.ok(result.offers.slice(1).every(row => row.unitsPerOffer === '2' && !row.price && !row.stockIntent));
  assert.equal(planColourSizeChoices(result, axes, { colour: 'red' }, pack).additions.length, 0);
  assert.equal(planColourSizeChoices(result, axes, undefined, pack).additions.length, 2);

  const placeholder = addOfferAxis({ ...draft, offers: [newGuidedOffer()] }, 'Pack size');
  const onlyPack = applyColourSizeChoices(placeholder, planColourSizeChoices(placeholder, axes, { colour: 'blue', size: 'large' }, pack));
  assert.deepEqual(onlyPack.offers.map(row => [row.id, row.unitsPerOffer]), [[placeholder.offers[0].id, '2']]);
});
