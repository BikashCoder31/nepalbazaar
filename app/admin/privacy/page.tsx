import Link from 'next/link';
import { safeAdminReturnTo } from '@/lib/admin/return-context';
import { taskDuration, taskTime } from '@/lib/admin/task-time';
import { AdminPageTitle } from '@/components/admin/page-help';
import { env } from 'cloudflare:workers';
import { PrivacyActions } from '@/components/admin/privacy-actions';
import { AnswerDetails } from '@/components/forms/answer-details';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { listDataRightsRequests } from '@/lib/db/repositories/operations';
import { listFormAnswersForSubject } from '@/lib/db/repositories/form-answers';
import { authorizeFormAnswerRead } from '@/lib/forms/access';
export const dynamic = 'force-dynamic';
const readTime = () => Date.now();
const views = [['all', 'All requests'], ['open', 'Open'], ['mine', 'Assigned to me'], ['finished', 'Finished']] as const;
const pageSize = 40;
const requestLabels: Readonly<Record<string, string>> = {
  access: 'Get a copy of my information',
  correction: 'Fix my information',
  deletion: 'Delete my information where allowed',
  retention_objection: 'Object to keeping my information',
};
const stateLabels: Readonly<Record<string, string>> = {
  submitted: 'New',
  needs_information: 'More details needed',
  assigned: 'Under review',
};

export default async function AdminPrivacyPage({ searchParams }: {
  searchParams?: Promise<{customer?: string; returnTo?: string; view?: string; page?: string}>;
} = {}) {
  const now = readTime();
  const staff = await requireStaffPage('/admin/privacy', 'support.manage');
  const db = requireDatabase(env as unknown as { DB?: D1Database });
  const params = await searchParams;
  const customer = params?.customer;
  const view = views.find(([key]) => key === params?.view)?.[0] ?? 'all';
  const requested = Number(params?.page);
  const page = Number.isSafeInteger(requested * pageSize) && Number.isInteger(requested) && requested > 0 ? requested : 1;
  function requestHref(nextView: string, nextPage = 1) {
    const query = new URLSearchParams();
    if (customer) query.set('customer', customer);
    if (params?.returnTo) query.set('returnTo', safeAdminReturnTo(params.returnTo, '/admin/privacy'));
    if (nextView !== 'all') query.set('view', nextView);
    if (nextPage > 1) query.set('page', String(nextPage));
    return '/admin/privacy' + (query.size ? '?' + query.toString() : '');
  }
  const records = customer && (typeof customer !== 'string' || customer.length > 191)
    ? [] : await listDataRightsRequests(db, customer || undefined, {
        limit: pageSize + 1, offset: (page - 1) * pageSize,
        ownerId: view === 'mine' ? staff.id : undefined,
        state: view === 'finished' || view === 'open' ? view : undefined,
      });
  const rows = records.slice(0, pageSize);
  const answers = await Promise.all(rows.map(async (row) => row.assignedTo === staff.id
    ? (await Promise.all((await listFormAnswersForSubject(db, 'data_rights_request', row.id))
      .filter((answer) => answer.formId === 'account.privacy-request')
      .map(async (answer) => await authorizeFormAnswerRead(db, staff, answer) ? answer : null)))
      .filter((answer) => answer !== null)
    : []));
  return (
    <div className="space-y-6">
      <div>
        <AdminPageTitle><h1 className="section-title">Personal information requests</h1></AdminPageTitle>
        <p className="mt-2 text-sm text-muted-foreground">
          Check the customer’s identity and read their request. Only a Super Admin can approve, reject or close it.
        </p>
      </div>
      {customer && (
        <div className="flex flex-wrap items-center gap-x-5 rounded-xl border bg-card px-4 text-sm">
          <strong>Showing one customer</strong>
          {params?.returnTo && (
            <Link href={safeAdminReturnTo(params.returnTo, '/admin/privacy')} className="section-link inline-flex min-h-11 items-center">Back to customer</Link>
          )}
          <Link href="/admin/privacy" className="section-link inline-flex min-h-11 items-center">All customers</Link>
        </div>
      )}
      <nav aria-label="Filter requests" className="flex flex-wrap gap-2">
        {views.map(([key, label]) => (
          <Link key={key} href={requestHref(key)} aria-current={key === view ? 'page' : undefined}
            className="inline-flex min-h-11 items-center rounded-full border bg-card px-4 text-sm font-semibold aria-[current=page]:bg-[#14213D] aria-[current=page]:text-white">
            {label}
          </Link>
        ))}
      </nav>
      {rows.length ? (
        rows.map((row, index) => (
          <article key={row.id} className="rounded-2xl border bg-card p-5 wrap-anywhere">
            <div className="flex flex-wrap justify-between gap-3">
              <div>
                <strong>{row.referenceNumber}</strong>
                <p className="text-sm">
                  {row.customerName} · {row.customerEmail}
                </p>
              </div>
              <span className="h-fit rounded-full bg-secondary px-3 py-1 text-sm font-semibold">
                {stateLabels[row.status] ?? row.status.charAt(0).toUpperCase() + row.status.slice(1).replaceAll('_', ' ')}
              </span>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">
              Received {taskTime(row.createdAt)}
              {row.createdAt <= now && !['completed','rejected'].includes(row.status) && ' · Open for ' + taskDuration(now - row.createdAt)}
              {row.updatedAt > row.createdAt && ' · Updated ' + taskTime(row.updatedAt)}
            </p>
            <p className="mt-1 text-sm">
              {row.assignedTo === staff.id ? 'Assigned to you' : row.assignedTo ? 'Assigned to another staff member' : 'No one is handling this yet'}
            </p>
            <p className="mt-3 font-semibold">
              {requestLabels[row.requestType] ?? row.requestType.replaceAll('_', ' ')}
            </p>
            <p className="whitespace-pre-wrap text-sm text-muted-foreground">{row.detail}</p>
            {row.assignedTo === staff.id && row.resolution && <p className="mt-2 rounded-xl bg-secondary p-3 text-sm"><strong>Customer update</strong> · {row.resolution}</p>}
            {answers[index].map((answer) => <div key={answer.id} className="mt-4"><AnswerDetails answer={answer} /></div>)}
            <PrivacyActions
              key={row.id + ':' + row.status}
              id={row.id}
              status={row.status}
              canDecide={staff.role === 'super_admin'}
              requestType={row.requestType}
              assignedToCurrentStaff={row.assignedTo === staff.id}
            />
          </article>
        ))
      ) : (
        <p className="rounded-2xl border bg-card p-6 text-sm text-muted-foreground">
          No requests in this list.
          {(view !== 'all' || page > 1) && <Link className="section-link ml-2 inline-flex min-h-11 items-center" href={requestHref('all')}>Show all requests</Link>}
        </p>
      )}
      {(page > 1 || records.length > pageSize) && (
        <nav className="flex flex-wrap items-center gap-4" aria-label="Request pages">
          {page > 1 && <Link href={requestHref(view, page - 1)} className="section-link inline-flex min-h-11 items-center">Previous</Link>}
          Page {page}
          {records.length > pageSize && <Link href={requestHref(view, page + 1)} className="section-link inline-flex min-h-11 items-center">Next</Link>}
        </nav>
      )}
    </div>
  );
}

export const metadata = { title: 'Privacy requests · Admin' };
