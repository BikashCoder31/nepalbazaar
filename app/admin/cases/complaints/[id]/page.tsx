import { taskTime } from '@/lib/admin/task-time';
import { AdminPageTitle } from '@/components/admin/page-help';
import {ReviewBackLink} from '@/components/admin/review-back-link';
import {safeAdminReturnTo,withAdminReturnTo} from '@/lib/admin/return-context';
import {AftercareFollowupActions} from '@/components/admin/aftercare-followup-actions';
import { StaffFormHistoryLinks } from '@/components/admin/staff-form-history-links';
import { env } from 'cloudflare:workers';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { can } from '@/lib/marketplace/permissions';
import { orderStage } from '../../../orders/order-queue-presentation';
import { ComplaintCaseActions } from '@/components/admin/complaint-case-actions';
import { AnswerDetails } from '@/components/forms/answer-details';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { getOperationsComplaintDetail } from '@/lib/db/repositories/complaints';
import { listFormAnswersForSubjectPage } from '@/lib/db/repositories/form-answers';
import { authorizeFormAnswerRead } from '@/lib/forms/access';

export const dynamic = 'force-dynamic';
export default async function AdminComplaintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ historyKind?: string; historyAt?: string; historyId?: string;returnTo?:string }>;
}) {
  const { id } = await params;
  const staff = await requireStaffPage(`/admin/cases/complaints/${id}`, 'case.manage');
  const db = requireDatabase(env as unknown as { DB?: D1Database });
  const item = await getOperationsComplaintDetail(db, id, staff.id);
  if (!item) notFound();
  const ownCase=staff.role==='admin' && Boolean(item.isOwnCase);
  const query = await searchParams;
  const returnTo=safeAdminReturnTo(query?.returnTo,'/admin/cases');
  const kind = query?.historyKind === 'seller' ? 'seller' : 'customer';
  const at = query?.historyAt ? Number(query.historyAt) : NaN;
  const after = Number.isSafeInteger(at) && at >= 0 && query?.historyId && query.historyId.length <= 191
    ? { createdAt: at, id: query.historyId } : undefined;
  const detailParams=new URLSearchParams({historyKind:kind});if(after){detailParams.set('historyAt',String(after.createdAt));detailParams.set('historyId',after.id);}
  const detailHref=withAdminReturnTo(`/admin/cases/complaints/${encodeURIComponent(id)}?${detailParams}`,returnTo);
  const history = await listFormAnswersForSubjectPage(db, { subjectType: 'complaint',
    subjectId: item.id, formId: kind === 'seller' ? 'seller.case-complaint-response' : 'commerce.complaint', after });
  const allowed = await Promise.all(history.answers.map((answer) =>
    authorizeFormAnswerRead(db, { id: staff.id, role: staff.role }, answer)));
  if (allowed.some((value) => !value)) notFound();
  const followup = item.staffFollowup;
  const done = item.status === 'closed' || item.status === 'resolved';
  const firstReviewDue = !done && followup?.firstActionAt === null ? followup.firstDueAt : null;
  const promised = !done ? followup?.nextUpdateAt : null;
  const lastUpdate = item.events.findLast(event => event.action.startsWith('admin_') || event.action === 'owned_followup');
  const order = followup && can(staff, 'order.manage') ? await db.prepare(
    'SELECT id, status FROM orders WHERE id=? AND order_number=?'
  ).bind(followup.orderId, item.orderNumber).first<{id:string; status:string}>() : null;
  const panel = 'min-w-0 rounded-2xl border bg-card p-4 sm:p-5';
  const summary = 'min-h-11 cursor-pointer content-center font-semibold';
  return (
    <div className="min-w-0 space-y-4 wrap-anywhere">
      <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <ReviewBackLink returnTo={returnTo} actorId={staff.id}/>
        <span className="rounded-full bg-secondary px-3 py-1.5 text-sm font-semibold first-letter:uppercase">
          {complaintStatus(item.status)}
        </span>
      </header>
      <div>
        <AdminPageTitle><h1 className="section-title wrap-anywhere first-letter:uppercase">{item.subject}</h1></AdminPageTitle>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {item.referenceNumber} · {item.priority} priority · {item.assignedTo === staff.id ? 'Assigned to you' : item.assignedName || 'Unassigned'}
        </p>
      </div>
      <div className="grid min-w-0 items-start gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <section className={panel+' space-y-4'} aria-label="Customer’s complaint">
          <div>
            <h2 className="text-lg font-semibold">What the customer wrote</h2>
            <p className="mt-1 text-xs text-muted-foreground">{taskTime(item.createdAt)}</p>
            <p className="mt-3 whitespace-pre-wrap leading-7">{item.detail}</p>
          </div>
          <div className="space-y-1 rounded-xl bg-secondary/60 p-3 text-sm">
            <p className="font-semibold">Order {item.orderNumber}{order && ' · '+orderStage(order.status)}</p>
            <p>{item.productName || 'About the whole order'}{item.sellerName && ' · '+item.sellerName}</p>
            {order && <Link className="section-link inline-flex min-h-11 items-center underline"
              href={withAdminReturnTo('/admin/orders/'+encodeURIComponent(order.id),detailHref)}>View order and delivery</Link>}
          </div>
          {order?.status === 'cancelled' && !done && <p className="text-sm leading-6">
            This order was cancelled. Check the order before you reply. If the customer paid, check the refund status too.
          </p>}
          {item.sellerResponse && <div>
            <h3 className="font-semibold">Seller’s reply</h3>
            <p className="mt-1 whitespace-pre-wrap text-sm leading-6">{item.sellerResponse}</p>
          </div>}
          {lastUpdate && <div>
            <h3 className="font-semibold">Last update to the customer</h3>
            <p className="mt-1 text-xs text-muted-foreground">{taskTime(lastUpdate.createdAt)}</p>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-6">{lastUpdate.publicMessageEn}</p>
          </div>}
          {item.resolution && item.resolution !== lastUpdate?.publicMessageEn && <div className="rounded-xl bg-emerald-50 p-3 text-sm leading-6 text-emerald-950">
            <strong>{done ? 'Resolution' : 'Previous resolution'}</strong>
            <p className="mt-1 whitespace-pre-wrap">{item.resolution}</p>
          </div>}
          {firstReviewDue != null && <p className="text-sm font-semibold">First reply due {taskTime(firstReviewDue)}</p>}
          {promised != null && <p className="text-sm font-semibold">Next update due {taskTime(promised)}</p>}
        </section>
        <section className={panel} aria-label="Handle this complaint">
          <h2 className="mb-3 text-lg font-semibold">{done ? 'What happens next' : 'Reply to the customer'}</h2>
          {ownCase?<p>Ask a Super Admin to handle a complaint about your own shop or order.</p>:
            <ComplaintCaseActions actorId={staff.id} id={item.id} status={item.status} />}
        </section>
      </div>
      {followup && <details className={panel}>
        <summary className={summary}>{done ? 'Follow-up history' : 'Plan a follow-up or ask for details'}</summary>
        {ownCase?<p>Ask a Super Admin to plan the next step.</p>:<AftercareFollowupActions sourceType="complaint" source={followup} actorId={staff.id}/>}
      </details>}
      <details className={panel}>
        <summary className={summary}>Contact details and who is helping</summary>
        <dl className="mt-3 grid gap-4 text-sm sm:grid-cols-2">
          <Detail label="Customer email">{item.customerEmail}</Detail>
          <Detail label="Customer phone">{item.customerPhone}</Detail>
          <Detail label="Assigned to">{item.assignedName || 'Unassigned'}</Detail>
          <Detail label="Category">{item.category.replaceAll('_', ' ')}</Detail>
          <Detail label="Seller">{item.sellerName || 'No specific seller'}</Detail>
          <Detail label="Seller response">{item.sellerResponse || 'No response'}</Detail>
        </dl>
      </details>
      <details id="complaint-history" className={panel+' scroll-mt-28'}>
        <summary className={summary}>Case history ({item.events.length})</summary>
        <ol className="mt-4 space-y-4">
          {item.events.slice().reverse().map(event =>
            <li key={event.id} className="border-l-2 border-primary/30 pl-4">
              <p className="text-xs font-semibold uppercase text-primary">
                {complaintStatus(event.toStatus)} · {event.actorType.replaceAll('_', ' ')} · {taskTime(event.createdAt)}
              </p>
              <p className="mt-2 whitespace-pre-wrap text-sm">{event.publicMessageEn}</p>
              {event.internalNote && ['admin','super_admin'].includes(event.actorType) &&
                <p className="mt-2 whitespace-pre-wrap rounded-lg bg-amber-50 p-3 text-sm">
                  <strong className="block">Private staff note</strong>{event.internalNote}
                </p>}
            </li>)}
        </ol>
      </details>
      <details open={Boolean(query?.historyKind || after)} className={panel+' space-y-3'} aria-label="Complaint form answer history">
        <summary className={summary}>Saved answers</summary>
        <StaffFormHistoryLinks returnTo={detailHref} entries={[{kind:'complaint-case-action',subjectId:id,label:'Staff answers'}]} />
        <nav className="flex flex-wrap gap-x-4 text-sm">
          <Link className="inline-flex min-h-11 items-center underline" href={withAdminReturnTo(`/admin/cases/complaints/${encodeURIComponent(id)}`,returnTo)}>Customer request</Link>
          <Link className="inline-flex min-h-11 items-center underline" href={withAdminReturnTo(`/admin/cases/complaints/${encodeURIComponent(id)}?historyKind=seller`,returnTo)}>Seller response</Link>
        </nav>
        {history.answers.length ? history.answers.map((answer) => <AnswerDetails key={answer.id} answer={answer} />)
          : <p>No answers saved yet.</p>}
        {history.nextCursor ? <Link className="underline" href={
          withAdminReturnTo(`/admin/cases/complaints/${encodeURIComponent(id)}?historyKind=${kind}&historyAt=${history.nextCursor.createdAt}&historyId=${encodeURIComponent(history.nextCursor.id)}`,returnTo)
        }>Next 50 answers</Link> : null}
      </details>
    </div>
  );
}
function complaintStatus(status: string) {
  if (status === 'waiting_customer') return 'Waiting for the customer';
  if (status === 'investigating') return 'Under review';
  if (status === 'escalated') return 'Sent to Super Admin';
  return status.replaceAll('_', ' ');
}
function Detail({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <dt className="text-xs font-semibold uppercase text-muted-foreground">
        {label}
      </dt>
      <dd className="mt-1">{children}</dd>
    </div>
  );
}

export const metadata = { title: 'Complaint details · Admin' };
