import { logDatabaseFailure } from '@/lib/db/safe-error';
import { ReadFailure } from '@/components/ui/read-failure';
import { taskTime } from '@/lib/admin/task-time';
import { ReportRecords } from '@/components/admin/report-records';
import { adminNavigation } from '@/lib/admin/navigation';
import { staffHistoryLabels } from './history-labels';
import { AdminPageTitle } from '@/components/admin/page-help';
import { ReviewBackLink } from '@/components/admin/review-back-link';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { safeAdminReturnTo, withAdminReturnTo } from '@/lib/admin/return-context';
import {
  availableStaffHistoryKinds, listStaffFormHistory, readStaffFormHistoryAnswer,
  recentStaffFormHistory, type StaffHistoryItem, type StaffHistoryKind,
} from '@/lib/forms/staff-history';
import { env } from 'cloudflare:workers';
import { ArrowRight, ChevronDown, FileText } from 'lucide-react';
import Link from 'next/link';
import { notFound } from 'next/navigation';

export const dynamic = 'force-dynamic';

type Params = Record<string, string | string[] | undefined>;
const path = '/admin/staff-form-history';
const one = (value: string | string[] | undefined) => typeof value === 'string' ? value : undefined;
const sections: Record<StaffHistoryKind['section'], string> = {
  'orders-delivery': 'Orders & delivery',
  'customer-care': 'Customer care',
  sellers: 'Sellers',
  'products-reviews': 'Products & reviews',
  'payments-payouts': 'Payments & payouts',
  'pages-promotions': 'Homepage & promotions',
  'settings-staff': 'Settings & staff',
  'system-backups': 'System & backups',
  'archived-delivery': 'Archived delivery',
};

function historyHref({ kind, id, cursor, answer, from, returnTo }: {
  kind?: string; id?: string; cursor?: string; answer?: string; from?: 'recent' | 'type'; returnTo?: string;
} = {}) {
  const params = new URLSearchParams();
  if (kind) params.set('kind', kind);
  if (id) params.set('id', id);
  if (cursor) params.set('cursor', cursor);
  if (answer) params.set('answer', answer);
  if (from) params.set('from', from);
  const destination = params.size ? `${path}?${params}` : path;
  return returnTo ? withAdminReturnTo(destination, returnTo) : destination;
}

const valueText = (value: unknown) => Array.isArray(value) ? value.join(', ') :
  typeof value === 'boolean' ? (value ? 'Yes' : 'No') :
  typeof value === 'string' || typeof value === 'number' ? String(value) : '';

export default async function StaffFormHistoryPage({ searchParams }: { searchParams: Promise<Params> }) {
  const staff = await requireStaffPage(path);
  const database = requireDatabase(env as unknown as { DB?: D1Database });
  const params = await searchParams;
  const returnTo = params.returnTo ? safeAdminReturnTo(one(params.returnTo)) : undefined;
  const kind = one(params.kind);
  const id = one(params.id);
  const cursor = one(params.cursor);
  const answerId = one(params.answer);
  const fromRecent = params.from === 'recent';
  const fromType = params.from === 'type';
  if ((params.kind !== undefined && !kind) || (params.id !== undefined && !id) ||
      (params.cursor !== undefined && !cursor) || (params.answer !== undefined && !answerId)) notFound();
  if ((id && !kind) || (answerId && !id)) notFound();

  let kinds: readonly StaffHistoryKind[];
  let selected: StaffHistoryKind | undefined;
  let history: {
    items: readonly (StaffHistoryItem & { kind: StaffHistoryKind })[];
    nextCursor: string | null;
  } | undefined;
  let answer: Awaited<ReturnType<typeof readStaffFormHistoryAnswer>> = null;
  try {
    if (kind) {
      kinds = await availableStaffHistoryKinds(database, staff);
      selected = kinds.find((item) => item.kind === kind);
      if (!selected) notFound();
      if (answerId && id) {
        answer = await readStaffFormHistoryAnswer(database, staff, kind, id, answerId);
        if (!answer) notFound();
      } else {
        const page = await listStaffFormHistory(database, staff, kind, { subjectId: id, cursor });
        const selectedKind = selected;
        history = { ...page, items: page.items.map(item => ({ ...item, kind: selectedKind })) };
      }
    } else {
      const recent = await recentStaffFormHistory(database, staff, cursor);
      kinds = recent.kinds;
      history = recent;
    }
  } catch (error) {
    if (error instanceof Error && 'digest' in error && /^NEXT_|^VINEXT_/.test(String(error.digest))) throw error;
    if (error instanceof Error && error.message === 'History cursor is invalid.') return <ReadFailure href={path} badLink />;
    logDatabaseFailure('staff form history', error);
    return <ReadFailure href={path} />;
  }

  const authorized = answer ? [answer] : history?.items ?? [];
  const labels = staff.role === 'super_admin' ? await staffHistoryLabels(database, authorized).catch(error => { logDatabaseFailure('staff history labels', error); return null; }) : null;
  const actorName = (item: StaffHistoryItem) => item.actorId === staff.id ? 'You' :
    item.actorId ? labels?.staff.get(item.actorId) : undefined;
  const describe = (item: StaffHistoryItem) => item.subjectType === 'business_setting' ? labels?.settings.get(item.subjectId) : undefined;
  const destinations = new Set(adminNavigation(staff.role, staff.permissions).map(item => item.href));
  const archivedDelivery = selected?.section === 'archived-delivery';
  const visibleKinds = kinds.filter(item => (item.section === 'archived-delivery') === archivedDelivery);
  const browseHref = historyHref({ returnTo });

  return <div className="min-w-0 space-y-6">
    {returnTo && <ReviewBackLink returnTo={returnTo} actorId={staff.id}/>}
    <header>
      <AdminPageTitle><h1 className="section-title">{archivedDelivery ? 'Archived delivery form answers' : 'Staff form answers'}</h1></AdminPageTitle>
      <p className="mt-2 text-sm leading-6 text-muted-foreground">These answers were saved with staff actions. Times are in Nepal time.</p>
      {!archivedDelivery && <nav aria-label="Related forms" className="flex flex-wrap gap-x-5 text-sm">
        {destinations.has('/admin/feedback') && <Link href="/admin/feedback" className="section-link min-h-11 content-center">Customer messages</Link>}
        {destinations.has('/admin/sellers') && <Link href="/admin/sellers?reviewType=seller_application" className="section-link min-h-11 content-center">Seller applications</Link>}
        {destinations.has('/admin/forms') && <Link href="/admin/forms" className="section-link min-h-11 content-center">Edit forms</Link>}
      </nav>}
    </header>

    {answer && selected ? <section className="space-y-4 rounded-xl border bg-card p-4 sm:p-6" aria-label="Saved form answers">
      <Link className="section-link inline-flex min-h-11 items-center"
        href={fromRecent ? historyHref({ cursor, returnTo }) : historyHref({ kind, id: fromType ? undefined : id, cursor, returnTo })}>
        {fromRecent ? 'Back to recent records' : 'Back to recorded entries'}
      </Link>
      <h2 className="font-heading text-xl">{selected.label}</h2>
      <p className="break-all text-sm text-muted-foreground">{[describe(answer), actorName(answer), taskTime(answer.createdAt)].filter(Boolean).join(' · ')}</p>
      {answer.answers.answers.length ? <dl className="space-y-3">
        {answer.answers.answers.map((entry) => <div key={entry.fieldId} className="border-t pt-3">
          <dt className="font-medium">{entry.label}{answer.historicalFieldIds.includes(entry.fieldId)
            ? <span className="ml-2 text-xs text-muted-foreground">Historical field</span> : null}</dt>
          <dd className="mt-1 whitespace-pre-wrap break-words text-sm">{valueText(entry.value)}</dd>
        </div>)}
      </dl> : <p className="text-sm text-muted-foreground">No additional answers were entered for this action.</p>}
      <details className="text-sm">
        <summary className="inline-flex min-h-11 cursor-pointer items-center">Record references</summary>
        <dl className="space-y-1 break-all text-muted-foreground">
          <div><dt className="inline font-medium">Record </dt><dd className="inline">{answer.subjectId}</dd></div>
          <div><dt className="inline font-medium">Submission </dt><dd className="inline">{answer.requestId}</dd></div>
          {answer.actorId && <div><dt className="inline font-medium">Staff account </dt><dd className="inline">{answer.actorId}</dd></div>}
        </dl>
      </details>
    </section> : history && <section aria-labelledby="staff-history-records" className="min-w-0 rounded-xl border bg-card px-4 py-3 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2">
        <h2 id="staff-history-records" className="font-heading text-xl">{selected?.label ?? (cursor ? 'Earlier records' : 'Recent records')}</h2>
        {visibleKinds.length > 0 && <Link className="section-link inline-flex min-h-11 items-center" href="#staff-history-types">Browse form types</Link>}
      </div>
      {id && <p className="break-all pb-2 text-sm text-muted-foreground">Record {id}</p>}
      {history.items.length ? <ReportRecords searchLabel={history.items.length === 1 ? 'Search this answer' : `Search these ${history.items.length} answers`} label="Staff answers"
        key={historyHref({ kind, id, cursor })} rows={history.items.map(item => ({
          area: sections[item.kind.section],
          text: [sections[item.kind.section], item.kind.label, describe(item), actorName(item), item.subjectId, taskTime(item.createdAt)].join(' '),
        }))}>
        {history.items.map(item => <li key={item.id}>
          <Link prefetch={false} className="flex min-h-11 items-center justify-between gap-3 py-3 hover:underline"
            href={historyHref({ kind: item.kind.kind, id: item.subjectId, cursor, answer: item.id,
              from: selected ? (id ? undefined : 'type') : 'recent', returnTo })}>
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-[#eaf0f9] text-[#324d78]"><FileText aria-hidden className="size-5" /></span>
            <span className="min-w-0 flex-1 wrap-anywhere">
              <span className="block font-semibold">{describe(item) ?? item.kind.label}</span>
              <span className="block text-xs leading-5 text-muted-foreground">
                {[sections[item.kind.section], actorName(item)].filter(Boolean).join(' · ')} · <time dateTime={new Date(item.createdAt).toISOString()}>{taskTime(item.createdAt)}</time>
                {!describe(item) && <> · Record {item.subjectId.length > 12 ? `…${item.subjectId.slice(-8)}` : item.subjectId}</>}
              </span>
            </span>
            <ArrowRight aria-hidden="true" className="size-4 shrink-0" />
          </Link>
        </li>)}
      </ReportRecords> : <p className="py-3 text-sm text-muted-foreground">{history.nextCursor ? 'No records you can open on this page.' : 'No saved answers to show here.'}</p>}
      <div className="flex flex-wrap items-center gap-x-5">
        {history.nextCursor && <Link className="section-link inline-flex min-h-11 items-center"
          href={historyHref({ kind, id, cursor: history.nextCursor, returnTo })}>Older records</Link>}
        {cursor && <Link className="section-link inline-flex min-h-11 items-center"
          href={historyHref({ kind, id, returnTo })}>Newest records</Link>}
        {selected && !archivedDelivery && <Link className="section-link inline-flex min-h-11 items-center"
          href={browseHref}>All recent records</Link>}
      </div>
    </section>}

    {visibleKinds.length > 0 && <nav id="staff-history-types" aria-labelledby="staff-history-types-title" className="scroll-mt-28 space-y-3">
      <h2 id="staff-history-types-title" className="font-heading text-xl">Browse by form type</h2>
      <div className="grid items-start gap-3 md:grid-cols-2">
        {Object.entries(sections).map(([section, label]) => {
          const entries = visibleKinds.filter(item => item.section === section);
          if (!entries.length) return null;
          return <details key={section} open={selected?.section === section || undefined} className="group min-w-0 rounded-xl border bg-card">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
              {label}<ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open:rotate-180" />
            </summary>
            <ul className="divide-y border-t">
              {entries.map(item => <li key={item.kind}>
                <Link prefetch={false} aria-current={item.kind === kind && !id ? 'page' : undefined}
                  href={historyHref({ kind: item.kind, returnTo })}
                  className="flex min-h-11 items-center gap-3 px-4 py-2 text-sm text-muted-foreground hover:bg-muted hover:text-foreground aria-[current=page]:font-semibold aria-[current=page]:text-foreground">
                  {item.label}
                </Link>
              </li>)}
            </ul>
          </details>;
        })}
      </div>
    </nav>}
  </div>;
}

export const metadata = { title: 'Staff form history · Admin' };
