'use client';

import { useId, useState, type SubmitEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { OfferAxis, OfferMatrix } from '@/lib/products/offer-contracts';
import {
  addOfferValueNames, applyColourSizeChoices, packLabel, planColourSizeChoices, removeOfferValue, renameOfferValue,
  saleMeasures, saleMeasureUnits, type PackAmount,
} from '@/lib/products/guided-offers';
import { colourSwatch } from '@/lib/products/guided-product-details';

type EditOffers = (edit: (current: OfferMatrix) => OfferMatrix) => void;
const fieldClass = 'min-h-11 min-w-0 w-full rounded-lg border border-[#D7C4A9] bg-white px-3 py-2';

function NameList({ axis, kind, matrix, onChange }: {
  axis: OfferAxis;
  kind: 'Colour' | 'Size';
  matrix: OfferMatrix;
  onChange: EditOffers;
}) {
  const id = useId();
  const [names, setNames] = useState('');
  const [edit, setEdit] = useState<{ id: string; name: string } | null>(null);
  const [error, setError] = useState('');
  const [renameError, setRenameError] = useState('');
  const lower = kind.toLowerCase();

  function addNames(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const result = addOfferValueNames(matrix, axis.id, names);
    setError(result.error ?? '');
    if (result.error) return;
    onChange(current => current === matrix ? result.matrix : addOfferValueNames(current, axis.id, names).matrix);
    setNames('');
  }

  function saveName(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!edit) return;
    const result = renameOfferValue(matrix, axis.id, edit.id, edit.name);
    setRenameError(result.error ?? '');
    if (result.error) return;
    onChange(current => current === matrix ? result.matrix : renameOfferValue(current, axis.id, edit.id, edit.name).matrix);
    setEdit(null);
  }

  return <div className="min-w-0 space-y-2 rounded-lg border border-[#E4DACA] bg-white p-3">
    <form data-form-id="seller.product-options" className="space-y-2" onSubmit={addNames}>
      <label htmlFor={id} className="text-sm font-semibold">{kind} names</label>
      <Textarea id={id} rows={2} className={fieldClass} value={names}
        placeholder={kind === 'Colour' ? 'e.g. Brick Red, Indigo, Mustard' : 'e.g. Small (16 × 10 cm), Medium (20 × 13 cm)'}
        onChange={event => { setNames(event.target.value); setError(''); }} />
      <Button type="submit" size="workspace" variant="workspace-outline" disabled={!names.trim()}>Add {lower}s</Button>
      {error && <p role="alert" className="text-sm text-[#A8232E]">{error}</p>}
    </form>
    {axis.values.length > 0 && <ul aria-label={`Saved ${lower}s`} className="divide-y divide-[#E4DACA]">
      {axis.values.map(value => <li key={value.id} className="min-w-0 py-1 first:border-t first:border-[#E4DACA]">
        {edit?.id === value.id ? <form data-form-id="seller.product-options" className="space-y-2 py-1" onSubmit={saveName}>
          <label className="grid gap-1 text-sm font-semibold">New {lower} name
            <input className={fieldClass} value={edit.name} maxLength={160}
              onChange={event => { setEdit({ id: value.id, name: event.target.value }); setRenameError(''); }} />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" size="workspace" variant="workspace-outline">Save name</Button>
            <Button type="button" size="workspace" variant="ghost" onClick={() => setEdit(null)}>Cancel</Button>
          </div>
          {renameError && <p role="alert" className="text-sm text-[#A8232E]">{renameError}</p>}
        </form> : <div className="flex flex-wrap items-center justify-between gap-x-2">
          <span className="flex min-w-0 items-center gap-2 text-sm font-semibold">
            {kind === 'Colour' && <span aria-hidden className="size-3 shrink-0 rounded-full border border-[#D7C4A9]" style={{ backgroundColor: colourSwatch(value.label) }} />}
            <span className="wrap-anywhere">{value.label}</span>
          </span>
          <div className="flex flex-wrap">
            <Button type="button" size="workspace" variant="ghost" aria-label={`Rename ${value.label}`}
              onClick={() => { setRenameError(''); setEdit({ id: value.id, name: value.label }); }}>Rename</Button>
            <Button type="button" size="workspace" variant="workspace-destructive" aria-label={`Remove ${value.label} from ${kind}`}
              onClick={() => onChange(current => removeOfferValue(current, axis.id, value.id))}>Remove</Button>
          </div>
        </div>}
      </li>)}
    </ul>}
  </div>;
}

function PackChoiceEntry({ matrix, colour, size, packAxis, onChange }: {
  matrix: OfferMatrix;
  colour: OfferAxis;
  size: OfferAxis;
  packAxis: OfferAxis;
  onChange: EditOffers;
}) {
  const id = useId();
  const [preset, setPreset] = useState('1');
  const [other, setOther] = useState<PackAmount>({ baseUnit: 'piece', unitsPerOffer: '' });
  const [selected, setSelected] = useState({ colour: '', size: '' });
  const [notice, setNotice] = useState('');
  const amount: PackAmount = preset === 'other' ? { ...other, unitsPerOffer: other.unitsPerOffer.trim() }
    : { baseUnit: 'piece', unitsPerOffer: preset };
  const name = packLabel(amount);
  const axes = { colour: colour.id, size: size.id };
  const target = {
    colour: colour.values.find(value => value.id === selected.colour)?.id,
    size: size.values.find(value => value.id === selected.size)?.id,
  };
  const plan = planColourSizeChoices(matrix, axes, target, amount);
  const count = plan.additions.length;

  function addChoices() {
    if (!count) return;
    onChange(current => applyColourSizeChoices(current, planColourSizeChoices(current, axes, target, amount)));
    setNotice(`${count === 1 ? 'One choice' : `${count} choices`} added. Enter prices and stock below.`);
  }

  return <section aria-labelledby={id} className="min-w-0 space-y-3 rounded-lg border border-[#E4DACA] bg-white p-3">
    <h4 id={id} className="text-sm font-bold">Pack sizes</h4>
    <p className="text-sm text-[#46536F]">Choose how many items buyers get in each pack, then pick the colours and sizes you sell that way.</p>
    <fieldset className="flex min-w-0 flex-wrap gap-2" aria-label="Choose a pack size">
      {(['1', '2', 'other'] as const).map(value => <Button key={value} type="button" size="workspace" variant="workspace-outline"
        aria-pressed={preset === value} onClick={() => { setPreset(value); setNotice(''); }}>
        {value === 'other' ? 'Another pack size' : packLabel({ baseUnit: 'piece', unitsPerOffer: value })}
      </Button>)}
    </fieldset>
    {preset === 'other' && <div className="grid min-w-0 gap-2 @min-[520px]:grid-cols-2">
      <label className="grid min-w-0 gap-1 text-sm font-semibold">How is it sold?
        <select className={fieldClass} value={other.baseUnit} onChange={event => {
          setOther({ ...other, baseUnit: event.target.value as PackAmount['baseUnit'] });
          setNotice('');
        }}>
          {saleMeasureUnits.map(unit => <option key={unit} value={unit}>{saleMeasures[unit].label}</option>)}
        </select>
      </label>
      <label className="grid min-w-0 gap-1 text-sm font-semibold">{saleMeasures[other.baseUnit].quantityLabel}
        <input className={fieldClass} inputMode="numeric" maxLength={16} value={other.unitsPerOffer}
          aria-invalid={Boolean(amount.unitsPerOffer && !name) || undefined}
          placeholder={`e.g. ${saleMeasures[other.baseUnit].quantityExample}`}
          onChange={event => { setOther({ ...other, unitsPerOffer: event.target.value }); setNotice(''); }} />
      </label>
    </div>}
    <div className="grid min-w-0 gap-2 @min-[520px]:grid-cols-2">
      {(['colour', 'size'] as const).map(key => <label key={key} className="grid min-w-0 gap-1 text-sm font-semibold">
        {key === 'colour' ? 'Colour' : 'Size'}
        <select className={fieldClass} value={target[key] ?? ''} onChange={event => {
          setSelected({ ...selected, [key]: event.target.value });
          setNotice('');
        }}>
          <option value="">All {key}s</option>
          {(key === 'colour' ? colour : size).values.map(value => <option key={value.id} value={value.id}>{value.label}</option>)}
        </select>
      </label>)}
    </div>
    {count > 0 && <Button type="button" size="workspace" variant="workspace-primary" onClick={addChoices}>
      {count > 1 ? `Add ${count} choices` : 'Add this choice'}
    </Button>}
    {plan.error && <p className="text-sm text-[#46536F]">{plan.error}</p>}
    {!name && <p className="text-sm text-[#46536F]">Enter a whole number greater than zero for the pack amount.</p>}
    {name && !plan.error && !count && !notice && <p className="text-sm text-[#46536F]">You’ve already added these choices. You can bring back any you took out from Removed choices.</p>}
    <output className="block text-sm text-[#46536F] empty:hidden">{notice}</output>
    {!!packAxis.values.length && <details className="border-t border-[#E4DACA]">
      <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-semibold">Remove a pack size</summary>
      <p className="text-sm text-[#46536F]">This moves every choice using that pack size to Removed choices, with its prices and stock.</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {packAxis.values.map(value => <Button key={value.id} type="button" size="workspace" variant="workspace-destructive"
          onClick={() => { onChange(current => removeOfferValue(current, packAxis.id, value.id)); setNotice(''); }}>
          Remove {value.label}
        </Button>)}
      </div>
    </details>}
  </section>;
}

export function ColourSizeChoices({ matrix, colour, size, packAxis, onChange }: {
  matrix: OfferMatrix;
  colour: OfferAxis;
  size: OfferAxis;
  packAxis?: OfferAxis;
  onChange: EditOffers;
}) {
  const heading = useId();
  const [selected, setSelected] = useState({ colour: '', size: '' });
  const [notice, setNotice] = useState('');
  const axes = { colour: colour.id, size: size.id };
  const bulk = planColourSizeChoices(matrix, axes);
  const single = planColourSizeChoices(matrix, axes, selected);
  const ready = colour.values.length > 0 && size.values.length > 0;

  function addChoices(one?: typeof selected) {
    const count = (one ? single : bulk).additions.length;
    if (!count) return;
    onChange(current => applyColourSizeChoices(current, planColourSizeChoices(current, axes, one)));
    setNotice(`${count === 1 ? 'One choice' : `${count} choices`} added. Enter prices and stock below.`);
  }

  return <section aria-labelledby={heading} className="min-w-0 space-y-3 rounded-xl border border-[#E4DACA] bg-[#F7F3EC] p-3 sm:p-4">
    <h3 id={heading} className="text-sm font-bold">Colours and sizes</h3>
    {packAxis && (ready ? <PackChoiceEntry key={packAxis.id} matrix={matrix} colour={colour} size={size} packAxis={packAxis} onChange={onChange} />
      : <p className="text-sm text-[#46536F]">Add a colour and a size below to choose how you pack them.</p>)}
    <p className="text-sm text-[#46536F]">Enter one name or separate several with commas. You can include measurements in the size names.</p>
    <div className="grid min-w-0 gap-3 @min-[520px]:grid-cols-2">
      <NameList axis={colour} kind="Colour" matrix={matrix} onChange={onChange} />
      <NameList axis={size} kind="Size" matrix={matrix} onChange={onChange} />
    </div>
    {ready && !packAxis && <div className="space-y-2">
      {bulk.error && <p className="text-sm text-[#46536F]">{bulk.error}</p>}
      {bulk.additions.length > 0 && <div className="space-y-2">
        <p className="text-sm text-[#46536F]">Sell every colour in every size? Add the missing choices together.</p>
        <Button type="button" size="workspace" variant="workspace-primary" onClick={() => addChoices()}>
          Add {bulk.additions.length === colour.values.length * size.values.length && bulk.additions.length > 1 ? 'all ' : ''}
          {bulk.additions.length} to price and stock
        </Button>
      </div>}
      <details className="min-w-0 border-t border-[#E4DACA]">
        <summary className="min-h-11 cursor-pointer py-2.5 text-sm font-semibold">Add just one colour and size</summary>
        <div className="grid min-w-0 gap-2 pb-2 @min-[520px]:grid-cols-2">
          {(['colour', 'size'] as const).map(key => <label key={key} className="grid min-w-0 gap-1 text-sm font-semibold">
            {key === 'colour' ? 'Colour' : 'Size'}
            <select className={fieldClass} value={selected[key]}
              onChange={event => setSelected({ ...selected, [key]: event.target.value })}>
              <option value="">Choose a {key}</option>
              {(key === 'colour' ? colour : size).values.map(value => <option key={value.id} value={value.id}>{value.label}</option>)}
            </select>
          </label>)}
        </div>
        <Button type="button" size="workspace" variant="workspace-outline" disabled={!single.additions.length}
          onClick={() => addChoices(selected)}>Add this colour and size</Button>
        {single.error && <p className="mt-2 text-sm text-[#46536F]">{single.error}</p>}
        {colour.values.some(value => value.id === selected.colour) && size.values.some(value => value.id === selected.size)
          && !single.additions.length && !single.error && <p className="mt-2 text-sm text-[#46536F]">This choice is already below, including in Removed choices.</p>}
      </details>
    </div>}
    <output className="block text-sm text-[#46536F] empty:hidden">{notice}</output>
  </section>;
}
