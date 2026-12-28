import type { PublicProductRow } from '@/lib/db/repositories/products';
import { publicPromises, warrantyFields } from './product-promises';
import { detailText, type ProductDetailKey } from './category-fields';
import { draftCustomerPrice, offerCount, offerUnits } from './guided-offers';
import type { IntakeSnapshot } from './intake-workspace';
import { offerMoney, offerPackedWeightGrams } from './offer-contracts';
import { summarizePublicOffers } from './offer-price-display';
import type { PublicOffer } from './public-offers';
import { publicProductDetails } from './truthful-presentation';

type PreviewSettings = {
  id: string;
  sellerId: string;
  tradingName: string;
  categoryName: string;
  participationRoute?: PublicProductRow['participationRoute'];
  launchPricing: import('./price-additions').PricingMode;
  uploads: readonly { id: string; mimeType: string; state?: string }[];
};

function publicDate(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const time = Date.parse(date + 'T00:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10)===date ? time : null;
}

export function sellerProductPreview(snapshot: IntakeSnapshot, settings: PreviewSettings) {
  const fact = (key: ProductDetailKey) => detailText(snapshot.answers,key);
  const nameEn = fact('nameEn') || 'Product name not provided';
  const returnEligibility = fact('returnEligible');
  const media = snapshot.mediaIds.flatMap(id=>{
    const image=settings.uploads.find(upload=>upload.id===id&&(upload.state===undefined||upload.state==='ready'));
    return image?[{ id, mimeType:image.mimeType, altEn:nameEn, src:'/api/seller/product-intakes/media/' + encodeURIComponent(id) }]:[];
  });
  const images = media.filter(item=>item.mimeType.startsWith('image/'));
  const axes = snapshot.offers.axes.filter(axis=>axis.label.trim());
  const offers = snapshot.offers.offers.flatMap((row): PublicOffer[]=>{
    const price = draftCustomerPrice(row.price, returnEligibility, settings.launchPricing);
    if(!row.included||price===null)return [];
    const selection=axes.flatMap(axis=>{
      const value=axis.values.find(choice=>choice.id===row.selection[axis.id]&&choice.label.trim());
      return value?[{axisId:axis.id,valueId:value.id,name:axis.label,value:value.label}]:[];
    });
    if(selection.length!==axes.length)return [];
    const previous=offerMoney(row.compareAt);
    const stock=offerCount(row.stockIntent);
    const available=stock??0;
    const orderable=!row.browseOnly&&available>0;
    const photo = images.find(image => image.id === row.mediaId);
    return [{
      id:row.id,versionId:settings.id,sku:'',selection,pricePaisa:price,
      compareAtPricePaisa:previous!==null&&previous>price?previous:null,
      mediaId:photo?.id??images[0]?.id??null,hasMatchedPhoto:!!photo,
      packedWeightGrams:offerPackedWeightGrams(row,snapshot.packedWeightGrams),
      available,orderable,availability:orderable?'available':!row.browseOnly&&stock===0?'out_of_stock':'unavailable_to_order',
      baseUnit:Object.hasOwn(offerUnits,row.baseUnit)?row.baseUnit:'piece',unitsPerOffer:offerCount(row.unitsPerOffer)??0,
    }];
  });
  const display = summarizePublicOffers(offers);
  const promises = publicPromises(snapshot.answers);
  const preparation = offerCount(fact('preparationDays'));
  const purchasable = offers.some(row=>row.orderable);
  const details = Object.fromEntries((['brand','model','unitContents','packQuantity','sizeGuide','compatibility','power'] as const)
    .map(field=>[field,fact(field)]));
  const product = publicProductDetails({
    id:settings.id,sellerId:settings.sellerId,slug:'',media,
    nameEn,nameNe:fact('nameNe')||null,descriptionEn:fact('descriptionEn'),
    pricePaisa:display.pricePaisa,compareAtPricePaisa:display.compareAtPricePaisa,
    priceFrom:display.from,purchasable,inventoryQuantity:offers.filter(row=>row.orderable).reduce((count,row)=>count+row.available,0),
    producer:fact('producer'),countryOfOrigin:fact('countryOfOrigin'),originEvidenceStatus:'seller_declared',
    materials:fact('materials'),dimensions:fact('dimensions')||null,size:fact('size')||null,
    originStory:fact('originStory')||null,colour:fact('colour')||null,variations:fact('variations')||null,
    specifications:fact('specifications')||null,careInstructions:fact('careInstructions')||null,
    safetyInformation:fact('safetyInformation')||null,returnConditions:fact('returnConditions')||null,
    returnEligible:returnEligibility==='yes'?1:0,
    warranty:fact('warrantyOffered')==='yes'?warrantyFields.map(fact).filter(Boolean).join('\n'):null,
    madeToOrder:fact('madeToOrder')==='yes'?1:0,preparationDays:preparation??0,
    manufacturedAt:publicDate(fact('manufacturedAt')),expiresAt:publicDate(fact('expiresAt')),
    tradingName:settings.tradingName,categoryName:settings.categoryName,participationRoute:settings.participationRoute,
    primaryMediaId:images[0]?.id??null,
    // Step 2 promises are available before the seller adds a price in Step 3.
    offerSet:offers.length||axes.length||Object.keys(promises).length?{
      productId:settings.id,versionId:settings.id,publicVersionId:null,orderable:purchasable,
      axes:axes.map(axis=>({...axis,values:axis.values.filter(value=>value.label.trim())})),offers,display,details:{...details,...promises},
    }:null,
  }) satisfies PublicProductRow;
  return {product,preparationRecorded:preparation!==null};
}
