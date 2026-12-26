import Link from 'next/link';
import { env } from 'cloudflare:workers';
import { AdminPageTitle } from '@/components/admin/page-help';
import { formGuide } from '@/lib/forms/plain-language';
import { can } from '@/lib/marketplace/permissions';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { formHealthRuntimeScope } from '@/lib/operations/form-health';
import { searchSystemRecords } from '@/lib/operations/system-records';
import { safeAdminReturnTo, withAdminReturnTo } from '@/lib/admin/return-context';
import { healthTimestamp } from '../check-model';

export const dynamic = 'force-dynamic';

const outcomes: Record<string, string> = {
  compatible: 'Form opened', fallback: 'Opened with standard questions',
  blocked: 'Could not open the form', saved: 'Answers saved',
};
const fields = [
  { name: 'reference', label: 'Reference' },
  { name: 'type', label: 'Record type' },
  { name: 'actor', label: 'Staff or account ID' },
  { name: 'status', label: 'Status' },
  { name: 'action', label: 'Action' },
  { name: 'from', label: 'From', date: true },
  { name: 'to', label: 'To', date: true },
];
const link = 'inline-flex min-h-11 items-center font-semibold underline underline-offset-4';

export default async function RecordsPage({ searchParams }: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const [actor, params] = await Promise.all([requireStaffPage('/admin/system-health/records', 'system.health.view'), searchParams]);
  const scope = formHealthRuntimeScope(env as unknown as Record<string, string | undefined>);
  const filters = Object.fromEntries(fields.map(({ name }) => [name, typeof params[name] === 'string' ? params[name] : undefined]));
  const returnTo = safeAdminReturnTo(params.returnTo, '/admin/system-health');
  const canAudit = actor.role === 'super_admin' && can(actor, 'audit_log.view');
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value !== undefined) query.set(key, value);
  const currentHref = withAdminReturnTo('/admin/system-health/records?' + query.toString(), returnTo);

  let result: Awaited<ReturnType<typeof searchSystemRecords>> | null = null;
  try {
    result = await searchSystemRecords(requireDatabase(env), actor.id, { ...filters, environment: scope.environment });
  } catch { /* The error view contains no protected record metadata. */ }

  return <section className="max-w-[69.75rem] min-w-0 space-y-5 wrap-anywhere">
    <header>
      <div className="flex flex-wrap gap-x-4 text-sm">
        <Link className={link} href={returnTo}>{returnTo === '/admin/system-health' ? 'System health & backups' : 'Back to results'}</Link>
        {returnTo !== '/admin/system-health' ? <Link className={link} href={withAdminReturnTo('/admin/system-health', returnTo)}>System health &amp; backups</Link> : null}
      </div>
      <AdminPageTitle><h1 className="font-heading text-[28px] tracking-tight">{filters.type === 'form' ? 'Form checks' : 'Website check history'}</h1></AdminPageTitle>
      <p className="mt-2 text-sm text-muted-foreground">{filters.type === 'form' ? 'Opening a form and saving answers are checked separately. ' : ''}All dates and times are in Nepal time.</p>
    </header>
    <details className="rounded-xl border bg-card px-4 pb-2" open={!result || Object.entries(filters).some(([key, value]) => key !== 'type' && !!value)}>
      <summary className="min-h-11 cursor-pointer content-center font-semibold">Find a check by date, type or reference</summary>
    <form data-form-id="staff.system-records-filter" aria-label="Record filters" className="grid min-w-0 gap-4 pb-2 sm:grid-cols-2 lg:grid-cols-3" method="get">
      <input type="hidden" name="returnTo" value={returnTo} />
      {fields.map(({ name, label, date }) => <label key={name} className="grid min-w-0 gap-1 text-sm font-semibold">
        {label}
        {name === 'type' ? <select name="type" className="block min-h-11 w-full rounded-lg border bg-card px-3 font-normal" defaultValue={filters.type}>
          <option value="">Forms and incidents</option><option value="form">Forms</option><option value="file">Files</option>
          <option value="incident">Incidents</option><option value="review">Review tasks</option>
          {actor.role === 'super_admin' && can(actor, 'email.delivery.manage') && <option value="delivery">Email delivery</option>}
          {canAudit && <option value="action">Staff actions</option>}
        </select> :
        <input className="block min-h-11 w-full min-w-0 rounded-lg border px-3 py-2 font-normal" name={name} maxLength={200} defaultValue={filters[name]} type={date ? 'date' : 'text'} />}
      </label>)}
      <p className="self-end text-sm text-muted-foreground sm:col-span-2">Use the exact reference, action or status shown under Record details. Form checks keep no personal account details.</p>
      <button className="admin-button admin-primary w-fit" type="submit">Find records</button>
    </form>
    </details>
    {result ? <section className="rounded-[15px] border bg-card" aria-labelledby="scoped-records-heading">
      <h2 id="scoped-records-heading" className="px-[18px] py-3.5 font-bold">Recent records</h2>
      {result.records.length ? <ol>{result.records.map(record => <li key={record.type + record.reference} className="space-y-1 border-t px-[18px] py-4 text-sm">
        <h3 className="font-semibold">{record.type === 'form' ? formGuide(record.record).title : record.record.replaceAll('_', ' ')}</h3>
        <p>{record.type === 'form' ? outcomes[record.status] ?? record.status : (record.action + ' · ' + record.status).replaceAll('_', ' ')} · <time dateTime={new Date(record.createdAt).toISOString()}>{healthTimestamp(record.createdAt)}</time></p>
        <details>
          <summary className="min-h-11 cursor-pointer content-center text-muted-foreground">Record details · {record.reference}</summary>
          <p>{record.type} · {record.record} · {record.action} · {record.status}{record.category ? ' · ' + record.category : ''}</p>
          <p>Version {record.version ?? 'unavailable'} · {record.environment} · Release {record.releaseId ?? 'not recorded'}</p>
          {record.actorId ? <p>Recorded account ID · {record.actorId}</p> : null}
        </details>
        {record.changes?.map(change => <p key={change.field}>{change.field} · {change.before ?? 'Not recorded'} → {change.after ?? 'Not recorded'}</p>)}
        {record.href ? <Link className={`${link} section-link`} href={withAdminReturnTo(record.href, currentHref)}>Open original record</Link> : null}
      </li>)}</ol> : <p className="border-t px-[18px] py-4 text-sm">No recent records match these filters. Older records may be available in the original history.</p>}
      <details className="border-t px-[18px] text-sm">
        <summary className="min-h-11 cursor-pointer content-center font-semibold">Search coverage and retention</summary>
        <div className="space-y-2 pb-4 text-muted-foreground"><p>Environment · {scope.environment} · Release · {scope.releaseId ?? 'Not recorded'}</p><p>{result.coverage}</p><p>{result.retention}</p></div>
      </details>
    </section> : <p role="alert" className="rounded-xl border bg-card p-4">These records could not be read. Review the filters and your current source access.</p>}
    {canAudit && <Link className={`${link} section-link text-sm`} href={withAdminReturnTo('/admin/activity', currentHref)}>View staff activity</Link>}
  </section>;
}

export const metadata = { title: 'System checks · Admin' };
