import { AdminPageTitle } from '@/components/admin/page-help';
import { NATIVE_TASK_FORM_IDS } from '@/lib/forms/catalog-policy';
import { nativeFormDestination } from '@/lib/forms/native-destinations';
import { env } from 'cloudflare:workers';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { FormCatalogList, type WorkspaceFormRow } from '@/components/admin/form-catalog-list';
import { withAdminReturnTo } from '@/lib/admin/return-context';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { validateFormDraft } from '@/lib/forms/validation';
import { FORM_REGISTRY } from '@/lib/forms/registry';
import { decodePublishedForm, FormRuntimeError } from '@/lib/forms/runtime';
import { catalogNeedsAttention, formCatalogPresentation, isFormCatalogEditable } from '@/lib/forms/catalog-presentation';
import { readFormHealth, formHealthDatabaseScope } from '@/lib/operations/form-health';

export const dynamic = 'force-dynamic';

const formsPath = '/admin/forms';
const checkRecordsPath = '/admin/system-health/records?type=form';
const checkLinkClass = 'section-link inline-flex min-h-11 w-fit items-center text-sm';

function isParkedDeliveryForm(id: string) {
  return id.startsWith('rider.') || id.startsWith('staff.rider-');
}

export default async function FormCatalogPage() {
  const staff = await requireStaffPage(formsPath, 'business_settings.manage');
  if (staff.role !== 'super_admin') redirect('/staff-access-denied');
  const db = requireDatabase(env as unknown as { DB?: D1Database });
  const health = (await readFormHealth(db, staff.id, formHealthDatabaseScope(db)))
    .filter(row => !isParkedDeliveryForm(row.formId));
  const result = await db.prepare(`SELECT v.form_id AS formId,
    MAX(CASE WHEN v.status = 'published' THEN v.version ELSE 0 END) AS publishedVersion,
    MAX(CASE WHEN v.status = 'draft' THEN v.version ELSE 0 END) AS draftVersion,
    (SELECT d.config_json FROM form_config_versions d WHERE d.form_id=v.form_id AND d.status='draft' ORDER BY d.version DESC LIMIT 1) AS draftConfigJson,
    (SELECT p.config_json FROM form_config_versions p WHERE p.form_id=v.form_id AND p.status='published' ORDER BY p.version DESC LIMIT 1) AS publishedConfigJson,
    (SELECT p.published_at FROM form_config_versions p WHERE p.form_id=v.form_id AND p.status='published' ORDER BY p.version DESC LIMIT 1) AS publishedAt,
    MAX(v.updated_at) AS lastChangedAt,
    (SELECT u.display_name FROM form_config_versions latest LEFT JOIN users u ON u.id = latest.updated_by
      WHERE latest.form_id = v.form_id ORDER BY latest.updated_at DESC, latest.version DESC LIMIT 1) AS lastEditor
    FROM form_config_versions v GROUP BY v.form_id`).all<{ formId: string; publishedVersion: number; draftVersion: number; lastChangedAt: number; lastEditor?: string; draftConfigJson: string | null; publishedConfigJson: string; publishedAt: number }>();
  const versions = new Map(result.results.map(row => [row.formId, row]));
  const workspaceRows: WorkspaceFormRow[] = [...NATIVE_TASK_FORM_IDS].filter(id => !isParkedDeliveryForm(id)).map(id => {
    const form = FORM_REGISTRY[id];
    const stored = versions.get(id);
    return {
      form: { id, audience: form.audience, adapterId: form.adapterId },
      presentation: formCatalogPresentation(form), destination: nativeFormDestination(id) ?? undefined,
      publishedVersion: stored?.publishedVersion ?? 0, draftVersion: stored?.draftVersion ?? 0,
    };
  });
  const rows = Object.values(FORM_REGISTRY).filter(form => !isParkedDeliveryForm(form.id) && isFormCatalogEditable(form)).map(form => {
    const stored = versions.get(form.id);
    let availability: 'checked' | 'core' | 'unavailable';
    let availabilityReason: string | undefined;
    const labels = new Set(form.baseFields.filter(field => field.status !== 'archived').map(field => field.label));
    try {
      const published = decodePublishedForm(form.id, stored?.publishedVersion ? { version: stored.publishedVersion,
        config_json: stored.publishedConfigJson, published_at: stored.publishedAt } : null);
      for (const field of published.fields) if (field.status === 'active') labels.add(field.label);
      availability = stored?.publishedVersion ? 'checked' : 'core';
    } catch (error) { availability = 'unavailable'; availabilityReason = error instanceof FormRuntimeError ? error.message : 'Form definition could not be checked.'; }
    if (stored?.draftConfigJson && stored.draftVersion > stored.publishedVersion) {
      try {
        const draft = validateFormDraft(form.id, JSON.parse(stored.draftConfigJson));
        for (const field of draft.fields) if (field.status === 'active') labels.add(field.label);
      } catch { /* A broken draft does not affect the published form. */ }
    }
    return { questionLabels: [...labels], form: { id: form.id, audience: form.audience, adapterId: form.adapterId },
      presentation: formCatalogPresentation(form), publishedVersion: stored?.publishedVersion ?? 0,
      draftVersion: stored?.draftVersion ?? 0, lastChangedAt: stored?.lastChangedAt, lastEditor: stored?.lastEditor, availability, availabilityReason };
  });
  const issues = new Map(rows.filter(catalogNeedsAttention).map(row => [row.form.id, {
    label: row.presentation.label,
    message: 'Review the form’s questions before using it.',
    href: `${formsPath}/${encodeURIComponent(row.form.id)}`,
    action: 'Review questions',
  }]));
  for (const row of health) {
    if (issues.has(row.formId) || (row.state !== 'action_needed' && row.state !== 'degraded')) continue;
    const definition = FORM_REGISTRY[row.formId];
    const isFallback = row.lastLoad?.outcome === 'fallback';
    const record = row.state === 'action_needed' || isFallback ? row.lastLoad : null;
    const incidentPath = row.incident
      ? `/admin/system-health/incidents?incident=${encodeURIComponent(row.incident.id)}`
      : checkRecordsPath;
    issues.set(row.formId, {
      label: definition ? formCatalogPresentation(definition).label : row.formId,
      message: row.state === 'action_needed' ? 'The latest opening check failed.'
        : isFallback ? 'The form opened with its standard questions.' : 'There is an open issue for this form.',
      href: withAdminReturnTo(record ? `${checkRecordsPath}&reference=${encodeURIComponent(record.supportReference)}` : incidentPath, formsPath),
      action: !record && row.incident ? 'View incident' : 'View check',
    });
  }
  const checkStatus = issues.size ? `${issues.size} ${issues.size === 1 ? 'form needs' : 'forms need'} attention`
    : health.length ? 'No issues flagged' : 'No recent form checks recorded';
  const waitingForSubmission = health.some(row => row.lastLoad?.outcome === 'compatible' && !row.lastSave);

  return <div className="grid min-w-0 gap-5">
    <header className="flex flex-wrap items-start justify-between gap-x-5 gap-y-2">
      <div className="min-w-0">
        <AdminPageTitle><h1 className="section-title">Edit forms</h1></AdminPageTitle>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">Search Form Management by name or question. Preview changes before publishing them.</p>
      </div>
      <Link href="/admin/staff-form-history" className="section-link inline-flex min-h-11 items-center text-sm">Staff form answers</Link>
    </header>

    <FormCatalogList rows={rows} workspaceRows={workspaceRows} />

    <section aria-labelledby="form-checks-heading" className="min-w-0 rounded-xl border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-x-6 px-4 py-3 sm:px-5">
        <div className="space-y-1">
          <h2 id="form-checks-heading" className="font-semibold">Form checks</h2>
          <p className={issues.size ? 'text-sm font-semibold text-amber-900' : 'text-sm text-muted-foreground'}>{checkStatus}</p>
          {!issues.size && waitingForSubmission ? <p className="text-sm text-muted-foreground">Some forms passed the opening check and are waiting for a recorded submission.</p> : null}
        </div>
        <Link href={withAdminReturnTo(checkRecordsPath, formsPath)} className={checkLinkClass}>View check records</Link>
      </div>
      {issues.size ? <ul className="divide-y border-t">
        {Array.from(issues, ([id, issue]) => <li key={id} className="flex flex-wrap items-center justify-between gap-x-6 px-4 py-3 sm:px-5">
          <div className="min-w-0 wrap-break-word">
            <h3 className="text-sm font-semibold">{issue.label}</h3>
            <p className="text-sm text-muted-foreground">{issue.message}</p>
          </div>
          <Link href={issue.href} aria-label={`${issue.action} for ${issue.label}`} className={checkLinkClass}>{issue.action}</Link>
        </li>)}
      </ul> : null}
    </section>
    <Link href="/admin/form-submissions" className="section-link inline-flex min-h-11 w-fit items-center text-sm">Sign-in and identity request history</Link>
  </div>;
}

export const metadata = { title: 'Forms · Admin' };
