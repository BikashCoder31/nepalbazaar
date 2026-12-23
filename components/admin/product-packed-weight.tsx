'use client';

import { useEffect, useRef, useState, type SubmitEvent } from 'react';
import { useDenyProductScope } from '@/components/products/product-scope-boundary';
import { useProductScope } from '@/components/products/use-product-scope';
import { ACTOR_INTENT_HEADER } from '@/lib/http/actor-intent';
import { isPackedWeightGrams, packedWeightLabel, packedWeightMinGrams } from '@/lib/shipping/packed-weight';
import type { PackedWeight as Weight } from '@/lib/products/admin-packed-weight';

type Change = { grams: number; expectedGrams: number | null; expectedUpdatedAt: number; reason: string; requestId: string; offerId?: string; versionId?: string };
type Props = { productId: string; actorId: string; initial: Weight; maxGrams: number };

const button = 'min-h-11 rounded-lg border px-4 py-2 text-sm font-semibold disabled:opacity-60';
const primary = button + ' border-[#14213d] bg-[#14213d] text-white';
const field = 'mt-1 block min-h-11 w-full min-w-0 rounded-lg border bg-background p-3 text-base aria-invalid:border-[#a62330]';
const problem = 'text-sm font-medium text-[#a62330]';
const describe = (grams: number | null) => grams == null ? 'No weight saved' : `${grams} g (${packedWeightLabel(grams)})`;

export function ProductPackedWeight({ productId, actorId, initial, maxGrams }: Props) {
  const [saved, setSaved] = useState(initial);
  const [offerId, setOfferId] = useState(initial.choices?.find(row => !row.usesShared)?.offerId ?? '');
  const [mode, setMode] = useState<'closed' | 'edit' | 'review' | 'saving' | 'retry' | 'reload'>('closed');
  const [input, setInput] = useState('');
  const [reason, setReason] = useState('');
  const [attempted, setAttempted] = useState(false);
  const [change, setChange] = useState<Change | null>(null);
  const [message, setMessage] = useState('');
  const weightField = useRef<HTMLInputElement>(null);
  const reasonField = useRef<HTMLTextAreaElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const sending = useRef(false);
  const deny = useDenyProductScope();
  const { capture } = useProductScope(JSON.stringify([productId, actorId, initial.updatedAt]));
  const selected = saved.choices?.find(choice => choice.offerId === offerId);
  const currentGrams = selected ? selected.grams : saved.grams;
  const hasOverrides = saved.choices?.some(choice => !choice.usesShared);
  const sharedLabel = hasOverrides ? 'options with the shared weight' : 'all options';
  const appliesTo = selected?.label ?? sharedLabel;

  useEffect(() => {
    if (mode === 'edit') weightField.current?.focus();
    if (mode === 'review') heading.current?.focus();
  }, [mode]);

  const grams = /^\d+$/.test(input.trim()) ? Number(input.trim()) : NaN;
  const valid = isPackedWeightGrams(grams) && grams <= maxGrams;
  const weightError = !valid ? `Enter a whole number from ${packedWeightMinGrams} to ${maxGrams} grams.`
    : grams === currentGrams ? 'This is already the saved weight. Enter a different weight or cancel.' : '';
  const reasonError = reason.trim().length < 10 || reason.length > 500
    ? 'Explain why the weight is changing in 10 to 500 characters.' : '';

  function reset(notice = '') {
    setInput('');
    setReason('');
    setChange(null);
    setAttempted(false);
    setMode('closed');
    setMessage(notice);
  }

  function review(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setAttempted(true);
    if (weightError) return weightField.current?.focus();
    if (reasonError) return reasonField.current?.focus();
    setChange({ grams, expectedGrams: currentGrams, expectedUpdatedAt: saved.updatedAt,
      ...(selected ? {offerId:selected.offerId,versionId:selected.versionId} : {}),
      reason: reason.trim(), requestId: crypto.randomUUID() });
    setMessage('');
    setMode('review');
  }

  async function save() {
    if (!change || sending.current || (mode !== 'review' && mode !== 'retry')) return;
    const current = capture();
    if (!current()) return;
    sending.current = true;
    setMessage('');
    setMode('saving');
    try {
      const response = await fetch('/api/admin/products/' + encodeURIComponent(productId) + '/packed-weight', {
        method: 'PUT', headers: { 'Content-Type': 'application/json', [ACTOR_INTENT_HEADER]: actorId },
        body: JSON.stringify(change),
      });
      if (!current()) return;
      if ([401, 403, 404].includes(response.status)) {
        deny?.();
        return;
      }
      const data = await response.json() as Weight & { error?: string };
      if (!current()) return;
      if (!response.ok && response.status < 500 && typeof data?.error === 'string') {
        setMessage(data.error);
        setMode(response.status === 400 || response.status === 422 ? 'edit' : 'reload');
        return;
      }
      const confirmed = change.offerId ? data?.choices?.find(row =>
        row.offerId === change.offerId && row.versionId === change.versionId)?.grams : data?.grams;
      if (!response.ok || confirmed !== change.grams || !Number.isSafeInteger(data.updatedAt) || data.updatedAt <= change.expectedUpdatedAt ||
          typeof data.title !== 'string') throw new Error('Unconfirmed weight');
      setSaved(data);
      reset(`Weight saved for ${appliesTo}. Existing orders are unchanged.`);
    } catch {
      if (current()) {
        setMessage('We could not confirm the save. Try the same change again or reload to check the saved weight.');
        setMode('retry');
      }
    } finally {
      sending.current = false;
    }
  }

  return (
    <section id="packed-weight" aria-labelledby="packed-weight-title" className="min-w-0 space-y-4 rounded-xl border bg-card p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h2 id="packed-weight-title" className="text-xl font-semibold">Packed weight</h2>
          <p className="wrap-anywhere text-sm text-muted-foreground">{saved.title}</p>
          {!!saved.choices?.length && (
            <label className="block text-sm">
              Choose which weight to check
              <select className={field} disabled={mode !== 'closed'} value={offerId}
                onChange={event => {setOfferId(event.target.value);setMessage('');}}>
                {saved.choices.some(choice => choice.usesShared) && <option value="">Shared weight · {sharedLabel}</option>}
                {saved.choices.map(choice => <option key={choice.offerId} value={choice.offerId}>
                  {choice.label} · {describe(choice.grams)}{choice.usesShared ? ' · Shared' : ''}
                </option>)}
              </select>
            </label>
          )}
          <p className="wrap-anywhere text-sm">{selected?.label}</p>
          <p className="font-semibold tabular-nums">{describe(currentGrams)}</p>
        </div>
        {mode === 'closed' && <button type="button" className={button} onClick={() => {
          setMessage('');
          setMode('edit');
        }}>{currentGrams === null ? 'Add weight' : 'Change weight'}</button>}
      </div>
      {mode !== 'closed' && (
        <p className="text-sm leading-6">
          Weigh one item or pack with its wrapping and box. This changes {selected ? 'only this option' : sharedLabel}.
          New delivery fees will use it. Existing orders stay the same.
        </p>
      )}
      {mode === 'edit' && (
        <form data-form-id="staff.product-packed-weight" onSubmit={review} className="space-y-4" noValidate>
          <div>
            <label className="font-medium" htmlFor="new-packed-grams">New weight in grams</label>
            <input ref={weightField} id="new-packed-grams" inputMode="numeric" autoComplete="off"
              className={field + ' max-w-xs'} value={input} onChange={event => setInput(event.target.value)}
              aria-invalid={attempted && !!weightError} aria-describedby="packed-weight-hint packed-weight-result" required />
            <p id="packed-weight-hint" className="mt-1 text-sm text-muted-foreground">
              Enter {packedWeightMinGrams} to {maxGrams} g. For {packedWeightLabel(Math.min(250, maxGrams))}, enter {Math.min(250, maxGrams)}.
            </p>
            <p id="packed-weight-result" aria-live="polite" className={attempted && weightError ? problem : 'text-sm font-semibold'}>
              {attempted && weightError ? weightError : valid ? describe(grams) : ''}
            </p>
          </div>
          <div>
            <label className="font-medium" htmlFor="packed-weight-reason">Why are you changing the weight?</label>
            <textarea ref={reasonField} id="packed-weight-reason" rows={2} className={field} maxLength={500}
              value={reason} onChange={event => setReason(event.target.value)} required
              aria-invalid={attempted && !!reasonError} aria-describedby="packed-weight-reason-hint" />
            <p id="packed-weight-reason-hint" className={attempted && reasonError ? problem : 'text-sm text-muted-foreground'}>
              {attempted && reasonError ? reasonError : 'Use 10 to 500 characters. Your reason stays in the change history.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="submit" className={primary}>Review change</button>
            <button type="button" className={button} onClick={() => reset()}>Cancel</button>
          </div>
        </form>
      )}
      {change && mode !== 'edit' && (
        <div className="space-y-3 rounded-lg bg-muted p-4">
          <h3 tabIndex={-1} ref={heading} className="scroll-mt-24 font-semibold">Check the change</h3>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 wrap-anywhere text-sm">
            {saved.choices?.length ? <><dt>Applies to</dt><dd>{appliesTo}</dd></> : null}
            <dt>Before</dt><dd>{describe(change.expectedGrams)}</dd>
            <dt>After</dt><dd className="font-semibold">{describe(change.grams)}</dd>
            <dt>Reason</dt><dd>{change.reason}</dd>
          </dl>
          <div className="flex flex-wrap gap-2">
            {mode !== 'reload' && <button type="button" className={primary} onClick={() => void save()} disabled={mode === 'saving'}>
              {mode === 'saving' ? 'Saving…' : mode === 'retry' ? 'Retry the same change' : `Save ${change.grams} g for ${selected?'this option':sharedLabel}`}
            </button>}
            {mode === 'review' && <button type="button" className={button} onClick={() => setMode('edit')}>Edit details</button>}
            {(mode === 'reload' || mode === 'retry') &&
              <button type="button" className={button} onClick={() => window.location.reload()}>Reload to check weight</button>}
          </div>
        </div>
      )}
      {message && <p role={mode === 'closed' ? 'status' : 'alert'} className={mode === 'closed' ? 'text-sm font-semibold text-[#205d42]' : problem}>{message}</p>}
    </section>
  );
}
