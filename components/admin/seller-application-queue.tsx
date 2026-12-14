import { ArrowRight, Store } from 'lucide-react';
import Link from 'next/link';
import { applicationActivity } from '@/lib/admin/activity';
import { withAdminReturnTo } from '@/lib/admin/return-context';
import { taskDuration, taskTime } from '@/lib/admin/task-time';
import type { SellerReviewQueueRow } from '@/lib/db/repositories/seller-applications';
import { ActivityLine, ApplicationControls } from './activity-controls';

export function sellerInitials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map(word => word[0]?.toUpperCase()).join('') || 'S';
}

export function SellerApplicationQueue({ applications, selected, actorId, oldest = false, page = 1, query = '', observedAt }: {
  actorId?: string; oldest?: boolean; page?: number; query?: string; observedAt?: number;
  applications: readonly SellerReviewQueueRow[];
  selected?: string;
}) {
  const queue = (current: number) => {
    const params = new URLSearchParams({ reviewType: 'seller_application' });
    if (query) params.set('q', query);
    if (oldest) params.set('appSort', 'oldest');
    if (current > 1) params.set('appPage', String(current));
    return '/admin/sellers?' + params;
  };
  const total = applications[0]?.total ?? applications.length;
  return (
    <section aria-label="Seller applications" className="min-w-0 rounded-2xl border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 p-4">
        <h2 className="font-heading text-xl">Applications · {total}</h2>
        {!selected && <ApplicationControls oldest={oldest}/>}
        {!selected && <p className="basis-full text-sm text-muted-foreground">
          The Sellers badge counts applications that need your review. This list also shows shops waiting for a seller to reply or for final checks.
        </p>}
      </div>
      {applications.length ? <ul className={selected ? 'max-h-64 overflow-y-auto xl:max-h-[70vh]' : undefined}>
        {applications.map(seller => {
          const name = seller.tradingName.trim() || seller.legalName.trim() || seller.applicationReference;
          const waiting = seller.status === 'needs_changes' || seller.applicationStage === 'changes_requested';
          const approved = seller.applicationStage === 'approved_for_activation';
          const status = waiting ? 'Waiting for the seller' : approved ? 'Approved for activation' : 'Needs a decision';
          const current = seller.id === selected;
          const activity = applicationActivity(seller.id, seller.createdAt, seller);
          return <li key={seller.id} className="border-t">
            <Link href={withAdminReturnTo('/admin/sellers/' + encodeURIComponent(seller.id), queue(page))}
              aria-current={current ? 'page' : undefined}
              className={'flex min-w-0 flex-wrap items-center gap-3 px-4 py-4 hover:bg-[#faf8f3] ' +
                (current ? 'bg-secondary/60 shadow-[inset_3px_0_var(--primary)]' : '')}>
              {!selected && <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-xl bg-[#eaf0f9] text-[#324d78]">
                <Store size={21} />
              </span>}
              <span className="min-w-0 flex-1 basis-44 space-y-1 [overflow-wrap:anywhere]">
                <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <strong className="font-semibold">{name}</strong>
                  <span className={'rounded-full px-2.5 py-1 text-xs font-semibold ' +
                    (waiting ? 'bg-[#fcf0d2] text-[#8a5111]' : 'bg-[#eaf0f9] text-[#324d78]')}>{status}</span>
                </span>
                <span className="block text-sm text-muted-foreground">
                  {seller.district} · {seller.documentCount ? seller.documentCount + (seller.documentCount === 1 ? ' document' : ' documents') : 'No documents yet'}
                  {approved && ' · Review done. Check when the shop can take orders.'}
                </span>
                <ActivityLine actorId={actorId} activity={activity} selected={current}/>
                {!approved && observedAt !== undefined && observedAt >= seller.createdAt && <span className="block text-xs text-muted-foreground">
                  {activity.at !== seller.createdAt && <>Created {taskTime(seller.createdAt)} · </>}
                  Open for {taskDuration(observedAt - seller.createdAt)}
                </span>}
              </span>
              {!selected && <span className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold">
                View shop <ArrowRight aria-hidden className="size-4 text-primary" />
              </span>}
            </Link>
          </li>;
        })}
      </ul> : <p className="border-t p-5 text-sm text-muted-foreground">
        {query ? 'No matching applications. Try another shop name or clear your search.' : 'No applications to review.'}
      </p>}
      {!selected && (total > 20 || page > 1) ? <nav className="flex flex-wrap items-center gap-4 border-t px-4 py-3 text-sm" aria-label="Application pages">
        {page > 1 && <Link className="section-link inline-flex min-h-11 items-center" href={queue(total ? page - 1 : 1)}>Previous</Link>}
        Page {page}{total ? ' of ' + Math.ceil(total / 20) : ''}
        {page * 20 < total && <Link className="section-link inline-flex min-h-11 items-center" href={queue(page + 1)}>Next</Link>}
      </nav> : selected && total > applications.length ? <Link className="section-link block p-4" href={queue(1)}>All applications →</Link> : null}
    </section>
  );
}
