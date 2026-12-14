'use client';

import { useState } from 'react';
import { additionFor, validatePriceAdditions, type PriceAdditions } from '@/lib/products/price-additions';

function rupees(paisa: number) {
  return 'NPR ' + (paisa / 100).toLocaleString('en-NP', { maximumFractionDigits: 2 });
}

export function priceAdditionSummary(policy: PriceAdditions, short = false) {
  if (short) return policy.enabled ? 'On' : 'Off';
  const { thresholdPaisa, lowAdditionPaisa, highAdditionPaisa, nonReturnableBps } = policy;
  return (policy.enabled ? 'On' : 'Off · Saved amounts') + ' · ' + rupees(lowAdditionPaisa)
    + ' below ' + rupees(thresholdPaisa) + ', ' + rupees(highAdditionPaisa)
    + ' from there up. ' + nonReturnableBps / 100 + '% for items buyers can’t return.';
}

const inputStyle = 'block min-h-11 w-full rounded-lg border border-[#D3C5AD] bg-white px-3 text-base font-normal';

export function PriceAdditionsEditor({ value, onChange, adjustable }: {
  value: PriceAdditions;
  onChange: (next: PriceAdditions) => void;
  adjustable: boolean;
}) {
  const [example, setExample] = useState('900');
  const fields = [
    ['thresholdPaisa', 'Price limit for items buyers can return (NPR)'],
    ['lowAdditionPaisa', 'Add below the limit (NPR)'],
    ['highAdditionPaisa', 'Add at or above the limit (NPR)'],
    ['nonReturnableBps', 'Add for items buyers can’t return (%)'],
  ] as const;
  const base = Math.round(Number(example) * 100);
  let checked: PriceAdditions | undefined;
  try { checked = validatePriceAdditions(value); } catch { /* The form shows the error and blocks Save. */ }
  const sample = (returnable: boolean) => {
    if (!checked || !/^\d{1,9}(\.\d{1,2})?$/.test(example) || base < 1) return 'Enter a valid price to see the total.';
    const added = additionFor(base, returnable, checked);
    return <><strong>{rupees(base + added)}</strong> · {rupees(added)} added</>;
  };
  return <div className="min-w-0 space-y-4 text-sm">
    <label className="flex min-h-11 items-center gap-3 font-semibold">
      <input type="checkbox" className="size-5 accent-[#216149]" checked={value.enabled}
        onChange={e => onChange({ ...value, enabled: e.target.checked })} />
      Add to the seller’s price
    </label>
    <p>{value.enabled ? 'Buyers see one price with the extra amount included.' :
      'Buyers see the seller’s price. We’ll keep these amounts for when you turn this back on.'}</p>
    {!adjustable && <p className="rounded-lg bg-[#FFF4DC] p-3">You can save on or off now. Try different amounts below to see what buyers would pay. Saving new amounts needs a database update.</p>}
    <fieldset className="min-w-0 space-y-3">
      <legend className="font-semibold">Amounts to add</legend>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        {fields.map(([key, label], i) =>
          <label key={key} className={'flex min-w-0 flex-col justify-between gap-1.5 font-medium ' + (i === 0 || i === 3 ? 'sm:col-span-2' : '')}>
            {label}
            <input className={inputStyle} type="number" inputMode={i === 3 ? 'decimal' : 'numeric'}
              min={i === 0 ? 1 : 0} max={i === 3 ? 100 : 1000000} step={i === 3 ? '0.01' : '1'}
              value={Number.isFinite(value[key]) ? value[key] / 100 : ''}
              onChange={event => {
                const raw = event.target.value;
                const amount = raw === '' ? NaN : Number(raw);
                const scaled = Number.isFinite(amount) && (i === 3 ? /^\d+(\.\d{1,2})?$/.test(raw) : Number.isInteger(amount))
                  ? Math.round(amount * 100) : NaN;
                onChange({ ...value, [key]: scaled });
              }} />
          </label>)}
      </div>
      <p className="text-[#46536F]">We round the percentage amount to the nearest rupee. Half a rupee rounds up.</p>
    </fieldset>
    <div className="space-y-2 rounded-xl bg-[#F8F5EF] p-4">
      <label className="block space-y-1 font-semibold">Try a seller price (NPR)
        <input className={inputStyle} type="text" inputMode="decimal" value={example} onChange={e => setExample(e.target.value)} />
      </label>
      <div aria-live="polite" className="grid gap-3 sm:grid-cols-2">
        <p>Can be returned<br />{sample(true)}</p>
        <p>Can’t be returned<br />{sample(false)}</p>
      </div>
      <p>Delivery is separate. This example won’t change a product.</p>
    </div>
  </div>;
}

export function PriceChanges({ current, next }: { current: PriceAdditions; next?: PriceAdditions }) {
  const rows = (policy: PriceAdditions) => [
    policy.enabled ? 'On' : 'Off',
    rupees(policy.thresholdPaisa),
    rupees(policy.lowAdditionPaisa),
    rupees(policy.highAdditionPaisa),
    policy.nonReturnableBps / 100 + '%',
  ];
  const before = rows(current);
  const after = next ? rows(next) : [];
  return <div className="overflow-hidden rounded-xl border border-[#E4DACA]">
    <table className="w-full table-fixed text-left text-sm">
      <thead className="bg-[#F8F5EF]"><tr>
        <th className="w-[40%] p-2 sm:p-3" scope="col">Setting</th>
        <th className="p-2 sm:p-3" scope="col">Now</th>
        <th className="p-2 sm:p-3" scope="col">After saving</th>
      </tr></thead>
      <tbody>{['Price additions', 'Price limit', 'Below the limit', 'At or above it', 'Can’t be returned'].map((label, i) =>
        <tr key={label} className="border-t border-[#E4DACA]">
          <th className="p-2 font-normal sm:p-3" scope="row">{label}</th>
          <td className="break-words p-2 text-[#46536F] sm:p-3">{before[i]}</td>
          <td className={'break-words p-2 sm:p-3 ' + (next && before[i] !== after[i] ? 'bg-[#E9F3EC] font-bold text-[#16543B]' : '')}>{after[i] ?? '—'}</td>
        </tr>)}</tbody>
    </table>
  </div>;
}
