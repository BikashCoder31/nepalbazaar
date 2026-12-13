import Link from 'next/link';
import type { PermissionSubject } from '@/lib/marketplace/permissions';
import {
  getRecordedProgress,
  auditDestination,
  type RecordedProgress,
} from '@/lib/db/repositories/business-activity';
import {
  loadQueryPresentationConfig,
  queryFieldPresentation,
} from '@/lib/catalog/shop-query';
import {
  dateCalendar,
  reportingDayIso,
} from '@/lib/dates/nepal-calendar';
import { RecordedDateRangeFields } from '@/components/admin/recorded-date-range-fields';
import { RecordedTime } from '@/components/admin/recorded-time';
import { Field, FieldLabel, FieldDescription } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';

export async function RecordedProgressSection({
  db,
  staff,
  filters = {},
  form = false,
}: {
  db: D1Database;
  staff: PermissionSubject & { id: string };
  filters?: Record<string, string | undefined>;
  form?: boolean;
}) {
  const presentationPromise = form
    ? loadQueryPresentationConfig(db, 'staff.recorded-progress-filter')
    : Promise.resolve({ config: null, unavailable: false });
  let data: RecordedProgress;
  try {
    data = await getRecordedProgress(db, staff, filters);
  } catch (e) {
    return (
      <section className="rounded-xl border p-4">
        <h2 className="font-semibold">Recorded work by person</h2>
        <p role="alert" className="mt-2">
          {e instanceof Error && /date|366|own/.test(e.message)
            ? e.message
            : 'Recorded work is unavailable. Refresh and try again.'}
        </p>
        <Link className="section-link underline mt-3" href="/admin/progress">
          Reset recorded-work filters
        </Link>
      </section>
    );
  }
  const evidenceRoute =
    staff.role === 'super_admin' ? '/admin/activity' : '/admin/progress';
  const presentation = await presentationPromise;
  const from = reportingDayIso(data.from),
    to = reportingDayIso(data.to - 1),
    calendar = dateCalendar(filters.calendar);
  const range = from + ' to ' + to;
  const field = (key: 'from' | 'to' | 'action') =>
    queryFieldPresentation(
      'staff.recorded-progress-filter',
      presentation.config,
      key,
      {
        label:
          key === 'from'
            ? 'From date'
            : key === 'to'
              ? 'Through date'
              : 'Exact action (optional)',
      },
    );
  const action = field('action');
  return (
    <section className="space-y-4 rounded-2xl border bg-card p-4 sm:p-5">
      {!form && <h2 className="font-heading text-2xl">{staff.role === 'super_admin' ? 'Recorded work by person' : 'Your recorded work'}</h2>}
      {!form && <p className="text-sm">{range} · Nepal time</p>}
      <p className="text-sm text-muted-foreground">
        One order can have several steps. Each completed step counts once for the person who recorded it.
      </p>
      <details className="text-sm">
        <summary className="min-h-11 cursor-pointer content-center font-semibold">How we count work</summary>
        <p>Review starts appear in the history only. A completed step can still leave a payment or another decision outstanding.</p>
        <p className="mt-2">The starting view covers 30 days. Choose up to 366 days. Older, missing or unrecognised records may leave gaps.</p>
      </details>
      {form ? (
        <>
          <form
            key={JSON.stringify([
              filters.from,
              filters.to,
              filters.action,
              calendar,
            ])}
            data-form-id="staff.recorded-progress-filter"
            action="/admin/progress"
            method="get"
            className="space-y-4"
          >
            {(['actor','type'] as const).map(key => filters[key] &&
              <input key={key} type="hidden" name={key} value={filters[key]} />)}
            <RecordedDateRangeFields
              from={filters.from ?? from}
              to={filters.to ?? to}
              initialCalendar={calendar}
              fromField={field('from')}
              toField={field('to')}
            >
              <Field className="min-w-0">
                <FieldLabel htmlFor="progress-action">
                  {action.label}
                </FieldLabel>
                <Input
                  id="progress-action"
                  type="text"
                  name="action"
                  maxLength={160}
                  defaultValue={filters.action ?? ''}
                  placeholder={action.placeholder}
                  aria-describedby={
                    action.helpText ? 'progress-action-help' : undefined
                  }
                />
                {action.helpText ? (
                  <FieldDescription id="progress-action-help">
                    {action.helpText}
                  </FieldDescription>
                ) : null}
              </Field>
            </RecordedDateRangeFields>
            <p className="text-sm text-muted-foreground">Includes the whole last day.</p>
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="workspace-primary" size="workspace" type="submit">Filter recorded work</Button>
              <Link className="section-link underline" href="/admin/progress">
                Reset filters
              </Link>
            </div>
          </form>
          {presentation.unavailable ? (
            <output
              aria-live="polite"
              className="block text-sm text-muted-foreground"
            >
              Filter presentation is unavailable. Standard filters remain
              available.
            </output>
          ) : null}
        </>
      ) : (
        <p className="text-sm">
          The filters above also apply here. Without dates, this summary covers the last 30 days.
        </p>
      )}
      {data.groupsTruncated ? (
        <output aria-live="polite">
          Showing 500 actor/outcome groups. Narrow the date or actor filters to
          inspect remaining groups.
        </output>
      ) : null}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <caption className="py-2 text-left font-semibold">
            Completed steps recorded in this date range
          </caption>
          <thead>
            <tr>
              {['Person', 'Recorded outcome', 'Count', 'Evidence'].map((h) => (
                <th className="p-3" key={h}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.groups.map((group) => {
              const params = new URLSearchParams({
                action: group.action,
                actor: group.actorId,
                type: group.subjectType,
                from,
                to,
                calendar,
              });
              return (
                <tr
                  className="border-t"
                  key={group.actorId + ':' + group.action + ':' + group.subjectType}
                >
                  <td className="p-3">
                    {group.actorName ?? 'Recorded actor'}
                    <span className="block text-xs">{group.actorId}</span>
                  </td>
                  <td className="p-3">{group.outcome}</td>
                  <td className="p-3 tabular-nums">{group.count}</td>
                  <td className="p-3">
                    <a
                      className="section-link underline"
                      href={evidenceRoute + '?' + params}
                    >
                      View matching records
                    </a>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!data.groups.length ? (
          <p className="py-3 text-sm">
            No matching completed steps were recorded in this range.
          </p>
        ) : null}
      </div>
      <details open={staff.role === 'admin'}>
        <summary className="min-h-11 content-center cursor-pointer">Latest 100 recorded steps in this range</summary>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr>
                {[
                  'Date (AD / BS) · Nepal time',
                  'Actor',
                  'Recorded step',
                  'Source',
                ].map((h) => (
                  <th key={h} className="p-3">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.events.map((event) => {
                const href = auditDestination(
                  event.subjectType,
                  event.subjectId,
                );
                return (
                  <tr key={event.id} className="border-t">
                    <td className="p-3">
                      <RecordedTime timestamp={event.createdAt} />
                    </td>
                    <td className="p-3">{event.actorName ?? event.actorId}</td>
                    <td className="p-3">
                      {event.outcome}
                      {!event.completed ? ' · In progress' : ''}
                    </td>
                    <td className="p-3">
                      {href ? (
                        <Link className="section-link underline" href={href} prefetch={false}>
                          {event.subjectType}: {event.subjectId}
                        </Link>
                      ) : (
                        event.subjectType
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </details>
    </section>
  );
}
