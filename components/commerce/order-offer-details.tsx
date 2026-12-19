import type {OrderOfferSnapshot} from '@/lib/products/offer-order-contract';

// Billing documents use the short end of the platform code for display only.
// All stock, fulfilment and return lookups keep the full identifier.
export function documentSku(sku:string) {
 return sku.slice(-8);
}

export function OrderOfferDetails({offer,forDocument=false}:{offer?:OrderOfferSnapshot|null;forDocument?:boolean}) {
 if(!offer)return null;
 if(forDocument){
  const details=offer.legacySelectionUnknown
   ? ['Original option details were not recorded.']
   : offer.selection.map(option=>`${option.name}: ${option.value}`);
  if(!offer.legacySelectionUnknown && !(offer.unitsPerOffer===1 && offer.baseUnit==='piece')){
   details.push(`${offer.unitsPerOffer} ${offer.baseUnit}${offer.unitsPerOffer===1?'':'s'} per offer`);
  }
  return details.length?<span className="block text-xs text-muted-foreground">{details.join(' · ')}</span>:null;
 }
 return <span className="block text-xs text-muted-foreground">
  {offer.legacySelectionUnknown ? 'Original option details were not recorded. ' : <>{offer.selection.map(option=>`${option.name}: ${option.value}`).join(' / ')}{offer.selection.length ? ' · ' : ''}{offer.unitsPerOffer} {offer.baseUnit} per offer · </>}
  SKU {offer.sku}
 </span>;
}
