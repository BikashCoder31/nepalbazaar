import type { ReactNode } from 'react';
import type { initialStockPlan } from '@/lib/products/offer-contracts';
import { Check } from 'lucide-react';
import { productSteps } from '@/lib/products/guided-product-steps';
import type { ReadinessIssue } from '@/lib/products/category-fields';

const card = 'min-w-0 rounded-2xl border border-[#E4DACA] bg-white p-4 shadow-sm sm:p-5';
const secondary = 'min-h-11 shrink-0 rounded-lg border border-[#D7C4A9] px-3.5 text-sm font-semibold hover:border-[#14213D] disabled:opacity-50';

export function ProductFieldStatus({ required = false }: { required?: boolean }) {
  return <span aria-hidden="true" className={`ml-1.5 inline-block rounded-full bg-[#F4EFE6] px-2 py-0.5 align-middle text-xs font-medium ${required ? 'text-[#8D1D27]' : 'text-[#46536F]'}`}>
    {required ? 'Required' : 'Optional'}
  </span>;
}

export function GuidedStepBar({ step, complete, summaries, onChange }: {
  step: number;
  complete: readonly boolean[];
  summaries: readonly string[];
  onChange: (step: number) => void;
}) {
  const compact = step >= 2;
  const grid = compact ? 'grid grid-cols-5 gap-1.5 sm:gap-2' : 'grid grid-cols-3 gap-1.5 sm:grid-cols-5 sm:gap-2';
  return <nav aria-label="Add a product steps">
    {compact && <p className="text-sm font-semibold sm:hidden">Step {step + 1} of {productSteps.length} · {productSteps[step]}</p>}
    <div className={grid}>
    {productSteps.map((label, index) => {
      const current = index === step;
      const done = complete[index];
      return <button key={label} type="button" aria-current={current ? 'step' : undefined}
        aria-label={`Step ${index + 1}: ${label}${done ? ', completed' : ''}`}
        onClick={() => onChange(index)}
        className={`flex min-h-12 min-w-0 items-start gap-1 rounded-xl border bg-white px-1.5 py-2 text-left max-sm:flex-col sm:min-h-[60px] sm:items-center sm:gap-2 sm:px-2 lg:px-3 ${current ? 'border-[#14213D] ring-1 ring-[#14213D]' : 'border-[#E4DACA]'} ${compact ? 'max-sm:justify-center max-sm:rounded-none max-sm:border-transparent max-sm:bg-transparent max-sm:px-0 max-sm:ring-0' : ''}`}>
        {compact && <span aria-hidden="true" className={`h-1.5 w-full rounded-full sm:hidden ${current ? 'bg-[#A8232E]' : done ? 'bg-[#236548]' : 'bg-[#E4DACA]'}`} />}
        <span aria-hidden="true" className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold ${current ? 'bg-[#14213D] text-white' : done ? 'bg-[#236548] text-white' : 'bg-[#EBE2D0] text-[#46536F]'} ${compact ? 'max-sm:hidden' : ''}`}>
          {done && !current ? <><span className="sm:hidden">{index + 1}</span><Check className="hidden size-4 sm:block" /></> : index + 1}
        </span>
        <span className={`min-w-0 text-xs font-bold ${compact ? 'max-sm:hidden' : ''}`}>
          {label}
          {current || done ? <span className="mt-0.5 hidden truncate font-normal text-[#46536F] sm:block">{current ? 'You are here' : summaries[index]}</span> : null}
        </span>
      </button>;
    })}
    </div>
  </nav>;
}

export function StartingStock({ rows, disabled, onDefer }: {
  rows: NonNullable<ReturnType<typeof initialStockPlan>>;
  disabled: boolean;
  onDefer: () => void;
}) {
  return <fieldset disabled={disabled} className="mt-3 min-w-0 space-y-3 rounded-xl border border-[#E4DACA] p-4 text-sm">
    <legend className="px-1 font-bold">Starting stock</legend>
    <p>These are the counts you entered. Count each item once. Leave out anything set aside for other orders.</p>
    <ul className="divide-y divide-[#E4DACA]">
      {rows.map(row => <li key={row.offerId} className="flex flex-wrap justify-between gap-2 py-2">
        <span className="min-w-0 wrap-anywhere">{row.label}</span>
        <strong>{row.available} {row.units === 1 && row.unit === 'piece'
          ? row.available === 1 ? 'item' : 'items'
          : (row.available === 1 ? 'pack' : 'packs') + ' of ' + row.units + (row.unit === 'piece' ? '' : row.unit === 'gram' ? ' g' : ' ml')}</strong>
      </li>)}
    </ul>
    <p className="rounded-lg bg-[#DFECE4] p-3 text-[#236548]">Sending for review saves these counts. You won’t need to enter them again after approval.</p>
    <details>
      <summary className="cursor-pointer py-3 font-medium">Still counting?</summary>
      <p>Only use this if you’re unsure of your counts. Customers will have to wait until you confirm them in Manage stock.</p>
      <button type="button" className="min-h-11 font-semibold underline underline-offset-2" onClick={onDefer}>Send without stock</button>
    </details>
  </fieldset>;
}

export function GuidedCheck({ summaries, issues, sent, busy, hasSaved, onChange, onHelp, onCompare, stockReview, categoryToSetUp, helpRequested, helpReply, approved }: {
  approved?: boolean;
  helpReply?: string;
  categoryToSetUp?: string;
  helpRequested?: boolean;
  stockReview?: ReactNode;
  summaries: readonly string[];
  issues: readonly (readonly ReadinessIssue[])[];
  sent: boolean;
  busy: boolean;
  hasSaved: boolean;
  onChange: (step: number, issue?: ReadinessIssue) => void;
  onHelp: () => void;
  onCompare: () => void;
}) {
  const missingCount = issues.reduce((total, section) => total + new Set(section.map(issue => issue.reason)).size, 0);
  return <section className={card} aria-labelledby="product-check-title">
    <h2 id="product-check-title" tabIndex={-1} className="text-lg font-bold">Check &amp; send</h2>
    {helpRequested && !sent && <div className="mt-4 rounded-xl bg-[#E2E8F4] p-3.5 text-sm text-[#284779]">
      <output className="block font-bold">Help requested. Review hasn’t started.</output>
      {helpReply && <p className="mt-1 whitespace-pre-wrap wrap-anywhere"><strong>Hastabazaar replied</strong> · {helpReply}</p>}
      <p className="mt-1">{!helpReply && 'We’ll reply here. '}You can finish the details and send this product for review.</p>
    </div>}
    {sent ? <div className="mt-4 rounded-xl bg-[#E2E8F4] p-3.5 text-sm text-[#284779]">
      <output className="block font-bold">{approved ? 'Approved' : 'Your product is in review.'}</output>
      <p className="mt-1 wrap-anywhere">{approved ? 'Hastabazaar will publish this version. Your product will appear in the shop after publication.' : categoryToSetUp
        ? <>Hastabazaar needs to set up <strong>{categoryToSetUp}</strong> before approval. You don’t need to send it again.</>
        : 'We’ll contact you if anything needs changing.'}</p>
    </div> : <p className={`mt-3 rounded-lg p-3 text-sm font-semibold ${missingCount ? 'bg-[#F7E8C6] text-[#784B11]' : 'bg-[#DFECE4] text-[#236548]'}`}>
      {missingCount ? `${missingCount} ${missingCount === 1 ? 'thing' : 'things'} needed before review` : 'Ready to send for review'}
    </p>}
    <ul className="mt-4 divide-y divide-[#E4DACA] border-t border-[#E4DACA]">
      {productSteps.slice(0, -1).map((label, index) => {
        const missing = sent ? [] : [...new Map(issues[index]?.map(issue => [issue.reason, issue])).values()];
        const action = sent ? 'Open' : missing.length ? 'Go to field' : 'Change';
        return <li key={label} className="flex items-start justify-between gap-2 py-3.5 sm:gap-4">
          <div className="flex min-w-0 gap-2.5">
            {missing.length ? <span aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-center font-bold text-[#A8232E]">!</span> :
              <Check className="mt-0.5 size-4 shrink-0 text-[#236548]" aria-hidden="true" />}
            <div className="min-w-0 text-sm">
              <h3 className="font-semibold">{label}</h3>
              <p className="mt-0.5 wrap-anywhere text-[#46536F]">{summaries[index]}</p>
              {missing.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-4 text-[#A8232E]">
                {missing.map(issue => <li key={issue.reason}>
                  <button type="button" className="min-h-11 wrap-anywhere text-left underline underline-offset-2" onClick={() => onChange(index, issue)}>{issue.reason}</button>
                </li>)}
              </ul>}
            </div>
          </div>
          <button type="button" aria-label={`${action} · ${label}`} className="min-h-11 shrink-0 rounded-lg px-2.5 text-sm font-semibold hover:bg-[#F7F3EC]" onClick={() => onChange(index, missing[0])}>{action}</button>
        </li>;
      })}
    </ul>
    {stockReview}
    {!sent && <div className="mt-2 space-y-1.5 rounded-xl bg-[#F4EFE6] p-3.5 text-sm">
      <h3 className="font-bold">After you send</h3>
      <p className="wrap-anywhere leading-relaxed text-[#46536F]">{categoryToSetUp
        ? <>Hastabazaar will set up <strong>{categoryToSetUp}</strong> and check your product. You can send it for review without asking for help.</>
        : 'Hastabazaar checks the photos, details, stock and price. Customers can order once the product is live and your shop can take orders.'}</p>
    </div>}
    {!sent && <div className="mt-3 flex flex-wrap items-center gap-x-4">
      <button id="product-help" type="button" disabled={busy} className="min-h-11 scroll-mt-24 text-left text-sm font-semibold text-[#A8232E] underline underline-offset-2 disabled:opacity-50" onClick={onHelp}>
        {helpRequested?'Update help request':'Stuck? Ask Hastabazaar to help fill this in'}
      </button>
      {hasSaved && <button type="button" disabled={busy} className="min-h-11 text-sm font-semibold underline underline-offset-2 disabled:opacity-50" onClick={onCompare}>Compare saved version</button>}
    </div>}
  </section>;
}

export function GuidedReadiness({ complete, issues, onChange }: {
  complete: number;
  issues?: readonly (readonly ReadinessIssue[])[];
  onChange?: (step: number, issue?: ReadinessIssue) => void;
}) {
  return <section className={card + ' space-y-2 text-sm'} aria-labelledby="guided-readiness">
    <div className="flex items-center justify-between gap-3">
      <h2 id="guided-readiness" className="font-bold">Ready to send</h2>
      <span className="font-bold tabular-nums">{issues ? `${complete} of 4 parts` : `${complete} / 4`}</span>
    </div>
    <progress aria-labelledby="guided-readiness" value={complete} max={4}
      className="block h-2 w-full overflow-hidden rounded-full [&::-webkit-progress-bar]:bg-[#EBE2D0] [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:bg-[#236548] [&::-moz-progress-bar]:bg-[#236548]" />
    {issues ? <ul className="divide-y divide-[#E4DACA]">
      {productSteps.slice(0, 4).map((label, index) => {
        const missing = [...new Map(issues[index].map(issue => [issue.reason, issue])).values()];
        return <li key={label} className="py-2">
          <p className="flex items-center gap-2 font-semibold">
            {!missing.length ? <Check aria-label="Complete" className="size-4 text-[#236548]" /> : <span aria-label="Needs details" className="text-[#A8232E]">!</span>}
            {label}
          </p>
          {missing.map(issue => <button key={issue.reason} type="button" onClick={() => onChange?.(index, issue)}
            className="block min-h-11 wrap-anywhere text-left text-[#A8232E] underline underline-offset-2">{issue.reason}</button>)}
        </li>;
      })}
    </ul> : <p className="text-[#46536F]">{complete === 4 ? 'All 4 parts are done.' : `${4 - complete} ${complete === 3 ? 'part' : 'parts'} left.`}</p>}
  </section>;
}

export function GuidedBottomBar({ step, busy, sent, canSend, saved, status, error, missing, onBack, onNext, onSave, confirmStock, onFixMedia, mediaBlocksSave }: {
  onFixMedia?: () => void;
  mediaBlocksSave?: boolean;
  confirmStock?: boolean;
  step: number;
  busy: boolean;
  sent: boolean;
  canSend: boolean;
  saved: boolean;
  status: string;
  error: string | null;
  missing?: number;
  onBack: () => void;
  onNext: () => void;
  onSave: () => void;
}) {
  const final = step === productSteps.length - 1;
  return <div className="sticky z-20 space-y-2 rounded-xl border border-[#E4DACA] bg-white p-3 shadow-sm max-lg:bottom-[calc(var(--workspace-bottom-bar,4.25rem)+env(safe-area-inset-bottom))] lg:bottom-3">
    {error ? <p role="alert" className="text-sm font-medium text-[#A8232E]">{error}</p> : null}
    <div className="flex flex-wrap items-center gap-2.5">
      {step > 0 ? <button className={secondary} type="button" onClick={onBack} disabled={busy}>Back</button> : null}
      {!sent&&!mediaBlocksSave&&<button className="min-h-11 px-2 text-sm font-semibold underline underline-offset-2 disabled:opacity-50" type="button" onClick={onSave} disabled={busy}>Save draft</button>}
      {onFixMedia&&!sent?<div className="text-sm font-medium text-[#A8232E]">
        {mediaBlocksSave&&<span role="alert">Draft not saved. </span>}
        <button type="button" onClick={onFixMedia} className="min-h-11 font-semibold underline underline-offset-2">Fix photos or video</button>
      </div>:<output className="order-last basis-full text-xs leading-relaxed text-[#46536F] lg:order-none lg:flex-1 lg:basis-auto">
        {sent ? 'Submission recorded.' : !saved ? status : missing === undefined ? 'Saved. You can leave and finish later from Products › Drafts.'
          : missing ? `${missing} ${missing === 1 ? 'detail' : 'details'} still needed. You can continue.` : final ? 'All 4 parts are ready.' : 'Everything on this step is done.'}
      </output>}
      <button type="button" disabled={busy || sent || (final && !canSend)} onClick={onNext}
        className={`inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg px-3.5 text-center text-sm font-semibold text-white disabled:opacity-50 lg:flex-none ${final ? 'bg-[#A8232E] hover:bg-[#8D1D27]' : 'bg-[#14213D] hover:bg-[#293A5B]'}`}>
        {final ? <Check className="size-4 shrink-0" aria-hidden="true" /> : null}
        {sent ? 'Sent for review' : busy && final ? 'Sending…' : final ? (confirmStock ? 'Confirm stock & send for review' : 'Send for review') : `Next: ${productSteps[step + 1]}`}
      </button>
    </div>
  </div>;
}
