'use client';
import {ProductScopeBoundary} from '@/components/products/product-scope-boundary';
import {ProductAccessNotice,ProductOutcomeCheck} from '@/components/products/product-access-notice';
import {useId,useState} from 'react';
import {maximumOfferReasonLength,maximumStockCount,minimumOfferReasonLength,validOfferReason} from '@/lib/products/offer-contracts';
import type {getProductAvailability} from '@/lib/products/availability';
import {usePublicationCommand} from './use-publication-command';
type View=Awaited<ReturnType<typeof getProductAvailability>>;
function unitLabel(row:View['allocations'][number],count:number){
 return row.baseUnit==='piece'?(count===1?'item':'items'):row.baseUnit==='gram'?'g':row.baseUnit==='millilitre'?'ml':row.baseUnit;
}
export function stockPack(row:View['allocations'][number]){
 return row.unitsPerOffer+' '+unitLabel(row,row.unitsPerOffer)+' per pack';
}
const field='mt-1 min-h-11 w-full min-w-0 rounded-lg border bg-background p-3',button='min-h-11 rounded-lg border px-4 py-2 disabled:opacity-50';
export function ProductStockMove(props:Parameters<typeof ProductStockMoveBody>[0]){return <ProductScopeBoundary workspace="seller" key={JSON.stringify([props.view.actorId,props.view.productId])} actorId={props.view.actorId}><ProductStockMoveBody {...props}/></ProductScopeBoundary>;}
function ProductStockMoveBody({view,refresh}:{view:View;refresh:()=>Promise<void>}){
 const [fromId,setFromId]=useState(''),[toId,setToId]=useState(''),[fromCount,setFromCount]=useState(''),[toCount,setToCount]=useState(''),[confirmation,setConfirmation]=useState<string|null>(null),[reason,setReason]=useState('');
 const sources=view.allocations.filter(row=>row.revision!==null&&row.available>0&&view.allocations.some(to=>to.offerId!==row.offerId&&to.revision!==null&&to.stockFamilyKey===row.stockFamilyKey&&to.baseUnit===row.baseUnit)),from=sources.find(row=>row.offerId===fromId)??sources[0],targets=from?view.allocations.filter(row=>row.offerId!==from.offerId&&row.stockFamilyKey===from.stockFamilyKey&&row.baseUnit===from.baseUnit&&row.revision!==null):[],to=targets.find(row=>row.offerId===toId)??targets[0];
 const amount=(raw:string)=>/^\d+$/.test(raw)&&Number.isSafeInteger(Number(raw))&&Number(raw)>0&&Number(raw)<=maximumStockCount?Number(raw):null,a=amount(fromCount),b=amount(toCount),physicalFrom=a!==null&&from?a*from.unitsPerOffer:null,physicalTo=b!==null&&to?b*to.unitsPerOffer:null,valid=physicalFrom!==null&&physicalTo!==null&&Number.isSafeInteger(physicalFrom)&&physicalFrom===physicalTo&&a!==null&&from!==undefined&&a<=from.available;
 const confirmationKey=JSON.stringify([from?.offerId,from?.revision,to?.offerId,to?.revision,fromCount,toCount]),confirmed=confirmation===confirmationKey;
 const hintId=useId();
 const command=usePublicationCommand('/api/seller/product-availability','hb:stock-move:'+view.actorId+':'+view.productId,async current=>{await refresh();if(!current())return;setFromCount('');setToCount('');setReason('');setConfirmation(null);},{kind:'availability',sourceId:view.productId,actorId:view.actorId});
 function label(row:View['allocations'][number]){
  const offer=view.offers.find(offer=>offer.offerId===row.offerId);
  const name=offer?.optionLabel||view.reviewLabels?.find(option=>option.offerId===row.offerId)?.label;
  return (name?name+' · ':'')+(offer?.offer.sku||row.platformSku)+' · '+stockPack(row)+(row.current?'':' · Earlier option');
 }
 const hint=a===null||b===null?'Enter how many packs to take out and add. Use whole numbers above 0.'
  :from&&a>from.available?'You can move up to '+from.available+' from this option.'
  :!valid?'Both sides must have the same total. Check the pack sizes.'
  :!validOfferReason(reason)?'Write at least '+minimumOfferReasonLength+' characters about why you’re moving stock.'
  :!confirmed?'Tick the box to confirm these are the same items.':'';
 async function move(){if(command.blocked||!valid||!confirmed||!from||!to||!validOfferReason(reason))return;if(await command.run({action:'move_stock',productId:view.productId,requestId:crypto.randomUUID(),expectedRevision:String(from.revision),fromOfferId:from.offerId,toOfferId:to.offerId,fromQuantity:a,toQuantity:b,toRevision:to.revision,samePhysicalStockConfirmed:true,reason},'Stock moved. Items set aside for orders stayed where they were.')){setFromCount('');setToCount('');setConfirmation(null);setReason('');}}
 if(command.accessDenied)return <ProductAccessNotice command={command}/>;
 return <details className="min-w-0 rounded-lg border p-4" open={Boolean(command.pending||command.status)}>
  <summary className="min-h-11 cursor-pointer py-2 font-medium">Move stock between options</summary>
  <p className="mt-2 text-sm">Use this when you repack the same items. For example, 4 single cups can become 2 packs of 2. You can also move stock from an earlier option.</p>
  {from&&to?<fieldset disabled={command.blocked} className="mt-4 min-w-0 space-y-3 text-sm"><legend className="sr-only">Move stock</legend>
   <label className="block">Move from<select className={field} value={from.offerId} onChange={event=>setFromId(event.target.value)}>
    {sources.map(row=><option key={row.offerId} value={row.offerId}>{label(row)} · {row.available} available</option>)}</select>
    <span className="mt-1 block wrap-anywhere">{label(from)} · {from.available} available · {from.reserved} set aside for orders</span></label>
   <label className="block">Packs to take out<input className={field} inputMode="numeric" value={fromCount} onChange={event=>setFromCount(event.target.value)}/></label>
   <label className="block">Move to<select className={field} value={to.offerId} onChange={event=>setToId(event.target.value)}>
    {targets.map(row=><option key={row.offerId} value={row.offerId}>{label(row)} · {row.available} available</option>)}</select>
    <span className="mt-1 block wrap-anywhere">{label(to)} · {to.available} available · {to.reserved} set aside for orders</span></label>
   <label className="block">Packs to add<input className={field} inputMode="numeric" value={toCount} onChange={event=>setToCount(event.target.value)}/></label>
   {physicalFrom!==null&&physicalTo!==null&&<output className="block font-semibold">{physicalFrom} {unitLabel(from,physicalFrom)} out · {physicalTo} {unitLabel(to,physicalTo)} in{valid?' · The totals match.':''}</output>}
   <label className="block">Why are you moving stock?<textarea className={field} rows={2} maxLength={maximumOfferReasonLength} value={reason} onChange={event=>setReason(event.target.value)}/></label>
   <label className="flex min-h-11 cursor-pointer items-start gap-3"><input className="mt-0.5 size-4 shrink-0" type="checkbox" checked={confirmed} onChange={event=>setConfirmation(event.target.checked?confirmationKey:null)}/>I’m moving the same items. I haven’t added any new stock.</label>
   <p id={hintId} className="text-muted-foreground" aria-live="polite">{command.blocked?'':hint}</p>
   <button type="button" className={button} aria-describedby={hintId} disabled={Boolean(hint)} onClick={()=>void move()}>Move stock</button>
  </fieldset>:<p className="mt-3 text-sm">First, check both counts above. Enter 0 for an empty option. The two options must use the same items. You need stock in the one you’re moving from.</p>}
  {command.status&&<output className="block mt-3 break-words text-sm">{command.status}</output>}
  <ProductOutcomeCheck command={command} label="Check if the move was saved"/>
  {command.pending?.payload&&command.pending.body&&<button type="button" className={button+' mt-3'} disabled={command.busy} onClick={()=>void command.retry()}>Try the same move again</button>}
 </details>;
}
