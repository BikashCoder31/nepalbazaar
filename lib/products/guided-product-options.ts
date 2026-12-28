import type { ProductDetailAnswers } from './category-fields';
import { addOfferAxis, removeOfferAxis } from './guided-offers';
import type { OfferMatrix } from './offer-contracts';
import { exchangeField, exchangeFields, exchangeOfferIssues, exchangeValues, optionKey } from './product-promises';

export const productModes = {
  fixed: 'One fixed product',
  colour: 'Colour only',
  size: 'Size only',
  both: 'Colour and size',
  other: 'Other choices, such as packs or designs',
} as const;
export type ProductMode = keyof typeof productModes;

export const policyChoices = {
  no: 'No returns or exchanges',
  yes: 'Returns only',
  exchanges: 'Exchanges only',
  both: 'Returns and exchanges',
} as const;
export type PolicyChoice = keyof typeof policyChoices;

// Keep the two independent answers used by pricing, order receipts and aftercare.
export function policyChoice(answers: ProductDetailAnswers): PolicyChoice | '' {
  const exchanges = answers.exchangeEligible === 'yes';
  if (answers.returnEligible === 'yes') return exchanges ? 'both' : 'yes';
  if (answers.returnEligible === 'no') return exchanges ? 'exchanges' : 'no';
  return '';
}

// A saved colour/size promise cannot become a shop-wide exchange by itself.
export function needsExchangePolicy(answers: ProductDetailAnswers, matrix: OfferMatrix) {
  return answers.exchangeEligible === 'yes' && !exchangeAxes(matrix).length &&
    (answers.exchangeShopProduct !== 'yes' || exchangeFields.some(field => answers[field]));
}

export function policySummary(answers: ProductDetailAnswers, matrix: OfferMatrix) {
  if (needsExchangePolicy(answers, matrix)) return 'Check your exchange choice';
  const value = policyChoice(answers);
  if (!value) return 'Choose returns and exchanges';
  if (answers.exchangeEligible !== 'yes') return policyChoices[value];
  const variants = answers.exchangeColours && answers.exchangeSizes ? 'Colour or size exchange'
    : answers.exchangeColours ? 'Colour exchange' : answers.exchangeSizes ? 'Size exchange' : '';
  const shop = answers.exchangeShopProduct === 'yes' ? 'Same-price exchange in your shop' : '';
  return [policyChoices[value], variants, shop, !variants && !shop && 'Choose an exchange option'].filter(Boolean).join(' · ');
}

// The saved offers are the source of truth across all three steps and on reload.
export function productMode(matrix: OfferMatrix): ProductMode {
  if (!matrix.axes.length) return matrix.offers.filter(row => row.included).length > 1 ? 'other' : 'fixed';
  const fields = matrix.axes.map(axis => exchangeField(axis.label));
  if (fields.includes(null) || new Set(fields).size !== fields.length) return 'other';
  if (fields.length === 2) return 'both';
  return fields[0] === 'exchangeColours' ? 'colour' : 'size';
}

// Never merge stock, prices or photos. The seller must choose which rows to keep.
export function changeProductMode(matrix: OfferMatrix, mode: Exclude<ProductMode, 'other'>): OfferMatrix | null {
  if (mode === productMode(matrix)) return matrix;
  const labels = mode === 'fixed' ? [] : mode === 'both' ? ['Colour', 'Size'] : [mode === 'colour' ? 'Colour' : 'Size'];
  const wanted = labels.map(exchangeField);
  let next = matrix;
  for (const axis of matrix.axes) {
    if (wanted.includes(exchangeField(axis.label))) continue;
    const reduced = removeOfferAxis(next, axis.id);
    if (!reduced) return null;
    next = reduced;
  }
  if (mode === 'fixed' && next.offers.filter(row => row.included).length > 1) return null;
  for (const label of labels) {
    if (!next.axes.some(axis => exchangeField(axis.label) === exchangeField(label))) next = addOfferAxis(next, label);
  }
  return productMode(next) === mode ? next : null;
}

export function exchangeOptions(matrix: OfferMatrix) {
  return exchangeFields.filter(field => new Set(exchangeValues(matrix, field).map(optionKey)).size > 1);
}

// Sellers can opt in before filling in Price & stock. The publication check still
// requires an actual pair at the same price, quantity and unit.
export function exchangeAxes(matrix: OfferMatrix) {
  return exchangeFields.filter(field => matrix.axes.some(axis => exchangeField(axis.label) === field));
}

// Reuse the review check instead of promising a swap between different packs or prices.
export function canOfferExchange(matrix: OfferMatrix) {
  const offers = matrix.offers.filter(row => Number(row.price) > 0 && Number(row.unitsPerOffer) > 0);
  const priced = { ...matrix, offers };
  const fields = exchangeOptions(priced);
  if (!fields.length) return false;
  const terms = { exchangeEligible: 'yes', ...Object.fromEntries(fields.map(field => [field, 'all'])) };
  return exchangeOfferIssues(terms, priced).length === 0;
}

// Update the private draft only on a seller action. Never invent a new exchange promise.
export function syncExchangeChoices(answers: ProductDetailAnswers, matrix: OfferMatrix): ProductDetailAnswers {
  const next = { ...answers };
  if (next.exchangeEligible !== 'yes') delete next.exchangeShopProduct;
  // Keep an opt-in while choices are added one by one. For example, the
  // first two colours may share one size until the next size is entered.
  const fields = exchangeAxes(matrix);
  for (const field of exchangeFields) {
    if (!fields.includes(field)) delete next[field];
  }
  if (next.exchangeEligible === 'yes' && next.exchangeShopProduct !== 'yes' && !fields.some(field => next[field]))
    next.exchangeEligible = 'no';
  return next;
}

export function setPolicyChoice(answers: ProductDetailAnswers, matrix: OfferMatrix, value: PolicyChoice): ProductDetailAnswers {
  const next = syncExchangeChoices(answers, matrix);
  next.returnEligible = value === 'yes' || value === 'both' ? 'yes' : 'no';
  if (value !== 'both' && value !== 'exchanges') {
    delete next.exchangeShopProduct;
    for (const field of exchangeFields) delete next[field];
    next.exchangeEligible = 'no';
  } else {
    const fields = exchangeAxes(matrix);
    // On fixed items, packs and designs the seller explicitly selects the
    // shop exchange. For variants it is a separate opt-in, never a default.
    if (!fields.length) next.exchangeShopProduct = 'yes';
    else if (answers.exchangeEligible !== 'yes') for (const field of fields) next[field] = 'all';
    next.exchangeEligible = 'yes';
  }
  return next;
}
