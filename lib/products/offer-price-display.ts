import type { PublicOffer, PublicOfferSet } from './public-offers';

/** The represented set is shared by cards, metadata, filters and selected-offer views. */
export function summarizePublicOffers(offers: readonly PublicOffer[]): PublicOfferSet['display'] {
  const available = offers.filter(offer=>offer.orderable);
  const shown = available.length ? available : offers;
  if (!shown.length) return { pricePaisa:null, maximumPricePaisa:null, from:false, compareAtPricePaisa:null };
  const minimum = Math.min(...shown.map(offer=>offer.pricePaisa));
  const maximum = Math.max(...shown.map(offer=>offer.pricePaisa));
  const first = shown[0];
  const samePair = shown.every(offer=>offer.pricePaisa===first.pricePaisa&&offer.compareAtPricePaisa===first.compareAtPricePaisa);
  return { pricePaisa:minimum, maximumPricePaisa:maximum, from:minimum!==maximum, compareAtPricePaisa:samePair?first.compareAtPricePaisa:null };
}
