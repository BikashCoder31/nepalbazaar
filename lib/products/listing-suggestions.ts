import type { IntakeSnapshot } from './intake-workspace';
import type { ListingAiSuggestions } from './listing-ai';
import { detailText } from './category-fields';
import { newGuidedOffer } from './guided-offers';
import { maximumStockCount, offerMoney } from './offer-contracts';

export const listingLabels = {
  nameEn: 'Product name', descriptionEn: 'Description', categoryId: 'Category',
  unitContents: 'What the buyer gets', materials: 'Materials', careInstructions: 'Care',
  colour: 'Colour', price: 'Selling price (NPR)', inventoryQuantity: 'Items ready to sell',
} as const;
export type SuggestionKey = keyof typeof listingLabels;
export type CategoryChoice = { id: string; nameEn: string };
export type ListingSuggestion = { key: SuggestionKey; value: string; label: string; display: string };

export function availableSuggestions(draft: IntakeSnapshot, suggestions: ListingAiSuggestions,
  categories: readonly CategoryChoice[]): ListingSuggestion[] {
  const result: ListingSuggestion[] = [];
  for (const key of Object.keys(listingLabels) as SuggestionKey[]) {
    const raw = suggestions[key];
    if (typeof raw !== 'string' || !raw.trim()) continue;
    const value = raw.trim();
    let display = value;
    if (key === 'categoryId') {
      const category = categories.find(c => c.id === value);
      if (draft.categoryId || !category) continue;
      display = category.nameEn;
    } else {
      if (detailText(draft.answers, key)) continue;
      if (key === 'colour' && draft.offers.axes.length) continue;
      if (key === 'price' || key === 'inventoryQuantity') {
        // A single figure in a note cannot be assigned to multiple choices or a pack.
        const [first] = draft.offers.offers;
        if (draft.offers.axes.length || draft.offers.offers.length > 1 ||
          (first && (!first.included || first.browseOnly || first.baseUnit !== 'piece' || first.unitsPerOffer !== '1')) ||
          (detailText(draft.answers, 'packQuantity') || '1') !== '1') continue;
        if (key === 'price' && (first?.price || !offerMoney(value))) continue;
        if (key === 'inventoryQuantity' && (first?.stockIntent || !/^[1-9]\d*$/.test(value) ||
          Number(value) > maximumStockCount)) continue;
      }
    }
    result.push({ key, value, display, label: listingLabels[key] });
  }
  return result;
}

export function applyListingSuggestions<T extends IntakeSnapshot>(draft: T,
  suggestions: ListingAiSuggestions, categories: readonly CategoryChoice[], selected: ReadonlySet<SuggestionKey>): T {
  const changes = availableSuggestions(draft, suggestions, categories).filter(row => selected.has(row.key));
  if (!changes.length) return draft;
  const next = { ...draft, answers: { ...draft.answers } };
  for (const { key, value } of changes) {
    if (key === 'categoryId') next.categoryId = value;
    else if (key === 'price' || key === 'inventoryQuantity') {
      const original = next.offers.offers[0] ?? newGuidedOffer();
      const updated = { ...original, [key === 'price' ? 'price' : 'stockIntent']: value };
      next.offers = { ...next.offers, offers: [updated] };
      if (key === 'inventoryQuantity') next.answers.inventoryQuantity = value;
    } else next.answers[key] = value;
  }
  return next;
}
