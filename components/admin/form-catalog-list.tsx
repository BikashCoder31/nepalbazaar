'use client';

import Link from 'next/link';
import { useState } from 'react';
import { taskTime } from '@/lib/admin/task-time';
import { ArrowRight, ChevronDown, FileText, Search } from 'lucide-react';
import { withAdminReturnTo } from '@/lib/admin/return-context';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  FORM_CATALOG_CATEGORIES, catalogNeedsAttention, filterFormCatalog, hasUnpublishedDraft,
  type CatalogStatusFilter, type FormCatalogRow,
} from '@/lib/forms/catalog-presentation';

export interface WorkspaceFormRow extends FormCatalogRow {
  destination?: { href: string; label: string };
}

const audiences: Readonly<Record<string, string>> = { public: 'Anyone', customer: 'Customers', seller: 'Sellers', staff: 'Staff', super_admin: 'Super Admin' };
const selectClass = 'min-h-11 w-full rounded-lg border border-input bg-background px-3 text-sm';
const linkClass = 'section-link inline-flex min-h-11 items-center gap-1.5 text-sm';

function FormRow({ row }: { row: FormCatalogRow }) {
  const href = `/admin/forms/${encodeURIComponent(row.form.id)}`;
  const needsAttention = catalogNeedsAttention(row);
  const status = needsAttention ? 'Needs attention'
    : row.publishedVersion > 0 ? `Published · v${row.publishedVersion}`
      : row.availability === 'core' ? 'Using standard questions' : 'Not published';

  return <li className="grid min-w-0 gap-2 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:gap-5 sm:px-5" data-catalog-form={row.form.id}>
    <div className="min-w-0">
      <h4 className="flex items-start gap-2 break-words font-semibold"><FileText className="mt-1 size-4 shrink-0 text-muted-foreground" aria-hidden />{row.presentation.label}</h4>
      {row.presentation.description && <p className="mt-1 break-words text-sm leading-5 text-muted-foreground">{row.presentation.description}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
        <span>{audiences[row.form.audience]}</span>
        <Badge variant="outline" className={needsAttention ? 'border-amber-300 bg-amber-50 text-amber-950' : ''}>{status}</Badge>
        {hasUnpublishedDraft(row) && <Badge variant="outline" className="border-blue-200 bg-blue-50 text-blue-900">Draft changes</Badge>}
        {row.lastChangedAt ? <span>Updated {taskTime(row.lastChangedAt)}{row.lastEditor ? ` by ${row.lastEditor}` : ''}</span> : null}
      </div>
      {row.availabilityReason && <p className="mt-1 break-words text-sm text-muted-foreground">{row.availabilityReason}</p>}
    </div>
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <Link href={`${href}#form-preview`} aria-label={`Preview ${row.presentation.label}`} className={linkClass}>Preview</Link>
      <Link href={`${href}#version-history`} aria-label={`History of ${row.presentation.label}`} className={linkClass}>History</Link>
      <Link href={href} aria-label={`Edit ${row.presentation.label}`}
        className={buttonVariants({ variant: 'workspace-outline', size: 'workspace' })}>Edit form</Link>
    </div>
  </li>;
}

function WorkspaceForms({ rows, filtering }: { rows: readonly WorkspaceFormRow[]; filtering: boolean }) {
  if (!rows.length) return null;
  return <details open={filtering || undefined} className="group min-w-0 rounded-xl border bg-card">
    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 font-semibold sm:px-5 [&::-webkit-details-marker]:hidden">
      <span>Forms managed in their own workspace <span className="ml-1 text-sm font-normal text-muted-foreground">({rows.length})</span></span>
      <ChevronDown aria-hidden="true" className="size-4 shrink-0 group-open:rotate-180" />
    </summary>
    <div className="grid gap-4 border-t p-4 sm:p-5 lg:grid-cols-2">
      {FORM_CATALOG_CATEGORIES.map(category => {
        const forms = rows.filter(row => row.presentation.category === category).toSorted((a, b) => a.presentation.label.localeCompare(b.presentation.label));
        if (!forms.length) return null;
        return <section key={category} className="min-w-0 rounded-lg border">
          <h3 className="border-b bg-muted/40 px-3 py-2 text-sm font-semibold">{category}</h3>
          <ul className="divide-y">
            {forms.map(row => <li key={row.form.id} data-catalog-form={row.form.id} className="px-3 py-2.5 text-sm">
              <h4 className="break-words font-medium">{row.presentation.label}</h4>
              {(row.publishedVersion > 0 || row.draftVersion > 0) && <p className="mt-1 text-xs text-muted-foreground">
                {[row.publishedVersion > 0 && 'Published questions', hasUnpublishedDraft(row) && 'Draft changes'].filter(Boolean).join(' · ')}
              </p>}
              <div className="flex flex-wrap gap-x-3">
                {row.destination && <Link prefetch={false} href={withAdminReturnTo(row.destination.href, '/admin/forms')} className={linkClass}>
                  Open {row.destination.label}<ArrowRight aria-hidden="true" className="size-3.5" />
                </Link>}
                <Link prefetch={false} href={`/admin/forms/${encodeURIComponent(row.form.id)}`} className={linkClass}>Question history</Link>
              </div>
            </li>)}
          </ul>
        </section>;
      })}
    </div>
  </details>;
}

export function FormCatalogList({ rows, workspaceRows }: {
  rows: readonly FormCatalogRow[]; workspaceRows: readonly WorkspaceFormRow[];
}) {
  const [query, setQuery] = useState('');
  const [audience, setAudience] = useState('all');
  const [category, setCategory] = useState('all');
  const [status, setStatus] = useState<CatalogStatusFilter>('all');
  const filters = { query, audience, category, status };
  const moreFilterCount = Number(audience !== 'all') + Number(category !== 'all');
  const searching = Boolean(query.trim()) || moreFilterCount > 0;
  const filtering = searching || status !== 'all';
  const filtered = filterFormCatalog(rows, filters);
  const matchingWorkspaceForms = status === 'all' ? filterFormCatalog(workspaceRows, filters) : [];
  const audienceOptions = Object.entries(audiences).filter(([value]) =>
    rows.some(row => row.form.audience === value) || workspaceRows.some(row => row.form.audience === value));

  function reset() {
    setQuery('');
    setAudience('all');
    setCategory('all');
    setStatus('all');
  }

  return <div className="grid min-w-0 gap-4">
    <section aria-label="Find a form" className="grid gap-3 rounded-xl border bg-card p-4 sm:p-5">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div>
          <label htmlFor="catalog-search" className="mb-1 block text-sm font-medium">Search forms</label>
          <div className="relative">
            <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3.5 size-4 text-muted-foreground" />
            <Input id="catalog-search" type="search" value={query} onChange={event => setQuery(event.target.value)}
              placeholder="Find a form or question" className="min-h-11 w-full pl-9" />
          </div>
        </div>
        <div>
          <label htmlFor="catalog-status" className="mb-1 block text-sm font-medium">Status</label>
          <select id="catalog-status" value={status} onChange={event => setStatus(event.target.value as CatalogStatusFilter)} className={selectClass}>
            <option value="all">All statuses</option><option value="published">Published</option><option value="draft">Draft changes</option>
            <option value="without-draft">Without draft changes</option>
            <option value="unpublished">Not published</option><option value="attention">Needs attention</option>
          </select>
        </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <output aria-live="polite" className="text-sm text-muted-foreground">
          {filtered.length} editable {filtered.length === 1 ? 'form' : 'forms'}
          {searching && matchingWorkspaceForms.length > 0 ? ` · ${matchingWorkspaceForms.length} managed in their workspace` : ''}
        </output>
        {filtering && <button type="button" onClick={reset} className={linkClass}>Clear filters</button>}
      </div>
      <details className="group border-t">
        <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
          <ChevronDown aria-hidden="true" className="size-4 group-open:rotate-180" />
          More filters{moreFilterCount ? ` (${moreFilterCount})` : ''}
        </summary>
        <div className="grid gap-3 pb-1 sm:grid-cols-2">
          <div>
            <label htmlFor="catalog-audience" className="mb-1 block text-sm font-medium">Who fills it in</label>
            <select id="catalog-audience" value={audience} onChange={event => setAudience(event.target.value)} className={selectClass}>
              <option value="all">All audiences</option>{audienceOptions.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="catalog-category" className="mb-1 block text-sm font-medium">Category</label>
            <select id="catalog-category" value={category} onChange={event => setCategory(event.target.value)} className={selectClass}>
              <option value="all">All categories</option>{FORM_CATALOG_CATEGORIES.map(item => <option key={item}>{item}</option>)}
            </select>
          </div>
        </div>
      </details>
    </section>

    {filtered.length > 0 && <section aria-labelledby="editable-forms-heading" className="grid min-w-0 gap-3">
      <h2 id="editable-forms-heading" className="font-heading text-xl">Editable forms</h2>
      {FORM_CATALOG_CATEGORIES.map(group => {
        const forms = filtered.filter(row => row.presentation.category === group).toSorted((a, b) => a.presentation.label.localeCompare(b.presentation.label));
        if (!forms.length) return null;
        return <div key={group} className="min-w-0 rounded-xl border bg-card">
          <h3 className="rounded-t-xl border-b bg-muted/50 px-4 py-2.5 font-medium sm:px-5">{group}</h3>
          <ul className="divide-y">{forms.map(row => <FormRow key={row.form.id} row={row} />)}</ul>
        </div>;
      })}
    </section>}
    {filtered.length === 0 && matchingWorkspaceForms.length === 0 && <p className="rounded-xl border bg-card p-4 text-sm text-muted-foreground">
      {query.trim() ? 'No forms match your search. Try another word or clear your filters.'
        : status === 'draft' ? 'There are no draft changes in this view.'
          : status === 'attention' ? 'No forms in this view need attention.' : 'No forms match these filters.'}
    </p>}
    <WorkspaceForms key={String(searching)} rows={matchingWorkspaceForms} filtering={searching} />
  </div>;
}
