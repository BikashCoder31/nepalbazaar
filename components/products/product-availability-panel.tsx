'use client';
import {askBeforeChange} from '@/components/ui/ask-before-change';
import {taskTime} from '@/lib/admin/task-time';
import {ProductScopeBoundary,useDenyProductScope} from '@/components/products/product-scope-boundary';
import Link from 'next/link';
import {ProductAccessNotice,ProductOutcomeCheck} from '@/components/products/product-access-notice';
import {ProductOrderChecks} from './product-order-checks';
import {ProductStockMove,stockPack} from './product-stock-move';
import {useCallback,useEffect,useId,useState} from 'react';
import {maximumOfferReasonLength,maximumStockCount,minimumOfferReasonLength,validOfferReason} from '@/lib/products/offer-contracts';
import type {getProductAvailability,ProductAvailabilityAction} from '@/lib/products/availability';
import {useProductScope} from './use-product-scope';
import {usePublicationCommand} from './use-publication-command';
type View=Awaited<ReturnType<typeof getProductAvailability>>;
const historyLabel:Record<ProductAvailabilityAction,string>={
 owner_pause:'Seller paused new orders',owner_resume:'Seller resumed new orders',
 owner_stop:'Seller hid the product',owner_restore:'Seller restored the listing',
 staff_withdraw:'Staff hid the product',staff_restore:'Staff lifted their hold',
};
const button='min-h-11 rounded-lg border px-4 py-2 disabled:opacity-50',field='min-h-11 w-full min-w-0 rounded-lg border bg-background p-3';
export function ProductAvailabilityPanel(props:Parameters<typeof ProductAvailabilityPanelBody>[0]){return <ProductScopeBoundary workspace={props.scope==='admin'?'staff':'seller'} key={JSON.stringify([props.initial?.actorId??props.actorId??'current',props.scope,props.productId])} actorId={props.initial?.actorId??props.actorId??null}><ProductAvailabilityPanelBody {...props}/></ProductScopeBoundary>;}
function ProductAvailabilityPanelBody({productId,scope,initial,onRecorded,actorId,standalone=false}:{standalone?:boolean;productId:string;scope:'seller'|'admin';initial?:View;onRecorded?:()=>Promise<void>;actorId?:string}){
 const denyProduct=useDenyProductScope();
 const [view,setView]=useState<View|null>(initial??null),[error,setError]=useState('');
 const expectedActor=actorId??initial?.actorId??view?.actorId,{capture:readCapture}=useProductScope(JSON.stringify([actorId??initial?.actorId,scope,productId]));
 const load=useCallback(async()=>{const current=readCapture();if(!current())return null;const response=await fetch('/api/'+scope+'/product-availability?productId='+encodeURIComponent(productId),{cache:'no-store',headers:expectedActor?{'X-Hastabazaar-Actor':expectedActor}:undefined});if(current()&&[401,403].includes(response.status))denyProduct?.();const data=await response.json() as View&{error?:string};return current()?{response,data,current}:null;},[readCapture,scope,productId,expectedActor,denyProduct]);
 const accept=useCallback(async(result:Awaited<ReturnType<typeof load>>)=>{if(!result?.current())return;const{response,data}=result;if(!response.ok){if([401,403].includes(response.status)){denyProduct?.();setView(null);}throw new Error(data.error??'Availability could not be refreshed.');}if(expectedActor&&data.actorId!==expectedActor){denyProduct?.();setView(null);throw new Error('The signed-in Product account changed. Open this record again.');}setView(data);setError('');await onRecorded?.();},[expectedActor,onRecorded,denyProduct]);
 const refresh=useCallback(()=>load().then(accept),[load,accept]);
 useEffect(()=>{if(initial||view||error)return;let active=true;void load().then(result=>{if(active)return accept(result);}).catch(error=>{if(active)setError(error instanceof Error?error.message:'Availability is unavailable.');});return()=>{active=false;};},[initial,view,error,load,accept]);
 if(!view)return <section className="rounded-xl border p-4"><h3 className="font-semibold">Stock and availability</h3><output className="block mt-2 text-sm">{error||'Checking stock and orders…'}</output>{error&&<button type="button" className={button+' mt-3'} onClick={()=>void refresh().catch(error=>setError(String(error)))}>Refresh availability</button>}</section>;
 return <AvailabilityControls standalone={standalone} key={JSON.stringify([view.actorId,view.productId,scope])} view={view} scope={scope} refresh={refresh}/>;
}
function AvailabilityControls({view,scope,refresh,standalone}:{standalone:boolean;view:View;scope:'seller'|'admin';refresh:()=>Promise<void>}){
 const [reason,setReason]=useState(''),[confirmation,setConfirmation]=useState<string|null>(null),[selected,setSelected]=useState(''),[counting,setCounting]=useState<string|null>(null);
 const byOffer=new Map(view.offers.map(row=>[row.offerId,row]));
 const reviewing=new Map(view.reviewLabels?.map(row=>[row.offerId,row.label]));
 const stockRows=view.allocations.map(row=>{
  const current=byOffer.get(row.offerId);
  const name=current?.optionLabel||current?.offer.sku||reviewing.get(row.offerId)||row.platformSku;
  const code=current?.optionLabel&&current.offer.sku?' · '+current.offer.sku:'';
  return {...row,name:name+code,submitted:current?.offer.stockIntent};
 });
 const pending=stockRows.filter(row=>row.current&&row.needsReconfirmation&&!byOffer.get(row.offerId)?.offer.browseOnly);
 const [countDraft,setCountDraft]=useState<{key:string;quantity:string;reason:string;adding:boolean}|null>(null);
 const stockHintId=useId();
 const [individual,setIndividual]=useState(false);
 function clearCount(){
  setCountDraft(null);
  setCounting(null);
 }
 const command=usePublicationCommand('/api/'+scope+'/product-availability','hb:availability:'+view.actorId+':'+view.productId,async current=>{
  await refresh();
  if(!current())return;
  setReason('');
  setConfirmation(null);
  clearCount();
 },{kind:'availability',sourceId:view.productId,actorId:view.actorId});
 const offer=stockRows.find(row=>row.offerId===selected)??pending[0]??stockRows.find(row=>row.current)??stockRows[0];
 const listingBlocked=command.blocked||!validOfferReason(reason);
 const confirmationKey=JSON.stringify([view.publicVersionId,view.state.revision,offer?.offerId,offer?.revision]);
 const countingKey=JSON.stringify([view.publicVersionId,offer?.offerId,offer?.revision]);
 const confirmed=confirmation===confirmationKey,counted=counting===countingKey;
 // A proposed count is useful only before the first allocation. Never restore a previous
 // number on a recount, a reintroduced option or a change to an existing reservation.
 const startingCount=offer?.current&&offer.revision===null&&!byOffer.get(offer.offerId)?.offer.browseOnly
  &&/^\d+$/.test(offer.submitted??'')&&Number(offer.submitted)<=maximumStockCount?offer.submitted:'';
 const canUpdate=offer?.current&&offer.revision!==null&&!offer.needsReconfirmation&&!byOffer.get(offer.offerId)?.offer.browseOnly;
 const draft=countDraft?.key===countingKey?countDraft:null;
 const adding=Boolean(canUpdate&&draft?.adding);
 const quantity=draft?.quantity??startingCount??'';
 const stockReason=draft?.reason??(startingCount?'First stock count':canUpdate?'Stock recount':'');
 // Submit an absolute count against this exact revision. Never add to reserved stock.
 const available=(adding?offer.available:0)+Number(quantity);
 const validCount=/^\d+$/.test(quantity)&&available<=maximumStockCount&&(!adding||Number(quantity)>0);
 function setStockReason(value:string){setCountDraft({key:countingKey,quantity,reason:value,adding});command.setStatus('');}
 function editCount(value:string,mode=adding,why=stockReason){
  setCountDraft({key:countingKey,quantity:value,reason:why,adding:mode});
  command.setStatus('');
  setCounting(null);
 }
 function chooseOption(id:string){
  setSelected(id);
  clearCount();
  setConfirmation(null);
  command.setStatus('');
 }
 const stockHint=!quantity?(adding?'Enter just the new stock.':'Enter how many you can sell. Enter 0 if none are left.')
  :!validCount?'Enter a whole number from '+(adding?'1':'0')+' to '+(maximumStockCount-(adding?offer.available:0)).toLocaleString('en-US')+'.'
  :!validOfferReason(stockReason)?(startingCount||canUpdate?'Open Edit beside Reason. ':'')+'Pick a reason or write at least '+minimumOfferReasonLength+' characters.'
  :!counted?'Tick the box to save this count.':'';
 const countBlocked=command.blocked||Boolean(stockHint);
 const pauseBlocked=listingBlocked||!offer||offer.revision===null||Boolean(offer.paused)&&(!confirmed||!view.publicVersionId||!offer.current);
 const countedOffers=view.offers.filter(row=>!row.offer.browseOnly);
 const soldOut=countedOffers.length>0&&countedOffers.every(row=>row.confirmedAt!==null&&!row.needsReconfirmation&&row.available===0);
 const quickHide=view.owner&&view.visible&&view.publicVersionId&&soldOut;
 async function change(action:ProductAvailabilityAction,why=reason){const restore=['owner_resume','owner_restore','staff_restore'].includes(action);if(command.blocked||!validOfferReason(why)||restore&&(!confirmed||!view.publicVersionId))return;const recorded=await command.run({action,productId:view.productId,requestId:crypto.randomUUID(),expectedRevision:view.state.revision===null?null:String(view.state.revision),reason:why,...(restore?{publicVersionId:view.publicVersionId}:{})},'Saved. Check the order status at the top of this section.');if(recorded){setReason('');setConfirmation(null);}}
 async function stock(paused?:boolean){
  if(!offer||(paused===undefined?countBlocked:pauseBlocked))return;
  setSelected(offer.offerId);
  const recorded=await command.run({
   productId:view.productId,requestId:crypto.randomUUID(),
   expectedRevision:offer.revision===null?null:String(offer.revision),offerId:offer.offerId,
   ...(paused===undefined
    ?{action:'confirm_stock',reason:stockReason,available,independentStockConfirmed:true}
    :{action:'pause_offer',reason,paused,...(!paused?{publicVersionId:view.publicVersionId}:{})}),
  },paused===undefined?'Saved. '+offer.name+' has '+available+' available for new orders.':offer.name+(paused?' is paused.':' is no longer paused.'));
  if(recorded){clearCount();setReason('');setConfirmation(null);}
 }
 if(command.accessDenied)return <ProductAccessNotice command={command}/>;
 const {ownerPaused,ownerWithdrawn,staffWithdrawn}=view.state;
 const canRestore=view.owner?ownerPaused||ownerWithdrawn||Boolean(offer?.paused):staffWithdrawn;
 const reasonFields=<div className="space-y-2 text-sm">
  <label className="block font-medium" htmlFor={stockHintId+'-reason'}>Stock reason</label>
  <div className="flex flex-wrap gap-2">
   {[offer?.revision===null?'First stock count':'Stock recount','New stock received','Count correction'].map(choice=>
    <button key={choice} type="button" aria-pressed={stockReason===choice}
     className={button+' bg-background aria-pressed:border-[#14213D] aria-pressed:bg-[#14213D] aria-pressed:text-white'}
     onClick={()=>setStockReason(choice)}>{choice}</button>)}
  </div>
  <input id={stockHintId+'-reason'} className={field} value={stockReason} required
   placeholder="Or write your own reason" maxLength={maximumOfferReasonLength}
   onChange={event=>setStockReason(event.target.value)}/>
  <p className="text-sm text-muted-foreground">Only you and staff with access can see this reason.</p>
 </div>;
 const stockButton='min-h-11 rounded-lg border px-1 py-2 leading-tight sm:px-4 aria-pressed:bg-[#14213D] aria-pressed:text-white';
 const countForm=<div className="space-y-3">
  {canUpdate&&<fieldset aria-label="How to update stock" className="grid min-w-0 grid-cols-3 gap-1 text-sm font-semibold sm:flex sm:gap-2">
   <button type="button" className={stockButton} aria-pressed={!adding}
    onClick={()=>{if(adding)editCount('',false,'Stock recount');}}>Set total</button>
   {offer.available<maximumStockCount&&<button type="button" className={stockButton} aria-pressed={adding}
    onClick={()=>{if(!adding)editCount('',true,'New stock received');}}>Add stock</button>}
   {offer.available>0&&<button type="button" className={stockButton}
    onClick={()=>editCount('0',false,'Sold out after stock count')}>Set to zero</button>}
  </fieldset>}
  <label className="block text-sm font-semibold">{adding?'How many are you adding?':'How many can you sell now?'}
   <input className={field+' mt-1 font-normal'} inputMode="numeric" required value={quantity}
    aria-describedby={stockHintId} onChange={event=>editCount(event.target.value)}/>
  </label>
  {canUpdate&&validCount&&<p className="rounded-lg bg-[#EAF3ED] p-3 text-sm" aria-live="polite">
   {adding&&<span>{offer.available} + {Number(quantity)} = </span>}<strong>{available} available after saving.</strong>{' '}
   {offer.reserved>0&&<span>{offer.reserved} set aside for orders will stay reserved.</span>}
   {available===0&&<span> Customers won’t be able to order this option.</span>}
  </p>}
  {startingCount||canUpdate?<details key={countingKey}>
   <summary className="min-h-11 cursor-pointer py-3 text-sm wrap-anywhere">Reason · {stockReason.length>48?'Your own reason':stockReason||'Pick a reason'} · <span className="underline">Edit</span></summary>
   {reasonFields}
  </details>:reasonFields}
  <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg bg-[#F7F3EC] p-3 text-sm">
   <input className="mt-0.5 size-4 shrink-0" type="checkbox" checked={counted} onChange={event=>setCounting(event.target.checked?countingKey:null)}/>
   I counted only this option. I left out items set aside for orders or counted in another option.
  </label>
  <div className="flex flex-wrap items-center gap-3">
   <button type="button" className={button+' w-full bg-[#14213D] font-semibold text-white sm:w-auto'} aria-describedby={stockHintId}
    disabled={countBlocked} onClick={()=>void stock()}>{canUpdate?'Save stock':'Confirm available stock'}</button>
   <span id={stockHintId} aria-live="polite" className="text-sm text-muted-foreground">
    {command.busy?'Saving…':command.blocked?'':stockHint}
   </span>
  </div>
 </div>;
 return <section className="min-w-0 space-y-4 rounded-xl border bg-card p-4 sm:p-6" aria-label="Stock and availability">
  <header className="flex flex-wrap items-center justify-between gap-2">
   <h3 className="min-w-0 wrap-anywhere text-xl font-semibold">{view.name}</h3>
   <button type="button" className={button+' text-sm'} disabled={command.busy} onClick={()=>void refresh().catch(error=>command.setStatus(error instanceof Error?error.message:'Could not check stock. Try again.'))}>Refresh stock</button>
  </header>
  <div id="listing-visibility" className="scroll-mt-24 space-y-1 text-sm">
   <p className="font-semibold" aria-live="polite">{view.visible
    ?view.canOrder?'Customers can see and order this product.':'Customers can see this product but can’t order it yet.'
    :view.canOrder?'This product is hidden. Orders are open.':'This product is hidden. Customers can’t order it yet.'}</p>
   {quickHide&&<div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-muted p-4">
    <div className="min-w-0 flex-1 basis-56 space-y-1">
     <p className="font-semibold">Sold out</p>
     <p>Hide this product until you’re ready to sell again. Existing orders stay the same.</p>
    </div>
    <button type="button" className={button+' bg-[#14213D] text-white'} disabled={command.blocked}
     onClick={()=>void change('owner_stop','Sold out. Hide until I restock.')}>Hide product</button>
   </div>}
   {staffWithdrawn&&<p>Hastabazaar hid this product. Staff need to lift the hold.</p>}
   {ownerWithdrawn&&<p>{view.owner?'You hid this product. Adding stock won’t show it again.':'The seller hid this product.'}</p>}
   {view.owner&&ownerWithdrawn&&!staffWithdrawn&&soldOut&&<p>Add stock first. Then restore your listing and resume orders below.</p>}
   {view.owner&&ownerPaused&&!staffWithdrawn&&!soldOut&&view.publicVersionId&&<a href="#sales-controls" className="inline-flex min-h-11 items-center font-semibold underline">
    {ownerWithdrawn?'Restore your listing, then resume orders':'Resume orders when you’re ready'}
   </a>}
   {ownerPaused&&!ownerWithdrawn&&<p>{view.owner?'You paused new orders.':'The seller paused new orders.'}</p>}
   {!view.owner&&pending.length>0&&<p>The seller still needs to check {pending.length===1?'1 stock count':pending.length+' stock counts'}.</p>}
   {view.owner&&view.orderBlockers.length>0&& <Link className="inline-block py-1 font-medium underline" href="/seller/registration#shop-checklist-title">See your shop checklist</Link>}
   <ProductOrderChecks owner={view.owner} checks={view.orderBlockers}/>
  </div>
  {view.owner&&offer&&(view.startingCounts&&view.publicVersionId&&!individual?
   <StartingCounts standalone={standalone} key={JSON.stringify([view.publicVersionId,view.startingCounts])} rows={view.startingCounts}
    blocked={command.blocked} onSingle={()=>setIndividual(true)}
    onSave={counts=>void command.run({
     action:'confirm_starting_stock',productId:view.productId,requestId:crypto.randomUUID(),expectedRevision:null,
     publicVersionId:view.publicVersionId,reason:'First stock count',counts,independentStockConfirmed:true,
    },'Saved all '+counts.length+' counts. Check the order status above.')}/>:
   <fieldset disabled={command.blocked} className="min-w-0 space-y-4 rounded-lg border p-4"><legend className="px-2 font-medium">Stock for each option</legend>
   {individual&&view.startingCounts&&<button type="button" className="min-h-11 underline" onClick={async()=>{
    if(countDraft&&!(standalone
     ? await askBeforeChange('Switching to all options will discard this unsaved count. Saved stock will stay the same.')
     : window.confirm('Leave this count without saving it?')))return;
    clearCount();setIndividual(false);
   }}>Check all options together</button>}
   {pending.length>0&&<output className="block rounded-lg bg-[#FFF6E4] p-3 text-sm" aria-live="polite">
    <strong>{pending.length===1?'1 option to check':pending.length+' options to check'}</strong>
    <span className="mt-1 block">Check one at a time. Stock can change while we review a product. Check what you still have, tick the box and confirm.</span>
   </output>}
   <label className="mb-1 block text-sm font-semibold" htmlFor={stockHintId+'-option'}>Choose an option</label>
   <select id={stockHintId+'-option'} className={field+' mt-1 text-sm'} value={offer.offerId} onChange={event=>chooseOption(event.target.value)}>
    {stockRows.map(row=><option key={row.offerId} value={row.offerId}>{row.name} · {stockPack(row)}{row.current?row.needsReconfirmation?' · Check count':' · '+row.available+' available':reviewing.has(row.offerId)?' · In review':' · Past option'}</option>)}
   </select>
   <p className="wrap-anywhere text-sm font-medium sm:hidden">{offer.name} · {stockPack(offer)}</p>
   {startingCount?<p className="text-sm">You entered <strong>{startingCount}</strong> when you applied. Only change it if you have a different count today.</p>:
    <p className="text-sm">{offer.available} available · {offer.reserved} set aside for orders{offer.needsReconfirmation?' · Check this count':''}</p>}
   {Boolean(offer.paused)&&<p className="text-sm font-semibold">This option is paused. {offer.current&&view.publicVersionId?'You can resume it below.':'It must be published before you can resume it.'}</p>}
   {!offer.needsReconfirmation&&pending.length>0&&<button type="button" className="min-h-11 font-semibold underline" onClick={()=>chooseOption(pending[0].offerId)}>Check next option</button>}
   {offer.needsReconfirmation||canUpdate?countForm:<details key={countingKey}>
    <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold underline">Update this count</summary>
    {countForm}
   </details>}
  </fieldset>)}
  {command.status&&<output className="block break-words rounded-lg bg-muted p-3 text-sm">{command.status}</output>}
  <ProductOutcomeCheck command={command} label="Check if the change was saved"/>
  {command.pending?.payload&&command.pending.body&&<button type="button" className={button} disabled={command.busy} onClick={()=>void command.retry()}>Try the same change again</button>}
  <details id="sales-controls" className="scroll-mt-24 rounded-lg border p-4" open={!view.owner||canRestore}>
   <summary className="min-h-11 cursor-pointer py-2 font-medium">{view.owner?'Pause, stop or resume sales':'Manage product visibility'}</summary>
   <fieldset className="min-w-0 space-y-3 text-sm" disabled={command.blocked}>
    <legend className="sr-only">Sales controls</legend>
    <p>Changes take effect right away. Existing orders, drafts and reviews stay the same.</p>
    {view.owner&&<p>Pausing stops new orders. Stopping the listing also hides the product from customers.</p>}
    {view.owner&&ownerPaused&&!staffWithdrawn&&view.publicVersionId&&<p>{ownerWithdrawn?
     'Restoring shows the product again. You still need to resume orders.':'Check your stock and resume orders to let customers buy again.'}</p>}
    <label className="block font-medium" htmlFor={stockHintId+'-sales'}>Why are you making this change?</label>
    {view.owner&&ownerPaused&&!staffWithdrawn&&countedOffers.some(row=>row.available>0&&!row.paused&&!row.needsReconfirmation)&&
     <button type="button" className={button} onClick={()=>setReason('Back in stock')}>Back in stock</button>}
    <textarea id={stockHintId+'-sales'} aria-describedby={stockHintId+'-sales-help'} className={field+' mt-1'} value={reason} onChange={event=>setReason(event.target.value)} maxLength={maximumOfferReasonLength} rows={2}/>
    <p id={stockHintId+'-sales-help'} className="text-muted-foreground">Write at least {minimumOfferReasonLength} characters to continue. Only the seller and staff with access can see this.</p>
    {canRestore&&(view.publicVersionId?<label className="flex min-h-11 cursor-pointer items-start gap-3"><input className="mt-0.5 size-4 shrink-0" type="checkbox" checked={confirmed} onChange={event=>setConfirmation(event.target.checked?confirmationKey:null)}/>I checked the latest approved product and fixed the problem that stopped sales.</label>:
     <p>This product needs a published version before sales can resume.</p>)}
   {view.owner&&offer&&<div className="flex flex-wrap items-center gap-2 text-sm">
    <span className="min-w-0 break-words">Selected option · {offer.name}</span>
    {offer.revision===null?<span className="text-muted-foreground">Confirm the first stock count before pausing this option.</span>:
     <button type="button" className={button} disabled={pauseBlocked} onClick={()=>void stock(!offer.paused)}>{offer.paused?'Resume this option':'Pause this option'}</button>}
   </div>}
  <div className="flex flex-wrap gap-2">{view.owner?<>
   {!view.state.ownerPaused?<button type="button" className={button} disabled={listingBlocked} onClick={()=>void change('owner_pause')}>Pause new orders</button>:<button type="button" className={button} disabled={listingBlocked||!confirmed||!view.publicVersionId||view.state.staffWithdrawn||view.state.ownerWithdrawn} onClick={()=>void change('owner_resume')}>Resume new orders</button>}
   {!view.state.ownerWithdrawn?<button type="button" className={button} disabled={listingBlocked} onClick={()=>void change('owner_stop')}>Stop my listing</button>:<button type="button" className={button} disabled={listingBlocked||!confirmed||!view.publicVersionId} onClick={()=>void change('owner_restore')}>Restore my listing</button>}
  </>:!view.state.staffWithdrawn?<button type="button" className={button} disabled={listingBlocked} onClick={()=>void change('staff_withdraw')}>Withdraw listing</button>:<button type="button" className={button} disabled={listingBlocked||!confirmed||!view.publicVersionId} onClick={()=>void change('staff_restore')}>Release staff withdrawal</button>}</div>
   </fieldset>
  </details>
  {!view.owner&&<details className="rounded-lg border p-4">
   <summary className="min-h-11 cursor-pointer py-2 font-medium">Stock for each option</summary>
   <dl className="mt-3 space-y-3 text-sm">{stockRows.map(row=><div key={row.offerId}>
    <dt className="wrap-anywhere font-medium">{row.name} · {stockPack(row)}</dt>
    <dd>{row.available} available · {row.reserved} set aside for orders · {row.current?'Current option':'Past option'}{row.paused?' · Paused':''}{row.needsReconfirmation?' · Count needs checking':''}
     {row.name!==row.platformSku&&<details><summary className="min-h-8 cursor-pointer py-1">Product code</summary><span className="wrap-anywhere">{row.platformSku}</span></details>}
    </dd>
   </div>)}</dl>
   <Link className="mt-3 inline-block text-sm underline" href="/admin/orders">Review existing orders</Link>
  </details>}
  {view.owner&&<ProductStockMove view={view} refresh={refresh}/>}
  <a className="inline-block min-h-11 underline" href={`/${scope}/products/${encodeURIComponent(view.productId)}/concerns`}>Report a wrong price or safety concern</a>
  <details><summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">Availability history</summary><ol className="mt-3 space-y-3 text-sm">{view.history.map(event=><li key={event.id}><strong>{historyLabel[event.kind]??event.kind.replaceAll('_',' ')}</strong><p className="whitespace-pre-wrap break-words">{event.reason}</p><time dateTime={new Date(event.createdAt).toISOString()}>{taskTime(event.createdAt)}</time></li>)}</ol>{!view.history.length&&<p className="mt-2 text-sm">No changes to sales yet.</p>}</details>
 </section>;
}

function StartingCounts({rows,blocked,onSingle,onSave,standalone}:{
 standalone:boolean;
 rows:NonNullable<View['startingCounts']>;
 blocked:boolean;
 onSingle:()=>void;
 onSave:(counts:{offerId:string;available:number}[])=>void;
}){
 const [values,setValues]=useState(()=>rows.map(row=>String(row.available)));
 const [checked,setChecked]=useState(false);
 const hintId=useId();
 const invalid=values.map(value=>!/^\d+$/.test(value)||Number(value)>maximumStockCount);
 const allowed=checked&&!invalid.some(Boolean);
 const dirty=values.some((value,i)=>value!==String(rows[i].available));
 return <fieldset disabled={blocked} className="min-w-0 space-y-4 rounded-xl border bg-background p-4">
  <legend className="px-2 text-lg font-semibold">Check your starting stock</legend>
  <p className="text-sm">We filled in the numbers you sent. Change only what’s different. Enter 0 for sold out.</p>
  <div className="divide-y">
   {rows.map((row,i)=><label key={row.offerId} className="flex items-center justify-between gap-3 py-3 text-sm">
    <span className="min-w-0 wrap-anywhere font-semibold">{row.label}
     {row.units>1&&<span className="block font-normal">Packs of {row.units} {row.unit}</span>}
     <span className="sr-only"> available now</span>
    </span>
    <input className="min-h-11 w-24 shrink-0 rounded-lg border bg-background px-2 text-right text-base tabular-nums aria-invalid:border-red-700"
     type="text" inputMode="numeric" autoComplete="off" value={values[i]} aria-invalid={invalid[i]}
     aria-describedby={invalid[i]?hintId:undefined} onChange={event=>{
      const value=event.target.value;
      setValues(current=>current.map((old,j)=>i===j?value:old));setChecked(false);
     }}/>
   </label>)}
  </div>
  <label className="flex cursor-pointer items-start gap-3 text-sm">
   <input type="checkbox" className="mt-0.5 size-5 shrink-0" checked={checked} onChange={event=>setChecked(event.target.checked)}/>
   I counted each item once and left out items already set aside for orders.
  </label>
  <p className="text-sm text-muted-foreground" id={hintId} aria-live="polite">{invalid.some(Boolean)
   ?'Use a whole number from 0 to '+maximumStockCount+' for each option.'
   :!checked?'Tick the box when the numbers are right.':'Customers can order items in stock once your shop passes all checks.'}</p>
  <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
   <button type="button" className={button+' w-full bg-[#14213D] font-semibold text-white sm:w-auto'} disabled={!allowed}
    aria-describedby={hintId} onClick={()=>{if(allowed&&!blocked)onSave(rows.map(({offerId},i)=>({offerId,available:Number(values[i])})));}}>
    Confirm {rows.length} counts
   </button>
   <button type="button" className="min-h-11 text-sm underline" onClick={async()=>{
    if(!dirty||(standalone
     ? await askBeforeChange('Switching to one option will discard all unsaved counts. Saved stock will stay the same.')
     : window.confirm('Leave these changes without saving them?')))onSingle();
   }}>Check one option at a time</button>
  </div>
 </fieldset>;
}
