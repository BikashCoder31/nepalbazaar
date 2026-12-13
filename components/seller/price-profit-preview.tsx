"use client";
import {useCallback,useEffect,useLayoutEffect,useRef,useState} from 'react';
import {calculateDraftPriceEstimate,calculatePriceGuidance,optionalPrivateMoney,suggestTargetPrice,type KnownPriceDeduction,type PriceScenario} from '@/lib/products/price-guidance';
import type {PricingSubject} from '@/lib/products/private-price-inputs';
import {useDenyProductScope} from '@/components/products/product-scope-boundary';
import {ACTOR_INTENT_HEADER} from '@/lib/http/actor-intent';
type SaveRequest={subject:PricingSubject;cost:string;target:string;requestId:string;expectedRevision:string|null};
type Pending={request:SaveRequest;wire:string};
type Sources={current:PriceScenario|null;upcoming:PriceScenario[];message:string|null;fixedSupplier:boolean};
type SavedInputs={cost:string;target:string;revision:number|null};
type ReadResponse=Sources&{inputs:SavedInputs};
type Entry={cost:string;target:string;assumedFee:string;revision:string|null;loaded:boolean;savedCost:string;savedTarget:string;pending:Pending|null;saving:boolean;status:string;sources:Sources;selected:string|null;comparison:SavedInputs|null};
const empty=():Entry=>({cost:'',target:'',assumedFee:'',revision:null,loaded:false,savedCost:'',savedTarget:'',pending:null,saving:false,status:'Loading private helper…',sources:{current:null,upcoming:[],message:null,fixedSupplier:false},selected:null,comparison:null});
const object=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
function priceScenario(value:unknown):value is PriceScenario{if(!object(value)||typeof value.versionId!=='string'||!value.versionId||!Number.isSafeInteger(value.effectiveAt)||Number(value.effectiveAt)<0||!Number.isSafeInteger(value.observedAt)||Number(value.observedAt)<0||typeof value.accepted!=='boolean')return false;return value.route==='fixed_supplier'?(value.agreedSupplierPaisa===null||Number.isSafeInteger(value.agreedSupplierPaisa)&&Number(value.agreedSupplierPaisa)>=0):(value.route==='registered'||value.route==='sale_linked')&&Number.isSafeInteger(value.basisPoints)&&Number(value.basisPoints)>=0&&Number(value.basisPoints)<=10000;}
function readResponse(value:unknown):ReadResponse|null{if(!object(value)||!object(value.inputs)||typeof value.inputs.cost!=='string'||value.inputs.cost.length>100||typeof value.inputs.target!=='string'||value.inputs.target.length>100||value.inputs.revision!==null&&(!Number.isSafeInteger(value.inputs.revision)||Number(value.inputs.revision)<0)||value.current!==null&&!priceScenario(value.current)||!Array.isArray(value.upcoming)||!value.upcoming.every(priceScenario)||value.message!==null&&typeof value.message!=='string'||value.fixedSupplier!==undefined&&typeof value.fixedSupplier!=='boolean')return null;return{inputs:{cost:value.inputs.cost,target:value.inputs.target,revision:value.inputs.revision===null?null:Number(value.inputs.revision)},current:value.current===null?null:value.current as PriceScenario,upcoming:value.upcoming,message:value.message,fixedSupplier:value.fixedSupplier===true};}
const npr=(amount:number)=>new Intl.NumberFormat('en-NP',{style:'currency',currency:'NPR'}).format(amount/100);
type Props={actorId:string;subject:PricingSubject;sellingPrice:string;knownDeductions?:readonly KnownPriceDeduction[];onUsePrice:(paisa:number)=>void};
/** Actor-owned RAM preserves each offer's unfinished private inputs and original
 * wire. Public drafts, browser storage and customer previews never receive them. */
export function PriceProfitPreview(props:Props){return <ScopedPriceProfitPreview key={props.actorId} {...props}/>;}
function ScopedPriceProfitPreview({actorId,subject,sellingPrice,knownDeductions=[],onUsePrice}:Props){
 const key=JSON.stringify(subject),query=new URLSearchParams({kind:subject.kind,id:subject.id,offerId:subject.offerId}).toString(),[entries,setEntries]=useState<Record<string,Entry>>({}),[denied,setDenied]=useState(false),[inflightCount,setInflightCount]=useState(0),touched=useRef(new Set<string>()),scope=useRef<object|null>(null),flights=useRef(new Map<string,object>()),denyParent=useDenyProductScope();
 const current=entries[key]??empty(),sources=current.sources,selected=current.selected,saving=current.saving||inflightCount>0,comparison=current.comparison;
 useLayoutEffect(()=>{const token={};scope.current=token;return()=>{if(scope.current===token)scope.current=null;};},[key]);
 const capture=useCallback(()=>{const token=scope.current;return()=>token!==null&&scope.current===token;},[]);
 const update=useCallback((ownerKey:string,mutate:(entry:Entry)=>Entry)=>setEntries(old=>({...old,[ownerKey]:mutate(old[ownerKey]??empty())})),[]);
 const deny=useCallback(()=>{setDenied(true);denyParent?.();},[denyParent]);
 function change(values:Partial<Entry>){for(const field of ['cost','target'])if(Object.hasOwn(values,field))touched.current.add(key+':'+field);update(key,entry=>({...entry,...values}));}
 useEffect(()=>{
  let active=true,controller:AbortController|null=null;const live=capture();
  async function load(){controller?.abort();const next=new AbortController();controller=next;try{const response=await fetch('/api/seller/price-guidance?'+query,{cache:'no-store',signal:next.signal,headers:{[ACTOR_INTENT_HEADER]:actorId}});if(!active||next.signal.aborted||!live())return;if(response.status===401||response.status===403){deny();return;}const raw:unknown=await response.json().catch(()=>null);if(!active||next.signal.aborted||!live())return;if(!response.ok)throw Error(object(raw)&&typeof raw.error==='string'?raw.error:'Private pricing is unavailable.');const data=readResponse(raw);if(!data)throw Error('The private pricing response could not be validated. Your entries are retained.');update(key,entry=>({...entry,...(!entry.loaded?{loaded:true,revision:data.inputs.revision===null?null:String(data.inputs.revision),cost:touched.current.has(key+':cost')?entry.cost:data.inputs.cost,target:touched.current.has(key+':target')?entry.target:data.inputs.target,savedCost:data.inputs.cost,savedTarget:data.inputs.target}:{}),sources:{current:data.current,upcoming:data.upcoming,message:data.message,fixedSupplier:data.fixedSupplier},status:entry.pending?entry.status:'Private inputs are visible only to you.'}));}catch(error){if(active&&!next.signal.aborted&&live())update(key,entry=>({...entry,sources:{current:null,upcoming:[],message:'Fee information is unavailable. Your entries are retained.',fixedSupplier:entry.sources.fixedSupplier},status:error instanceof Error?error.message:'Unable to load private pricing.'}));}}
  void load();const timer=setInterval(()=>void load(),60000),refresh=()=>void load();window.addEventListener('focus',refresh);return()=>{active=false;controller?.abort();clearInterval(timer);window.removeEventListener('focus',refresh);};
 },[actorId,key,query,capture,deny,update]);
 const scenario=selected===null?sources.current:[sources.current,...sources.upcoming].find(item=>item?.versionId===selected)??null;
 const percentageScenario=scenario?.route==='registered'||scenario?.route==='sale_linked'?scenario:null;
 const planning=current.loaded&&!sources.current&&!sources.fixedSupplier&&selected===null;
 const showEstimate=planning||percentageScenario!==null;
 const feeEntered=planning&&current.assumedFee!=='';
 const assumedFeeBps=feeEntered&&/^\d{1,2}(?:\.\d{1,2})?$/.test(current.assumedFee)?optionalPrivateMoney(current.assumedFee):null;
 const invalidFee=feeEntered&&assumedFeeBps===null;
 const afterFees=percentageScenario!==null||assumedFeeBps!==null;
 let profitPaisa:number|null=null,sellingPaisa:number|null=null,costPaisa:number|null=null;
 let breakdown:{feePaisa:number;payoutPaisa:number;deductions:readonly KnownPriceDeduction[]}|null=null;
 let profitMessage='',goalMessage='',needsTermsAcceptance=false;
 let suggestedPricePaisa:number|null=null,targetPayoutPaisa:number|null=null;
 if(showEstimate){
  try{
   sellingPaisa=optionalPrivateMoney(sellingPrice)||null;
   costPaisa=optionalPrivateMoney(current.cost);
   if(planning){
    const estimate=calculateDraftPriceEstimate({sellingPaisa,costPaisa,assumedFeeBps,targetPaisa:null,deductions:knownDeductions});
    profitPaisa=estimate.profitPaisa;
    if(estimate.feePaisa!==null&&estimate.payoutPaisa!==null){
     breakdown={feePaisa:estimate.feePaisa,payoutPaisa:estimate.payoutPaisa,deductions:estimate.deductions};
    }
   }else if(percentageScenario&&sellingPaisa!==null){
    const estimate=calculatePriceGuidance({sellingPaisa,costPaisa,scenario:percentageScenario,targetPaisa:null,deductions:knownDeductions});
    if(estimate.state==='estimated'){
     profitPaisa=estimate.profitPaisa;
     needsTermsAcceptance=estimate.acceptanceRequired;
     breakdown={feePaisa:estimate.feePaisa,payoutPaisa:estimate.afterKnownDeductionsPaisa,deductions:estimate.deductions};
    }
   }
  }catch(error){profitMessage=error instanceof Error?error.message:'Check the selling price and cost.';}
  if(invalidFee){
   goalMessage='Enter an assumed fee from 0% to 99.99%.';
  }else if(costPaisa!==null){
   try{
    const targetPaisa=optionalPrivateMoney(current.target);
    if(planning){
     const goal=calculateDraftPriceEstimate({sellingPaisa:null,costPaisa,targetPaisa,assumedFeeBps,deductions:knownDeductions});
     targetPayoutPaisa=goal.targetPayoutPaisa;
     suggestedPricePaisa=goal.suggestedPricePaisa;
    }else if(percentageScenario&&targetPaisa!==null){
     suggestedPricePaisa=suggestTargetPrice({costPaisa,targetPaisa,scenario:percentageScenario,deductions:knownDeductions,incrementPaisa:100}).sellingPaisa;
    }
   }catch(error){goalMessage=error instanceof Error?error.message:'Check the profit goal.';}
  }
 }
 async function save(){if(!current.loaded||flights.current.size>0||denied)return;const live=capture(),token={};if(!live())return;const request:SaveRequest={subject:{kind:subject.kind,id:subject.id,offerId:subject.offerId},cost:current.cost,target:current.target,requestId:crypto.randomUUID(),expectedRevision:current.revision},pending=current.pending??{request,wire:JSON.stringify(request)};flights.current.set(key,token);setInflightCount(flights.current.size);change({pending,saving:true,status:'Saving private inputs…'});
  try{const response=await fetch('/api/seller/price-guidance',{method:'POST',headers:{'Content-Type':'application/json',[ACTOR_INTENT_HEADER]:actorId},body:pending.wire});if(!live())return;if(response.status===401||response.status===403){deny();return;}const data:unknown=await response.json().catch(()=>null);if(!live())return;if(!response.ok)throw Error(object(data)&&typeof data.error==='string'?data.error:'Save not confirmed. Retry the same request.');const expected=pending.request.expectedRevision===null?0:Number(pending.request.expectedRevision)+1;if(!object(data)||!Number.isSafeInteger(data.revision)||data.revision!==expected)throw Error('The original private save could not be confirmed. Retry the same request or compare its saved version.');update(key,entry=>({...entry,revision:String(data.revision),savedCost:pending.request.cost,savedTarget:pending.request.target,pending:null,status:'Private save confirmed.'}));}catch(error){if(live())update(key,entry=>({...entry,status:error instanceof Error?error.message:'Save not confirmed. Retry the same request.'}));}finally{if(flights.current.get(key)===token)flights.current.delete(key);setInflightCount(flights.current.size);update(key,entry=>({...entry,saving:false}));}}
 async function compare(){const live=capture();try{const response=await fetch('/api/seller/price-guidance?'+query,{cache:'no-store',headers:{[ACTOR_INTENT_HEADER]:actorId}});if(!live())return;if(response.status===401||response.status===403){deny();return;}const raw:unknown=await response.json().catch(()=>null);if(!live())return;if(!response.ok)throw Error(object(raw)&&typeof raw.error==='string'?raw.error:'Unable to compare saved inputs.');const data=readResponse(raw);if(!data)throw Error('The saved private inputs could not be validated.');change({comparison:data.inputs});}catch(error){if(live())change({status:error instanceof Error?error.message:'Unable to compare saved inputs.'});}}
 function chooseSaved(keepMine:boolean){if(!comparison)return;change({revision:comparison.revision===null?null:String(comparison.revision),savedCost:comparison.cost,savedTarget:comparison.target,pending:null,loaded:true,comparison:null,...(!keepMine?{cost:comparison.cost,target:comparison.target}:{}),status:keepMine?'Your entries are retained against the compared saved revision. Save when ready.':'Loaded the compared saved inputs.'});}
 if(denied)return <section role="alert"><p>Private pricing access changed. Reopen the current Product workspace.</p></section>;
 const changed=current.cost!==current.savedCost||current.target!==current.savedTarget;
 const fieldClass='mt-1 block min-h-11 w-full rounded-lg border px-3 py-2 font-normal placeholder:text-muted-foreground';
 const actionClass='min-h-11 rounded-lg border px-3 py-2';
 const summaryClass='min-h-11 cursor-pointer py-3 font-semibold';
 const futureFee=selected!==null&&scenario!==null&&scenario.effectiveAt>scenario.observedAt;
 const canChooseFee=sources.upcoming.length>0||selected!==null;
 const rate=percentageScenario?.basisPoints??assumedFeeBps;
 return <section aria-labelledby="private-price-heading" className="space-y-3 text-sm" data-private-price-version={current.revision??'unsaved'}>
  <div className="space-y-1">
   <h3 id="private-price-heading" className="text-base font-bold">Estimate my profit</h3>
   <p className="text-muted-foreground">See what you could earn from one item or pack. Only you can see the costs and goals you enter.</p>
  </div>
  <div className="min-w-0 space-y-1.5">
   <label className="block max-w-xs font-medium">
    Cost per item or pack (NPR)
    <input className={fieldClass} placeholder="e.g. 500" aria-describedby="private-price-cost-tip" inputMode="decimal" autoComplete="off" maxLength={100} value={current.cost} onChange={event=>change({cost:event.target.value})}/>
   </label>
   <p id="private-price-cost-tip" className="text-xs text-muted-foreground">Include materials, labour and packaging for one sale.</p>
  </div>
  {showEstimate&&<div className="min-w-0 space-y-2.5 rounded-xl bg-[#F7F3EC] px-3.5 py-3">
   {sellingPaisa!==null&&<dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1.5 tabular-nums">
    <dt>Your selling price</dt><dd className="text-right">{npr(sellingPaisa)}</dd>
    <dt>Selling fee{rate!==null?` (${rate/100}%${planning?' estimated':''})`:''}</dt><dd className="text-right">{breakdown?npr(breakdown.feePaisa):'Rate unavailable'}</dd>
    {breakdown?.deductions.map(item=><div key={item.id} className="contents"><dt>{item.label}</dt><dd className="text-right">{npr(item.amountPaisa)}</dd></div>)}
    {breakdown&&<><dt className="font-semibold">Estimated payout</dt><dd className="text-right font-semibold">{npr(breakdown.payoutPaisa)}</dd></>}
    <dt>Your cost</dt><dd className="text-right">{costPaisa===null?'—':npr(costPaisa)}</dd>
   </dl>}
   <div aria-live="polite" className={sellingPaisa===null?'space-y-1':'space-y-1 border-t border-[#E4DACA] pt-2'}>
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 font-semibold">
     <span>{afterFees?'Estimated profit after fees':'Profit before fees'}</span>
     {profitPaisa!==null&&<strong className={profitPaisa>=0?'text-base tabular-nums text-[#236548]':'text-base tabular-nums text-[#A8232E]'}>{npr(profitPaisa)}</strong>}
    </div>
    {profitPaisa===null&&<p>{profitMessage||(sellingPaisa===null?'Enter a selling price above.':'Enter your cost to see profit.')}</p>}
    {planning&&assumedFeeBps!==null&&<p className="text-xs text-muted-foreground">This estimate uses the fee you entered.</p>}
    {futureFee&&<p className="text-xs text-muted-foreground">Future scenario only. Current orders use the current fee.</p>}
    {needsTermsAcceptance&&<p className="text-xs text-muted-foreground">These terms still need your acceptance before eligible new orders.</p>}
   </div>
  </div>}
  {!showEstimate&&<output className="block text-muted-foreground">{current.loaded?(sources.message||(selected!==null?'Choose an available fee schedule to see your estimate.':null)):current.status}</output>}
  {(showEstimate||canChooseFee)&&<details className="border-t">
   <summary className={summaryClass}>Help me set a price</summary>
   <div className="space-y-3 pb-3">
    {canChooseFee&&<label className="block max-w-xs font-medium">
     Fee scenario
     <select className={fieldClass} value={selected??''} onChange={event=>change({selected:event.target.value||null})}>
      <option value="">Current fee{sources.current&&'basisPoints' in sources.current?' · '+sources.current.basisPoints/100+'%':''}</option>
      {sources.upcoming.map(item=><option key={item.versionId} value={item.versionId}>Upcoming · {'basisPoints' in item?item.basisPoints/100+'% · ':''}{new Date(item.effectiveAt).toLocaleDateString('en-NP',{timeZone:'Asia/Kathmandu'})}</option>)}
      {selected&&!sources.upcoming.some(item=>item.versionId===selected)&&<option value={selected}>{sources.current?.versionId===selected?'Selected schedule is now current':'Selected schedule is no longer available'}</option>}
     </select>
    </label>}
    {showEstimate&&<div className="grid max-w-2xl gap-3 sm:grid-cols-2">
     <label className="max-w-xs font-medium">
      Profit goal (NPR)
      <input className={fieldClass} placeholder="e.g. 400" inputMode="decimal" autoComplete="off" maxLength={100} value={current.target} onChange={event=>change({target:event.target.value})}/>
     </label>
     {planning&&<div className="max-w-xs">
      <label htmlFor="private-price-test-fee" className="font-medium">Try a fee (%)</label>
      <span className="ml-1 text-xs text-muted-foreground">Optional</span>
      <input id="private-price-test-fee" className={fieldClass} placeholder="e.g. 12" inputMode="decimal" autoComplete="off" maxLength={5} aria-invalid={invalidFee||undefined} value={current.assumedFee} onChange={event=>change({assumedFee:event.target.value})}/>
     </div>}
    </div>}
    {showEstimate&&<div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#F7F3EC] px-3.5 py-3">
     <div aria-live="polite">
      {goalMessage?<p>{goalMessage}</p>:suggestedPricePaisa!==null?<>
       <p>Suggested price</p><strong className="tabular-nums">{npr(suggestedPricePaisa)}</strong>
      </>:targetPayoutPaisa!==null?<>
       <p>Payout needed to reach your goal</p><strong className="tabular-nums">{npr(targetPayoutPaisa)}</strong>
      </>:<p>Enter a cost and profit goal.</p>}
     </div>
     {suggestedPricePaisa!==null&&suggestedPricePaisa!==sellingPaisa&&<button type="button" className="min-h-11 rounded-lg bg-primary px-3 py-2 font-semibold text-primary-foreground hover:bg-primary/90" onClick={()=>onUsePrice(suggestedPricePaisa)}>Use this price</button>}
    </div>}
   </div>
  </details>}
  <details className="border-t">
   <summary className={summaryClass}>Saved costs and goals</summary>
   <div className="space-y-2 pb-2">
    <p aria-live="polite" className="text-muted-foreground">{current.status}{changed?' Unsaved private changes.':''}</p>
    <div className="flex flex-wrap gap-2">
     {(changed||current.pending)&&<button type="button" className={actionClass} disabled={!current.loaded||saving} onClick={()=>void save()}>{current.pending?'Retry same private save':'Save cost and goal'}</button>}
     <button type="button" className={actionClass} onClick={()=>change({cost:'',target:''})}>Clear private inputs</button>
     <button type="button" className={actionClass} disabled={saving} onClick={()=>void compare()}>Compare saved inputs</button>
    </div>
    {comparison!==null&&<div className="space-y-2 rounded-lg border p-3">
     <p>Saved cost {comparison.cost||'unknown'} · Saved target {comparison.target||'not entered'}</p>
     <div className="flex flex-wrap gap-2">
      <button type="button" className={actionClass} onClick={()=>chooseSaved(true)}>Keep my entries</button>
      <button type="button" className={actionClass} onClick={()=>chooseSaved(false)}>Use saved inputs</button>
     </div>
    </div>}
   </div>
  </details>
 </section>;
}
