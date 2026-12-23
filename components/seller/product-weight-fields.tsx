'use client';

import type { ReadinessIssue } from '@/lib/products/category-fields';
import { guidedOfferControlId } from '@/lib/products/guided-product-steps';
import { offerChoiceName, type OfferDraft } from '@/lib/products/offer-contracts';
import { PackedProductWeightInput, packedProductWeightIssue } from './packed-weight-input';
import type { ProductDraft } from './use-product-intake';

function weightRows(draft: ProductDraft) {
  return draft.offers.offers.flatMap((row, index) => row.included ? [{
    row,
    name: offerChoiceName(draft.offers.axes.map(axis =>
      axis.values.find(value => value.id === row.selection[axis.id])?.label ?? ''), index),
    invalid: Object.hasOwn(draft.invalidChoiceWeights ?? {}, row.id) ? draft.invalidChoiceWeights?.[row.id] : undefined,
  }] : []);
}

export function productWeightIssues(draft: ProductDraft, maxGrams?: number | null): ReadinessIssue[] {
  const issues: ReadinessIssue[] = [];
  const rows = weightRows(draft);
  const shared = packedProductWeightIssue(draft.packedWeightGrams, draft.invalidPackedWeight, maxGrams);
  const usesShared = !rows.length || rows.some(({row, invalid}) => row.packedWeightGrams == null && !invalid);
  if (shared && (usesShared || shared.code !== 'missing')) issues.push(shared);
  for (const { row, name, invalid } of rows) {
    if (row.packedWeightGrams == null && !invalid) continue;
    const issue = packedProductWeightIssue(row.packedWeightGrams, invalid, maxGrams);
    if (issue && issue.code !== 'policy') issues.push({ ...issue, offerId: row.id, reason: name + ' · ' + issue.reason });
  }
  return issues;
}

export function ProductWeightFields({ draft, maxGrams, highlightMissing, example, onChange }: {
  draft: ProductDraft;
  maxGrams?: number | null;
  highlightMissing?: boolean;
  example: string;
  onChange: (edit: (draft: ProductDraft) => ProductDraft) => void;
}) {
  const rows = weightRows(draft);
  const separate = rows.some(({row, invalid}) => row.packedWeightGrams != null || !!invalid);
  const choices = rows.length > 1 || separate;
  const shared = draft.packedWeightGrams;
  const sharedRequired = maxGrams !== undefined && (!rows.length || rows.some(({row}) => row.packedWeightGrams == null));
  function editChoice(row: OfferDraft, grams: number | null, invalid?: string) {
    onChange(current => {
      const errors = { ...current.invalidChoiceWeights };
      if (invalid) errors[row.id] = invalid;
      else delete errors[row.id];
      return { ...current, invalidChoiceWeights: errors, offers: { ...current.offers, offers: current.offers.offers.map(item =>
        item.id === row.id && !invalid ? { ...item, packedWeightGrams: grams } : item) } };
    });
  }
  return <div className="col-span-full min-w-0 space-y-3 text-sm">
    {choices && <p className="text-[#46536F]">Weigh each choice after packing. Use a shared weight for choices that weigh the same, or enter each weight below.</p>}
    <PackedProductWeightInput grams={shared} label={choices ? 'Shared packed weight' : undefined}
      required={sharedRequired} maxGrams={maxGrams} highlightMissing={highlightMissing}
      invalidText={draft.invalidPackedWeight} example={example}
      onChange={(packedWeightGrams, invalidPackedWeight) => onChange(current => ({ ...current, packedWeightGrams, invalidPackedWeight }))} />
    {choices && <details className="rounded-lg border border-[#E4DACA] px-3">
      <summary className="min-h-11 cursor-pointer py-3 font-semibold">Packed weight for each choice ({rows.length})</summary>
      {separate && shared != null && !draft.invalidPackedWeight && <div className="mb-3 rounded-lg bg-[#F6F1E8] p-3">
        <p>This replaces all separate weights with the shared weight. You can still change one below.</p>
        <button type="button" className="min-h-11 font-semibold underline" onClick={() => onChange(current => ({
          ...current, invalidChoiceWeights: undefined, offers: { ...current.offers,
            offers: current.offers.offers.map(item => item.included ? { ...item, packedWeightGrams: null } : item) },
        }))}>Use {shared} g for all {rows.length} choices</button>
      </div>}
      <div className="grid min-w-0 gap-4 pb-3 @lg:grid-cols-2">
        {rows.map(({ row, name, invalid }) => <PackedProductWeightInput
          key={row.id} id={guidedOfferControlId(row.id, 'packedWeightGrams')} label={name + ' packed weight'}
          grams={row.packedWeightGrams} fallbackGrams={shared} maxGrams={maxGrams} required={maxGrams !== undefined && shared == null}
          invalidText={invalid} example={example} onChange={(grams, invalid) => editChoice(row, grams, invalid)} />)}
      </div>
    </details>}
  </div>;
}
