import { detailOption } from './guided-product-details';
import { type OfferAxis, validOfferId } from './offer-contracts';
import { summarizePublicOffers } from './offer-price-display';
import type { PublicOffer, PublicOfferSet } from './public-offers';

type Choice = { valueId: string; name: string; value: string };
export type Choices = Record<string, Choice>;
export type BuyerSelection = {
  choices: Choices;
  retainedOfferId: string | null;
  missing?: boolean;
};
export type RequestedChoice = { offer?: string; colour?: string };

function offerChoices(offer: PublicOffer): Choices {
  return Object.fromEntries(offer.selection.map(({ axisId, ...choice }) => [axisId, choice]));
}

function matches(offer: PublicOffer, choices: Choices) {
  return Object.entries(choices).every(([axisId, choice]) =>
    offer.selection.some(entry => entry.axisId === axisId && entry.valueId === choice.valueId),
  );
}

export function currentSelection(set: PublicOfferSet, choices: Choices): BuyerSelection {
  const exact = Object.keys(choices).length === set.axes.length
    ? set.offers.find(offer => matches(offer, choices))
    : null;
  return { choices, retainedOfferId: exact?.id ?? null };
}

/** A new colour can change size, but never silently change the number of items in a pack. */
export function chooseOption(set: PublicOfferSet, choices: Choices, axisId: string, valueId: string): BuyerSelection {
  const axis = set.axes.find(axis => axis.id === axisId);
  const value = axis?.values.find(value => value.id === valueId);
  const previous = { ...choices };
  delete previous[axisId];
  if (!axis || !value) return currentSelection(set, previous);

  const newest = { [axisId]: { valueId, name: axis.label, value: value.label } };
  const candidates = set.offers.filter(offer => matches(offer, newest));
  const size = detailOption(set.axes, 'size');
  const colour = detailOption(set.axes, 'colour');
  const choosingColour = colour?.id === axisId;
  const orderable = candidates.filter(offer => offer.orderable);
  // A size from another colour might exist here but be sold out.
  const pool = choosingColour && orderable.length ? orderable : candidates;
  let kept: Choices = newest;
  let score = -1;
  for (const offer of pool) {
    const compatible = offer.selection.filter(entry => previous[entry.axisId]?.valueId === entry.valueId);
    const rank = compatible.length * 2 + Number(offer.orderable);
    if (rank <= score) continue;
    kept = { ...Object.fromEntries(compatible.map(entry => [entry.axisId, previous[entry.axisId]])), ...newest };
    score = rank;
  }

  if (size && choosingColour && !kept[size.id]) {
    const possible = orderable.filter(offer => matches(offer, kept));
    const sizes = new Set(possible.map(offer => offer.selection.find(row => row.axisId === size.id)?.valueId));
    if (sizes.size === 1 && possible.length) kept[size.id] = offerChoices(possible[0])[size.id];
  }
  return currentSelection(set, kept);
}

function remembered(raw: string | null | undefined): BuyerSelection | null {
  if (!raw) return null;
  try {
    const { choices, offerId } = JSON.parse(raw);
    if (!choices || typeof choices !== 'object' || Array.isArray(choices) || Object.keys(choices).length > 3) return null;
    if (!Object.entries(choices).every(([id, choice]) => validOfferId(id) && choice && typeof choice === 'object' &&
      ['valueId', 'name', 'value'].every(field => {
        const text = (choice as Record<string, unknown>)[field];
        return typeof text === 'string' && text.length <= 160;
      }))) return null;
    return { choices, retainedOfferId: validOfferId(offerId) ? offerId : null };
  } catch {
    return null;
  }
}

export function restoreSelection(set: PublicOfferSet | null | undefined, requested: RequestedChoice, raw?: string | null): BuyerSelection {
  const empty = { choices: {}, retainedOfferId: null };
  // Links identify a specific cart line or search result, even if the choice has since disappeared.
  if (requested.offer !== undefined) {
    const offer = set?.offers.find(row => row.id === requested.offer);
    return offer ? { choices: offerChoices(offer), retainedOfferId: offer.id }
      : { ...empty, retainedOfferId: requested.offer, missing: true };
  }
  if (requested.colour !== undefined) {
    const colour = set && detailOption(set.axes, 'colour');
    return set && colour?.values.some(row => row.id === requested.colour)
      ? chooseOption(set, {}, colour.id, requested.colour)
      : { ...empty, missing: true };
  }
  const saved = remembered(raw);
  if (!saved) return empty;
  const matchesSaved = set?.offers.filter(offer => matches(offer, saved.choices)) ?? [];
  if (saved.retainedOfferId) {
    const exact = matchesSaved.find(offer => offer.id === saved.retainedOfferId);
    return exact ? { ...saved, choices: offerChoices(exact) } : { ...saved, missing: true };
  }
  if (!set || !matchesSaved.length) return { ...saved, missing: Object.keys(saved.choices).length > 0 };
  const current = offerChoices(matchesSaved[0]);
  return currentSelection(set, Object.fromEntries(Object.keys(saved.choices).map(id => [id, current[id]])));
}

export function selectionSummary(set: PublicOfferSet | null | undefined, selection: BuyerSelection) {
  const { choices, retainedOfferId } = selection;
  const matchesChoice = set?.offers.filter(offer => matches(offer, choices) && (!retainedOfferId || retainedOfferId === offer.id)) ?? [];
  const missing = Boolean(selection.missing || (retainedOfferId && !matchesChoice.length));
  const selected = set && !missing && set.axes.length === Object.keys(choices).length ? matchesChoice[0] ?? null : null;
  const display = missing ? summarizePublicOffers([]) : set && !Object.keys(choices).length && !selected
    ? set.display : summarizePublicOffers(matchesChoice);
  const next = set?.axes.find(axis => !choices[axis.id]);
  let guidance: string | null = null;
  if (missing) guidance = 'That choice is no longer offered. Choose again.';
  else if (set && !selected?.orderable) {
    if (matchesChoice.length && matchesChoice.every(offer => offer.availability === 'out_of_stock')) {
      guidance = set.orderable ? 'Sold out. Try another choice.' : 'Sold out.';
    } else if (!set.orderable) guidance = 'This item can’t be ordered right now.';
    else if (!matchesChoice.some(offer => offer.orderable)) guidance = 'Unavailable. Try another choice.';
    else if (next) guidance = 'Choose ' + next.label.toLowerCase() + ' to continue.';
  }
  const nextAxis = !missing && set?.orderable && matchesChoice.some(row => row.orderable) ? next : undefined;
  return { selected, display, guidance, missing, nextAxis };
}

export function optionChoices(set: PublicOfferSet, axis: OfferAxis, choices: Choices, showStock: boolean) {
  const others = { ...choices };
  delete others[axis.id];
  const colour = detailOption(set.axes, 'colour');
  const isSize = detailOption(set.axes, 'size')?.id === axis.id;
  return axis.values.flatMap(value => {
    const offers = set.offers.filter(offer =>
      offer.selection.some(entry => entry.axisId === axis.id && entry.valueId === value.id),
    );
    if (!offers.length) return [];
    const matching = offers.filter(offer => matches(offer, others));
    const notOffered = isSize && colour && choices[colour.id] &&
      !offers.some(offer => matches(offer, { [colour.id]: choices[colour.id] }));
    // Colour starts a new choice. Show whether it can be ordered in any size.
    const statusOffers = axis.id === colour?.id || !matching.length ? offers : matching;
    const available = !showStock || statusOffers.some(offer => offer.orderable);
    const soldOut = !available && statusOffers.every(offer => offer.availability === 'out_of_stock');
    const note = notOffered ? 'Not offered' : available ? '' : soldOut ? 'Sold out' : 'Unavailable to order';
    return [{ ...value, fits: matching.length > 0, available, disabled: Boolean(notOffered), note }];
  });
}
