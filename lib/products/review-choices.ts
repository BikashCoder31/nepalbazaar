import { detailText, type ProductDetailAnswers } from './category-fields';
import {
  offerMoney,
  type OfferDraft,
  type OfferMatrix,
} from './offer-contracts';
import { priceApprovedVariant } from './variant-pricing';

/** A single price is for the entire choice, never multiplied by its number of pieces. */
export function submittedChoicePrice(
  offer: OfferDraft,
  answers: ProductDetailAnswers,
  additions: import('./price-additions').PricingMode | null,
) {
  const seller = offerMoney(offer.price);
  if (seller === null || additions === null)
    return { seller, added: null, buyer: null };
  if (!additions) return { seller, added: 0, buyer: seller };
  try {
    const price = priceApprovedVariant(
      seller,
      detailText(answers, 'returnEligible') !== 'no', additions,
    );
    return {
      seller,
      added: price.additionPaisa,
      buyer: price.customerUnitPaisa,
    };
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    return { seller, added: null, buyer: null };
  }
}

export function choiceContents(offer: OfferDraft) {
  if (offer.baseUnit === 'piece')
    return Number(offer.unitsPerOffer) === 1
      ? 'Single'
      : 'Pack of ' + offer.unitsPerOffer;
  return offer.unitsPerOffer + (offer.baseUnit === 'gram' ? ' g' : ' ml');
}

export function choiceOptions(offer: OfferDraft, axes: OfferMatrix['axes']) {
  return axes.map((axis) => ({
    id: axis.id,
    name: axis.label,
    value:
      axis.values.find((value) => value.id === offer.selection[axis.id])
        ?.label ?? 'Not selected',
  }));
}

export function choiceLabel(offer: OfferDraft, axes: OfferMatrix['axes']) {
  return [
    ...choiceOptions(offer, axes).map(
      (option) => option.name + ' · ' + option.value,
    ),
    choiceContents(offer),
    offer.sku,
  ]
    .filter(Boolean)
    .join(' · ');
}

export type ReviewPriceReference = {
  offerId: string;
  decision: string;
  sellingPaisa: number;
  comparePaisa: number;
};

/** The source reader has already restricted proofs to the exact seller, product, version and physical offer. */
export function verifiedPrice(
  offer: OfferDraft,
  references: readonly ReviewPriceReference[],
) {
  const reference = references.find((proof) => proof.offerId === offer.id);
  return reference?.decision === 'approved' &&
    reference.sellingPaisa === offerMoney(offer.price) &&
    reference.comparePaisa === offerMoney(offer.compareAt)
    ? reference.comparePaisa
    : null;
}
