import {calculateSellerCommissionPaisa,roundHalfUpRatio} from '../marketplace/policy';
import {calculateManagedSaleLinkedAmounts} from '../managed-makers/settlement';
import {productSavings} from './discount';

export type PriceScenario={route:'registered'|'sale_linked';versionId:string;basisPoints:number;effectiveAt:number;observedAt:number;accepted:boolean}|{route:'fixed_supplier';versionId:string;effectiveAt:number;observedAt:number;accepted:boolean;agreedSupplierPaisa:number|null};
export interface KnownPriceDeduction{id:string;label:string;amountPaisa:number}
export interface PriceGuidanceInput{sellingPaisa:number;scenario:PriceScenario|null;costPaisa:number|null;targetPaisa:number|null;deductions:readonly KnownPriceDeduction[]}
const max=BigInt(Number.MAX_SAFE_INTEGER);
function money(value:number,positive=false){if(!Number.isSafeInteger(value)||value<(positive?1:0))throw new RangeError('Use supported nonnegative integer paisa.');return value;}
function exact(value:bigint){if(value>max||value< -max)throw new RangeError('This estimate exceeds supported money precision.');return Number(value);}
export function optionalPrivateMoney(raw:string){if(raw==='')return null;if(!/^\d+(?:\.\d{1,2})?$/.test(raw))throw new RangeError('Enter a nonnegative NPR amount with at most two decimal places.');const [whole,fraction='']=raw.split('.');return money(Number(whole+fraction.padEnd(2,'0')));}
function checkedDeductions(rows:readonly KnownPriceDeduction[]) {
 if(rows.length>20||new Set(rows.map(item=>item.id)).size!==rows.length)throw new RangeError('Keep known deductions separate and do not count one twice.');
 const deductions=rows.map(item=>({id:item.id,label:item.label,amountPaisa:money(item.amountPaisa)}));
 const deducted=deductions.reduce((sum,item)=>sum+BigInt(item.amountPaisa),BigInt(0));
 exact(deducted);
 return {deductions,deducted};
}
export function calculatePriceGuidance(input:PriceGuidanceInput){
 money(input.sellingPaisa,true);if(input.costPaisa!==null)money(input.costPaisa);if(input.targetPaisa!==null)money(input.targetPaisa);
 const {deductions,deducted}=checkedDeductions(input.deductions);
 const unavailable={state:'unavailable' as const,feePaisa:null,afterFeePaisa:null,afterKnownDeductionsPaisa:null,profitPaisa:null,belowTarget:null,acceptanceRequired:false,scenario:input.scenario,deductions};
 const scenario=input.scenario;if(!scenario)return unavailable;
 if(!['registered','sale_linked','fixed_supplier'].includes(scenario.route)||!scenario.versionId||!Number.isSafeInteger(scenario.effectiveAt)||scenario.effectiveAt<0||!Number.isSafeInteger(scenario.observedAt)||scenario.observedAt<0||typeof scenario.accepted!=='boolean')throw new RangeError('Use an identified authoritative pricing scenario.');
 if(scenario.route==='fixed_supplier'){if(scenario.agreedSupplierPaisa!==null)money(scenario.agreedSupplierPaisa);return {...unavailable,state:'fixed_supplier' as const,agreedSupplierPaisa:scenario.agreedSupplierPaisa};}
 const feePaisa=scenario.route==='registered'?calculateSellerCommissionPaisa(input.sellingPaisa,scenario.basisPoints):calculateManagedSaleLinkedAmounts({eligibleBasePaisa:input.sellingPaisa,platformRetentionBps:scenario.basisPoints}).platformRetainedPaisa;
 const afterFeePaisa=input.sellingPaisa-feePaisa,afterKnownDeductionsPaisa=exact(BigInt(afterFeePaisa)-deducted),profitPaisa=input.costPaisa===null?null:exact(BigInt(afterKnownDeductionsPaisa)-BigInt(input.costPaisa));
 return {state:'estimated' as const,sellingPaisa:input.sellingPaisa,feePaisa,afterFeePaisa,afterKnownDeductionsPaisa,profitPaisa,belowTarget:profitPaisa!==null&&input.targetPaisa!==null?profitPaisa<input.targetPaisa:null,acceptanceRequired:!scenario.accepted,scenario,deductions};
}
/** Evaluate rounded fees at each candidate price so the minimum really meets the target. */
function minimumPrice(targetPaisa:number, incrementPaisa:number, atPrice:(sellingPaisa:number)=>number) {
 const increment=BigInt(incrementPaisa);
 let low=BigInt(1),high=max/increment;
 const evaluate=(units:bigint)=>atPrice(Number(units*increment));
 if(evaluate(high)<targetPaisa)throw new RangeError('No supported price reaches this target under the selected scenario.');
 while(low<high){const middle=(low+high)/BigInt(2);if(evaluate(middle)>=targetPaisa)high=middle;else low=middle+BigInt(1);}
 return Number(low*increment);
}
export function suggestTargetPrice(input:Omit<PriceGuidanceInput,'sellingPaisa'> & {incrementPaisa:number}){
 money(input.incrementPaisa,true);if(input.costPaisa===null||input.targetPaisa===null||!input.scenario||input.scenario.route==='fixed_supplier'||input.scenario.basisPoints===10000)throw new RangeError('A supported percentage scenario, entered cost and target are required.');
 money(input.costPaisa);money(input.targetPaisa);
 const evaluate=(sellingPaisa:number)=>calculatePriceGuidance({...input,sellingPaisa});
 const sellingPaisa=minimumPrice(input.targetPaisa,input.incrementPaisa,price=>evaluate(price).profitPaisa??-1);
 return {sellingPaisa,estimate:evaluate(sellingPaisa)};
}

/** Seller-entered assumptions support pricing plans independently of the seller's payout terms. */
export function calculateDraftPriceEstimate(input:Omit<PriceGuidanceInput,'scenario'|'sellingPaisa'> & {
 sellingPaisa:number|null;assumedFeeBps:number|null;
}){
 const {sellingPaisa,costPaisa,targetPaisa,assumedFeeBps}=input;
 if(sellingPaisa!==null)money(sellingPaisa,true);
 if(costPaisa!==null)money(costPaisa);
 if(targetPaisa!==null)money(targetPaisa);
 if(assumedFeeBps!==null&&(!Number.isInteger(assumedFeeBps)||assumedFeeBps<0||assumedFeeBps>=10000)){
  throw new RangeError('Enter an assumed fee from 0% to 99.99%.');
 }
 const {deductions,deducted}=checkedDeductions(input.deductions);
 const feePaisa=sellingPaisa!==null&&assumedFeeBps!==null?calculateSellerCommissionPaisa(sellingPaisa,assumedFeeBps):null;
 const proceeds=sellingPaisa===null?null:BigInt(sellingPaisa)-BigInt(feePaisa??0)-deducted;
 const profitPaisa=proceeds===null||costPaisa===null?null:exact(proceeds-BigInt(costPaisa));
 const targetPayoutPaisa=costPaisa===null||targetPaisa===null?null:exact(BigInt(costPaisa)+BigInt(targetPaisa));
 const suggestedPricePaisa=targetPayoutPaisa!==null&&assumedFeeBps!==null
  ? minimumPrice(targetPayoutPaisa,100,price=>exact(BigInt(price)-BigInt(calculateSellerCommissionPaisa(price,assumedFeeBps))-deducted))
  : null;
 return {feePaisa,payoutPaisa:proceeds!==null&&feePaisa!==null?exact(proceeds):null,profitPaisa,targetPayoutPaisa,suggestedPricePaisa,deductions};
}
export function priceFromDiscount(originalPaisa:number,percentage:string){
 money(originalPaisa,true);if(!/^\d+(?:\.\d{1,2})?$/.test(percentage))throw new RangeError('Use a percentage above zero and below 100.');const basis=optionalPrivateMoney(percentage)!;if(basis<=0||basis>=10000)throw new RangeError('Use a percentage above zero and below 100.');return money(roundHalfUpRatio(originalPaisa,10000-basis,10000),true);
}
/** Explicit allowlist. This projection can never carry calculator costs, targets or policy details. */
export function publicPricePreview(input:{offerId:string;versionId:string;physicalIdentity:string;sellingPaisa:number|null;compareAtPaisa:number|null;reference:{approved:boolean;offerId:string;versionId:string;physicalIdentity:string;sellingPaisa:number;compareAtPaisa:number}|null}){
 const selling=typeof input.sellingPaisa==='number'&&Number.isSafeInteger(input.sellingPaisa)&&input.sellingPaisa>0?input.sellingPaisa:null;
 const proof=input.reference,savings=selling!==null&&proof?.approved&&proof.offerId===input.offerId&&proof.versionId===input.versionId&&proof.physicalIdentity===input.physicalIdentity&&proof.sellingPaisa===selling&&proof.compareAtPaisa===input.compareAtPaisa?productSavings(selling,input.compareAtPaisa):null;
 return {offerId:input.offerId,sellingPaisa:selling,compareAtPaisa:savings?input.compareAtPaisa:null,savings};
}
