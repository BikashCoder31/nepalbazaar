import Link from 'next/link';
import { ArrowRight, Store } from 'lucide-react';
import { taskTime } from '@/lib/admin/task-time';
import { withAdminReturnTo } from '@/lib/admin/return-context';
import type { SellerRegistryRow } from '@/lib/db/repositories/seller-applications';
import type { SellerReadiness } from '@/lib/sellers/readiness';
import { StatusBadge } from './status-badge';

export function ShopDirectoryRow({ seller, readiness, returnTo, overview = false }: {
  overview?: boolean;
  seller: SellerRegistryRow;
  readiness?: SellerReadiness | null;
  returnTo: string;
}) {
  const name = readiness?.displayName || seller.tradingName || seller.legalName;
  const href = withAdminReturnTo('/admin/sellers/' + encodeURIComponent(seller.id) + (overview ? '?tab=overview' : ''), returnTo);
  const orderBlock = readiness?.blockers.find(item => item.capability === 'newOrders');
  const payoutBlock = readiness?.blockers.find(item => item.capability === 'payouts');
  const otherBlock = readiness?.blockers.find(item => item !== orderBlock && item !== payoutBlock);
  return (
    <li className="min-w-0 px-4 py-4 [overflow-wrap:anywhere] sm:px-6">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-xl bg-[#eaf0f9] text-[#324d78]">
          <Store size={21} />
        </span>
        <div className="min-w-0 flex-1 basis-48">
          <div className="flex flex-wrap items-center gap-2">
            <Link className="font-semibold hover:underline" href={href}>{name}</Link>
            <StatusBadge status={seller.status === 'under_review' && seller.applicationStage === 'approved_for_activation'
              ? 'approved_for_activation' : seller.status} />
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            {seller.district} · {seller.applicationReference} · Registered {taskTime(seller.createdAt)}
          </p>
          {seller.approvedAt !== null && <p className="text-sm text-muted-foreground">Approved {taskTime(seller.approvedAt)}</p>}
          {seller.accountStatus !== 'active' && <p className="mt-1 text-sm font-semibold text-destructive">
            Account {seller.accountStatus.replaceAll('_', ' ')}
          </p>}
          {readiness ? <div className="mt-2 flex flex-wrap gap-2 text-xs font-semibold">
            <span className={'rounded-full px-3 py-1 ' + (readiness.newOrders ? 'bg-[#e3f2e9] text-[#176046]' : 'bg-[#fcf0d2] text-[#8a5111]')}>
              New orders: {readiness.newOrders ? 'eligible' : 'held'}
            </span>
            <span className={'rounded-full px-3 py-1 ' + (readiness.payouts ? 'bg-[#e3f2e9] text-[#176046]' : 'bg-[#fcf0d2] text-[#8a5111]')}>
              Payouts: {readiness.payouts ? 'eligible for review' : 'not currently eligible'}
            </span>
          </div> : <output className="block py-2 text-sm">Readiness unavailable. Reopen the shop to check again.</output>}
        </div>
        <Link href={href} className="section-link inline-flex min-h-11 items-center gap-1 text-sm" aria-label={(overview ? 'Open overview · ' : 'View shop · ') + name}>
          {overview ? 'Open overview' : 'View shop'} <ArrowRight className="size-4" aria-hidden />
        </Link>
      </div>
      <details className="text-sm sm:ml-[3.75rem]">
        <summary className="min-h-11 cursor-pointer content-center font-semibold">
          Contact, registration and checks
        </summary>
        <dl className="grid gap-4 rounded-xl bg-muted/50 p-4 sm:grid-cols-2 lg:grid-cols-3">
          <div><dt className="font-semibold">Owner</dt><dd>{seller.ownerName}<br/>{seller.ownerEmail}</dd></div>
          <div><dt className="font-semibold">Shop contact</dt><dd>{seller.supportEmail}<br/>{seller.supportPhone}</dd></div>
          <div><dt className="font-semibold">Registration</dt><dd>{seller.legalName}<br/>{seller.applicantType ?? 'Earlier registration'} · {seller.taxMode} · {seller.documentCount} documents</dd></div>
          <div><dt className="font-semibold">Activity</dt><dd>{seller.productCount} products · {seller.orderCount} orders</dd></div>
          {readiness ? <div><dt className="font-semibold">Products</dt><dd>Submission: {readiness.submitProducts ? 'available' : 'held'}</dd>
            <dd>Public listings: {readiness.publicListings ? 'visible' : 'none available'}</dd></div> : null}
          {orderBlock && <div><dt className="font-semibold">Before the next order</dt><dd>{orderBlock.reason}</dd></div>}
          {payoutBlock && <div><dt className="font-semibold">Before the next payment</dt><dd>{payoutBlock.reason}</dd></div>}
          {otherBlock &&
            <div><dt className="font-semibold">Other checks</dt><dd>{otherBlock.reason}</dd></div>}
        </dl>
      </details>
    </li>
  );
}
