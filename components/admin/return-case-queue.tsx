import Link from 'next/link';
import { ArrowRight, MessageSquareText, PackageOpen } from 'lucide-react';
import { taskDuration, taskTime } from '@/lib/admin/task-time';
import { withAdminReturnTo } from '@/lib/admin/return-context';
import type { CareRow, CareView, readCareQueue } from '@/lib/admin/care-queue';
import { customerRequestReason } from '@/components/commerce/customer-request-presentation';
import { ActivityLine, QueueOrder } from './activity-controls';
export type CaseQueueFilter = CareView;

const labels: Record<string, string> = {
  open: 'New complaint',
  assigned: 'Assigned',
  investigating: 'In review',
  escalated: 'Needs Super Admin review',
  requested: 'New return',
  under_investigation: 'In review',
  pending_high_value_approval: 'Refund needs approval',
  approved: 'Approved',
  in_transit: 'On the way',
  received: 'Received',
  rejected: 'Return declined',
  resolved: 'Resolved',
  closed: 'Closed',
};

const filters = [
  { name: 'All open', key: 'open' },
  { name: 'Needs staff help', key: 'staff' },
  { name: 'Overdue', key: 'overdue' },
  { name: 'Returns', key: 'returns' },
  { name: 'Complaints', key: 'complaints' },
  { name: 'Waiting for customer', key: 'waiting' },
  { name: 'Closed', key: 'closed' },
] as const;

export function caseQueueFilter(value: string | undefined): CaseQueueFilter {
  return filters.find(option => option.key === value)?.key ?? 'open';
}

function nextStep(item: CareRow) {
  const status = labels[item.status] ?? item.status.replaceAll('_', ' ');
  if (item.finished) return { status, action: 'View details', active: false };
  const waiting = item.waiting ? 'Waiting for customer'
    : item.party === 'carrier' ? 'Waiting for courier'
    : item.party === 'seller' ? 'Waiting for seller' : null;
  if (waiting) return { status: waiting, action: 'View details', active: false };
  if (item.family === 'return_request') return { status, action: 'Review return', active: true };
  return { status, action: item.status === 'open' || item.reply ? 'Read and reply' : 'Open complaint', active: true };
}

export function ReturnCaseQueue({ queue, actorId, filter, selected }: {
  queue: Awaited<ReturnType<typeof readCareQueue>>; actorId: string; filter: CareView; selected?: string;
}) {
  const now = queue.observedAt;
  const suffix = (view: CareView, oldest = queue.oldest, page = 1) =>
    '?view=' + view + (oldest ? '&sort=oldest' : '') + (page > 1 ? '&page=' + page : '');
  const filterSuffix = suffix(filter, queue.oldest, queue.page);
  const primary = (option: typeof filters[number]) => option.key === filter || option.key === 'open' ||
    option.key === 'staff' || (option.key === 'overdue' && queue.counts.overdueCount > 0);
  const chip = (option: typeof filters[number]) => (
    <Link key={option.key} href={'/admin/cases' + suffix(option.key)}
      aria-current={option.key === filter ? 'page' : undefined}
      className={'inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3 text-sm font-semibold ' +
        (option.key === filter ? 'border-[#14213D] bg-[#14213D] text-white'
          : option.key === 'overdue' && queue.counts.overdueCount ? 'border-red-200 bg-red-50 text-red-900'
          : 'bg-card hover:border-[#14213D]')}>
      {option.name} <span>{queue.counts[option.key + 'Count']}</span>
    </Link>
  );
  const list = (
    <section className="@container min-w-0" aria-label="Returns and complaints list">
      <nav aria-label="Filter cases" className="mb-3 flex flex-wrap items-center gap-2">
        {filters.filter(primary).map(chip)}
        <details className="min-w-0 open:basis-full">
          <summary className="min-h-11 cursor-pointer content-center px-2 text-sm font-semibold underline underline-offset-4">
            More filters and sorting{queue.oldest ? ' · Oldest first' : ''}
          </summary>
          <div className="flex flex-wrap items-center gap-2 py-2 [&_select]:max-w-full">
            {filters.filter(option => !primary(option)).map(chip)}
            <QueueOrder oldest={queue.oldest} latestHref={'/admin/cases' + suffix(filter, false)}
              oldestHref={'/admin/cases' + suffix(filter, true)} />
          </div>
        </details>
      </nav>
      {queue.rows.length ? <ul className="divide-y rounded-2xl border bg-card">
        {queue.rows.map(item => {
          const complaint = item.family === 'complaint';
          const href = '/admin/cases/' + (complaint ? 'complaints/' : 'returns/') + encodeURIComponent(item.id);
          const { status, action, active } = nextStep(item);
          const current = !complaint && selected === item.id;
          return <li key={href} className="min-w-0">
            <Link href={withAdminReturnTo(href + filterSuffix, '/admin/cases' + filterSuffix)}
              aria-current={current ? 'page' : undefined}
              className={'group flex min-w-0 flex-col gap-3 rounded-xl p-4 hover:bg-[#faf8f3] focus-visible:ring-2 focus-visible:ring-[#14213D] @2xl:flex-row @2xl:items-center ' +
                (current ? 'bg-[#fdf8ed] ring-1 ring-[#14213D]' : '')}>
              <span aria-hidden="true" className="hidden size-11 shrink-0 place-items-center rounded-xl bg-[#eaf0f9] text-[#324d78] @2xl:grid">
                {complaint ? <MessageSquareText className="size-5" /> : <PackageOpen className="size-5" />}
              </span>
              <span className="grid min-w-0 grow gap-1.5 wrap-anywhere">
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <strong className="first-letter:uppercase">{complaint ? item.title : customerRequestReason(item.title)}</strong>
                  <span className={'rounded-full px-2.5 py-1 text-xs font-semibold ' +
                    (item.late ? 'bg-red-50 text-red-900' : active ? 'bg-[#e1e8f4] text-[#24427a]'
                      : item.finished ? 'bg-secondary' : 'bg-[#f7e7be] text-[#744a0b]')}>
                    {status}
                  </span>
                </span>
                {!item.finished && item.dueAt != null && <span className={'text-sm font-semibold ' + (item.late ? 'text-red-800' : '')}>
                  {item.late ? taskDuration(now - item.dueAt) + ' overdue · ' : null}
                  {item.late ? 'Due' : 'Follow up by'} {taskTime(item.dueAt)}
                </span>}
                <span className="text-sm text-muted-foreground">
                  {complaint ? 'Order ' + item.subject : item.subject + ' · ' + item.seller} · {item.reference}
                </span>
                <span className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
                  <ActivityLine actorId={actorId} selected={current} activity={{
                    key: item.family + ':' + item.id, at: item.updatedAt, updated: item.updatedAt > item.startedAt,
                    label: item.reply ? 'Customer replied' : item.updatedAt > item.startedAt ? 'Case updated' : 'Case opened',
                  }}/>
                  {!item.finished && item.startedAt <= now && <span>Open for {taskDuration(now - item.startedAt)}</span>}
                </span>
              </span>
              <span className={'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg px-3 text-sm font-semibold ' +
                (active && !current ? 'bg-[#14213D] text-white group-hover:bg-[#25406d]' : 'border bg-card')}>
                {current ? 'Current case' : action}
                {!current && <ArrowRight className="size-4" aria-hidden="true"/>}
              </span>
            </Link>
          </li>;
        })}
      </ul> : <div className="rounded-xl border bg-card p-4 text-sm">
        <p>{filter === 'staff' ? 'No cases need staff help right now.'
          : filter === 'open' ? 'No open cases.' : 'No cases match. Try a different filter.'}</p>
        {filter !== 'open' && queue.counts.openCount > 0 &&
          <Link href={'/admin/cases' + suffix('open')} className="inline-flex min-h-11 items-center font-semibold underline">See all open cases</Link>}
      </div>}
      {queue.pages > 1 && <nav className="flex flex-wrap items-center gap-4 py-3" aria-label="Case pages">
        {queue.page > 1 && <Link className="inline-flex min-h-11 items-center underline" href={'/admin/cases'+suffix(filter,queue.oldest,queue.page-1)}>Previous</Link>}
        Page {queue.page} of {queue.pages}
        {queue.page < queue.pages && <Link className="inline-flex min-h-11 items-center underline" href={'/admin/cases'+suffix(filter,queue.oldest,queue.page+1)}>Next</Link>}
      </nav>}
    </section>
  );
  // A long list above a return should never push its review form out of reach.
  return selected ? <details className="min-w-0">
    <summary className="min-h-11 cursor-pointer content-center font-semibold">See other cases</summary>
    {list}
  </details> : list;
}
