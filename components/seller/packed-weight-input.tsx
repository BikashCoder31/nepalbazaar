'use client';

import { useId, useState } from 'react';
import { isPackedWeightGrams, packedWeightMinGrams, packedWeightMaxGrams, parsePackedWeightKg } from '@/lib/shipping/packed-weight';

export function PackedWeightInput({ id, label, value, onChange, onBlur, disabled, required, invalid, hint, placeholder, maxLength = 6 }: {
  id?: string;
  maxLength?: number;
  label: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  disabled?: boolean;
  required?: boolean;
  invalid?: boolean;
  hint: string;
  placeholder?: string;
}) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  return <div className="min-w-0 space-y-1.5">
    <label htmlFor={inputId} className="block text-sm font-semibold">{label}</label>
    <input id={inputId} type="text" inputMode="decimal" autoComplete="off" maxLength={maxLength}
      aria-describedby={`${inputId}-hint`} aria-invalid={invalid || undefined} required={required}
      value={value} placeholder={placeholder} onChange={event => onChange(event.target.value)} onBlur={onBlur} disabled={disabled}
      className="min-h-11 w-full min-w-0 rounded-lg border border-[#D7C4A9] bg-white px-3 py-2 text-base placeholder:text-muted-foreground aria-invalid:border-[#A8232E] disabled:opacity-70" />
    <p id={`${inputId}-hint`} className={`text-sm ${invalid ? 'text-[#A8232E]' : 'text-[#665B4C]'}`}>{hint}</p>
  </div>;
}

export function packedProductWeightIssue(grams?: number | null, invalidText?: string, maxGrams?: number | null) {
  const field = 'packedWeightGrams';
  if (invalidText) {
    const range = `${packedWeightMinGrams / 1000} to ${(maxGrams ?? packedWeightMaxGrams) / 1000} kg`;
    return { field, code: 'invalid' as const, reason: maxGrams === undefined
      ? `Enter a packed weight from ${range} or leave it blank.`
      : `Enter a packed weight from ${range}. For 200 g, enter 0.2.` };
  }
  if (maxGrams === undefined) return null;
  if (maxGrams === null) return { field, code: 'policy' as const,
    reason: 'Hastabazaar needs to check the delivery price settings. Save your draft and contact us for help.' };
  if (grams == null) return { field, code: 'missing' as const, reason: 'Enter the packed weight in g or kg so we can price delivery.' };
  if (grams > maxGrams) return { field, code: 'invalid' as const,
    reason: `The packed weight is over ${maxGrams / 1000} kg. Check the weight or make a smaller pack.` };
  return null;
}

export function PackedProductWeightInput({ grams, invalidText, onChange, example, maxGrams, highlightMissing,
  id = 'intake-packedWeightGrams', label = 'Packed weight of one item or pack', fallbackGrams, required = maxGrams !== undefined,
}: {
  id?: string;
  label?: string;
  fallbackGrams?: number | null;
  required?: boolean;
  grams?: number | null;
  invalidText?: string;
  maxGrams?: number | null;
  highlightMissing?: boolean;
  onChange: (grams: number | null, invalidText?: string) => void;
  example?: string;
}) {
  // Keep formatting such as "1.0" while typing. The editor owns any invalid text
  // so changing steps cannot restore an earlier weight or let it be submitted.
  const [entry, setEntry] = useState<string | null>(null);
  const [unit, setUnit] = useState<'g' | 'kg'>('kg');
  const value = invalidText ?? entry ?? (grams == null ? '' : String(unit === 'kg' ? grams / 1000 : grams));
  const measured = grams ?? fallbackGrams;
  const issue = packedProductWeightIssue(measured, invalidText, maxGrams);
  const hint = fallbackGrams != null
    ? 'Leave blank to use the shared weight.'
    : (required ? 'Required for review.' : 'Optional.') + ' Weigh one item or pack with its wrapping. ' +
      (unit === 'kg' ? 'For 200 g, enter 0.2.' : 'Enter whole grams, like 200.');
  const error = invalidText && unit === 'g'
    ? `Enter whole grams from ${packedWeightMinGrams} to ${maxGrams ?? packedWeightMaxGrams}. Clear this field to change the unit.`
    : issue && issue.code !== 'missing' ? issue.reason + (invalidText ? ' Clear this field to change the unit.' : '') : null;
  return <div className="min-w-0 space-y-1.5">
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-2">
      <PackedWeightInput id={id} label={`${label} (${unit})`}
        value={value} required={required} invalid={issue?.code === 'invalid' || (issue?.code === 'missing' && highlightMissing)}
        placeholder={unit === 'g' ? 'e.g. 200' : example} maxLength={32} hint={error ?? hint}
        onChange={text => {
          const numeric = /^\d+$/.test(text.trim()) ? Number(text) : null;
          const parsed = unit === 'kg' ? parsePackedWeightKg(text) : isPackedWeightGrams(numeric) ? numeric : null;
          const invalid = parsed === null && text.trim() !== '';
          setEntry(invalid ? null : text);
          onChange(parsed, invalid ? text : undefined);
        }} onBlur={() => setEntry(null)} />
      <label className="grid gap-1.5 text-sm font-semibold">
        Unit
        <select aria-label={`Unit for ${label}`} className="min-h-11 rounded-lg border border-[#D7C4A9] bg-white px-2 text-base disabled:opacity-60"
          value={unit} disabled={!!invalidText} onChange={event => {
            setEntry(null);
            setUnit(event.target.value === 'g' ? 'g' : 'kg');
          }}>
          <option value="kg">kg</option>
          <option value="g">g</option>
        </select>
      </label>
    </div>
    {!invalidText && measured != null && <p aria-live="polite" className="text-sm font-semibold tabular-nums">
      {grams == null && 'Shared weight · '}{measured} g = {measured / 1000} kg
      {!error && (measured === packedWeightMinGrams || measured >= 10000) &&
        <span className="block font-normal text-[#784B11]">Please check the unit and weigh the packed item again.</span>}
    </p>}
  </div>;
}
