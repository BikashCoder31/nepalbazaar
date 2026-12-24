import { env } from 'cloudflare:workers';
import Link from 'next/link';
import { ArrowRight, PackageX, ClipboardList } from 'lucide-react';
import { AdminPageTitle } from '@/components/admin/page-help';
import { withAdminReturnTo } from '@/lib/admin/return-context';
import { taskDuration, taskTime } from '@/lib/admin/task-time';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { readExceptionWorkQueue, listUnrecordedParcelExceptions } from '@/lib/operations/exception-work';

export const dynamic = 'force-dynamic';
const observedTime = () => Date.now();

const subjects: Record<string, string> = {
  delivery_failed: 'Delivery failed', failed_delivery: 'Delivery failed', customer_unavailable: 'Customer unavailable',
  cancelled: 'Parcel cancelled', cancelled_parcel: 'Parcel cancelled', incorrect_cash: 'Cash amounts do not match',
};
const href = (orderId: string) => withAdminReturnTo(`/admin/orders/${encodeURIComponent(orderId)}?tab=parcel-cash#exceptions`, '/admin/exceptions');

function ProblemTime({ label, at, now }: { label: string; at: number; now: number }) {
  return <span className="block text-sm text-muted-foreground">
    {label} <time dateTime={new Date(at).toISOString()}>{taskTime(at)}</time>
    {now >= at ? ' · ' + taskDuration(now - at) + ' ago' : null}
  </span>;
}

export default async function ExceptionsPage() {
  const staff = await requireStaffPage('/admin/exceptions', 'order.manage');
  const db = requireDatabase(env as unknown as { DB?: D1Database });
  const [{ items, partial }, sources] = await Promise.all([
    readExceptionWorkQueue(db, staff.id), listUnrecordedParcelExceptions(db, staff.id),
  ]);
  const now = observedTime();

  return <div className="today-problems space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <AdminPageTitle><h1 className="section-title">Problems to fix</h1></AdminPageTitle>
      <Link href="/admin/shipping" className="admin-button">Open parcel problems <ArrowRight size={16} aria-hidden="true" /></Link>
    </div>
    <p className="text-muted-foreground">Open the order to assign a problem, record the next step or check the evidence before closing it. All times are in Nepal time.</p>
    {partial || sources.length === 100 ? <p className="text-sm">This page shows up to 100 items per list. Check an order for its full history.</p> : null}
    <section aria-labelledby="exception-unrecorded">
      <h2 id="exception-unrecorded">Needs a first check ({sources.length})</h2>
      {sources.map(source => <Link key={source.id} href={href(source.orderId)}>
        <PackageX aria-hidden="true" size={23} />
        <span>
          <strong>{source.orderNumber} · {subjects[source.status] ?? source.status}</strong>
          <span className="block text-sm">Unassigned · Open the order and record what to do next.</span>
          <ProblemTime label="Reported" at={source.reportedAt} now={now} />
        </span>
        <ArrowRight size={16} aria-hidden="true" />
      </Link>)}
      {!sources.length ? <p>No parcels need a first check.</p> : null}
    </section>
    <section aria-labelledby="exception-recorded">
      <h2 id="exception-recorded">Recorded follow-ups ({items.length})</h2>
      {items.map(item => <Link key={item.id} href={href(item.orderId)}>
        <ClipboardList size={23} aria-hidden="true" />
        <span>
          <strong>{subjects[item.kind] ?? item.kind.replaceAll('_', ' ')} · {item.status === 'open' ? 'Open' : 'Resolved'}</strong>
          <span className="block text-sm">{item.ownerName ?? 'Unassigned'} · {item.nextAction}</span>
          <ProblemTime label={item.resolvedAt === null ? 'Updated' : 'Resolved'} at={item.resolvedAt ?? item.updatedAt} now={now} />
          <span className="section-link text-sm">Open order and history</span>
        </span>
        <ArrowRight size={16} aria-hidden="true" />
      </Link>)}
      {!items.length ? <p>No follow-ups have been recorded.</p> : null}
    </section>
  </div>;
}

export const metadata = { title: 'Exceptions · Admin' };
