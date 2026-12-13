'use client';
import {taskTime} from '@/lib/admin/task-time';
import {submittedChoicePrice,choiceLabel} from '@/lib/products/review-choices';
import {publicPublicationSnapshot} from '@/lib/products/publication-view';
import {useState} from 'react';
import type {getProductPublicationReview} from '@/lib/products/publication';

type Review=Awaited<ReturnType<typeof getProductPublicationReview>>;
const money=(paisa:number)=>(paisa/100).toFixed(2);
function scopeLabel(scope:string){const facts=JSON.parse(scope) as Record<string,string>;return [facts.condition==='new'?'':facts.condition,facts.unitContents,facts.packQuantity?`Pack quantity: ${facts.packQuantity}`:''].filter(Boolean).join(' · ');}
export function ProductOrderablePriceHistory({view,disabled,onCapture}:{view:Review;disabled:boolean;onCapture:(offerId:string,reason:string)=>Promise<void>}){
 const [offerId,setOfferId]=useState(''),[reason,setReason]=useState('');
 const current=view.current?publicPublicationSnapshot(view.current).offers.offers:[],chosen=current.find(row=>row.id===offerId)??current[0],history=view.priceHistory??[];
 return <details className="rounded-xl border bg-white px-4"><summary className="cursor-pointer py-3 font-semibold">Check previous prices · {history.length}</summary><section aria-label="Observed orderable price history" className="space-y-3 pb-4"><h3 className="font-medium">Observed orderable prices</h3><p className="text-sm">These are prices shoppers could pay at specific times. Availability may have changed in between. Check for changes to the item, pack or price before accepting an old price.</p>
 {current.map(row=>{
    const proposed=view.candidate.snapshot.offers.offers.find(offer=>offer.id===row.id&&offer.included);
    const price=proposed?submittedChoicePrice(proposed,view.candidate.snapshot.answers,view.presentation.variantPricing).buyer:null;
    const previous=submittedChoicePrice(row,view.current!.details,view.presentation.variantPricing).buyer;
    const difference=price!==null&&previous!==null?price-previous:null;
    return <p key={row.id} className="text-sm">{choiceLabel(row,view.current!.axes)} · Current buyer price {previous===null?'unavailable':'NPR '+money(previous)}
      {difference!==null&&difference!==0&&previous!==null?' · Proposed '+(difference>0?'increase':'decrease')+' of NPR '+money(Math.abs(difference))+' ('+(Math.abs(difference)/previous*100).toFixed(2)+'%)':''}</p>;
 })}
 {history.length?<ol className="max-h-72 space-y-2 overflow-y-auto text-sm">{history.map(row=><li key={row.id} className="break-words">{current.find(offer=>offer.id===row.offerId)?.sku||row.offerId} · NPR {money(row.sellingPaisa)} · observed {taskTime(row.observedAt)} · {scopeLabel(row.scope)}</li>)}</ol>:<p className="text-sm">There are no records of a price buyers could order at. Earlier drafts alone cannot prove an old price.</p>}
 {chosen&&view.currentVersionId&&<fieldset disabled={disabled} className="space-y-3"><label className="grid gap-2 text-sm">Which choice do you want to check?<select className="min-h-11 rounded border p-2" value={chosen.id} onChange={event=>setOfferId(event.target.value)}>{current.map(row=><option key={row.id} value={row.id}>{choiceLabel(row,view.current!.axes)}</option>)}</select></label><label className="grid gap-2 text-sm">Why are you saving this price?<textarea className="min-h-16 rounded border p-2" value={reason} maxLength={1000} onChange={event=>setReason(event.target.value)}/></label><button type="button" className="min-h-11 rounded border px-4 py-2 disabled:opacity-50" disabled={reason.trim().length<10} onClick={()=>void onCapture(chosen.id,reason)}>Save the current buyer price</button><p className="text-sm">We check whether buyers can order this choice now, including shop approval and available stock. A discount still needs a separate review.</p></fieldset>}
 </section></details>;
}
