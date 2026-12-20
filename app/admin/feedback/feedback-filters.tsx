'use client';

import Link from 'next/link';
import { useState } from 'react';
import { RecordedDateRangeFields } from '@/components/admin/recorded-date-range-fields';
import { type FeedbackFilter, feedbackSources, feedbackHref } from './support-filters';

export function ReplyAddress({ email }: { email: string }) {
  const [result, setResult] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(email);
      setResult('Address copied. Reply from the support inbox.');
    } catch {
      setResult('Select and copy the email address above.');
    }
  }
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-x-2">
      <span className="select-all wrap-anywhere">{email}</span>
      <button type="button" className="min-h-11 text-sm font-semibold text-primary underline underline-offset-4"
        onClick={() => void copy()}>Copy email address</button>
      <output className="text-sm text-muted-foreground">{result}</output>
    </span>
  );
}

export function FeedbackFilters({ filters, invalid = false }: { filters: FeedbackFilter; invalid?: boolean }) {
  const [draft, setDraft] = useState(filters);
  const [edited, setEdited] = useState(false);
  const reversed = Boolean(draft.from && draft.to && draft.from > draft.to);
  return (
    <details className="rounded-2xl border bg-card px-5 py-3" open={Boolean(invalid || filters.from || filters.to || filters.source)}>
      <summary className="min-h-11 cursor-pointer content-center font-semibold">Filter messages by source and date</summary>
      <div className="grid gap-3 pb-3" onChangeCapture={() => setEdited(true)}>
        {invalid && !edited && !reversed && (
          <p role="alert" className="text-sm text-destructive">Check the source and dates. Choose Apply filters again or clear them to see all messages.</p>
        )}
        <RecordedDateRangeFields
          idPrefix="feedback" initialCalendar={filters.calendar} from={draft.from} to={draft.to} emptyDateHelp="Any date"
          fromField={{label: 'Start date'}} toField={{label: 'End date'}}
          onDateChange={(bound, value) => setDraft(previous => ({...previous, [bound]: value}))}
        >
          <div className="grid gap-2 text-sm font-semibold">
            <label htmlFor="feedback-source">Source</label>
            <select id="feedback-source" className="min-h-11 min-w-0 rounded-lg border px-3" value={draft.source}
              onChange={event => setDraft({...draft, source: event.target.value})}>
              <option value="">All sources</option>
              {feedbackSources.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </div>
        </RecordedDateRangeFields>
        <div className="flex flex-wrap items-center gap-4">
          <button type="button" disabled={reversed} className="min-h-11 rounded-lg bg-primary px-4 font-semibold text-primary-foreground disabled:opacity-50"
            onClick={event => {
              const controls = event.currentTarget.closest('details');
              const incomplete = controls?.querySelector('input:invalid, select:invalid');
              if (incomplete instanceof HTMLInputElement || incomplete instanceof HTMLSelectElement) { incomplete.reportValidity(); return; }
              const calendar = controls?.querySelector('select[name="calendar"]');
              location.assign(feedbackHref({...draft, calendar: calendar instanceof HTMLSelectElement && calendar.value === 'bs' ? 'bs' : 'ad'}));
            }}>Apply filters</button>
          {reversed && <button type="button" className="min-h-11 text-sm font-semibold text-primary underline" onClick={event => {
            const controls = event.currentTarget.closest('details');
            controls?.querySelector<HTMLElement>('#feedback-to, #feedback-to-year')?.focus();
          }}>Fix end date</button>}
          <Link href="/admin/feedback" className="inline-flex min-h-11 items-center font-semibold text-primary">Clear filters</Link>
        </div>
      </div>
    </details>
  );
}
