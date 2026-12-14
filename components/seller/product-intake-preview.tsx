'use client';
import { ProductIntakePhotoPreview } from './product-intake-photo-preview';
import { sellerMoney } from '@/lib/seller/presentation';
import {ProposedVariantPricing} from '@/components/products/product-publication-facts';
import {detailText,productDetailGroups} from '@/lib/products/category-fields';
import {offerMoney,type OfferDraft} from '@/lib/products/offer-contracts';
import type {IntakeSnapshot} from '@/lib/products/intake-workspace';
export function ProductIntakePreview({snapshot,offer,uploads,photoFiles,caseId,showProposedPricing=false,variantPricing=null,compact=false,tradingName,customerPrice,customerStatus}:{snapshot:IntakeSnapshot;offer?:OfferDraft;uploads:readonly {id:string;mimeType:string}[];photoFiles?:ReadonlyMap<string,File>;caseId?:string;showProposedPricing?:boolean;variantPricing?:import('../../lib/products/price-additions').PricingMode|null;compact?:boolean;tradingName?:string|null;customerPrice?:number|null;customerStatus?:string}){
 const name=detailText(snapshot.answers,'nameEn'),description=detailText(snapshot.answers,'descriptionEn'),imageId=offer?.mediaId&&snapshot.mediaIds.includes(offer.mediaId)&&uploads.some(file=>file.id===offer.mediaId&&file.mimeType.startsWith('image/'))?offer.mediaId:snapshot.mediaIds.find(id=>uploads.some(file=>file.id===id&&file.mimeType.startsWith('image/'))),price=offer?offerMoney(offer.price):null;
 const selection=offer?snapshot.offers.axes.map(axis=>axis.values.find(value=>value.id===offer.selection[axis.id])?.label).filter(Boolean).join(' · '):'';
 if(compact)return <article aria-label="Customer preview" className="min-w-0 space-y-2 rounded-xl border border-[#E4DACA] bg-[#F5EFE3] p-3">
  <div className="grid aspect-[4/3] place-items-center overflow-hidden rounded-md border border-[#EEE5D5] bg-white">
    {imageId?<ProductIntakePhotoPreview key={imageId} id={imageId} caseId={caseId} file={photoFiles?.get(imageId)} alt={name||'Product photo'} className="h-full w-full" />:<p className="px-3 text-center text-sm text-[#46536F]">Cover photo not provided</p>}
  </div>
  <h3 className="break-words font-bold">{name||'Product name not provided'}</h3>
  {tradingName?<p className="break-words text-sm text-[#665B4C]">by {tradingName}</p>:null}
  <p className="font-bold">{customerPrice === undefined ? (price===null?'Price not provided':sellerMoney(price)) : customerPrice === null ? 'Customer price pending' : sellerMoney(customerPrice)}</p>
  {customerStatus && <p className="text-sm text-[#46536F]">{customerStatus}</p>}
 </article>;
 return <article aria-label="Customer preview" className="min-w-0 overflow-hidden rounded-2xl border bg-card">
  <div className="grid gap-0 md:grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)]"><div className="flex aspect-square items-center justify-center border-b bg-muted/35 p-5 md:border-b-0 md:border-r">{imageId?<ProductIntakePhotoPreview key={imageId} id={imageId} caseId={caseId} file={photoFiles?.get(imageId)} alt={name||'Product photo'} className="h-full w-full" />:<p className="text-center text-sm text-muted-foreground">Cover photo not provided</p>}</div>
  <div className="min-w-0 space-y-4 p-5"><p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Customer preview · private draft</p><h3 className="break-words font-heading text-2xl">{name||'Product name not provided'}</h3><p className="whitespace-pre-wrap break-words text-sm">{description||'Description not provided'}</p>{selection&&<p className="text-sm">{selection}</p>}{showProposedPricing&&offer?.included?
    <ProposedVariantPricing variantPricing={variantPricing} offer={offer} returnDeclaration={detailText(snapshot.answers,'returnEligible')}/>:
    <p className="text-xl font-semibold">{price===null?'Price not provided':new Intl.NumberFormat('en-NP',{style:'currency',currency:'NPR'}).format(price/100)}</p>}<p className="text-sm text-muted-foreground">{offer&&!offer.included?'Excluded from this candidate':offer?.browseOnly?'For viewing only':'Availability needs confirmation'}</p><p className="rounded-lg bg-muted px-4 py-3 text-sm">Private preview. Customers cannot order this draft.</p></div></div>
  <details className="border-t p-5"><summary className="cursor-pointer font-medium">Supplied product details</summary><dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">{productDetailGroups.flatMap(group=>group.fields).filter(field=>!['condition','coverImage','price','compareAtPrice','inventoryQuantity','sellerSku','occasionIds','nameEn','descriptionEn'].includes(field.key)).map(field=>{const value=detailText(snapshot.answers,field.key);return value?<div key={field.key} className="min-w-0"><dt className="text-muted-foreground">{field.label}</dt><dd className="whitespace-pre-wrap break-words">{value}</dd></div>:null;})}</dl></details>
 </article>;
}
