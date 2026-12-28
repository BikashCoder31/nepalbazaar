import { productDateRange, type ProductDetailAnswers, type ProductDetailKey } from './category-fields';
import { giftOccasionIssue } from './gift-occasion-policy';
import { isOfferLabel, offerPriceErrors, type OfferMatrix } from './offer-contracts';
import { exchangeOfferIssues, promiseIssues } from './product-promises';

export const policyKeys = ['returnEligible','exchangeEligible','exchangeShopProduct','exchangeColours','exchangeSizes'] as const;
export const binaryDetails = new Set<ProductDetailKey>(['fitDependent','activeDevice','warrantyOffered','guaranteeOffered','madeToOrder']);
export const separateDetails = new Set<ProductDetailKey>(['inventoryQuantity','price','compareAtPrice','sellerSku','coverImage']);
export type OfferEdit = {id:string; price?:string; sku?:string};
export type Correction = {
  answers?: ProductDetailAnswers;
  categoryId?: string | null;
  offerEdits?: OfferEdit[];
  coverId?: string;
};
type Original = {answers:ProductDetailAnswers; offers:OfferMatrix; mediaIds:string[]; categoryId:string|null};

// A correction is a list of individual edits. Keep all other draft values, including
// newer options, stock counts, prices, attached files and private fields.
export function correctedOffers(matrix: OfferMatrix, edits?: OfferEdit[]): OfferMatrix {
  if (!edits?.length) return matrix;
  const byId = new Map(edits.map(edit=>[edit.id,edit]));
  return {...matrix,offers:matrix.offers.map(row=>{
    const edit=byId.get(row.id);
    return edit ? {...row, ...edit} : row;
  })};
}

export function withCover(ids:string[],coverId?:string) {
  return coverId && ids.includes(coverId) ? [coverId,...ids.filter(id=>id!==coverId)] : ids;
}

// Never copy an unchanged field from an earlier submission into a newer draft.
export function includesUnchangedDetails(original:Original,patch:Correction) {
  return Object.entries(patch.answers??{}).some(([key,value])=>
    JSON.stringify(original.answers[key as ProductDetailKey]??'')===JSON.stringify(value))||
    ('categoryId' in patch&&patch.categoryId===original.categoryId)||
    (!!patch.coverId&&patch.coverId===original.mediaIds[0])||
    patch.offerEdits?.some(edit=>{
      const saved=original.offers.offers.find(offer=>offer.id===edit.id);
      return (edit.price!==undefined&&saved?.price===edit.price)||(edit.sku!==undefined&&saved?.sku===edit.sku);
    });
}

export function correctionIssue(original:Original,patch:Correction) {
  const answers={...original.answers,...patch.answers};
  const changed=Object.keys(patch.answers??{}) as ProductDetailKey[];
  for(const key of changed) {
    const value=answers[key];
    if(separateDetails.has(key))return 'Use the separate tools for photos, prices, stock and shipping.';
    if(typeof value==='string' && !value.trim() && !['exchangeColours','exchangeSizes','exchangeShopProduct'].includes(key))
      return 'Enter a new value or undo the change to keep the saved detail.';
    if(Array.isArray(value)&&!['exchangeColours','exchangeSizes','occasionIds'].includes(key))return 'Enter one value for each detail.';
    if(binaryDetails.has(key)&&value!=='yes'&&value!=='no')return 'Choose Yes or No.';
    if(key==='condition'&&value!=='new')return 'Only new items can be listed.';
    if(key==='packQuantity'&&!/^[1-9]\d*$/.test(String(value)))return 'Enter the number of pieces in each pack.';
    if(key==='preparationDays'&&!/^\d+$/.test(String(value)))return 'Use whole days for preparation time.';
    if(key==='occasionIds'&&giftOccasionIssue(value))return giftOccasionIssue(value);
  }
  const dates=productDateRange(answers);
  if(changed.includes('manufacturedAt')||changed.includes('expiresAt')){
    if(changed.includes('manufacturedAt')&&!dates.madeOn||changed.includes('expiresAt')&&!dates.useBefore)
      return 'Choose a valid date.';
    if(dates.reversed)return 'Check the dates. The expiry date must be on or after the date it was made.';
  }
  if('categoryId' in patch && !patch.categoryId)return 'Choose a category.';
  if(patch.coverId!==undefined&&!original.mediaIds.includes(patch.coverId))return 'Pick a photo the seller shared for this product.';
  const offers=correctedOffers(original.offers,patch.offerEdits);
  for(const edit of patch.offerEdits??[]){
    const row=offers.offers.find(o=>o.id===edit.id&&o.included);
    if(!row)return 'This option has changed. Check the latest product with the seller.';
    if(edit.sku!==undefined&&(!isOfferLabel(edit.sku)||edit.sku.length>80))return 'Enter a stock code of 1 to 80 characters.';
    if(edit.price!==undefined) {
      const issues=offerPriceErrors(row);
      if(issues.price||issues.compareAt)return issues.price||issues.compareAt;
    }
  }
  if(changed.some(key=>key.startsWith('exchange')||key==='returnEligible')||patch.offerEdits?.some(edit=>edit.price!==undefined)) {
    const issue=promiseIssues(answers).find(item=>item.field.startsWith('exchange')||item.field==='returnEligible')??exchangeOfferIssues(answers,offers)[0];
    if(issue)return issue.reason;
    if(answers.exchangeEligible!=='yes'&&changed.some(key=>key.startsWith('exchange')&&key!=='exchangeEligible'&&answers[key]&&answers[key]!=='no'))
      return 'Choose an exchange policy before choosing which exchanges to allow.';
  }
  for(const prefix of ['warranty','guarantee'])if(changed.some(key=>key.startsWith(prefix))){
    const issue=promiseIssues(answers).find(item=>item.field.startsWith(prefix));
    if(issue)return issue.reason;
  }
  return null;
}
