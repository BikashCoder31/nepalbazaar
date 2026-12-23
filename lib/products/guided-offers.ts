import { isOfferLabel, maximumOfferOptionTypes, offerMoney, type OfferAxis, type OfferDraft, type OfferMatrix } from './offer-contracts';
import { priceApprovedVariant } from './variant-pricing';
import { calculatePriceGuidance, type PriceScenario } from './price-guidance';

export const choiceTypes = ['Colour', 'Size', 'Pack size', 'Custom option'] as const;
export const offerUnits = { piece: 'piece', gram: 'gram', millilitre: 'millilitre' } as const;
export const saleMeasures = {
  piece: { label: 'By item or pack', example: '1 mug or a set of 4 coasters', quantityLabel: 'Pieces per purchase', quantityExample: '4' },
  gram: { label: 'By weight (g)', example: 'A 250 g bag of incense', quantityLabel: 'Grams per purchase', quantityExample: '250' },
  millilitre: { label: 'By volume (ml)', example: 'A 100 ml bottle of oil', quantityLabel: 'Millilitres per purchase', quantityExample: '100' },
} satisfies Record<OfferDraft['baseUnit'], { label: string; example: string; quantityLabel: string; quantityExample: string }>;
export const saleMeasureUnits = Object.keys(saleMeasures) as Array<keyof typeof saleMeasures>;

export const optionLabelKey = (value: string) => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');
export const isPackSize = (axis: OfferAxis) => optionLabelKey(axis.label) === 'pack size';
export const offerCount = (value: string) => /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : null;

export function guidedStockCount(matrix: OfferMatrix) {
  const included = matrix.offers.filter(offer => offer.included);
  if (!included.length) return null;
  let total = 0;
  for (const offer of included) {
    const count = offerCount(offer.stockIntent);
    if (count === null) return null;
    if (!offer.browseOnly) total += count;
  }
  return Number.isSafeInteger(total) ? total : null;
}

export function draftCustomerPrice(price: string, returnEligibility: string, pricingEnabled: import('./price-additions').PricingMode) {
  const base = offerMoney(price);
  if (base === null || !pricingEnabled) return base;
  if (returnEligibility !== 'yes' && returnEligibility !== 'no') return null;
  try {
    return priceApprovedVariant(base, returnEligibility === 'yes', pricingEnabled).customerUnitPaisa;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}

export function draftOfferPrices(price: string, returnEligibility: string, pricingEnabled: import('./price-additions').PricingMode, terms?: PriceScenario | null) {
  const yourPrice = offerMoney(price);
  const customerPays = draftCustomerPrice(price, returnEligibility, pricingEnabled);
  const estimate = yourPrice !== null && terms ? calculatePriceGuidance({
    sellingPaisa: yourPrice, scenario: terms, costPaisa: null, targetPaisa: null, deductions: [],
  }) : null;
  return {
    yourPrice,
    customerPays,
    sellingFee: estimate?.state === 'estimated' ? estimate.feePaisa : null,
    youReceive: estimate?.state === 'estimated' ? estimate.afterFeePaisa : estimate?.state === 'fixed_supplier' ? estimate.agreedSupplierPaisa : null,
  };
}

export function newGuidedOffer(unitsPerOffer = '1'): OfferDraft {
  const id = crypto.randomUUID();
  return {
    id, selection: {}, price: '', compareAt: '', sku: '', mediaId: null, stockFamilyKey: id,
    baseUnit: 'piece', unitsPerOffer, stockIntent: '', included: true, browseOnly: false,
  };
}

export function isBlankOfferDetails(row: OfferDraft) {
  return !row.browseOnly && !row.mediaId && row.packedWeightGrams == null && row.baseUnit === 'piece'
    && (row.unitsPerOffer === '' || row.unitsPerOffer === '1')
    && [row.price, row.compareAt, row.stockIntent, row.sku].every(value => !value.trim());
}

export function addOfferValueNames(matrix: OfferMatrix, axisId: string, rawNames: string) {
  const axis = matrix.axes.find(item => item.id === axisId);
  if (!axis) return { matrix, error: 'This list is no longer available.' };
  const known = new Set(axis.values.map(item => optionLabelKey(item.label)));
  const names = rawNames.split(/[,\r\n]+/).map(name => name.trim()).filter(Boolean);
  if (!names.length) return { matrix, error: 'Enter at least one name.' };
  if (names.some(name => !isOfferLabel(name))) return { matrix, error: 'Use a name of up to 160 characters for each entry.' };
  const added = names.filter(name => {
    const key = optionLabelKey(name);
    if (known.has(key)) return false;
    known.add(key);
    return true;
  });
  if (!added.length) return { matrix, error: 'Those names are already on the list.' };
  if (axis.values.length + added.length > 200) return { matrix, error: 'Keep up to 200 names in this list.' };
  const values = [...axis.values, ...added.map(label => ({ id: crypto.randomUUID(), label }))];
  return { matrix: { ...matrix, axes: matrix.axes.map(item => item.id === axisId ? { ...item, values } : item) } };
}

export function renameOfferValue(matrix: OfferMatrix, axisId: string, valueId: string, rawName: string) {
  const axis = matrix.axes.find(item => item.id === axisId);
  if (!axis?.values.some(item => item.id === valueId)) return { matrix, error: 'This name is no longer on the list.' };
  const label = rawName.trim();
  if (!isOfferLabel(label)) return { matrix, error: 'Enter a name of up to 160 characters.' };
  if (axis.values.some(item => item.id !== valueId && optionLabelKey(item.label) === optionLabelKey(label))) {
    return { matrix, error: 'This name is already on the list.' };
  }
  const values = axis.values.map(item => item.id === valueId ? { ...item, label } : item);
  return { matrix: { ...matrix, axes: matrix.axes.map(item => item.id === axisId ? { ...item, values } : item) } };
}

type ColourSize = { colour: string; size: string };
export type PackAmount = Pick<OfferDraft, 'baseUnit' | 'unitsPerOffer'>;
type ColourSizePlan = {
  additions: { selection: Record<string, string>; existing?: OfferDraft }[];
  pack?: { axisId: string; name: string; amount: PackAmount };
  error?: string;
};

export function planColourSizeChoices(matrix: OfferMatrix, axes: ColourSize, target?: Partial<ColourSize>, amount?: PackAmount): ColourSizePlan {
  const colours = matrix.axes.find(axis => axis.id === axes.colour)?.values ?? [];
  const sizes = matrix.axes.find(axis => axis.id === axes.size)?.values ?? [];
  const targetColours = target?.colour === undefined ? colours : colours.filter(value => value.id === target.colour);
  const targetSizes = target?.size === undefined ? sizes : sizes.filter(value => value.id === target.size);
  const packAxis = matrix.axes.find(isPackSize);
  const packName = amount ? packLabel(amount) : '';
  if (!targetColours.length || !targetSizes.length || matrix.axes.length !== (packAxis ? 3 : 2)
    || (packAxis && !packName)) return { additions: [] };
  const packIds = new Set(packAxis?.values.filter(value => optionLabelKey(value.label) === optionLabelKey(packName)).map(value => value.id));
  if (packAxis && !packIds.size && packAxis.values.length >= 200) {
    return { additions: [], error: 'You’ve reached the pack size limit. Choose a pack size you already use.' };
  }

  const colourIds = new Set(targetColours.map(value => value.id));
  const sizeIds = new Set(targetSizes.map(value => value.id));
  const packMatches = (row: OfferDraft) => !packAxis || packIds.has(row.selection[packAxis.id]);
  const existingPairs = new Set(matrix.offers.filter(row => packMatches(row) && colourIds.has(row.selection[axes.colour])
    && sizeIds.has(row.selection[axes.size])).map(row => JSON.stringify([row.selection[axes.colour], row.selection[axes.size]])));
  const missingCount = targetColours.length * targetSizes.length - existingPairs.size;
  if (!missingCount) return { additions: [] };
  const limit = { additions: [], error: 'You can sell up to 100 choices for a product.' };
  if (missingCount > 100) return limit;

  const included = matrix.offers.filter(row => row.included);
  const axisIds = new Set(matrix.axes.map(axis => axis.id));
  const partial = included.filter(row => {
    const colour = row.selection[axes.colour];
    const size = row.selection[axes.size];
    if ((colour && !colourIds.has(colour)) || (size && !sizeIds.has(size))
      || !Object.keys(row.selection).every(key => axisIds.has(key))) return false;
    if (packMatches(row)) return !colour || !size;
    if (!colour && !size && isBlankOfferDetails(row)) return true;
    return packAxis && !row.selection[packAxis.id] && packLabel(row) === packName;
  });
  if (targetColours.length * targetSizes.length > 1 && partial.some(row => !isBlankOfferDetails(row))) {
    return { additions: [], error: 'Some choices already have details. Choose one colour and one size at a time to keep those details with the right item.' };
  }
  const namedSelections = (row: OfferDraft) => Object.values(row.selection).filter(Boolean).length;
  const available = partial.toSorted((a, b) => Number(isBlankOfferDetails(a)) - Number(isBlankOfferDetails(b))
    || namedSelections(b) - namedSelections(a));
  const additions: ColourSizePlan['additions'] = [];
  let newRows = 0;
  for (const colour of targetColours) {
    for (const size of targetSizes) {
      if (existingPairs.has(JSON.stringify([colour.id, size.id]))) continue;
      const match = available.findIndex(row => (!row.selection[axes.colour] || row.selection[axes.colour] === colour.id)
        && (!row.selection[axes.size] || row.selection[axes.size] === size.id));
      const existing = match === -1 ? undefined : available.splice(match, 1)[0];
      if (!existing) newRows++;
      additions.push({ selection: { [axes.colour]: colour.id, [axes.size]: size.id }, existing });
    }
  }
  if (included.length + newRows > 100) return limit;
  if (matrix.offers.length + newRows > 500) {
    return { additions: [], error: 'This draft has reached its saved choice limit. Remove blank choices before trying again.' };
  }
  return { additions, pack: packAxis && amount ? { axisId: packAxis.id, name: packName, amount } : undefined };
}

export function applyColourSizeChoices(matrix: OfferMatrix, plan: ColourSizePlan): OfferMatrix {
  if (!plan.additions.length) return matrix;
  const pack = plan.pack;
  const packAxis = matrix.axes.find(axis => axis.id === pack?.axisId);
  const knownPack = pack && packAxis?.values.find(value => optionLabelKey(value.label) === optionLabelKey(pack.name));
  const packValue = pack ? knownPack ?? { id: crypto.randomUUID(), label: pack.name } : undefined;
  const axes = packAxis && packValue && !knownPack
    ? matrix.axes.map(axis => axis.id === packAxis.id ? { ...axis, values: [...axis.values, packValue] } : axis)
    : matrix.axes;
  const updated = new Map<string, OfferDraft>();
  const added: OfferDraft[] = [];
  for (const { selection, existing } of plan.additions) {
    const row = existing ?? newGuidedOffer();
    const prepared = pack && packValue
      ? { ...row, ...pack.amount, selection: { ...selection, [pack.axisId]: packValue.id } }
      : { ...row, selection };
    if (existing) updated.set(existing.id, prepared);
    else added.push(prepared);
  }
  return { axes, offers: [...matrix.offers.map(row => updated.get(row.id) ?? row), ...added] };
}

export function packLabel(offer: PackAmount): string {
  const units = offerCount(offer.unitsPerOffer);
  if (!units) return '';
  if (offer.baseUnit !== 'piece') return `${units} ${offer.baseUnit === 'gram' ? 'g' : 'ml'}`;
  return units === 1 ? 'Single item' : `Pack of ${units}`;
}

/** Reuse an existing choice where possible. Editing one row must never rename a choice used by other rows. */
export function setOfferChoice(matrix: OfferMatrix, offerId: string, axisId: string, label: string): OfferMatrix {
  const axis = matrix.axes.find(item => item.id === axisId);
  const offer = matrix.offers.find(item => item.id === offerId);
  if (!axis || !offer) return matrix;

  const text = label.trim();
  const previous = axis.values.find(item => item.id === offer.selection[axisId]);
  const usedElsewhere = previous && matrix.offers.some(item => item.id !== offerId && item.selection[axisId] === previous.id);
  const existing = text ? axis.values.find(item => optionLabelKey(item.label) === optionLabelKey(text)) : undefined;
  if ((existing && existing.id === offer.selection[axisId]) || (!text && !Object.hasOwn(offer.selection, axisId))) return matrix;

  const reuseId = previous && !usedElsewhere ? previous.id : null;
  const remaining = reuseId && existing?.id !== reuseId ? axis.values.filter(item => item.id !== reuseId) : axis.values;
  if (text && !existing && remaining.length >= 200) return matrix;
  const choice = existing ?? (text ? { id: reuseId ?? crypto.randomUUID(), label: text } : undefined);
  const selection = { ...offer.selection };
  if (choice) selection[axisId] = choice.id;
  else delete selection[axisId];
  const values = choice && !existing ? [...remaining, choice] : remaining;
  return {
    axes: matrix.axes.map(item => item.id === axisId ? { ...item, values } : item),
    offers: matrix.offers.map(item => item.id === offerId ? { ...item, selection } : item),
  };
}

export function updateGuidedOffer(matrix: OfferMatrix, offer: OfferDraft, patch: Partial<OfferDraft>): OfferMatrix {
  const row = { ...offer, ...patch };
  const next = {
    ...matrix,
    offers: matrix.offers.some(item => item.id === offer.id)
      ? matrix.offers.map(item => item.id === offer.id ? row : item)
      : [...matrix.offers, row],
  };
  const pack = next.axes.find(isPackSize);
  return pack && (patch.unitsPerOffer !== undefined || patch.baseUnit !== undefined)
    ? setOfferChoice(next, row.id, pack.id, packLabel(row))
    : next;
}

export function addOfferAxis(matrix: OfferMatrix, label: string): OfferMatrix {
  if (matrix.axes.length >= maximumOfferOptionTypes || !label.trim() || matrix.axes.some(axis => optionLabelKey(axis.label) === optionLabelKey(label))) {
    return matrix;
  }
  const axis = { id: crypto.randomUUID(), label: label.trim(), values: [] };
  const next = { axes: [...matrix.axes, axis], offers: matrix.offers.length ? matrix.offers : [newGuidedOffer(isPackSize(axis) ? '' : '1')] };
  return isPackSize(axis)
    ? next.offers.reduce<OfferMatrix>((current, row) => setOfferChoice(current, row.id, axis.id, packLabel(row)), next)
    : next;
}

export function removeOfferValue(matrix: OfferMatrix, axisId: string, valueId: string): OfferMatrix {
  const axis = matrix.axes.find(item => item.id === axisId);
  if (!axis?.values.some(value => value.id === valueId)) return matrix;
  return {
    axes: matrix.axes.map(item => item.id === axisId ? { ...item, values: item.values.filter(value => value.id !== valueId) } : item),
    offers: matrix.offers.map(row => {
      if (row.selection[axisId] !== valueId) return row;
      const selection = { ...row.selection };
      delete selection[axisId];
      return { ...row, included: false, selection };
    }),
  };
}

export function removeOfferAxis(matrix: OfferMatrix, id: string): OfferMatrix | null {
  const axes = matrix.axes.filter(axis => axis.id !== id);
  const offers = matrix.offers.map(row => {
    const selection = { ...row.selection };
    delete selection[id];
    return { ...row, selection };
  });
  const combinations = offers.filter(row => row.included).map(row => JSON.stringify(axes.map(axis => row.selection[axis.id] ?? '')));
  if (new Set(combinations).size !== combinations.length) return null;
  return { axes, offers };
}
