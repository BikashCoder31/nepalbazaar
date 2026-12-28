import { promiseFields, warrantyFields, guaranteeFields } from './product-promises';
import { detailText, type CategoryDetailModel, type ProductDetailAnswers, type ReadinessIssue } from './category-fields';
import { offerCount } from './guided-offers';
import { maximumStockCount, offerChoiceName, offerMoney, type OfferMatrix } from './offer-contracts';

export const productSteps = ['Photos', 'About it', 'Price & stock', 'Details & delivery', 'Check & send'] as const;

// The normal review note is retained with the submitted version. Resolve
// photo numbers against that version even if the seller reordered the draft.
export const unrelatedPhotoCorrection = (number: number) =>
  `Photo ${number} shows a different product. Please replace it with a photo of this item.`;

export function flaggedPhotoNumber(note: string) {
  const match = note.match(/\bPhoto (\d+) shows a different product\./i);
  return match ? Number(match[1]) : null;
}

export function usesGuidedProductEditor(workspace: { legacy: unknown; publication: { currentVersionId: string | null } | null } | null) {
  return !workspace?.legacy && !workspace?.publication?.currentVersionId;
}

const aboutFields = new Set([...promiseFields, 'nameEn', 'nameNe', 'descriptionEn', 'descriptionNe', 'category', 'categoryId', 'returnEligible', 'occasionIds']);
const offerFields = new Set(['price', 'compareAtPrice', 'inventoryQuantity', 'sellerSku', 'offers', 'packQuantity', 'offerPhoto']);

export function stepForProductField(field: string) {
  if (field === 'coverImage') return 0;
  if (aboutFields.has(field)) return 1;
  if (offerFields.has(field)) return 2;
  return 3;
}

export function isPendingCategoryPolicy(issue: ReadinessIssue, status: CategoryDetailModel['status']) {
  return status === 'unmapped' && issue.field === 'categoryId' && issue.code === 'policy';
}

export function guidedOfferControlId(offerId: string, part: string) {
  return `studio-offer-${offerId}-${part}`;
}

function* draftStockIssues(matrix: OfferMatrix, { allowMissing = false } = {}): Generator<ReadinessIssue> {
  if (!allowMissing && !matrix.offers.some(offer => offer.included)) {
    yield { field: 'inventoryQuantity', reason: 'Enter a whole number of 1 or more for items ready to sell.', code: 'missing' };
  }
  for (const [index, offer] of matrix.offers.entries()) {
    if (!offer.included || offer.browseOnly || (allowMissing && !offer.stockIntent.trim())) continue;
    const count = offerCount(offer.stockIntent);
    if (count !== null && count > 0 && count <= maximumStockCount) continue;
    const name = offerChoiceName(matrix.axes.map(axis => axis.values.find(value => value.id === offer.selection[axis.id])?.label ?? ''), index);
    const amount = offer.baseUnit !== 'piece' || Number(offer.unitsPerOffer) > 1 ? 'pack' : 'item';
    if (count !== null && count > maximumStockCount) {
      yield { field: 'inventoryQuantity', reason: `${name} can have at most ${maximumStockCount.toLocaleString('en')} ${amount}s.`, code: 'invalid', offerId: offer.id };
      continue;
    }
    const reason = matrix.axes.length
      ? `${name} needs at least 1 ${amount} ready to sell.`
      : `Enter a whole number of 1 or more for ${amount}s ready to sell.`;
    yield { field: 'inventoryQuantity', reason, code: offer.stockIntent ? 'invalid' : 'missing', offerId: offer.id };
  }
}

export function firstDraftStockIssue(matrix: OfferMatrix, options?: { allowMissing?: boolean }): ReadinessIssue | undefined {
  return draftStockIssues(matrix, options).next().value;
}

export function groupProductStepIssues(publication: readonly ReadinessIssue[], photoCount: number, offers: OfferMatrix,
  details?: { categoryStatus: CategoryDetailModel['status']; returnEligibility: string; delivery?: { mode: string; days: string } }) {
  const groups: ReadinessIssue[][] = [[], [], [], []];
  if (photoCount < 3 || photoCount > 8) groups[0].push({
    field: 'coverImage',
    reason: photoCount < 3 ? 'Add at least 3 photos of the actual product.' : 'Keep up to 8 product photos.',
    code: photoCount < 3 ? 'missing' : 'invalid',
  });
  for (const issue of publication) {
    if (issue.field === 'coverImage' || issue.code === 'eligibility' || (details && isPendingCategoryPolicy(issue, details.categoryStatus))) continue;
    if (issue.field === 'compareAtPrice' && issue.offerId) {
      const row = offers.offers.find(item => item.id === issue.offerId);
      const price = row && offerMoney(row.price);
      if (price && row && offerMoney(row.compareAt) !== null) {
        groups[2].push({ ...issue, reason: issue.reason + ` Enter more than NPR ${(price / 100).toLocaleString('en')} or leave it blank.` });
        continue;
      }
    }
    groups[stepForProductField(issue.field)].push(issue);
  }
  if (details && !['yes', 'no'].includes(details.returnEligibility) && !groups[1].some(issue => issue.field === 'returnEligible')) {
    groups[1].push({ field: 'returnEligible', reason: 'Choose what you allow if a buyer changes their mind.', code: 'missing' });
  }
  if (details?.delivery) {
    const { mode, days } = details.delivery;
    if (!['yes','no'].includes(mode)&&!groups[3].some(issue=>issue.field==='madeToOrder')) {
      groups[3].push({ field:'madeToOrder',reason:'Choose Ready now or Made to order.',code:'missing' });
    }
    if ((!/^\d+$/.test(days)||!Number.isSafeInteger(Number(days)))&&!groups[3].some(issue=>issue.field==='preparationDays')) {
      groups[3].push({ field:'preparationDays',reason:'Enter the number of days before you can send the item.',code:days?'invalid':'missing' });
    }
  }
  for (const stock of draftStockIssues(offers)) {
    if (!groups[2].some(issue => issue.reason === stock.reason && issue.offerId === stock.offerId)) groups[2].push(stock);
  }
  return groups;
}

export function firstProductStep(issues: readonly (readonly ReadinessIssue[])[]) {
  const next = issues.findIndex(rows => rows.length > 0);
  return next === -1 ? productSteps.length - 1 : next;
}

export function requiredGuidedProductFields(category: CategoryDetailModel, answers: ProductDetailAnswers) {
  const required = new Set(['coverImage', 'nameEn', 'categoryId', 'descriptionEn', 'returnEligible', 'condition',
    'unitContents', 'packQuantity', 'price', 'inventoryQuantity']);
  for (const rule of category.contract?.publicationRules ?? []) {
    if (!rule.when || detailText(answers, rule.when.field) === rule.when.equals) required.add(rule.field);
    else if (!detailText(answers, rule.when.field)) required.add(rule.when.field);
  }
  if (detailText(answers, 'warrantyOffered') === 'yes') {
    for (const field of warrantyFields) required.add(field);
  }
  if (answers.guaranteeOffered === 'yes') for (const field of guaranteeFields) required.add(field);
  return required;
}
