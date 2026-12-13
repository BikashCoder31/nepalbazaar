import Link from 'next/link';
import type { SellerWorkspaceTasks } from '@/lib/seller/workspace-tasks';
import { sellerTaskTimestamp } from '@/lib/seller/task-presentation';
export function SellerWorkspaceTaskList({
  model,
  compact = false,
  unavailable = false,
  labelledBy,
}: {
  model: SellerWorkspaceTasks | null;
  compact?: boolean;
  labelledBy?: string;
  unavailable?: boolean;
}) {
  const now = model?.observedAt ?? 0;
  const GroupHeading = labelledBy ? 'h2' : 'h3';
  const TaskHeading = labelledBy ? 'h3' : 'h4';
  const groups = [
    ['required', 'Needs your action'],
    ['waiting', 'Waiting for an update'],
    ['suggestion', 'Suggestions'],
    ['history', 'Past updates'],
  ] as const;
  return (
    <section
      className="space-y-5"
      aria-labelledby={labelledBy ?? 'seller-current-work'}
    >
      {!labelledBy ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="seller-current-work" className="font-heading text-2xl">
            {compact ? 'Your next tasks' : 'Requests and help'}
          </h2>
          {compact ? (
            <Link className="section-link min-h-11" href="/seller/requests">
              View all requests →
            </Link>
          ) : null}
        </div>
      ) : null}
      {unavailable || !model ? (
        <output className="block">
          Your work could not be loaded. Saved records remain in their original
          sections. Refresh to retry.
        </output>
      ) : (
        <>
          {model.unavailableFamilies.length ? (
            <output className="block rounded-xl border p-4">
              Some work could not be loaded:{' '}
              {model.unavailableFamilies.join(', ')}. This is not an empty
              queue. Open the original section or refresh to retry.
            </output>
          ) : null}
          {!model.tasks.length && !model.unavailableFamilies.length ? (
            <div className="space-y-2 rounded-2xl border bg-card p-5">
              <GroupHeading className="font-semibold">
                {model.view === 'active' || compact
                  ? 'Nothing needs your attention'
                  : 'No requests yet'}
              </GroupHeading>
              <p className="text-sm text-[#465573]">
                {compact
                  ? 'New tasks will appear here.'
                  : model.view === 'active'
                    ? 'You can find completed requests under All records.'
                    : 'Shop reviews, order updates and requests for changes will appear here.'}
              </p>
            </div>
          ) : null}
          {groups.map(([group, title]) => {
            const rows = model.tasks.filter((task) => task.group === group);
            return rows.length ? (
              <section key={group} aria-label={title}>
                <GroupHeading className="mb-3 font-semibold">
                  {title}
                </GroupHeading>
                <ul className="space-y-3">
                  {rows.map((task) => (
                    <li
                      key={task.key}
                      id={'task-' + task.key.replaceAll(':', '-')}
                      className="scroll-mt-28 rounded-xl border bg-card p-4"
                    >
                      <div className="flex flex-wrap justify-between gap-3">
                        <TaskHeading className="font-semibold">
                          {task.title}
                        </TaskHeading>
                        {task.severity !== 'normal' ? (
                          <span className="font-semibold">
                            {task.severity === 'urgent'
                              ? 'Urgent'
                              : task.sellerActionRequired
                                ? 'Response needs attention'
                                : 'Update needs attention'}
                          </span>
                        ) : null}
                      </div>
                      {task.family==='review' && task.group==='waiting' && task.nextUpdateAt!==null && task.nextUpdateAt<now ?
                        <p className="mt-1 text-sm font-semibold text-[#962730]">Our review is late. You don’t need to send it again.</p> : null}
                      <details className="mt-1 break-words text-sm"><summary className="cursor-pointer">Reference</summary>
                        {task.family} · {task.reference}
                      </details>
                      <p className="mt-1 first-letter:uppercase">
                        {task.status.replaceAll('_', ' ')} ·{' '}
                        {task.group === 'history'
                          ? 'No action needed'
                          : task.sellerActionRequired
                            ? 'Next: You'
                            : task.nextActor === 'Hastabazaar'
                              ? 'Waiting for Hastabazaar'
                              : 'Next: ' + task.nextActor}
                      </p>
                      <p className="mt-2 text-sm text-muted-foreground">
                        Recorded {sellerTaskTimestamp(task.startedAt)}
                        {task.updatedAt > task.startedAt
                          ? ` · Updated ${sellerTaskTimestamp(task.updatedAt)}`
                          : ''}
                        {task.dueAt !== null
                          ? ` · Response target ${sellerTaskTimestamp(task.dueAt)}`
                          : ''}
                        {task.group !== 'history' && task.nextUpdateAt !== null
                          ? ` · ${task.nextUpdateAt < now ? "Update was due" : "Next update"} ${sellerTaskTimestamp(task.nextUpdateAt)}`
                          : ''}
                      </p>
                      <Link
                        className="section-link mt-2 min-h-11"
                        href={task.href}
                      >
                        Open record →
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null;
          })}
          {model.hasMore ? (
            <Link
              className="section-link min-h-11"
              href={
                compact
                  ? '/seller/requests'
                  : '/seller/requests?view=' +
                    model.view +
                    '&cursor=' +
                    encodeURIComponent(model.nextCursor!)
              }
            >
              More requests →
            </Link>
          ) : null}
        </>
      )}
      {model?.tasks.length ? (
        <p className="text-sm text-muted-foreground">
          Reading a notification does not complete work, verify evidence or
          confirm a payment. Suggestions do not change prices or ordering
          availability.
        </p>
      ) : null}
    </section>
  );
}
