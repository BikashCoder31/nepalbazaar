'use client';
import {createContext,useContext,useId,useMemo,useState,useSyncExternalStore,type ReactNode} from 'react';
import {notifyPublicCartStorage,usePublicCartStorage} from '@/hooks/use-public-cart-storage';
import {readPendingOfferCartAction} from '@/lib/cart/public-cart-reference';
import type {PublicOffer,PublicOfferSet} from '@/lib/products/public-offers';
import {ProductDiscount} from './product-discount';
import { colourSwatch, detailOption } from '@/lib/products/guided-product-details';
type Choice={valueId:string;name:string;value:string};
type Choices=Record<string,Choice>;
interface Selection {set:PublicOfferSet|null;selected:PublicOffer|null;choices:Choices;choose:(axisId:string,valueId:string)=>void;clear:()=>void;hydrated:boolean;retainedOfferId:string|null;busy:boolean;setBusy:(busy:boolean)=>void;}

function matchesChoices(offer: PublicOffer, choices: Choices) {
  return Object.entries(choices).every(([axisId, choice]) =>
    offer.selection.some(entry => entry.axisId === axisId && entry.valueId === choice.valueId),
  );
}

function keepCompatibleChoices(set: PublicOfferSet, choices: Choices, axisId: string) {
  const newest = { [axisId]: choices[axisId] };
  const candidates = set.offers.filter(offer => matchesChoices(offer, newest));
  if (!candidates.length || candidates.some(offer => matchesChoices(offer, choices))) return choices;

  // Keep the newest choice and as many of the buyer's other picks as can be bought together.
  // Leave cleared fields for the buyer to choose, even when only one value fits.
  let compatible = newest;
  let bestScore = -1;
  for (const offer of candidates) {
    const kept = offer.selection.filter(entry => choices[entry.axisId]?.valueId === entry.valueId);
    const score = kept.length + (offer.orderable ? set.axes.length : 0);
    if (score <= bestScore) continue;
    compatible = Object.fromEntries(kept.map(entry => [entry.axisId, choices[entry.axisId]]));
    bestScore = score;
  }
  return compatible;
}

function optionChoices(set: PublicOfferSet, axis: PublicOfferSet['axes'][number], choices: Choices, showStock: boolean) {
  const otherChoices = { ...choices };
  delete otherChoices[axis.id];
  return axis.values.flatMap(value => {
    const offers = set.offers.filter(offer =>
      offer.selection.some(entry => entry.axisId === axis.id && entry.valueId === value.id),
    );
    if (!offers.length) return [];
    const matching = offers.filter(offer => matchesChoices(offer, otherChoices));
    const statusOffers = matching.length ? matching : offers;
    const available = !showStock || statusOffers.some(offer => offer.orderable);
    const soldOut = !available && statusOffers.every(offer => offer.availability === 'out_of_stock');
    return [{ ...value, fits: matching.length > 0, available, note: available ? '' : soldOut ? 'Sold out' : 'Unavailable to order' }];
  });
}

function ProductOptionField({ set, axis, context, swatches, showStock }: {
  set: PublicOfferSet;
  axis: PublicOfferSet['axes'][number];
  context: Selection;
  swatches: boolean;
  showStock: boolean;
}) {
  const choice = context.choices[axis.id];
  const options = optionChoices(set, axis, context.choices, showStock);
  const available = options.filter(value => value.fits && value.available);
  const unavailable = options.filter(value => value.fits && !value.available);
  const alternatives = options.filter(value => !value.fits);
  const retained = choice && !options.some(value => value.id === choice.valueId);
  const hintId = useId();
  const showHint = !choice && available.length > 0 && available.length <= 4 && available.length < options.length;
  const label = axis.label.toLowerCase();

  if (swatches) {
    return (
      <fieldset className="min-w-0 space-y-2">
        <legend className="text-sm font-semibold">{axis.label}</legend>
        <div className="flex flex-wrap gap-2">
          {[...available, ...unavailable, ...alternatives].map(value => (
            <button
              key={value.id}
              type="button"
              aria-pressed={choice?.valueId === value.id}
              aria-label={value.fits ? undefined : [value.label, value.note, 'Changes your other choices'].filter(Boolean).join(' · ')}
              onClick={() => context.choose(axis.id, value.id)}
              className={'inline-flex min-h-11 max-w-full items-center gap-2 rounded-lg border px-2.5 text-left text-sm aria-pressed:border-[#14213D] aria-pressed:bg-[#F6F1E8] ' + (value.fits ? '' : 'border-dashed text-muted-foreground')}
            >
              <span className="size-4 shrink-0 rounded-full border border-[#D7C4A9]" aria-hidden="true" style={{ background: colourSwatch(value.label) }} />
              <span className="wrap-break-word">{value.label}{value.note ? ' · ' + value.note : ''}</span>
            </button>
          ))}
        </div>
        {retained ? <p className="text-sm text-muted-foreground">{choice.value} is no longer offered.</p> : null}
        {alternatives.length ? <p className="text-sm text-muted-foreground">Colours with dashed borders change your other choices.</p> : null}
      </fieldset>
    );
  }

  const renderOption = (value: (typeof options)[number]) => (
    <option key={value.id} value={value.id}>{value.label}{value.note ? ' · ' + value.note : ''}</option>
  );

  return (
    <label className="block min-w-0 text-sm font-medium">
      {axis.label}
      <select
        aria-label={axis.label}
        aria-describedby={showHint ? hintId : undefined}
        value={choice?.valueId ?? ''}
        onChange={event => context.choose(axis.id, event.target.value)}
        className="mt-1 block min-h-11 w-full rounded-lg border bg-background px-3"
      >
        <option value="">Choose {label}</option>
        {retained ? <option value={choice.valueId}>{choice.value} · No longer offered</option> : null}
        {alternatives.length ? (
          <>
            {available.length ? <optgroup label="Available with your choices">{available.map(renderOption)}</optgroup> : null}
            {unavailable.length ? <optgroup label="Currently unavailable">{unavailable.map(renderOption)}</optgroup> : null}
            <optgroup label="Changes your other choices">{alternatives.map(renderOption)}</optgroup>
          </>
        ) : options.map(renderOption)}
      </select>
      {showHint ? <span id={hintId} className="mt-1 block font-normal text-muted-foreground">Available with your choices · {available.map(value => value.label).join(', ')}</span> : null}
    </label>
  );
}

const OfferContext=createContext<Selection|null>(null);
export function useProductOfferSelection(){return useContext(OfferContext);}
const money=(value:number)=>new Intl.NumberFormat('en-NP',{style:'currency',currency:'NPR',maximumFractionDigits:2}).format(value/100);
type ProviderProps={productId:string;offerSet:PublicOfferSet|null|undefined;children:ReactNode;preview?:boolean;initialOfferId?:string;phonePreview?:boolean};
const subscribeQuery=(changed:()=>void)=>{window.addEventListener('popstate',changed);return()=>window.removeEventListener('popstate',changed);};
const querySnapshot=()=>window.location.search;
const serverQuerySnapshot=():undefined=>undefined;
function restoredChoice(raw:string|null|undefined,search:string|undefined,offerSet:PublicOfferSet|null|undefined):{choices:Choices;retainedOfferId:string|null}{
 const empty={choices:{},retainedOfferId:null};
 if(raw===undefined||search===undefined)return empty;
 try{
  const stored=JSON.parse(raw??'null'),saved=stored?.choices;
  if(saved&&typeof saved==='object'&&!Array.isArray(saved)&&Object.keys(saved).length<=3&&Object.entries(saved).every(([id,v])=>id.length<=80&&v&&typeof v==='object'&&['valueId','name','value'].every(field=>{const value=(v as Record<string,unknown>)[field];return typeof value==='string'&&value.length<=160;})))return {choices:saved as Choices,retainedOfferId:typeof stored.offerId==='string'?stored.offerId:null};
  const id=new URLSearchParams(search).get('offer'),offer=offerSet?.offers.find(row=>row.id===id);
  return {retainedOfferId:id,choices:offer?Object.fromEntries(offer.selection.map(row=>[row.axisId,{valueId:row.valueId,name:row.name,value:row.value}])):{}};
 }catch{return empty;}
}
export function ProductOfferProvider(props:ProviderProps){return <ScopedProductOfferProvider key={props.productId} {...props}/>;}
function ScopedProductOfferProvider({productId,offerSet,children,preview=false,initialOfferId,phonePreview=false}:ProviderProps){
 const [edited,setEdited]=useState<{choices:Choices;retainedOfferId:string|null}|null>(null),[sending,setBusy]=useState(false),key='hb:product-choice:'+productId;
 const raw=usePublicCartStorage(preview?null:key),pendingRaw=usePublicCartStorage(preview?null:'hb:cart-add:'+productId),search=useSyncExternalStore(subscribeQuery,querySnapshot,serverQuerySnapshot);
 const previewSearch=initialOfferId&&offerSet?.offers.some(offer=>offer.id===initialOfferId)?'?offer='+encodeURIComponent(initialOfferId):'';
 const restored=useMemo(()=>restoredChoice(preview?null:raw,preview?previewSearch:search,offerSet),[preview,previewSearch,raw,search,offerSet]);
 const {choices,retainedOfferId}=edited??restored,hydrated=preview||raw!==undefined&&search!==undefined&&pendingRaw!==undefined;
 const pending=useMemo(()=>preview?null:readPendingOfferCartAction(pendingRaw,productId),[preview,pendingRaw,productId]),busy=sending||Boolean(pending);
 const selected=useMemo(()=>{if(!offerSet||!hydrated||Object.keys(choices).length!==offerSet.axes.length)return null;return offerSet.offers.find(offer=>(!retainedOfferId||offer.id===retainedOfferId)&&offer.selection.every(choice=>choices[choice.axisId]?.valueId===choice.valueId))??null;},[offerSet,choices,hydrated,retainedOfferId]);
 function save(next:Choices){const offer=offerSet?.offers.find(row=>row.selection.length===Object.keys(next).length&&row.selection.every(choice=>next[choice.axisId]?.valueId===choice.valueId)),offerId=offer?.id??null;setEdited({choices:next,retainedOfferId:offerId});if(preview)return;try{sessionStorage.setItem(key,JSON.stringify({choices:next,offerId}));notifyPublicCartStorage(key);}catch{/* The visible choice still works when local storage is unavailable. */}}
 function choose(axisId: string, valueId: string) {
  const axis = offerSet?.axes.find(row => row.id === axisId);
  const value = axis?.values.find(row => row.id === valueId);
  if (offerSet && axis && value) {
    const next = { ...choices, [axisId]: { valueId, name: axis.label, value: value.label } };
    save(keepCompatibleChoices(offerSet, next, axisId));
  } else {
    const next = { ...choices };
    delete next[axisId];
    save(next);
  }
 }
 return <OfferContext.Provider value={{set:offerSet??null,selected,choices,choose,clear:()=>save({}),hydrated,retainedOfferId,busy,setBusy}}><div className={'mt-5 grid min-w-0 items-start gap-6 '+(phonePreview?'':'md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] md:gap-8 xl:gap-x-16')}>{children}</div></OfferContext.Provider>;
}
export function PhoneProductSummary({name,pricePaisa,from,purchasable}:{
 name:string;pricePaisa:number|null;from?:boolean;purchasable:boolean;
}){
 const context=useProductOfferSelection();
 const set=context?.set, selected=context?.selected;
 const price=selected?selected.pricePaisa:set?set.display.pricePaisa:pricePaisa;
 const canOrder=set?set.orderable:purchasable;
 return <div className="mb-3 space-y-1 lg:hidden">
  <h1 className="wrap-anywhere font-heading text-2xl font-semibold">{name}</h1>
  {price!==null && <p className="text-xl font-bold">{!selected && (set?set.display.from:from)?'From ':''}{money(price)}</p>}
  <p className="text-sm font-medium">{!canOrder?'This item can’t be ordered right now.'
   :selected&&!selected.orderable?'Try another option.':set&&!selected?'Choose an available option below.':'Available to order'}</p>
 </div>;
}

export function ProductOfferPrice({pricePaisa,compareAtPricePaisa,priceFrom,purchasable,inventoryQuantity,preview=false,draftPreview=false}:{pricePaisa:number|null;compareAtPricePaisa:number|null;priceFrom?:boolean;purchasable?:boolean;inventoryQuantity:number;preview?:boolean;draftPreview?:boolean}){
 const context=useProductOfferSelection(),set=context?.set,selected=context?.selected;
 const unavailableCombination=set&&context&&set.axes.length>0&&set.axes.every(axis=>context.choices[axis.id])&&!selected;
 const price=unavailableCombination?null:selected?selected.pricePaisa:set?set.display.pricePaisa:pricePaisa,comparison=selected?selected.compareAtPricePaisa:set?set.display.compareAtPricePaisa:compareAtPricePaisa,from=!selected&&(set?set.display.from:priceFrom);
 const browsing = !preview && set && !set.orderable;
 const status=browsing ? 'This item can’t be ordered right now.' : unavailableCombination?'Choose from the options listed above to see the price and availability.':set?(selected?(selected.orderable?`${selected.available} available for this option`:selected.availability==='out_of_stock'?'This option is out of stock':'This option is unavailable to order'):set.orderable?'Choose your options to see the exact price and availability.':'Options are currently unavailable to order'):purchasable&&inventoryQuantity>0?`${inventoryQuantity} available`:'Currently unavailable to order';
 return <div className="mt-5 border-y border-[#e2d6c2] py-4" aria-label="Product options and price">
  {set&&context&&(!preview||set.axes.length>0)?<fieldset disabled={context.busy||!context.hydrated} className="mb-5 space-y-3"><legend className="font-semibold">{browsing ? 'View options' : set.axes.length?'Choose your options':'Product option'}</legend>
   {set.axes.map(axis => (
    <ProductOptionField key={axis.id} set={set} axis={axis} context={context}
      swatches={Boolean(detailOption([axis], 'colour'))} showStock={!preview || draftPreview} />
   ))}
   {Object.entries(context.choices).filter(([id])=>!set.axes.some(axis=>axis.id===id)).map(([id,choice])=><p key={id} className="text-sm">Previously selected {choice.name}: {choice.value}. This choice is no longer offered.</p>)}
   {context.retainedOfferId&&!set.offers.some(offer=>offer.id===context.retainedOfferId)?<p className="text-sm">Your previously selected option is no longer offered. Choose a current option explicitly.</p>:null}
   {Object.keys(context.choices).length>0||context.retainedOfferId?<button type="button" className="min-h-11 text-sm font-medium text-primary underline" onClick={context.clear}>Clear choices</button>:null}
  </fieldset>:null}
  {price!==null?<div className="flex flex-wrap items-baseline gap-x-4 gap-y-1"><p className="wrap-break-word text-3xl font-bold tracking-tight text-[#14213d] sm:text-4xl" data-public-offer-price>{from?'From ':''}{money(price)}</p><ProductDiscount pricePaisa={price} originalPaisa={comparison}/></div>:<p className="text-sm text-muted-foreground">{preview?'Price not provided.':'No current offer price is available.'}</p>}
  {selected&&(!preview||selected.unitsPerOffer>0)?<p className="mt-2 text-sm text-muted-foreground">Each purchase includes {selected.unitsPerOffer} {selected.baseUnit}{selected.unitsPerOffer===1?'':'s'}.</p>:null}
  {(!preview||draftPreview)&&<p aria-live="polite" className="mt-4 rounded-lg bg-muted px-3 py-2 text-sm">{status}</p>}
 </div>;
}
