'use client';

import { useRef, useState } from 'react';
import { maximumProductGiftOccasions, type GiftOccasion } from '@/lib/products/gift-occasion-policy';
import { ProductFieldStatus } from './product-guided-layout';

export function ProductGiftOccasions({ occasions, selectedIds, onChange, onAdd, example, required }: {
  occasions: readonly GiftOccasion[];
  selectedIds: readonly string[];
  onChange: (ids: string[]) => void;
  onAdd?: (name: string, requestId: string) => Promise<GiftOccasion & { selected: boolean }>;
  example: string;
  required: boolean;
}) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const request = useRef<{ name: string; id: string } | null>(null);
  const standard = occasions.filter(occasion => !occasion.pending);
  const pending = occasions.filter(occasion => occasion.pending);
  const older = selectedIds.filter(id => !occasions.some(choice => choice.id === id));
  const atLimit = selectedIds.length >= maximumProductGiftOccasions;

  async function addOccasion() {
    if (!onAdd || saving || !name.trim()) return;
    const label = name.trim();
    if (request.current?.name !== label) request.current = { name: label, id: crypto.randomUUID() };
    setSaving(true);
    setMessage('');
    try {
      const result = await onAdd(label, request.current.id);
      setMessage(!result.selected
        ? `${result.nameEn} is available for your shop. Remove one selection to use it here.`
        : `${result.nameEn} selected.`);
      setName('');
      setAdding(false);
      request.current = null;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'The occasion could not be saved. Try again.');
    } finally {
      setSaving(false);
    }
  }

  const renderChoices = (list: readonly GiftOccasion[]) => (
    <div className="flex flex-wrap gap-x-4 gap-y-1">
      {list.map(({ id, nameEn }) => (
        <label key={id} className="flex min-h-11 items-center gap-2 text-sm has-disabled:opacity-50">
          <input
            type="checkbox"
            checked={selectedIds.includes(id)}
            disabled={atLimit && !selectedIds.includes(id)}
            onChange={event => {
              if (event.target.checked && atLimit) return;
              onChange(event.target.checked ? [...selectedIds, id] : selectedIds.filter(selectedId => selectedId !== id));
            }}
          />
          {nameEn}
        </label>
      ))}
    </div>
  );

  return (
    <section id="studio-occasionIds" tabIndex={-1} className="space-y-2 border-t pt-4" aria-label="Gift occasions">
      <h2 className="font-semibold">Gift occasions<ProductFieldStatus required={required} /></h2>
      <p className="text-sm text-muted-foreground">Choose up to {maximumProductGiftOccasions} that fit, e.g. {example}.</p>
      <output className="block text-sm font-medium" aria-live="polite">{selectedIds.length} of {maximumProductGiftOccasions} selected{atLimit ? ' · Remove one to choose another.' : ''}</output>
      {renderChoices(standard)}
      {pending.length > 0 && <div className="space-y-1">
        <h3 className="text-sm font-semibold">Your added occasions</h3>
        {renderChoices(pending)}
        <p className="text-xs text-muted-foreground">Available to your shop. Public filters include them after catalogue approval.</p>
      </div>}
      {older.length > 0 && <button type="button" className="min-h-11 text-sm underline" onClick={() => onChange(selectedIds.filter(id => !older.includes(id)))}>
        Clear {older.length} earlier {older.length === 1 ? 'occasion' : 'occasions'}
      </button>}
      {onAdd && <div className="space-y-2">
        <button type="button" aria-expanded={adding} className="min-h-11 text-sm font-semibold underline" onClick={() => setAdding(!adding)}>{adding ? 'Cancel adding an occasion' : 'Add a gift occasion'}</button>
        {adding && <div className="flex flex-wrap items-end gap-2">
          <label className="grid min-w-0 flex-1 basis-52 gap-1 text-sm font-medium">Occasion name
            <input className="min-h-11 w-full rounded-lg border px-3 py-2 font-normal placeholder:text-muted-foreground" value={name} maxLength={60}
              placeholder="e.g. Farewell gift" disabled={saving} onChange={event => setName(event.target.value)}
              onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); void addOccasion(); } }} />
          </label>
          <button type="button" className="min-h-11 rounded-lg border px-3 text-sm font-semibold disabled:opacity-50" disabled={saving || !name.trim()}
            onClick={() => void addOccasion()}>{saving ? 'Saving…' : 'Save occasion'}</button>
        </div>}
      </div>}
      {message && <output className="block text-sm" aria-live="polite">{message}</output>}
    </section>
  );
}
