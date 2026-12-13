'use client';

import { useState } from 'react';
import {
  convertSizeMeasurements, lengthUnits, readSizeMeasurements, sizeMeasurements, writeSizeMeasurements,
  type LengthUnit,
} from '@/lib/products/guided-product-details';

type Row = { id: string; label?: string; value: string };

const inputClass = 'min-h-11 min-w-0 w-full rounded-lg border border-[#D7C4A9] bg-white px-3 py-2 font-normal';
const labelClass = 'grid min-w-0 content-start gap-1 text-sm font-semibold';
const extraMeasurements = [
  { key: 'depth', name: 'depth' },
  { key: 'capacity', name: 'capacity' },
] as const;

function containsLength(value: ReturnType<typeof readSizeMeasurements>) {
  return Boolean(value.width || value.height || value.depth);
}

export function SizeMeasurements({ rows, onChange }: {
  rows: readonly Row[];
  onChange: (updates: readonly Row[]) => void;
}) {
  const [preferredUnit, setPreferredUnit] = useState<LengthUnit | null>(null);
  const [added, setAdded] = useState<readonly ('depth' | 'capacity')[]>([]);
  const parsed = rows.map(row => ({ ...row, measurements: readSizeMeasurements(row.value) }));
  const unit = preferredUnit ?? parsed.find(row => containsLength(row.measurements))?.measurements.lengthUnit ?? 'cm';
  const chart = rows.some(row => Boolean(row.label));
  const extras = extraMeasurements.filter(field => added.includes(field.key) || parsed.some(row => row.measurements[field.key]));
  const fields = sizeMeasurements.filter(field =>
    field.key === 'width' || field.key === 'height' || extras.some(extra => extra.key === field.key),
  ).toSorted((a, b) => Number(b.key === 'width') - Number(a.key === 'width'));
  const compactChart = chart && fields.length === 2;
  const rowClass = 'min-w-0 gap-2 px-3 py-2 @md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] @md:items-center';

  function changeUnit(nextUnit: LengthUnit) {
    setPreferredUnit(nextUnit);
    const updates = parsed.flatMap(({ id, label, measurements }) =>
      containsLength(measurements) && (measurements.lengthUnit ?? 'cm') !== nextUnit
        ? [{ id, label, value: writeSizeMeasurements(convertSizeMeasurements(measurements, nextUnit), chart ? ' · ' : '\n') }]
        : [],
    );
    if (updates.length) onChange(updates);
  }

  if (!rows.length) return null;

  return (
    <div className="min-w-0 space-y-3">
      <div className="grid gap-2 @md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] @md:items-end">
        <label className={labelClass}>
          Measure in
          <select className={inputClass} value={unit} onChange={event => changeUnit(event.target.value as LengthUnit)}>
            {Object.entries(lengthUnits).map(([id, { label }]) => <option key={id} value={id}>{label} ({id})</option>)}
          </select>
        </label>
        <p className="text-sm text-muted-foreground @md:pb-2">
          {chart ? 'Sizes come from Price & stock. If a name already gives the measurements, you can leave that row blank.'
            : 'Enter the measurements that help buyers decide. Leave the others blank.'}
        </p>
      </div>

      <div className={chart ? 'divide-y divide-[#E4DACA] rounded-lg border border-[#E4DACA]' : undefined}>
        {compactChart ? <div aria-hidden="true" className={rowClass + ' hidden rounded-t-lg bg-[#F6F1E8] text-sm font-semibold @md:grid'}>
          <span>Size</span>
          <div className="grid grid-cols-2 gap-2">
            {fields.map(field => <span key={field.key}>{field.label} ({unit})</span>)}
          </div>
        </div> : null}
        {parsed.map(({ id, label, measurements }) => {
          const displayed = convertSizeMeasurements(measurements, unit);
          return (
            <div key={id} className={chart ? rowClass + ' grid' : undefined}>
              {label ? <p className="wrap-anywhere text-sm font-semibold">{label}</p> : null}
              <div className={fields.length > 2 ? 'grid min-w-0 grid-cols-2 gap-2 @xl:grid-cols-4' : 'grid min-w-0 grid-cols-2 gap-2'}>
                {fields.map(field => {
                  const fieldUnit = field.key === 'capacity' ? 'ml' : unit;
                  const title = `${field.label} (${fieldUnit})`;
                  const example = field.key === 'capacity' ? field.example
                    : Number(Number(convertSizeMeasurements({ width: field.example }, unit).width).toPrecision(2));
                  return (
                    <label key={field.key} className={labelClass}>
                      <span className={compactChart ? '@md:sr-only' : undefined}>{title}</span>
                      <input
                        className={inputClass}
                        aria-label={label ? `${title} for ${label}` : undefined}
                        inputMode="decimal"
                        maxLength={12}
                        placeholder={'e.g. ' + example}
                        value={displayed[field.key] ?? ''}
                        onChange={event => {
                          const value = event.target.value;
                          if (!/^\d*(?:\.\d*)?$/.test(value)) return;
                          onChange([{
                            id, label,
                            value: writeSizeMeasurements({ ...displayed, [field.key]: value === '.' ? '0.' : value }, chart ? ' · ' : '\n'),
                          }]);
                        }}
                      />
                    </label>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <div className="flex flex-wrap gap-3">
        {extraMeasurements.filter(field => !extras.includes(field)).map(field => (
          <button key={field.key} type="button" className="min-h-11 text-sm font-semibold underline underline-offset-4"
            onClick={() => setAdded(previous => [...previous, field.key])}>
            Add {field.name}
          </button>
        ))}
      </div>
    </div>
  );
}
