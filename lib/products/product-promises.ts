import type { ProductDetailAnswers, ProductDetailKey, ReadinessIssue } from './category-fields';
import type { OfferMatrix } from './offer-contracts';

export const warrantyFields = ['warrantyProvider', 'warrantyDuration', 'warrantyCoverage', 'warrantyTerms'] as const;
export const guaranteeFields = ['guaranteeDuration', 'guaranteePromise'] as const;
export const exchangeFields = ['exchangeColours', 'exchangeSizes'] as const;
export const promiseFields = ['exchangeEligible', ...exchangeFields, 'warrantyOffered', ...warrantyFields,
  'guaranteeOffered', ...guaranteeFields] as const;
export const promiseLabels = {
  warrantyProvider: 'Who gives the warranty', warrantyDuration: 'Warranty length', warrantyCoverage: 'What it covers',
  warrantyTerms: 'How to claim it', guaranteeDuration: 'Guarantee length', guaranteePromise: 'What you promise',
  exchangeColours: 'Colours', exchangeSizes: 'Sizes',
} as const;

export function promiseIssues(answers: ProductDetailAnswers): ReadinessIssue[] {
  const issues: ReadinessIssue[] = [];
  const issue = (field: ProductDetailKey, reason: string) => issues.push({field, reason, code:'invalid'});
  for (const field of ['returnEligible','exchangeEligible','warrantyOffered','guaranteeOffered'] as const) {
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
    if (!exchangeFields.some(field => answers[field] === 'all' || Array.isArray(answers[field]) && answers[field].length))
      issue('exchangeEligible', 'Choose which colours or sizes buyers can exchange.');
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

export function exchangeOfferIssues(answers: ProductDetailAnswers, matrix: OfferMatrix): ReadinessIssue[] {
  if (answers.exchangeEligible !== 'yes' || promiseIssues(answers).some(issue => issue.field.startsWith('exchange'))) return [];
  for (const field of exchangeFields) {
    const allowed = answers[field];
    if (!allowed) continue;
    const values = exchangeValues(matrix, field);
    if (values.length < 2 || Array.isArray(allowed) && (allowed.length < 2 || allowed.some(value => !values.includes(value))))
      return [{field:'offers', code:'invalid', reason:'Add at least two eligible ' + promiseLabels[field].toLowerCase() +
        ' in Price & stock, or change your exchange choices in Step 2.'}];
  }
  const choices = matrix.offers.filter(row => row.included && !row.browseOnly).map(row => ({
    row, selection: matrix.axes.map(axis => ({name:axis.label, value:axis.values.find(v => v.id === row.selection[axis.id])?.label ?? ''})),
  }));
  const possible = choices.some(({row,selection}) => choices.some(other =>
    Number(row.price) === Number(other.row.price) && row.baseUnit === other.row.baseUnit &&
    Number(row.unitsPerOffer) === Number(other.row.unitsPerOffer) && exchangeMatches(answers, selection, other.selection)));
  return possible ? [] : [{field:'offers', code:'invalid', reason:'Add two matching choices at the same price and pack size, or turn off exchanges in Step 2.'}];
}

// Keep hidden answers in the private draft only. Never revive an old promise when the seller selects No.
export function publicPromises(answers: ProductDetailAnswers): ProductDetailAnswers {
  const result: ProductDetailAnswers = {};
  for (const [toggle, fields] of [['warrantyOffered', warrantyFields], ['guaranteeOffered', guaranteeFields],
    ['exchangeEligible', exchangeFields]] as const) {
    if (answers[toggle] === 'no') result[toggle] = 'no';
    if (answers[toggle] !== 'yes') continue;
    result[toggle] = 'yes';
    for (const key of fields) if (answers[key]) result[key] = answers[key];
  }
  return result;
}

export function withPublicPromises(answers: ProductDetailAnswers) {
  const result = {...answers};
  for (const field of promiseFields) delete result[field];
  return Object.assign(result, publicPromises(answers));
}
