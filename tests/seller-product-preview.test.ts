import assert from 'node:assert/strict';
import test from 'node:test';
import { sellerProductPreview } from '../lib/products/seller-product-preview';
import { handmadeColourNote } from '../lib/products/guided-product-details';
import type { IntakeSnapshot } from '../lib/products/intake-workspace';

void test('before pricing, the seller can preview the guarantee without showing hidden warranty answers or inventing an offer', () => {
  const { product } = sellerProductPreview({
    formContext:null, categoryId:'pottery', mediaIds:[], offers:{ axes:[], offers:[] },
    answers:{ nameEn:'Clay cup', warrantyOffered:'no', warrantyTerms:'Old claim instructions',
      guaranteeOffered:'yes', guaranteeDuration:'30 days', guaranteePromise:'We will replace a loose handle.' },
    privateReview:{ note:'', licenceReference:'', originEvidenceReference:'' },
  }, { id:'draft', sellerId:'seller', tradingName:'Clay shop', categoryName:'Pottery', launchPricing:true, uploads:[] });
  assert.equal(product.offerSet?.details?.warrantyOffered, 'no');
  assert.equal(product.offerSet?.details?.guaranteeDuration, '30 days');
  assert.equal(product.offerSet?.details?.guaranteePromise, 'We will replace a loose handle.');
  assert.doesNotMatch(JSON.stringify(product), /Old claim instructions/);
  assert.equal(product.pricePaisa, null);
  assert.equal(product.purchasable, false);
  assert.deepEqual(product.offerSet?.offers, []);
});

void test('seller product preview derives launch prices, stock and public details from the draft', () => {
  const draft: IntakeSnapshot = {
    formContext: null, categoryId: 'pottery', answers: { nameEn: 'Clay cup', returnEligible: 'yes', sellerSku: 'PRIVATE-CODE', preparationDays: '2' },
    offers: { axes: [], offers: [{ id: 'cup', selection: {}, price: '400', compareAt: '530', sku: 'PRIVATE-CODE', mediaId: 'cup-photo',
      baseUnit: 'piece', unitsPerOffer: '1', stockFamilyKey: 'cup', stockIntent: '0', included: true, browseOnly: false }] },
    mediaIds: ['cup-photo'], privateReview: { note: 'Private reviewer notes', licenceReference: 'private-reference', originEvidenceReference: '' },
  };
  const preview = sellerProductPreview(draft,{ id:'draft', sellerId:'seller', tradingName:'Clay shop', categoryName:'Pottery', launchPricing:true,
    uploads:[{ id:'cup-photo', mimeType:'image/webp' }] });
  assert.equal(preview.product.pricePaisa,48000);
  assert.equal(preview.product.compareAtPricePaisa,53000);
  assert.equal(preview.product.offerSet?.offers[0].availability,'out_of_stock');
  assert.equal(preview.product.media[0].src,'/api/seller/product-intakes/media/cup-photo');
  assert.equal(preview.preparationRecorded,true);
  assert.doesNotMatch(JSON.stringify(preview),/PRIVATE-CODE|Private reviewer notes|private-reference/);
});

void test('seller product preview retains the shopper-facing colour, size and preparation answers', () => {
  const draft: IntakeSnapshot = {
    formContext: null, categoryId: 'pottery',
    answers: { nameEn: 'Clay cup', returnEligible: 'no', colour: 'Celadon\n' + handmadeColourNote,
      size: 'Small, Large', sizeGuide: 'Small: 120 ml\nLarge: 250 ml', madeToOrder: 'yes', preparationDays: '3' },
    offers: { axes: [], offers: [{ id: 'cup', selection: {}, price: '399', compareAt: '', sku: '', mediaId: null,
      baseUnit: 'piece', unitsPerOffer: '1', stockFamilyKey: 'cup', stockIntent: '2', included: true, browseOnly: false }] },
    mediaIds: [], privateReview: { note: '', licenceReference: '', originEvidenceReference: '' },
  };
  const { product } = sellerProductPreview(draft, { id: 'draft', sellerId: 'seller', tradingName: 'Clay shop',
    categoryName: 'Pottery', launchPricing: true, uploads: [] });
  assert.equal(product.colour, 'Celadon\n' + handmadeColourNote);
  assert.equal(product.offerSet?.details?.sizeGuide, 'Small: 120 ml\nLarge: 250 ml');
  assert.equal(product.madeToOrder, 1);
  assert.equal(product.preparationDays, 3);
  assert.equal(product.pricePaisa, 41900);
});
