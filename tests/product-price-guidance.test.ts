import assert from 'node:assert/strict';
import test from 'node:test';
async function guidance(){const path='../lib/products/price-guidance';const api=await import(path).catch(()=>null);assert.equal(typeof api?.calculatePriceGuidance,'function','The price helper must use the actual route calculation.');return api!;}
const scenario={route:'registered',versionId:'fictional-policy',basisPoints:1200,effectiveAt:1,observedAt:2,accepted:false};
void test('a draft can show profit before fees and model an explicitly assumed fee',async()=>{
 const m=await guidance();
 const input={sellingPaisa:50000,costPaisa:25000,targetPaisa:15000,deductions:[{id:'known',label:'Known deduction',amountPaisa:1000}]};
 const before=m.calculateDraftPriceEstimate({...input,assumedFeeBps:null});
 assert.equal(before.profitPaisa,24000);
 assert.equal(before.targetPayoutPaisa,40000);
 assert.equal(before.payoutPaisa,null);
 assert.equal(before.suggestedPricePaisa,null);
 const estimate=m.calculateDraftPriceEstimate({...input,assumedFeeBps:1000});
 assert.equal(estimate.feePaisa,5000);
 assert.equal(estimate.payoutPaisa,44000);
 assert.equal(estimate.profitPaisa,19000);
 assert.equal(estimate.suggestedPricePaisa,45600);
 assert.equal(m.calculateDraftPriceEstimate({...input,assumedFeeBps:0}).payoutPaisa,49000);
 const unset=m.calculateDraftPriceEstimate({...input,sellingPaisa:null,assumedFeeBps:1000});
 assert.equal(unset.profitPaisa,null);
 assert.equal(unset.suggestedPricePaisa,45600);
 assert.throws(()=>m.calculateDraftPriceEstimate({...input,assumedFeeBps:10000}),/99.99/);
});
void test('price guidance separates selling fee, known deductions, optional zero and unknown cost',async()=>{const m=await guidance(),input={sellingPaisa:100000,scenario,costPaisa:60000,targetPaisa:null,deductions:[]};const estimate=m.calculatePriceGuidance(input);assert.equal(estimate.feePaisa,12000);assert.equal(estimate.afterFeePaisa,88000);assert.equal(estimate.profitPaisa,28000);assert.equal(estimate.acceptanceRequired,true);assert.equal(m.calculatePriceGuidance({...input,costPaisa:null}).profitPaisa,null);assert.equal(m.calculatePriceGuidance({...input,costPaisa:0}).profitPaisa,88000);const deducted=m.calculatePriceGuidance({...input,deductions:[{id:'known',label:'Recorded known deduction',amountPaisa:500}]});assert.equal(deducted.afterFeePaisa,88000);assert.equal(deducted.afterKnownDeductionsPaisa,87500);assert.equal(deducted.profitPaisa,27500);});
void test('target suggestion rounds through the canonical route calculation and never promises an unmet target',async()=>{const m=await guidance(),result=m.suggestTargetPrice({scenario,costPaisa:60000,targetPaisa:40000,deductions:[],incrementPaisa:100});assert.equal(result.sellingPaisa,113700);assert.equal(result.estimate.feePaisa,13644);assert.equal(result.estimate.profitPaisa,40056);assert.ok(m.calculatePriceGuidance({sellingPaisa:113600,scenario,costPaisa:60000,targetPaisa:40000,deductions:[]}).profitPaisa<40000);});
void test('managed route uses its own calculation and missing or fixed-source retail estimates do not fabricate fees',async()=>{const m=await guidance(),input={sellingPaisa:100000,costPaisa:null,targetPaisa:null,deductions:[]};assert.equal(m.calculatePriceGuidance({...input,scenario:{...scenario,route:'sale_linked'}}).feePaisa,12000);assert.equal(m.calculatePriceGuidance({...input,scenario:null}).state,'unavailable');const fixed={...scenario,route:'fixed_supplier',agreedSupplierPaisa:null};assert.equal(m.calculatePriceGuidance({...input,scenario:fixed}).feePaisa,null);assert.throws(()=>m.suggestTargetPrice({scenario:fixed,costPaisa:60000,targetPaisa:40000,deductions:[],incrementPaisa:100}));});
void test('discount suggestion changes only selling price and public projection excludes private inputs',async()=>{const m=await guidance();assert.equal(m.priceFromDiscount(150000,'25'),112500);assert.throws(()=>m.priceFromDiscount(150000,'100'));assert.throws(()=>m.priceFromDiscount(150000,'0'));const input={offerId:'offer-a',versionId:'version-a',physicalIdentity:'one-piece',sellingPaisa:120000,compareAtPaisa:150000,reference:{approved:true,offerId:'offer-a',versionId:'version-a',physicalIdentity:'one-piece',sellingPaisa:120000,compareAtPaisa:150000},costPaisa:80000,targetPaisa:40000};assert.deepEqual(m.publicPricePreview(input),{offerId:'offer-a',sellingPaisa:120000,compareAtPaisa:150000,savings:{label:'20% off',savedPaisa:30000}});for(const change of [{offerId:'offer-b'},{sellingPaisa:110000},{versionId:'version-b'},{physicalIdentity:'two-pieces'}])assert.equal(m.publicPricePreview({...input,...change}).compareAtPaisa,null);});
