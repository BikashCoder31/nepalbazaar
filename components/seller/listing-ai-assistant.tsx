'use client';

import { useEffect, useRef, useState } from 'react';
import type { ProductDraft, useProductIntake } from './use-product-intake';
import type { ListingAiSuggestions } from '@/lib/products/listing-ai';
import {
  applyListingSuggestions, availableSuggestions, type CategoryChoice, type SuggestionKey,
} from '@/lib/products/listing-suggestions';

const endpoint = '/api/seller/product-intakes/listing-ai';
const action = 'inline-flex min-h-11 items-center justify-center rounded-lg border bg-white px-3 text-sm font-semibold disabled:opacity-60';
const unavailable = 'AI help is unavailable. Keep typing below or save your draft and try later.';
const changed = 'Your draft changed. We kept your edits. Ask again for new suggestions or keep typing.';
type Review = {
  suggestions: ListingAiSuggestions;
  settingVersion: string;
  draftId: string;
  versionId: string;
  expectedRevision: string;
  generation: number;
};
type Props = {
  editor: ReturnType<typeof useProductIntake>;
  actorId?: string;
  categories: readonly CategoryChoice[];
  coverId: string | null;
  disabled: boolean;
};

export function ListingAiAssistant(props: Props) {
  const identity = props.actorId ?? props.editor.saved?.actorId;
  if (!identity || props.disabled || props.editor.accessDenied || props.editor.comparison) return null;
  return <DraftAssistant key={identity} {...props} identity={identity} />;
}

function DraftAssistant({ editor, categories, coverId, identity }: Props & { identity: string }) {
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState('');
  const [permission, setPermission] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [review, setReview] = useState<Review | null>(null);
  const [selected, setSelected] = useState<Set<SuggestionKey>>(new Set());
  const [undo, setUndo] = useState<{ before: ProductDraft; after: ProductDraft; generation: number } | null>(null);
  const pending = useRef<AbortController | null>(null);
  const lastRequest = useRef<{ payload: string; id: string } | null>(null);
  useEffect(() => () => { pending.current?.abort(); pending.current = null; }, []);
  const [previousCover, setPreviousCover] = useState(coverId);
  if (previousCover !== coverId) {
    setPreviousCover(coverId);
    setPermission(null);
  }

  function close() {
    pending.current?.abort();
    pending.current = null;
    setOpen(false);
    setBusy(false);
    setReview(null);
    setPermission(null);
    setNotes('');
    setMessage('');
    lastRequest.current = null;
  }
  function matches(r: Review) {
    const current = editor.getCurrent();
    return !current.dirty && current.saved?.id === r.draftId && current.saved.versionId === r.versionId &&
      String(current.saved.revision) === r.expectedRevision && current.generation === r.generation;
  }

  async function request(approved: Review | null) {
    if (pending.current || (!approved && !notes.trim())) return;
    const controller = new AbortController();
    pending.current = controller;
    const active = () => pending.current === controller;
    setBusy(true);
    setMessage('');
    const generation = editor.getCurrent().generation;
    const cover = coverId && permission === coverId ? coverId : null;
    setPermission(null);
    try {
      const saved = approved ? editor.getCurrent().saved : await editor.flush();
      if (!active()) return;
      if (!saved?.versionId || saved.actorId !== identity) {
        setMessage('Save this draft first. You can still fill in the fields below.');
        return;
      }
      const current = editor.getCurrent();
      if (current.generation !== generation || current.dirty || (approved && !matches(approved)) ||
          (cover && !current.draft.mediaIds.includes(cover))) {
        setReview(null); setMessage(changed); return;
      }
      const reference = { draftId: saved.id, versionId: saved.versionId, expectedRevision: String(saved.revision) };
      const body = approved ? {
        ...reference, action: 'check', settingVersion: approved.settingVersion,
        ...(selected.has('categoryId') ? { categoryId: approved.suggestions.categoryId } : {}),
      } : {
        ...reference, action: 'suggest', notes: notes.trim(),
        ...(cover ? { includeCover: true, coverId: cover } : {}),
      };
      const payload = JSON.stringify(body);
      const requestId = lastRequest.current?.payload === payload ? lastRequest.current.id : crypto.randomUUID();
      lastRequest.current = { payload, id: requestId };
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Hastabazaar-Actor': identity },
        body: JSON.stringify({ ...body, requestId }),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
      });
      const data = await response.json() as {
        suggestions?: ListingAiSuggestions; settingVersion?: string; error?: string; ok?: boolean;
      };
      if (!active()) return;
      lastRequest.current = null;
      if (!response.ok) {
        setReview(null);
        setMessage(typeof data.error === 'string' && data.error.length < 300 ? data.error : unavailable);
        return;
      }
      const now = editor.getCurrent();
      if (now.generation !== generation || now.dirty || now.saved?.versionId !== saved.versionId ||
          now.saved?.actorId !== identity || (approved && !matches(approved))) {
        setReview(null); setMessage(changed); return;
      }
      if (approved) {
        if (data.ok !== true) { setReview(null); setMessage(unavailable); return; }
        const after = applyListingSuggestions(now.draft, approved.suggestions, categories, selected);
        if (after === now.draft) { setReview(null); setMessage(changed); return; }
        editor.change(after);
        setUndo({ before: now.draft, after, generation: editor.getCurrent().generation });
        close();
        setMessage('Selected answers added. Check them before you send for review.');
      } else {
        if (!data.settingVersion || !data.suggestions) { setMessage(unavailable); return; }
        const fields = availableSuggestions(now.draft, data.suggestions, categories);
        if (!fields.length) { setMessage('No new answers to add. Keep your entries or add more details.'); return; }
        setSelected(new Set(fields.filter(f => f.key !== 'price' && f.key !== 'inventoryQuantity').map(f => f.key)));
        setReview({ ...reference, suggestions: data.suggestions, settingVersion: data.settingVersion, generation });
      }
    } catch {
      if (active()) setMessage(unavailable);
    } finally {
      if (active()) { pending.current = null; setBusy(false); }
    }
  }

  const rows = review ? availableSuggestions(editor.draft, review.suggestions, categories) : [];
  const stale = review && !matches(review);
  const canUndo = undo && editor.getCurrent().generation === undo.generation &&
    JSON.stringify(editor.draft) === JSON.stringify(undo.after);
  return <section aria-label="Optional AI listing help" className="min-w-0 space-y-2 rounded-xl border border-[#d5dfed] bg-[#f2f6fb] p-3 text-sm text-[#14213D]">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h3 className="font-bold">Want help writing?</h3><p>You can always fill in the form yourself.</p></div>
      <button type="button" aria-expanded={open} className={action} onClick={() => {
        if (open) close();
        else { setOpen(true); setMessage(''); }
      }}>{open ? 'Write it myself' : 'Try AI help'}</button>
    </div>
    {open && !review && <>
      <label className="grid gap-1 font-semibold">Tell us about your product
        <textarea className="min-h-24 w-full rounded-lg border bg-white p-3 text-base font-normal" value={notes}
          readOnly={busy} maxLength={1000} placeholder="Blue clay mug. Hand wash. Price NPR 450. Stock 6."
          onChange={event => setNotes(event.target.value)} />
      </label>
      {coverId && <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" className="size-5" checked={permission === coverId} disabled={busy}
          onChange={e => setPermission(e.target.checked ? coverId : null)} />
        Include my cover photo this time
      </label>}
      <p>Leave out personal details. We’ll save this draft and send your notes{coverId ? ' and the cover photo if you tick the box' : ''} to OpenAI. You choose what to keep.</p>
      <button type="button" disabled={busy || !notes.trim()} className={action}
        onClick={() => void request(null)}>Suggest my listing</button>
    </>}
    {open && review && (stale ? <div>
      <p>{changed}</p>
      <button type="button" className={action} onClick={() => setReview(null)}>Review my notes</button>
    </div> : <>
      <h4 className="font-bold">Choose what to keep</h4>
      <p>Check each answer. We fill empty fields only. Tick a price or count only if it is correct.</p>
      <div className="grid min-w-0 gap-2 md:grid-cols-2">
        {rows.map(row => <label key={row.key} className={`flex min-h-11 min-w-0 items-start gap-2 rounded-lg border bg-white p-3 ${row.key === 'descriptionEn' ? 'md:col-span-2' : ''}`}>
          <input type="checkbox" className="size-5 shrink-0" checked={selected.has(row.key)} disabled={busy}
            onChange={event => {
              const next = new Set(selected);
              if (event.target.checked) next.add(row.key); else next.delete(row.key);
              setSelected(next);
            }} />
          <span className="min-w-0 wrap-anywhere"><strong className="block">{row.label}</strong>{row.display}</span>
        </label>)}
      </div>
      <button type="button" className={action} disabled={!selected.size || busy}
        onClick={() => void request(review)}>Use selected suggestions</button>
      {!selected.size && <p>Tick an answer or keep writing below.</p>}
    </>)}
    <output className="block">{busy ? 'Checking your draft. You can keep typing below.' : message}</output>
    {canUndo && !busy && <button type="button" className={action} onClick={() => {
      const now = editor.getCurrent();
      if (now.generation === undo.generation && JSON.stringify(now.draft) === JSON.stringify(undo.after)) {
        editor.change(undo.before);
        setUndo(null);
        setMessage('Your previous answers are back.');
      }
    }}>Undo suggestions</button>}
  </section>;
}
