import { AdminPageTitle } from '@/components/admin/page-help';
import { withAdminReturnTo } from '@/lib/admin/return-context';
import { taskDuration, taskTime } from '@/lib/admin/task-time';
import type { DeliveryMailService } from '@/lib/email/delivery-attempts';
import Link from 'next/link';
import { env } from 'cloudflare:workers';
import { ChevronRight, Mail, AlertCircle } from 'lucide-react';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import {
  emailQueueSummary,
  listOrderEmailHistory,
  type OrderEmailHistoryRow,
} from '@/lib/operations/email-queue';
import { orderProgress } from '@/lib/orders/progress';
import { OrderEmailRetry } from '@/components/admin/order-email-retry';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  NativeSelect,
  NativeSelectOption,
} from '@/components/ui/native-select';
import {
  Field,
  FieldGroup,
  FieldLabel,
  FieldDescription,
} from '@/components/ui/field';
import { Badge } from '@/components/ui/badge';
import {
  emailQueueStatuses,
  emailQueueStatusLabels,
  queuePageHref,
} from '@/lib/admin/queue-filters';
import {
  loadQueryPresentationConfig,
  queryFieldPresentation,
} from '@/lib/catalog/shop-query';
import {
  orderEmailExpiryHours,
  orderEmailReasonLabel,
} from '@/lib/email/order-update-policy';
import { EmailDeliveryHealth } from '@/components/admin/email-delivery-health';
import {
  readEmailDeliveryOverview,
  readEmailHealthRuntimeConfig,
} from '@/lib/operations/email-delivery-overview';

export const dynamic = 'force-dynamic';
const historyColumns = [
  { key: 'order', title: 'Order', width: 'w-[16%]' },
  { key: 'update', title: 'Update / queued time', width: 'w-[17%]' },
  { key: 'status', title: 'Email status', width: 'w-[15%]' },
  { key: 'attempts', title: 'Attempts', width: 'w-[9%]' },
  { key: 'outcome', title: 'Outcome / reason', width: 'w-[22%]' },
  { key: 'next', title: 'Next action (Nepal time)', width: 'w-[21%]' },
] as const;

const queueObservedAt = () => Date.now();
const emailTime = taskTime;
function nextAction(job: OrderEmailHistoryRow, now: number) {
  if (job.displayStatus === 'skipped')
    return job.status === 'cancelled'
      ? 'No send needed'
      : 'Will be skipped by the next queue run';
  if (job.displayStatus === 'uncertain')
    return 'Check the mail service before trying again. Automatic retries are off.';
  if (job.displayStatus === 'intervention')
    return 'Check the approved email address and mail settings.';
  if (job.displayStatus === 'captured')
    return 'Saved locally. No email left this computer.';
  if (job.displayStatus === 'sent_record')
    return 'Marked sent earlier. There is no receipt from the mail service.';
  if (job.displayStatus === 'sent')
    return job.sentAt ? 'Accepted ' + emailTime(job.sentAt) : 'No send needed';
  if (job.status === 'sending' && job.leaseUntil > now)
    return 'Wait until ' + emailTime(job.leaseUntil);
  const next = Math.max(job.nextAttemptAt, job.leaseUntil);
  return next > now
    ? 'Can retry from ' + emailTime(next)
    : 'Ready for the next sender run';
}
function statusLabel(job: OrderEmailHistoryRow) {
  if (job.displayStatus === 'skipped' && job.status !== 'cancelled')
    return 'Will be skipped';
  return emailQueueStatusLabels[job.displayStatus] ?? job.displayStatus;
}

export default async function OrderEmails({
  searchParams,
}: {
  searchParams?: Promise<{ q?: string; status?: string; page?: string }>;
}) {
  const actor = await requireStaffPage(
    '/admin/order-emails',
    'email.delivery.manage',
  );
  const db = requireDatabase(env as unknown as { DB?: D1Database }),
    now = queueObservedAt();
  const runtime = readEmailHealthRuntimeConfig(
    { ...env, NODE_ENV: process.env.NODE_ENV },
    now,
  );
  const [history, summary, presentation, overview] = await Promise.all([
    listOrderEmailHistory(db, (await searchParams) ?? {}, now, 10),
    emailQueueSummary(
      db,
      now,
      (env as unknown as { EMAIL?: DeliveryMailService }).EMAIL,
    ),
    loadQueryPresentationConfig(db, 'staff.order-email-filter'),
    runtime.environment
      ? readEmailDeliveryOverview(db, {
          actorId: actor.id,
          environment: runtime.environment,
          expectedSince: runtime.expectedSince,
          now,
        })
      : null,
  ]);
  const search = queryFieldPresentation(
    'staff.order-email-filter',
    presentation.config,
    'q',
    { label: 'Order reference', placeholder: 'Search by order number' },
  );
  const status = queryFieldPresentation(
    'staff.order-email-filter',
    presentation.config,
    'status',
    { label: 'Email status' },
  );
  const records = history.jobs.map((job) => ({
    id: job.id,
    fields: {
      order: (
        <Link
          className="section-link wrap-anywhere underline"
          href={withAdminReturnTo(`/admin/orders/${encodeURIComponent(job.orderId)}`,
            queuePageHref('/admin/order-emails', history.filters, history.page))}
        >
          {job.orderNumber}
        </Link>
      ),
      update: (
        <>
          <p>{orderProgress(job.orderStatus).label}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {emailTime(job.createdAt)}
            {['ready', 'queued', 'retry', 'sending'].includes(job.displayStatus) && job.createdAt <= now
              ? ' · Waiting ' + taskDuration(now - job.createdAt) : null}
          </p>
        </>
      ),
      status: (
        <Badge
          variant="outline"
          className={
            'h-auto max-w-full whitespace-normal ' +
            (job.displayStatus === 'sent'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : job.displayStatus === 'skipped'
                ? 'bg-muted text-muted-foreground'
                : ['intervention', 'uncertain'].includes(job.displayStatus)
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-primary/20 bg-primary/5 text-primary')
          }
        >
          {statusLabel(job)}
        </Badge>
      ),
      attempts: <span className="tabular-nums">{job.attempts}</span>,
      outcome: (
        <>
          <p>
            {orderEmailReasonLabel(job.skipReason ?? job.failureCode) ??
              (job.status === 'sent' ? 'Accepted by mail server' : '—')}
          </p>
          {job.skipReason === 'obsolete_order_state' ? (
            <p className="mt-1 text-xs text-muted-foreground">
              Current order: {orderProgress(job.currentStatus).label}
            </p>
          ) : null}
        </>
      ),
      next: (
        <span className="text-muted-foreground">{nextAction(job, now)}</span>
      ),
    },
  }));
  const metrics = [
    {
      label: 'Ready to send',
      value: summary.due ?? 0,
      detail: 'Eligible now',
      status: 'ready',
    },
    {
      label: 'Waiting to retry',
      value: summary.retryWaiting ?? 0,
      detail: 'The system will try again',
      status: 'retry',
    },
    {
      label: 'Needs review',
      value: summary.exhausted ?? 0,
      detail: 'Check the address, setup or sending result',
      status: 'needs_review',
    },
    {
      label: 'Oldest pending',
      value: summary.pending ? `${summary.oldestAgeMinutes} min` : '—',
      detail: summary.pending ? 'Time since queued' : 'No pending emails',
      status: '',
    },
    {
      label: 'Excluded from sending',
      value: summary.skipped ?? 0,
      detail: `${summary.expired ?? 0} expired · reasons below`,
      status: 'skipped',
    },
  ];
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <header>
        <AdminPageTitle>
          <h1 className="section-title">Order email history</h1>
        </AdminPageTitle>
        <p className="mt-3 max-w-3xl leading-7 text-muted-foreground">
          Check whether the mail service accepted each order update. Unsent updates
          expire after {orderEmailExpiryHours} hours. We skip updates when the order moves to a later stage.
        </p>
      </header>
      <EmailDeliveryHealth overview={overview} />
      <section
        aria-label="Email queue summary"
        className="grid grid-cols-2 gap-3 lg:grid-cols-5"
      >
        {metrics.map((metric) => (
          <div
            key={metric.label}
            className="min-w-0 rounded-xl border bg-card p-4"
          >
            <p className="text-sm font-medium text-muted-foreground">
              {metric.label}
            </p>
            <p className="mt-2 text-2xl font-semibold tabular-nums">
              {metric.value}
            </p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">
              {metric.detail}
            </p>
            {metric.status ? (
              <Link
                href={queuePageHref('/admin/order-emails', {
                  status: metric.status,
                })}
                className="section-link underline mt-2"
              >
                View emails
                <ChevronRight aria-hidden="true" className="size-4" />
              </Link>
            ) : null}
          </div>
        ))}
      </section>
      {(summary.exhausted ?? 0) > 0 ||
      ((summary.pending ?? 0) > 0 && summary.overdueFirstAttempts) ||
      (summary.expiredLeases ?? 0) > 0 ? (
        <div className="flex items-start gap-3 rounded-xl border bg-muted/30 p-4 text-sm leading-6">
          <AlertCircle
            aria-hidden="true"
            className="mt-1 size-4 shrink-0 text-primary"
          />
          <p>
            Check eligible first attempts overdue by more than five minutes and
            recipient or setup faults.{' '}
            {summary.expiredLeases
              ? `${summary.expiredLeases} sending ${summary.expiredLeases === 1 ? 'lock has' : 'locks have'} expired. `
              : ''}
            If the queue is not moving, verify the scheduled sender and email
            settings. If sending is uncertain, check the mail service first.
            Temporary failures are retried automatically.
          </p>
        </div>
      ) : null}
      <details className="rounded-xl border bg-card p-4">
        <summary className="min-h-11 content-center cursor-pointer font-semibold">
          Recovery tools
        </summary>
        <p className="my-3 text-sm">
          Only emails ready to send can be retried here. Emails already sent, being
          processed or waiting for a check stay protected.
        </p>
        <OrderEmailRetry actorId={actor.id} readyCount={summary.due ?? 0} />
      </details>
      <section
        className="overflow-hidden rounded-xl border bg-card"
        aria-labelledby="email-history-title"
      >
        <div className="border-b p-4 sm:p-5">
          <h2 id="email-history-title" className="font-heading text-xl">
            Email history
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Search all recorded updates, including those on other pages. Times
            use Nepal time.
          </p>
          <form
            key={JSON.stringify(history.filters)}
            data-form-id="staff.order-email-filter"
            method="GET"
            action="/admin/order-emails"
            className="mt-4 flex flex-col gap-4"
          >
            <FieldGroup className="grid items-start gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(12rem,1fr)]">
              <Field className="min-w-0">
                <FieldLabel htmlFor="email-order-search">
                  {search.label}
                </FieldLabel>
                <Input
                  id="email-order-search"
                  type="search"
                  name="q"
                  maxLength={120}
                  defaultValue={history.filters.q}
                  placeholder={search.placeholder}
                  aria-describedby={
                    search.helpText ? 'email-order-search-help' : undefined
                  }
                />
                {search.helpText ? (
                  <FieldDescription id="email-order-search-help">
                    {search.helpText}
                  </FieldDescription>
                ) : null}
              </Field>
              <Field className="min-w-0">
                <FieldLabel htmlFor="email-status">{status.label}</FieldLabel>
                <NativeSelect
                  id="email-status"
                  name="status"
                  defaultValue={history.filters.status || 'all'}
                  aria-describedby={
                    status.helpText ? 'email-status-help' : undefined
                  }
                  className="w-full"
                >
                  <NativeSelectOption value="all">
                    All statuses
                  </NativeSelectOption>
                  {emailQueueStatuses.map((value) => (
                    <NativeSelectOption key={value} value={value}>
                      {emailQueueStatusLabels[value]}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                {status.helpText ? (
                  <FieldDescription id="email-status-help">
                    {status.helpText}
                  </FieldDescription>
                ) : null}
              </Field>
            </FieldGroup>
            <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
              {history.filters.q || history.filters.status ? (
                <Link
                  href="/admin/order-emails"
                  className="section-link underline"
                >
                  Clear filters
                </Link>
              ) : null}
              <Button
                variant="workspace-primary"
                size="workspace"
                type="submit"
                className="flex-1 sm:flex-none"
              >
                Apply filters
              </Button>
            </div>
          </form>
          {presentation.unavailable ? (
            <p className="mt-2 text-sm text-muted-foreground">
              Filter labels could not load. Standard filters remain available.
            </p>
          ) : null}
          <p className="mt-3 text-sm text-muted-foreground">
            {history.total} matching{' '}
            {history.total === 1 ? 'update' : 'updates'} · Page {history.page}{' '}
            of {history.pageCount}
          </p>
        </div>
        {records.length ? (
          <>
            <ul
              aria-label="Order email records"
              className="grid gap-3 p-4 text-sm md:grid-cols-2 lg:gap-4 xl:hidden"
            >
              {records.map((record) => (
                <li
                  key={record.id}
                  className="min-w-0 rounded-xl border p-4 wrap-anywhere"
                >
                  {record.fields.order}
                  <dl className="grid grid-cols-2 gap-3">
                    {historyColumns.slice(1).map((column) => (
                      <div
                        key={column.key}
                        className={
                          column.key === 'outcome' || column.key === 'next'
                            ? 'col-span-2 min-w-0'
                            : 'min-w-0'
                        }
                      >
                        <dt className="font-medium text-muted-foreground">
                          {column.title}
                        </dt>
                        <dd>{record.fields[column.key]}</dd>
                      </div>
                    ))}
                  </dl>
                </li>
              ))}
            </ul>
            <table className="hidden w-full table-fixed text-left text-sm xl:table">
              <caption className="sr-only">
                Order email records and reasons for skipped messages
              </caption>
              <thead className="border-b bg-muted/30 text-muted-foreground">
                <tr>
                  {historyColumns.map((column) => (
                    <th
                      scope="col"
                      className={'wrap-anywhere p-4 ' + column.width}
                      key={column.key}
                    >
                      {column.title}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y">
                {records.map((record) => (
                  <tr key={record.id}>
                    {historyColumns.map((column) => (
                      <td className="wrap-anywhere p-4" key={column.key}>
                        {record.fields[column.key]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        ) : (
          <div className="flex flex-col items-center gap-2 p-8 text-center">
            <Mail aria-hidden="true" className="size-7 text-muted-foreground" />
            <h3 className="font-semibold">
              {history.filters.q || history.filters.status
                ? 'No matching emails'
                : 'No order emails yet'}
            </h3>
            <p className="max-w-md text-sm text-muted-foreground">
              {history.filters.q || history.filters.status
                ? 'Try another order reference or status, or clear the filters.'
                : 'New order updates will appear here when orders progress.'}
            </p>
          </div>
        )}
        {history.pageCount > 1 ? (
          <nav
            aria-label="Email history pages"
            className="flex items-center justify-between gap-3 border-t p-4"
          >
            {history.page > 1 ? (
              <Link
                href={queuePageHref(
                  '/admin/order-emails',
                  history.filters,
                  history.page - 1,
                )}
                className="section-link underline"
              >
                Previous
              </Link>
            ) : (
              <span />
            )}
            {history.page < history.pageCount ? (
              <Link
                href={queuePageHref(
                  '/admin/order-emails',
                  history.filters,
                  history.page + 1,
                )}
                className="section-link underline"
              >
                Next
              </Link>
            ) : null}
          </nav>
        ) : null}
      </section>
      <p className="text-sm leading-6 text-muted-foreground">
        “Mail server accepted” does not confirm inbox delivery or that the
        customer read the message. “Will be skipped” records are already
        excluded from sending; the next queue run records the final reason.
      </p>
      <details className="group rounded-xl border bg-card p-4">
        <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 rounded-md py-2 pr-2 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary [&::-webkit-details-marker]:hidden">
          <ChevronRight
            aria-hidden="true"
            className="size-4 transition-transform group-open:rotate-90 motion-reduce:transition-none"
          />
          Email statuses and troubleshooting
        </summary>
        <dl className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
          {[
            ['Queued', 'Waiting for an eligible sender run.'],
            [
              'Sending',
              'An active sender has a 15-minute lock. Wait while it is active.',
            ],
            [
              'Waiting to retry',
              'Temporary failures wait 5, 10, 20, 40 and 60 minutes, then hourly while relevant. History is retained.',
            ],
            [
              'Needs review',
              'A recipient or setup problem requires an authorized correction. Unknown acceptance requires reconciliation.',
            ],
            [
              'Skipped: order moved ahead',
              'The order is now in a different status, so the older update is not sent.',
            ],
            [
              'Skipped: update too old',
              `The update reached the ${orderEmailExpiryHours}-hour limit. Its record and reason are retained.`,
            ],
          ].map(([term, definition]) => (
            <div key={term} className="rounded-lg bg-muted/30 p-3">
              <dt className="font-semibold">{term}</dt>
              <dd className="mt-1 leading-6 text-muted-foreground">
                {definition}
              </dd>
            </div>
          ))}
        </dl>
        <p className="mt-4 max-w-3xl text-sm leading-6 text-muted-foreground">
          A failed email does not undo an order. Expired sending locks may be
          picked up again. If the server accepted a message but success was not
          recorded, its uncertain handoff is held for reconciliation rather than
          automatically resent.
        </p>
      </details>
    </div>
  );
}

export const metadata = { title: 'Order emails · Admin' };
