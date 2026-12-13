import Link from 'next/link';
import { MessageSquareText, PackageOpen } from 'lucide-react';
import { taskDuration, taskTime } from '@/lib/admin/task-time';
import { withAdminReturnTo } from '@/lib/admin/return-context';
import type {readCareQueue,CareView} from '@/lib/admin/care-queue';
import {QueueOrder,ActivityLine} from './activity-controls';
export type CaseQueueFilter=CareView;

const labels: Record<string, string> = {
  requested: 'New request',
  under_investigation: 'In review',
  needs_customer_changes: 'Customer needs to make changes',
  waiting_customer: 'Waiting for a reply',
  pending_high_value_approval: 'High-value refund',
  approved: 'Approved',
  in_transit: 'In transit',
  received: 'Received',
  rejected: 'Closed',
  resolved: 'Resolved',
};

const filters = [
  { name: 'All open', key: 'open' },
  { name: 'Waiting for us', key: 'staff' },
  { name: 'Overdue', key: 'overdue' },
  { name: 'Returns', key: 'returns' },
  { name: 'Complaints', key: 'complaints' },
  { name: 'Waiting for customer', key: 'waiting' },
  { name: 'Closed', key: 'closed' },
] as const;

export function caseQueueFilter(value: string | undefined): CaseQueueFilter {
  return filters.find(option => option.key === value)?.key ?? 'open';
}

export function ReturnCaseQueue({queue,actorId,filter,selected}:{
  queue:Awaited<ReturnType<typeof readCareQueue>>;actorId:string;filter:CareView;selected?:string;
}) {
  const now = queue.observedAt;
  const suffix=(view:CareView,oldest=queue.oldest,page=1)=>'?view='+view+(oldest?'&sort=oldest':'')+(page>1?'&page='+page:'');
  const filterSuffix=suffix(filter,queue.oldest,queue.page);
  const visible=queue.rows.map(row=>({...row,
    href:'/admin/cases/'+(row.family==='complaint'?'complaints/':'returns/')+encodeURIComponent(row.id),
    title:row.family==='complaint'?row.title:row.title.replaceAll('_',' '),
    detail:row.subject+' · '+row.seller,
  }));
  return (
    <section className="min-w-0" aria-label="Returns and complaints list">
      <nav aria-label="Filter cases" className="mb-3 flex flex-wrap gap-2">
        <QueueOrder oldest={queue.oldest} latestHref={'/admin/cases'+suffix(filter,false)} oldestHref={'/admin/cases'+suffix(filter,true)}/>
        {filters.map(option => (
          <Link key={option.key} href={'/admin/cases' + suffix(option.key)}
            aria-current={option.key === filter ? 'page' : undefined}
            className={'inline-flex min-h-11 items-center gap-1 rounded-full border px-3 text-sm font-semibold ' +
              (option.key === filter ? 'border-[#14213D] bg-[#14213D] text-white' : 'bg-card hover:border-[#14213D]')}>
            {option.name} <span>{queue.counts[option.key+'Count']}</span>
          </Link>
        ))}
      </nav>
      {visible.length ? <ul className="divide-y rounded-2xl border bg-card">
        {visible.map(item => (
          <li key={item.href} className="min-w-0">
            <Link href={withAdminReturnTo(item.href + filterSuffix, '/admin/cases' + filterSuffix)}
              aria-current={selected === item.id ? 'page' : undefined}
              className={'flex min-w-0 items-start gap-3 rounded-xl p-4 hover:bg-[#faf8f3] ' +
                (selected === item.id ? 'bg-[#fdf8ed] ring-1 ring-[#14213D]' : '')}>
              {!selected && <span aria-hidden="true" className="grid size-11 shrink-0 place-items-center rounded-xl bg-[#eaf0f9] text-[#324d78]">
                {item.family === 'complaint' ? <MessageSquareText className="size-5" /> : <PackageOpen className="size-5" />}
              </span>}
              <span className="grid min-w-0 grow gap-1 wrap-anywhere">
              <span className="flex flex-wrap items-baseline justify-between gap-2">
                <strong className="first-letter:uppercase">{item.title}</strong>
                <span className={'rounded-full px-2.5 py-1 text-xs font-semibold ' +
                  (item.waiting ? 'bg-[#f7e7be] text-[#744a0b]' : 'bg-[#e1e8f4] text-[#24427a]')}>
                  {labels[item.status] ?? item.status.replaceAll('_', ' ')}
                </span>
              </span>
              <span className="text-sm text-muted-foreground">{item.reference} · {item.detail}</span>
              <ActivityLine actorId={actorId} selected={selected===item.id} overdue={!!item.late}
                activity={{key:item.family+':'+item.id,at:item.updatedAt,label:item.reply?'Customer replied':item.updatedAt>item.startedAt?'Case updated':'Case opened',updated:item.updatedAt>item.startedAt}}/>
              {!item.finished && <span className="text-sm text-muted-foreground">
                {item.startedAt <= now && <>Open for {taskDuration(now - item.startedAt)}</>}
                {item.party === 'carrier' ? ' · Waiting for courier' : item.party === 'seller' ? ' · Waiting for seller' : null}
                {item.dueAt != null && <span className={item.late ? 'font-semibold text-red-800' : undefined}>
                  {' · '}Follow up by {taskTime(item.dueAt)}
                  {item.late ? ' · ' + taskDuration(now - item.dueAt) + ' overdue' : null}
                </span>}
              </span>}
              </span>
            </Link>
          </li>
        ))}
      </ul> : <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">No cases in this queue.</p>}
      {queue.pages>1?<nav className="flex items-center gap-4 py-3" aria-label="Care pages">
        {queue.page>1?<Link href={'/admin/cases'+suffix(filter,queue.oldest,queue.page-1)}>Previous</Link>:null}
        Page {queue.page} of {queue.pages}
        {queue.page<queue.pages?<Link href={'/admin/cases'+suffix(filter,queue.oldest,queue.page+1)}>Next</Link>:null}
      </nav>:null}
    </section>
  );
}
