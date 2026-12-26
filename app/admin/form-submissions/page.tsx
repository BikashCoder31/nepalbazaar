import { ReadFailure } from '@/components/ui/read-failure';
import { AdminPageTitle } from '@/components/admin/page-help';
import { env } from 'cloudflare:workers';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Clock3 } from 'lucide-react';

import { AnswerDetails } from '@/components/forms/answer-details';
import { taskTime } from '@/lib/admin/task-time';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { authorizeFormAnswerRead } from '@/lib/forms/access';
import { listRestrictedIdentityRequestAnswersPage, readIdentityHistoryCursor } from '@/lib/forms/identity-history';

export const dynamic = 'force-dynamic';

export default async function RestrictedFormSubmissionsPage({ searchParams }: {
  searchParams?: Promise<{ afterAt?: string; afterId?: string; sort?: string }>;
} = {}) {
  const staff = await requireStaffPage('/admin/form-submissions', 'audit_log.view');
  if (staff.role !== 'super_admin') notFound();
  const db = requireDatabase(env as unknown as { DB?: D1Database });
  const query = await searchParams;
  let after;
  try { after = readIdentityHistoryCursor(query?.afterAt, query?.afterId); }
  catch { return <ReadFailure href="/admin/form-submissions" badLink />; }
  // Older saved cursors used ascending order. Keep their original direction.
  const order = query?.sort === 'oldest' || (after && !query?.sort) ? 'oldest' : 'newest';
  const history = await listRestrictedIdentityRequestAnswersPage(db, after, order);
  const allowed = await Promise.all(history.answers.map((answer) =>
    authorizeFormAnswerRead(db, { id: staff.id, role: staff.role }, answer)));
  if (allowed.some((value) => !value)) notFound();
  return <div className="space-y-5">
    <AdminPageTitle><h1 className="section-title">Sign-in code request history</h1></AdminPageTitle>
    <p className="text-sm text-muted-foreground">
      Restricted identity request history. Only Super Admins can see these answers. A request does not prove who owns an account.
    </p>
    <section className="rounded-2xl border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-4">
        <h2 className="font-heading text-xl">Sign-in and password reset requests</h2>
        <nav aria-label="Request order" className="flex flex-wrap gap-3 text-sm">
          {(['newest', 'oldest'] as const).map(sort => <Link key={sort} href={'/admin/form-submissions?sort=' + sort}
            aria-current={sort === order ? 'page' : undefined}
            className="inline-flex min-h-11 items-center border-b-2 border-transparent aria-[current=page]:border-primary aria-[current=page]:font-semibold">
            {sort === 'newest' ? 'Newest first' : 'Oldest first'}
          </Link>)}
        </nav>
      </div>
      {history.answers.length ? history.answers.map(answer => (
        <details key={answer.id} className="border-t px-5">
          <summary className="cursor-pointer py-4">
            <span className="font-semibold">{answer.formId === 'identity.email-code-request' ? 'Email sign-in code' : 'Password reset'}</span>
            <span className="mt-1 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
              <Clock3 aria-hidden size={16} />
              <time dateTime={new Date(answer.createdAt).toISOString()}>{taskTime(answer.createdAt)} Nepal time</time>
            </span>
          </summary>
          <div className="pb-5"><AnswerDetails answer={answer} /></div>
        </details>
      )) : <p className="border-t p-5">No saved identity request answers.</p>}
      {history.nextCursor && <Link className="section-link block border-t px-5 py-4 text-center" href={
        `/admin/form-submissions?sort=${order}&afterAt=${history.nextCursor.createdAt}&afterId=${encodeURIComponent(history.nextCursor.id)}`
      }>Next 50 answers →</Link>}
    </section>
    <nav aria-label="Related tools" className="flex flex-wrap gap-x-5 text-sm">
      <Link className="section-link inline-flex min-h-11 items-center" href="/security">My sign-in and recovery</Link>
      <Link className="section-link inline-flex min-h-11 items-center" href="/admin/staff-form-history">Staff form answers</Link>
      <Link className="section-link inline-flex min-h-11 items-center" href="/admin/forms">Manage forms</Link>
    </nav>
  </div>;
}

export const metadata = { title: 'Form submissions · Admin' };
