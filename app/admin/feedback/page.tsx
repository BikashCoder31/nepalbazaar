import Link from 'next/link';
import { AdminPageTitle } from '@/components/admin/page-help';
import { env } from 'cloudflare:workers';
import { AnswerDetails } from '@/components/forms/answer-details';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { listFormAnswersForSubject } from '@/lib/db/repositories/form-answers';
import { decodeFeedbackJob, isFeedbackDeliveryExhausted, listSupportFeedbackDeliveryJobs,
  type FeedbackDeliveryJob } from '@/lib/db/repositories/feedback-submissions';
import { authorizeFormAnswerRead } from '@/lib/forms/access';
import { taskDuration, taskTime } from '@/lib/admin/task-time';
import { can } from '@/lib/marketplace/permissions';
import { FeedbackFilters, ReplyAddress } from './feedback-filters';
import { feedbackFilters, feedbackHref, feedbackSources, type FeedbackFilter } from './support-filters';

export const dynamic = 'force-dynamic';
const readTime = () => Date.now();

function parseCursor(value: string | undefined): { createdAt: number; id: string } | undefined {
  if (!value || value.length > 230) return undefined;
  const match = /^(\d{1,16}):([a-f0-9-]{36})$/.exec(value);
  if (!match) return undefined;
  const createdAt = Number(match[1]);
  return Number.isSafeInteger(createdAt) ? { createdAt, id: match[2] } : undefined;
}

function deliveryLabel(job: FeedbackDeliveryJob, now: number): string {
  if (job.status === 'sent') return 'The email service accepted a copy for the support inbox.';
  if (job.status === 'sending') return 'A copy may have been sent. Check the support inbox before trying again.';
  if (isFeedbackDeliveryExhausted(job, now)) return 'Copy not sent. The retry limit was reached. You can still reply from the support inbox.';
  if (job.status === 'failed') return 'Copy not sent. If support tries again, use the same request ID under Email details.';
  if (job.status === 'leased') return 'Delivery attempt in progress. Wait before trying again.';
  return 'A copy is queued for the support inbox.';
}

function createdTime(createdAt: number): string | null {
  if (!Number.isSafeInteger(createdAt) || createdAt < 0 || createdAt > 8_640_000_000_000_000) return null;
  return new Date(createdAt).toISOString();
}

export default async function AdminFeedbackPage({ searchParams }: {
  searchParams: Promise<Partial<FeedbackFilter> & { before?: string }>;
}) {
  const staff = await requireStaffPage('/admin/feedback', 'support.manage');
  const db = requireDatabase(env as unknown as { DB?: D1Database });
  const params = await searchParams;
  const { filters, range, invalid } = feedbackFilters(params);
  const now = readTime();
  const page = invalid ? { jobs: [], nextCursor: null } : await listSupportFeedbackDeliveryJobs(db, parseCursor(params.before), range);
  const entries = (await Promise.all(page.jobs.map(async (job) => {
    const answers = await listFormAnswersForSubject(db, 'feedback_submission', job.id);
    const answer = answers.find((item) => item.formId === job.formId && item.requestId === job.requestId);
    if (!answer || !(await authorizeFormAnswerRead(db, staff, answer))) return null;
    return { job, answer, feedback: decodeFeedbackJob(job) };
  }))).filter((entry) => entry !== null);

  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <AdminPageTitle><h1 className="section-title">Messages and feedback</h1></AdminPageTitle>
      {staff.role === 'super_admin' && can(staff, 'business_settings.manage') && <Link className="section-link inline-flex min-h-11 items-center" href="/admin/forms">Edit forms</Link>}
    </div>
    <p>Copy the customer’s email address and reply from the support inbox. Keep staff notes and extra answers private.</p>
    <FeedbackFilters key={feedbackHref(filters)} filters={filters} invalid={invalid} />
    {invalid ? null :
      entries.length ? <section className="divide-y rounded-2xl border bg-card" aria-label="Customer messages">
        {entries.map(({ job, answer, feedback }) => {
          const timestamp = createdTime(job.createdAt);
          return <article key={job.id} className="grid min-w-0 gap-2 p-5 wrap-anywhere">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">{feedback.topic}</h2>
                <p>{feedback.name} · <ReplyAddress email={feedback.email} /></p>
              </div>
              <span className="rounded-full bg-[#eaf0f9] px-3 py-1 text-sm font-semibold text-[#324d78]">
                {feedbackSources.find(([id]) => id === job.formId)?.[1] ?? job.formId}
              </span>
            </div>
            <p className="text-sm text-muted-foreground">
              {timestamp ? <>Received <time dateTime={timestamp}>{taskTime(job.createdAt)}</time>
                {job.createdAt <= now ? ' · ' + taskDuration(now - job.createdAt) + ' ago' : null}</> : 'Time unavailable'}
            </p>
            {feedback.subject && <h3 className="font-semibold">{feedback.subject}</h3>}
            {feedback.rating != null && <p className="text-sm">Rating · {feedback.rating} out of 5</p>}
            <p className="whitespace-pre-wrap">{feedback.message}</p>
            {feedback.orderReference && <div className="text-sm">
              <p>Order number given by the customer · {feedback.orderReference}</p>
              <Link className="section-link inline-flex min-h-11 items-center"
                href={/^[A-Za-z0-9_-]{1,80}$/.test(feedback.orderReference)
                  ? '/admin/cases/intake?order=' + encodeURIComponent(feedback.orderReference) : '/admin/cases/intake'}>
                Find this order
              </Link>
              <p className="text-muted-foreground">Check that the order belongs to this customer before recording a return or complaint.</p>
            </div>}
            <p className={'text-sm font-semibold ' + (job.status === 'sent' ? 'text-emerald-800' : 'text-amber-900')}>
              {deliveryLabel(job, now)}
            </p>
            <details>
              <summary className="min-h-11 cursor-pointer content-center text-sm font-semibold text-primary">Email details and saved answers</summary>
              <p className="text-sm text-muted-foreground">Message ID · {job.id} · Request ID · {job.requestId} · Times tried · {job.attemptCount}</p>
              <p className="text-sm text-muted-foreground">Form · {job.formId} · Page · {feedback.pagePath}</p>
              {job.status === 'sending' && <p className="mt-2 text-sm">
                Ask the email team to match the request ID, form, time and message with the email records.
                Before asking the customer to send it again, explain that you may get two copies.
              </p>}
              <div className="mt-4"><AnswerDetails answer={answer} /></div>
            </details>
          </article>;
        })}
      </section> : <p className="rounded-2xl border bg-card p-5 text-muted-foreground">No messages found.
        {(filters.from || filters.to || filters.source) && <Link className="section-link ml-2 inline-flex min-h-11 items-center" href="/admin/feedback">Show all messages</Link>}</p>}
    <nav className="flex flex-wrap gap-x-5" aria-label="Message history">
      {params.before && <Link className="section-link inline-flex min-h-11 items-center" href={feedbackHref(filters)}>Newest messages</Link>}
      {page.nextCursor && <Link className="section-link inline-flex min-h-11 items-center" href={feedbackHref(filters, page.nextCursor)}>Older messages</Link>}
    </nav>
  </div>;
}

export const metadata = { title: 'Feedback · Admin' };
