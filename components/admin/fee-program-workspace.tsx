import { ArrowRight, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { safeAdminReturnTo, withAdminReturnTo } from '@/lib/admin/return-context';
import { taskTime } from '@/lib/admin/task-time';
import type { FeeProgramSource, FeeProgramView, FeeProgramWorkspace } from '@/lib/admin/fee-program-workspace';
import { AdminPageTitle } from './page-help';
import { CommercialCombinationPreview } from './commercial-combination-preview';
import { FeeProgramCohortsView } from './fee-program-cohorts';

const statuses = {
  all: 'All', current: 'Current', upcoming: 'Upcoming', draft: 'Draft', paused: 'Paused',
  ended: 'Ended', unknown: 'Needs checking', source: 'Original source',
} as const;

export type FeeProgramStatus = keyof typeof statuses;

const actionLabels: Record<string, string> = {
  '/admin/commission': 'Open seller fees',
  '/admin/business-settings': 'Open business settings',
  '/admin/programs': 'Open maker programmes',
  '/admin/fee-waivers': 'Open fee waivers',
  '/admin/promo-codes': 'Open discount codes',
  '/admin/loyalty': 'Open daily points',
  '/admin/referrals': 'Open referrals',
  '/admin/gift-cards': 'Open gift cards',
};

function FeeRecord({ row, current }: { row: FeeProgramSource; current: string }) {
  const tone = row.status === 'current' ? 'bg-[#e3f2e9] text-[#176046]'
    : row.status === 'unknown' ? 'bg-[#fcf0d2] text-[#8a5111]' : 'bg-[#eef0f4] text-[#485b6f]';
  return <article className="flex min-w-0 flex-col gap-3 rounded-2xl border bg-card p-5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="min-w-0 wrap-anywhere font-heading text-xl">{row.label}</h2>
      <span className={`rounded-full px-3 py-1 text-sm font-semibold ${tone}`}>{statuses[row.status]}</span>
    </div>
    <p className="text-sm leading-6">{row.summary}</p>
    {row.effectiveAt !== null || row.endsAt !== null ? <div className="text-sm text-muted-foreground">
      {row.effectiveAt !== null ? <p>Starts · {taskTime(row.effectiveAt)} Nepal time</p> : null}
      {row.endsAt !== null ? <p>Ends · {taskTime(row.endsAt)} Nepal time</p> : null}
    </div> : null}
    <details>
      <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold">Who pays and who benefits</summary>
      <dl className="grid gap-2 break-words text-sm">
        <div><dt className="font-medium">Who benefits</dt><dd>{row.beneficiary}</dd></div>
        <div><dt className="font-medium">Who pays and how it works</dt><dd>{row.funding}</dd></div>
        <div><dt className="font-medium">Original record</dt><dd className="wrap-anywhere">{row.sourceId ?? 'No reference available'}{row.revision===null ? ' · version not recorded' : ' · version '+row.revision}</dd></div>
      </dl>
    </details>
    <Link href={withAdminReturnTo(row.href, current)} className="mt-auto inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary hover:underline">
      {actionLabels[row.href.split(/[?#]/)[0]] ?? 'Open original record'} <ArrowRight aria-hidden="true" className="size-4" />
    </Link>
  </article>;
}

export function FeeProgramWorkspaceView({
  workspace, view = 'overview', status = 'all', returnTo, actorId, cohortAfter, page = 1,
}: {
  workspace: FeeProgramWorkspace; view?: FeeProgramView; status?: FeeProgramStatus;
  returnTo?: string; actorId?: string; cohortAfter?: string; page?: number;
}) {
  const href = (v: FeeProgramView, s: FeeProgramStatus, pageNumber = 1) => withAdminReturnTo('/admin/fees?' + new URLSearchParams({
    view: v, ...(pageNumber > 1 ? { page: String(pageNumber) } : {}), ...(s === 'all' ? {} : { status: s }), ...(cohortAfter ? { cohortAfter } : {}),
  }), returnTo);
  const rows = workspace.sources.filter(row => (view === 'overview' || view === 'history' || row.view === view)
    && (status === 'all' || row.status === status));
  const pageSize = 6;
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const activePage = Math.min(page, pageCount);
  const current = href(view, status, activePage);
  const missing = workspace.sources.filter(row => row.status === 'unknown').map(row => row.label);
  if (workspace.preview?.waiver === 'unknown') missing.push('Current customer fee waiver');
  if (workspace.cohortUnavailable || workspace.cohorts?.unavailable) missing.push('Seller and maker checks');
  const filter = 'inline-flex min-h-11 items-center rounded-full border bg-white px-4 text-sm font-semibold hover:bg-muted aria-[current=page]:border-[#14213d] aria-[current=page]:bg-[#14213d] aria-[current=page]:text-white';
  return <div className="min-w-0 space-y-5">
    <Link href={safeAdminReturnTo(returnTo)} className="inline-flex min-h-11 items-center underline">Back to previous view</Link>
    <header>
      <AdminPageTitle><h1 className="section-title">Fees and fee waivers</h1></AdminPageTitle>
      <p className="mt-2 max-w-3xl text-muted-foreground">Check current rules and planned changes. Open a record to make changes or see its history.</p>
      <p className="mt-1 text-sm text-muted-foreground">Fees, programs &amp; promotions · checked {taskTime(workspace.observedAt)} Nepal time</p>
    </header>
    <nav aria-label="Fees workspace views" className="flex flex-wrap gap-2">
      {workspace.views.map(v => <Link key={v.id} href={href(v.id,status)} aria-current={view === v.id ? 'page' : undefined} className={filter}>{v.label}</Link>)}
    </nav>
    <nav aria-label="Source status" className="flex flex-wrap gap-x-4 gap-y-1">
      {(Object.keys(statuses) as FeeProgramStatus[]).map(s => <Link key={s} href={href(view, s)} aria-current={status === s ? 'page' : undefined}
        className="inline-flex min-h-11 items-center border-b-2 border-transparent text-sm hover:text-primary aria-[current=page]:border-primary aria-[current=page]:font-semibold aria-[current=page]:text-primary">{statuses[s]}</Link>)}
    </nav>
    {workspace.partial ? <output className="flex items-start gap-3 rounded-2xl border border-[#ebd6a8] bg-[#fff6e3] p-4 text-sm text-[#804912]" aria-live="polite">
      <TriangleAlert aria-hidden="true" className="size-5 shrink-0" />
      <span><strong>This list is incomplete.</strong> {missing.length ? 'Check ' + [...new Set(missing)].join(', ') + '. ' : ''}
        Open each record to check the full list before using these totals.</span>
    </output> : null}
    {view === 'history' ? <p>Open a record to see past changes, actual use and results. Spending shopping credit counts as payment. It does not add another discount.</p> : null}
    {rows.length ? <div className="grid min-w-0 gap-4 lg:grid-cols-2">
      {rows.slice((activePage - 1) * pageSize, activePage * pageSize).map((row, index) => <FeeRecord row={row} current={current} key={row.key + ':' + row.status + ':' + index} />)}
    </div> : <p>No records match these filters in the available list.</p>}
    {pageCount > 1 && <nav aria-label="Fee pages" className="flex flex-wrap items-center gap-3">
      {activePage > 1 && <Link className={filter} href={href(view, status, activePage - 1)}>Previous</Link>}
      <span>Page {activePage} of {pageCount} · {rows.length} records</span>
      {activePage < pageCount && <Link className={filter} href={href(view, status, activePage + 1)}>Next</Link>}
    </nav>}
    {['overview','seller-fees','programs'].includes(view) ? workspace.cohorts
      ? <FeeProgramCohortsView cohort={workspace.cohorts} currentHref={current} nextHref={workspace.cohorts.nextCursor
        ? withAdminReturnTo('/admin/fees?' + new URLSearchParams({ view, ...(status === 'all' ? {} : { status }), cohortAfter: workspace.cohorts.nextCursor }) + '#native-program-cohorts', returnTo) : null} />
      : <output className="block" aria-live="polite">Seller agreements, readiness checks and ownership could not be loaded. Open Maker programmes or Commission to check before continuing.</output> : null}
    {(view === 'overview' || view === 'discounts') && workspace.preview ? <CommercialCombinationPreview key={actorId} actorId={actorId} source={workspace.preview} /> : null}
  </div>;
}
