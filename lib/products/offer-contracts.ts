import type {ReadinessIssue} from './category-fields';
import { isPackedWeightGrams, packedWeightRange } from '../shipping/packed-weight';

/** Public offer facts only. Draft prices/counts stay strings until an explicit action validates them. */
export interface OfferAxis {id:string;label:string;values:{id:string;label:string}[]}
export interface OfferDraft {id:string;selection:Record<string,string>;price:string;compareAt:string;sku:string;mediaId:string|null;stockFamilyKey:string;baseUnit:'piece'|'gram'|'millilitre';unitsPerOffer:string;included:boolean;browseOnly:boolean;stockIntent:string;packedWeightGrams?:number|null}
/** Grams for the whole sellable pack. Unset choices use the shared measurement. */
export function offerPackedWeightGrams(offer: Pick<OfferDraft,'packedWeightGrams'>, sharedGrams?: number|null) {
 const grams = offer.packedWeightGrams ?? sharedGrams;
 return isPackedWeightGrams(grams) ? grams : null;
}
export const maximumOfferOptionTypes = 3;
export const maximumStockCount = 1_000_000_000;
export const minimumOfferReasonLength = 10;
export const maximumOfferReasonLength = 1000;
export const validOfferReason = (value:unknown):value is string =>
 typeof value==='string' && value.trim().length>=minimumOfferReasonLength && value.length<=maximumOfferReasonLength;
export interface OfferMatrix {axes:OfferAxis[];offers:OfferDraft[]}
export function packedWeightIssue(matrix: OfferMatrix, shared: number|null|undefined, maxGrams: number) {
 const range = `Enter the packed weight of one item or pack, from 0.05 to ${maxGrams/1000} kg.`;
 const included = matrix.offers.filter(offer => offer.included);
 if ((shared != null && (!isPackedWeightGrams(shared) || shared > maxGrams)) || (!included.length && shared == null))
  return `Open Details & delivery. ${range}`;
 for (const [index, offer] of included.entries()) {
  const grams = offerPackedWeightGrams(offer,shared);
  if (grams !== null && grams <= maxGrams) continue;
  const labels = matrix.axes.flatMap(axis => axis.values.find(option => option.id===offer.selection[axis.id])?.label ?? []);
  return `${offerChoiceName(labels,index)}. ${range}`;
 }
 return null;
}
/** Only an explicit seller confirmation may turn these saved counts into inventory. */
export function initialStockPlan(matrix:OfferMatrix) {
 const rows=matrix.offers.filter(row=>row.included&&!row.browseOnly);
 if(!rows.length || rows.some(row=>!/^\d+$/.test(row.stockIntent)||Number(row.stockIntent)<1||Number(row.stockIntent)>maximumStockCount))return null;
 return rows.map(row=>({
  offerId:row.id,
  label:matrix.axes.map(axis=>axis.values.find(choice=>choice.id===row.selection[axis.id])?.label).filter(Boolean).join(' · ') || row.sku || 'Standard option',
  available:Number(row.stockIntent),units:Number(row.unitsPerOffer),unit:row.baseUnit,
 }));
}
export class OfferError extends Error {constructor(message:string,readonly status=409){super(message);}}
export function offerMoney(raw:string):number|null{if(!/^\d+(?:\.\d{1,2})?$/.test(raw))return null;const [whole,fraction='']=raw.split('.');const value=Number(whole+fraction.padEnd(2,'0'));return Number.isSafeInteger(value)&&value>0?value:null;}
export function offerPriceErrors(offer:Pick<OfferDraft,'included'|'price'|'compareAt'>){
 const errors:{price?:string;compareAt?:string}={};
 if(!offer.included)return errors;
 const price=offerMoney(offer.price);
 if(price===null)errors.price=offer.price===''?'Enter a selling price.':'Enter a selling price above 0, like 850 or 850.50. Leave out spaces and commas.';
 if(offer.compareAt!==''){
  const comparison=offerMoney(offer.compareAt);
  if(comparison===null)errors.compareAt='Enter a price before discount above 0, like 950 or 950.50, or leave it blank.';
  else if(price!==null&&comparison<=price)errors.compareAt='Price before discount must be higher than your selling price.';
 }
 return errors;
}
const normalized=(value:string)=>value.normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase('en');
const identity=(value:unknown)=>validOfferId(value);
export const validOfferId=(value:unknown):value is string=>typeof value==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,159}$/.test(value);
export const isOfferLabel=(value:unknown)=>typeof value==='string'&&value.trim().length>0&&value.length<=160&&!/[<>\p{Cc}]/u.test(value);
/** Limits are publication limits, never a reason to truncate an existing bounded private draft. */
export function retainOfferMatrix(raw:unknown):OfferMatrix{
 if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new OfferError('Keep a structured offer draft.',400);
 const matrix=raw as OfferMatrix;if(Object.keys(matrix).some(key=>!['axes','offers'].includes(key))||!Array.isArray(matrix.axes)||!Array.isArray(matrix.offers)||matrix.axes.length>10||matrix.offers.length>500||JSON.stringify(matrix).length>500000)throw new OfferError('Keep this oversized draft locally and request help; it exceeds the safe saved-draft size.',413);
 for(const axis of matrix.axes)if(!axis||!identity(axis.id)||typeof axis.label!=='string'||axis.label.length>160||!Array.isArray(axis.values)||axis.values.length>200||Object.keys(axis).some(key=>!['id','label','values'].includes(key))||axis.values.some(value=>!value||!identity(value.id)||typeof value.label!=='string'||value.label.length>160||Object.keys(value).some(key=>!['id','label'].includes(key))))throw new OfferError('Use bounded option identities and labels.',400);
 const allowed=['id','selection','price','compareAt','sku','mediaId','stockFamilyKey','baseUnit','unitsPerOffer','included','browseOnly','stockIntent','packedWeightGrams'];
 for(const offer of matrix.offers)if(offer?.packedWeightGrams!=null&&!isPackedWeightGrams(offer.packedWeightGrams))throw new OfferError(packedWeightRange,400);
 for(const offer of matrix.offers){if(!offer||!identity(offer.id)||Object.keys(offer).some(key=>!allowed.includes(key))||!offer.selection||typeof offer.selection!=='object'||Array.isArray(offer.selection)||Object.keys(offer.selection).length>10||Object.entries(offer.selection).some(([key,value])=>!identity(key)||value!==''&&!identity(value))||['price','compareAt','sku','stockFamilyKey','baseUnit','unitsPerOffer','stockIntent'].some(key=>{const value=offer[key as keyof OfferDraft];return typeof value!=='string'||value.length>200;})||typeof offer.included!=='boolean'||typeof offer.browseOnly!=='boolean'||!(offer.mediaId===null||identity(offer.mediaId)))throw new OfferError('Use supported bounded public offer fields. Private cost and targets do not belong in an offer matrix.',400);}
 return structuredClone(matrix);
}
export function validateOfferMatrix(raw:unknown){
 const matrix=retainOfferMatrix(raw),issues:string[]=[],included=matrix.offers.filter(offer=>offer.included),axisIds=new Set<string>(),axisLabels=new Set<string>();
 if(matrix.axes.length>maximumOfferOptionTypes)issues.push('Use at most three option types. All entries are retained for help.');if(included.length<1||included.length>100)issues.push('Choose between one and 100 included offers; paused, browse-only and zero-stock offers still count.');
 for(const axis of matrix.axes){if(!isOfferLabel(axis.label)||axisIds.has(axis.id)||axisLabels.has(normalized(axis.label)))issues.push('Each option type needs a distinct meaningful name and identity.');axisIds.add(axis.id);axisLabels.add(normalized(axis.label));const ids=new Set<string>(),labels=new Set<string>();for(const value of axis.values){if(!isOfferLabel(value.label)||ids.has(value.id)||labels.has(normalized(value.label)))issues.push('Equivalent option values cannot create separate stock pools.');ids.add(value.id);labels.add(normalized(value.label));}}
 let selectionIssue:ReadinessIssue|undefined;
 const priceIssues:ReadinessIssue[]=[];
 const ids=new Set<string>(),combinations=new Set<string>();
 for(const [index,offer] of matrix.offers.entries()){
  if(!offer.included)continue;
  if(ids.has(offer.id))issues.push('Each included offer needs its own stable identity.');
  ids.add(offer.id);
  const values=matrix.axes.map(axis=>axis.values.find(value=>value.id===offer.selection[axis.id]));
  if(!selectionIssue&&(values.some(value=>!value)||Object.keys(offer.selection).length!==matrix.axes.length)){
   const missing=matrix.axes.filter((_,axisIndex)=>!values[axisIndex]);
   const name=offerChoiceName(values.flatMap(value=>value?.label?[value.label]:[]),index);
   const needed=new Intl.ListFormat('en').format(missing.map(axis=>axis.label||'a choice name'));
   const reason=missing.length?`${name} still needs ${needed}.`:`Check the options selected for ${name}.`;
   selectionIssue={field:'offers',reason,code:missing.length?'missing':'invalid',offerId:offer.id,optionId:missing[0]?.id};
   issues.push(reason);
  }
  const key=values.map(value=>normalized(value?.label??'')).join('\u001f');
  if(combinations.has(key))issues.push('Equivalent combinations cannot create a second stock pool.');
  combinations.add(key);
  const errors=offerPriceErrors(offer);
  for(const part of ['price','compareAt'] as const){
   if(!errors[part])continue;
   const name=offerChoiceName(values.flatMap(value=>value?.label?[value.label]:[]),index);
   const reason=`${name}. ${errors[part]}`;
   priceIssues.push({field:part==='price'?'price':'compareAtPrice',reason,code:offer[part]===''?'missing':'invalid',offerId:offer.id});
   issues.push(reason);
  }
  if(offer.sku!==''&&(!isOfferLabel(offer.sku)||offer.sku.length>80)||!isOfferLabel(offer.stockFamilyKey)||!['piece','gram','millilitre'].includes(offer.baseUnit)||!/^\d+$/.test(offer.unitsPerOffer)||!Number.isSafeInteger(Number(offer.unitsPerOffer))||Number(offer.unitsPerOffer)<1)issues.push('Each offer needs an exact physical unit/pack meaning and a valid seller stock code when stated.');
 }
 return {matrix,includedCount:included.length,publishable:issues.length===0,issues:[...new Set(issues)],selectionIssue,priceIssues};
}
export function offerChoiceName(labels:readonly string[],index:number){
 const details=labels.filter(Boolean).join(' · ');
 return `Choice ${index+1}${details?` (${details})`:''}`;
}
export function offerPublicationIssues(checked:ReturnType<typeof validateOfferMatrix>):ReadinessIssue[]{
 const byReason=new Map(checked.priceIssues.map(issue=>[issue.reason,issue]));
 if(checked.selectionIssue)byReason.set(checked.selectionIssue.reason,checked.selectionIssue);
 return checked.issues.map(reason=>byReason.get(reason)??{field:'offers',reason,code:'invalid'});
}
export function physicalOfferIdentity(offer:OfferDraft){return JSON.stringify({selection:Object.fromEntries(Object.entries(offer.selection).sort(([a],[b])=>a.localeCompare(b))),stockFamilyKey:offer.stockFamilyKey,baseUnit:offer.baseUnit,unitsPerOffer:Number(offer.unitsPerOffer)});}
