import type { ProductDetailAnswers, ProductDetailKey, ReadinessIssue } from './category-fields';
import { offerMoney, type OfferMatrix } from './offer-contracts';

export const warrantyFields = ['warrantyProvider', 'warrantyDuration', 'warrantyCoverage', 'warrantyTerms'] as const;
export const guaranteeFields = ['guaranteeDuration', 'guaranteePromise'] as const;
export const exchangeFields = ['exchangeColours', 'exchangeSizes'] as const;
export function exchangeVariantLabel(terms?: ProductDetailAnswers) {
  if (terms?.exchangeColours && !terms.exchangeSizes) return 'colour';
  if (terms?.exchangeSizes && !terms.exchangeColours) return 'size';
  return 'colour or size';
}
export const promiseFields = ['exchangeEligible', 'exchangeShopProduct', ...exchangeFields, 'warrantyOffered', ...warrantyFields,
  'guaranteeOffered', ...guaranteeFields] as const;
export const promiseLabels = {
  warrantyProvider: 'Who gives the warranty', warrantyDuration: 'Warranty length', warrantyCoverage: 'What it covers',
  warrantyTerms: 'How to claim it', guaranteeDuration: 'Guarantee length', guaranteePromise: 'What you promise',
  exchangeColours: 'Colours', exchangeSizes: 'Sizes',
} as const;

export function promiseIssues(answers: ProductDetailAnswers): ReadinessIssue[] {
  const issues: ReadinessIssue[] = [];
  const issue = (field: ProductDetailKey, reason: string) => issues.push({field, reason, code:'invalid'});
  for (const field of ['returnEligible','exchangeEligible','exchangeShopProduct','warrantyOffered','guaranteeOffered'] as const) {
    const answer = answers[field];
    if (answer != null && answer !== '' && answer !== 'yes' && answer !== 'no') issue(field,'Choose Yes or No.');
  }
  for (const [toggle, fields] of [['warrantyOffered',warrantyFields], ['guaranteeOffered',guaranteeFields]] as const) {
    if (answers[toggle] !== 'yes') continue;
    for (const field of fields) {
      const value = answers[field];
      if (typeof value !== 'string' || !value.trim()) issue(field, 'Fill in “' + promiseLabels[field] + '” or choose No.');
    }
  }
  if (answers.exchangeEligible === 'yes') {
    if (answers.exchangeShopProduct !== 'yes' && !exchangeFields.some(field => answers[field] === 'all' || Array.isArray(answers[field]) && answers[field].length))
      issue('exchangeEligible', 'Choose a colour, size or another product from your shop for exchanges.');
    for (const field of exchangeFields) {
      const values = answers[field];
      if (values && values !== 'all' && (!Array.isArray(values) || !values.length ||
        values.some(v => typeof v !== 'string' || !v.trim()) || new Set(values).size !== values.length))
        issue(field, 'Pick eligible ' + promiseLabels[field].toLowerCase() + ' or choose All.');
    }
  }
  return issues;
}

export const optionKey = (value: string) => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
export function exchangeField(name: string) {
  const key = optionKey(name);
  return key === 'colour' || key === 'color' ? 'exchangeColours' : key === 'size' ? 'exchangeSizes' : null;
}

export function exchangeValues(matrix: OfferMatrix, field: typeof exchangeFields[number]) {
  const axis = matrix.axes.find(axis => exchangeField(axis.label) === field);
  if (!axis) return [];
  const selected = new Set(matrix.offers.filter(row => row.included && !row.browseOnly).map(row => row.selection[axis.id]));
  return axis.values.filter(value => selected.has(value.id) && value.label.trim()).map(value => value.label.trim());
}

// Compare the whole combination. Pack, material, custom options and quantity must stay the same.
type Selection = readonly { name: string; value: string }[];
export function exchangeMatches(terms: ProductDetailAnswers, from: Selection, to: Selection) {
  if (terms.exchangeEligible !== 'yes' || !from.length || from.length !== to.length) return false;
  const target = new Map(to.map(choice => [optionKey(choice.name), choice.value]));
  if (target.size !== from.length || new Set(from.map(choice => optionKey(choice.name))).size !== from.length) return false;
  let changed = false;
  for (const original of from) {
    const next = target.get(optionKey(original.name));
    if (!next) return false;
    if (optionKey(next) === optionKey(original.value)) continue;
    const field = exchangeField(original.name);
    const allowed = field && terms[field];
    if (allowed !== 'all' && !(Array.isArray(allowed) && [original.value, next].every(
      label => allowed.some(value => optionKey(value) === optionKey(label))))) return false;
    changed = true;
  }
  return changed;
}

type Variant = { selection: Selection; pricePaisa: number | null; baseUnit: string; unitsPerOffer: number };

// Seller preview, purchased terms and aftercare must agree on the exact pair.
export function matchingExchange(terms: ProductDetailAnswers, from: Variant, to: Variant) {
  return from.pricePaisa !== null && from.pricePaisa > 0 && from.pricePaisa === to.pricePaisa &&
    from.baseUnit === to.baseUnit && from.unitsPerOffer > 0 && from.unitsPerOffer === to.unitsPerOffer &&
    exchangeMatches(terms, from.selection, to.selection);
}

function exchangeVariants(matrix: OfferMatrix) {
  return matrix.offers.filter(row => row.included && !row.browseOnly).map(row => {
    const selection = matrix.axes.map(axis => ({
      name: axis.label, value: axis.values.find(v => v.id === row.selection[axis.id])?.label.trim() ?? '',
    }));
    return { id: row.id, pricePaisa: offerMoney(row.price), unitsPerOffer: Number(row.unitsPerOffer),
      baseUnit: row.baseUnit, selection, label: selection.map(option => option.value).join(' / ') };
  });
}

export function exchangePairs(answers: ProductDetailAnswers, matrix: OfferMatrix) {
  const choices = exchangeVariants(matrix);
  return choices.map(choice => ({
    from: choice.label, to: choices.filter(other => matchingExchange(answers, choice, other)).map(other => other.label),
  }));
}

export function exchangeOfferIssues(answers: ProductDetailAnswers, matrix: OfferMatrix): ReadinessIssue[] {
  if (answers.exchangeEligible !== 'yes' || promiseIssues(answers).some(issue => issue.field.startsWith('exchange'))) return [];
  // An alternative listing can become available later. Only promised variants need a matching pair here.
  if (answers.exchangeShopProduct === 'yes' && !exchangeFields.some(field => answers[field])) return [];
  if (!matrix.axes.length) return [{ field:'exchangeEligible', code:'invalid',
    reason:'Choose a return and exchange policy in Step 2. This item has no other colour or size.' }];
  for (const field of exchangeFields) {
    const allowed = answers[field];
    if (!allowed) continue;
    const values = exchangeValues(matrix, field);
    // A second axis can stay fixed while the first changes. A real pair is still required below.
    if (allowed === 'all' && values.length === 1 &&
        exchangeFields.some(other => other !== field && answers[other])) continue;
    if (values.length < 2 || Array.isArray(allowed) && (allowed.length < 2 || allowed.some(value => !values.includes(value))))
      return [{field, code:'invalid', reason:'Choose at least two eligible ' + promiseLabels[field].toLowerCase() +
        ' or turn off exchanges in Step 2.'}];
  }
  const choices = exchangeVariants(matrix);
  const possible = choices.some(choice => choices.some(other => matchingExchange(answers, choice, other)));
  return possible ? [] : [{field:'exchangeEligible', code:'invalid', reason:'Add two matching choices at the same price and pack size, or turn off exchanges in Step 2.'}];
}

// Keep hidden answers in the private draft only. Never revive an old promise when the seller selects No.
export function publicPromises(answers: ProductDetailAnswers): ProductDetailAnswers {
  const result: ProductDetailAnswers = {};
  for (const [toggle, fields] of [['warrantyOffered', warrantyFields], ['guaranteeOffered', guaranteeFields],
    ['exchangeEligible', [...exchangeFields,'exchangeShopProduct']]] as const) {
    if (answers[toggle] === 'no') result[toggle] = 'no';
    if (answers[toggle] !== 'yes') continue;
    result[toggle] = 'yes';
    for (const key of fields) if (answers[key] && (key !== 'exchangeShopProduct' || answers[key] === 'yes')) result[key] = answers[key];
  }
  return result;
}

// A different pair elsewhere in the listing cannot promise an exchange for this purchase.
export function purchasedPromises(answers: ProductDetailAnswers, matrix: OfferMatrix, offerId: string) {
  const terms = publicPromises(answers);
  if (terms.exchangeEligible !== 'yes') return terms;
  const choices = exchangeVariants(matrix);
  const selected = choices.find(row => row.id === offerId);
  if (selected) {
    const matches = choices.filter(other => matchingExchange(terms, selected, other));
    for (const field of exchangeFields) {
      const i = selected.selection.findIndex(option => exchangeField(option.name) === field);
      if (i < 0 || !matches.some(match => optionKey(match.selection[i].value) !== optionKey(selected.selection[i].value)))
        delete terms[field];
    }
    if (matches.length || terms.exchangeShopProduct === 'yes') return terms;
  }
  return publicPromises({ ...terms, exchangeEligible: 'no' });
}

export function withPublicPromises(answers: ProductDetailAnswers) {
  const result = {...answers};
  for (const field of promiseFields) delete result[field];
  return Object.assign(result, publicPromises(answers));
}
