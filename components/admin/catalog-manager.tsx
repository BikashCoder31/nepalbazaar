'use client';
import { askBeforeChange } from '@/components/ui/ask-before-change';
import { FormGuide } from '@/components/forms/form-guide';
import Link from 'next/link';
import Image from 'next/image';
import { ArrowUpRight, ImagePlus, Plus, X } from 'lucide-react';
import { taskTime } from '@/lib/admin/task-time';
import { BasicCheckPreview } from '@/components/admin/category-policy-manager';
import { CategoryImageEditor } from '@/components/admin/category-image-editor';
import { categoryImage } from '@/lib/catalog/category-presentation';
import { occasionImage } from '@/lib/catalog/occasion-presentation';
import { useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  clearSessionAttempt,
  getOrCreateSessionAttempt,
  hasSessionAttempt,
  sessionAttemptKey,
} from '@/lib/forms/client-attempt';
import type { ManagedTaxonomyRow } from '@/lib/db/repositories/catalog-admin';
import { ConfiguredFields } from '@/components/forms/configured-fields';
import { usePublishedFormConfig } from '@/components/forms/form-config-client';
import {
  configuredJsonPayload,
  readConfiguredSubmission,
} from '@/lib/forms/client-submission';

const catalogBaseKeys = [
  'kind',
  'id',
  'slug',
  'nameEn',
  'nameNe',
  'sortOrder',
  'isActive',
  'idempotencyKey',
  'imageId',
  'expectedImageId',
  'expectedUpdatedAt',
  'parentId',
  'expectedParentId',
];

const rulesLink = (id: string) =>
  '/admin/catalog?category=' + encodeURIComponent(id) + '#category-policy';

export function CatalogManager({
  categories,
  occasions,
  occasionImagesAvailable,
  initialTab = 'categories',
  canManageParents = false,
  canSetDefaults = canManageParents,
  reviewedCategoryIds,
  basicChecksEnabled = false,
}: {
  categories: readonly ManagedTaxonomyRow[];
  occasions: readonly ManagedTaxonomyRow[];
  occasionImagesAvailable: boolean;
  initialTab?: 'categories' | 'occasions';
  canManageParents?: boolean;
  canSetDefaults?: boolean;
  reviewedCategoryIds?: readonly string[];
  basicChecksEnabled?: boolean;
}) {
  return (
    <Tabs defaultValue={initialTab} className="mt-6 gap-4">
      <TabsList
        className="h-auto min-h-12 w-full max-w-sm flex-wrap"
        aria-label="Catalogue taxonomy"
      >
        <TabsTrigger
          value="categories"
          className="min-w-0 whitespace-normal px-2 max-md:min-h-11"
        >
          Categories ({categories.length})
        </TabsTrigger>
        <TabsTrigger
          value="occasions"
          className="min-w-0 whitespace-normal px-2 max-md:min-h-11"
        >
          Gift occasions ({occasions.length})
        </TabsTrigger>
      </TabsList>
      <TabsContent value="categories" keepMounted>
        <TaxonomySection
          kind="category"
          title="Categories"
          rows={categories}
          reviewedCategoryIds={reviewedCategoryIds}
          basicChecksEnabled={basicChecksEnabled}
          imagesAvailable
          canOrganise={canManageParents}
          isSuperAdmin={canSetDefaults}
        />
      </TabsContent>
      <TabsContent value="occasions">
        <TaxonomySection
          kind="occasion"
          title="Gift occasions"
          rows={occasions}
          imagesAvailable={occasionImagesAvailable}
          canOrganise={canManageParents}
          isSuperAdmin={canSetDefaults}
        />
      </TabsContent>
    </Tabs>
  );
}
function CategoryDefaults({
  rows,
  reviewed,
  enabled,
  onApplied,
}: {
  rows: readonly ManagedTaxonomyRow[];
  reviewed: ReadonlySet<string>;
  enabled: boolean;
  onApplied: () => void;
}) {
  const [reason, setReason] = useState('');
  const [status, setStatus] = useState<
    'ready' | 'saving' | 'retry' | 'conflict' | 'done'
  >('ready');
  const [message, setMessage] = useState('');
  const pending = useRef<string | null>(null);
  const missing = rows.filter((row) => !reviewed.has(row.id));
  const existing = rows.filter((row) => reviewed.has(row.id));
  const canSubmit =
    reason.trim().length >= 10 &&
    reason.length <= 1000 &&
    !/[<>\p{Cc}]/u.test(reason);
  if (status === 'done' || (!missing.length && enabled)) return null;

  async function applyChecks() {
    if (!canSubmit || (status !== 'ready' && status !== 'retry')) return;
    // Keep the exact approved list, decision and request ID if an acknowledgement is lost.
    pending.current ??= JSON.stringify({
      action: 'apply_basic',
      categoryIds: missing.map((row) => row.id).sort(),
      reason: reason.trim(),
      requestId: crypto.randomUUID(),
    });
    setStatus('saving');
    setMessage('');
    try {
      const response = await fetch('/api/admin/category-contracts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: pending.current,
      });
      const result = (await response.json().catch(() => null)) as {
        applied?: number;
        future?: boolean;
        error?: string;
      } | null;
      if (response.status === 409) {
        setStatus('conflict');
        setMessage(
          result?.error ||
            'The category list or rules changed. Refresh and review the latest list before confirming.',
        );
        return;
      }
      if (
        !response.ok &&
        response.status < 500 &&
        ![408, 429].includes(response.status)
      ) {
        pending.current = null;
        setStatus('ready');
        setMessage(
          result?.error ||
            'We couldn’t save the checks. Check your access and reason, then try again.',
        );
        return;
      }
      if (
        !response.ok ||
        result?.applied !== missing.length ||
        result.future !== true
      )
        throw new Error();
    } catch {
      setStatus('retry');
      setMessage(
        'We couldn’t confirm the save. Retry the same request to check it safely.',
      );
      return;
    }
    setStatus('done');
    onApplied();
  }
  return (
    <details
      id="basic-category-checks"
      className="mb-4 scroll-mt-28 rounded-xl border px-4 text-sm leading-5 [overflow-wrap:anywhere]"
    >
      <summary className="min-h-11 cursor-pointer py-3 font-semibold">
        {missing.length
          ? 'Review basic checks for ' +
            missing.length +
            (missing.length === 1 ? ' category' : ' categories')
          : 'Use basic checks for all future categories'}
      </summary>
      <div className="space-y-4 pb-4">
        <BasicCheckPreview />
        {missing.length > 0 && (
          <div>
            <p className="font-semibold">Categories getting basic checks</p>
            <p>
              Filters do not limit this list. Hidden categories stay hidden.
            </p>
            <ul className="mt-2 max-h-52 divide-y overflow-y-auto rounded-lg border px-3">
              {missing.map((row) => (
                <li key={row.id} className="py-2">
                  {row.nameEn} · {row.isActive ? 'Active' : 'Hidden'}
                </li>
              ))}
            </ul>
          </div>
        )}
        {existing.length > 0 && (
          <details>
            <summary className="min-h-11 cursor-pointer py-2 font-semibold">
              Keeping existing rules ({existing.length})
            </summary>
            <p>Extra details and proof requirements stay in place.</p>
            <ul className="mt-1 max-h-40 list-inside list-disc overflow-y-auto">
              {existing.map((row) => (
                <li key={row.id}>{row.nameEn}</li>
              ))}
            </ul>
          </details>
        )}
        <p>
          <strong>Future categories</strong> added by any authorized staff
          member {enabled ? 'will keep using' : 'will automatically use'} these
          checks. Seller and product approvals are still required.
        </p>
        <label className="block">
          <span className="font-semibold">
            Why do these checks fit the categories?
          </span>
          <span className="block">
            Write at least 10 characters on one line for the review history.
          </span>
          <input
            type="text"
            aria-label="Reason for applying basic checks"
            value={reason}
            disabled={status !== 'ready'}
            onChange={(event) => setReason(event.target.value)}
            minLength={10}
            maxLength={1000}
            required
            className="mt-2 block min-h-11 w-full rounded border p-3"
          />
        </label>
        {reason && !canSubmit && (
          <p role="alert">
            Use at least 10 characters. Leave out angle brackets.
          </p>
        )}
        {message && <p role="alert">{message}</p>}
        {status === 'conflict' ? (
          <button
            type="button"
            className="admin-button min-h-11"
            onClick={() => window.location.reload()}
          >
            Refresh categories
          </button>
        ) : (
          <button
            type="button"
            className="admin-primary min-h-11 rounded-lg px-4 py-2 font-semibold text-white disabled:opacity-60"
            disabled={!canSubmit || status === 'saving'}
            onClick={() => void applyChecks()}
          >
            {status === 'saving'
              ? 'Saving…'
              : status === 'retry'
                ? 'Retry the same request'
                : !missing.length
                  ? 'Use basic checks for future categories'
                  : enabled
                    ? 'Apply basic checks to the listed categories'
                    : 'Apply basic checks to listed and future categories'}
          </button>
        )}
      </div>
    </details>
  );
}

function TaxonomySection({
  kind,
  title,
  rows,
  imagesAvailable,
  isSuperAdmin,
  canOrganise,
  reviewedCategoryIds,
  basicChecksEnabled = false,
}: {
  kind: 'category' | 'occasion';
  title: string;
  rows: readonly ManagedTaxonomyRow[];
  imagesAvailable: boolean;
  isSuperAdmin: boolean;
  canOrganise: boolean;
  reviewedCategoryIds?: readonly string[];
  basicChecksEnabled?: boolean;
}) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const reviewed = reviewedCategoryIds && new Set(reviewedCategoryIds);
  const needsRules = (row: ManagedTaxonomyRow) =>
    Boolean(reviewed && !reviewed.has(row.id));
  const [imageOnly, setImageOnly] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const preview = useRef<HTMLDialogElement>(null);
  const [surface, setSurface] = useState<'Seller form' | 'Search filters'>(
    'Seller form',
  );
  const [pending, setPending] = useState(false),
    [error, setError] = useState(''),
    [retryPending, setRetryPending] = useState(false);
  const catalog = usePublishedFormConfig('staff.catalog');
  const fieldId = useId();
  const [editing, setEditing] = useState<ManagedTaxonomyRow | null>(null);
  const [newMode, setNewMode] = useState(false);
  const [message, setMessage] = useState('');
  const [imageDraft, setImageDraft] = useState<string | null | undefined>(
    undefined,
  );
  const [imageBusy, setImageBusy] = useState(false);
  const imageId =
    imageDraft === undefined ? (editing?.imageId ?? null) : imageDraft;
  const entryPhoto = editing && {
    ...editing,
    imageId,
    imageIsPlaceholder:
      imageDraft === undefined ? editing.imageIsPlaceholder : 0,
  };
  const photoSrc = entryPhoto
    ? kind === 'category'
      ? categoryImage(entryPhoto)?.src
      : occasionImage(entryPhoto)
    : undefined;
  const [savedRows, setSavedRows] = useState<
    readonly ManagedTaxonomyRow[] | null
  >(null);
  const refreshing = savedRows === rows;
  const entryLabel = kind === 'category' ? 'Category' : 'Gift occasion';
  const removalBlock =
    kind === 'category' && editing
      ? editing.isFallback
        ? 'Others is the fallback category.'
        : editing.usageCount || rows.some((row) => row.parentId === editing.id)
          ? 'Move its products and subcategories before removing this category.'
          : null
      : null;
  const attemptKey = sessionAttemptKey(
    'staff.catalog',
    `${kind}:${editing?.id ?? 'new'}`,
  );
  useEffect(() => {
    const timer = window.setTimeout(
      () => setRetryPending(hasSessionAttempt(attemptKey)),
      0,
    );
    return () => window.clearTimeout(timer);
  }, [attemptKey]);
  async function save(body: Record<string, unknown>, remove: boolean) {
    if (pending || imageBusy || refreshing) return;
    setPending(true);
    setError('');
    try {
      const idempotencyKey = getOrCreateSessionAttempt(attemptKey);
      setRetryPending(true);
      const response = await fetch('/api/admin/catalog', {
        method: remove ? 'DELETE' : 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...body, idempotencyKey }),
      });
      const result = (await response.json().catch(() => null)) as {
        error?: string;
        code?: string;
        id?: unknown;
      } | null;
      if (!response.ok) {
        if (response.status === 409 && result?.code === 'stale_version')
          catalog.handleSubmissionResponse(response, result.code);
        throw new Error(result?.error || 'Catalogue entry could not be saved.');
      }
      if (
        typeof result?.id !== 'string' ||
        !result.id ||
        (editing && editing.id !== result.id)
      )
        throw new Error(
          'The response could not be verified. Retry with the same request.',
        );
      setSavedRows(rows);
      if (newMode) {
        setQuery('');
        setFilter('all');
      }
      clearSessionAttempt(attemptKey);
      setRetryPending(false);
      setImageDraft(undefined);
      setEditing(null);
      setNewMode(false);
      setMessage(
        remove
          ? `${entryLabel} removed from the catalogue.`
          : imageOnly
            ? 'Image saved.'
            : 'Catalogue entry saved.',
      );
      router.refresh();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : 'Catalogue entry could not be saved.',
      );
    } finally {
      setPending(false);
    }
  }
  const active =
    editing ??
    (newMode
      ? {
          id: '',
          slug: '',
          nameEn: '',
          isActive: 1,
          sortOrder: Math.min(
            100_000,
            rows.reduce((last, row) => Math.max(last, row.sortOrder), 0) + 10,
          ),
          usageCount: 0,
          parentId: null,
        }
      : null);
  const showEditor = Boolean(active);
  useEffect(() => {
    const modal = dialog.current;
    if (!showEditor || !modal) return;
    modal.showModal();
    return () => modal.close();
  }, [showEditor]);
  function edit(row: ManagedTaxonomyRow | null, picture = false) {
    setImageOnly(picture);
    setImageDraft(undefined);
    setEditing(row);
    setNewMode(!row);
    setError('');
    setMessage('');
  }
  function cancel() {
    if (pending || imageBusy) return;
    dialog.current?.close();
    setEditing(null);
    setImageDraft(undefined);
    setNewMode(false);
    setMessage('');
  }
  const term = query.trim().toLowerCase();
  const visible = rows.filter((row) => row.isActive);
  const matches = (row: ManagedTaxonomyRow) =>
    (filter === 'hidden'
      ? !row.isActive
      : filter === 'rules'
        ? needsRules(row)
        : true) &&
    (!term ||
      [row.nameEn, row.slug].some((text) => text.toLowerCase().includes(term)));
  const savedPhoto =
    editing &&
    (kind === 'category'
      ? categoryImage(editing)?.src
      : occasionImage(editing));
  const editorTitle = editing
    ? (imageOnly
        ? savedPhoto
          ? 'Change image for '
          : 'Add image for '
        : 'Edit ') + editing.nameEn
    : 'Add ' + kind;
  return (
    <section className="admin-catalog rounded-2xl border bg-card p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h2 className="font-heading text-2xl max-sm:sr-only">{title}</h2>
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="min-h-11 min-w-0 rounded-lg border px-3 max-sm:w-full sm:ml-auto"
          aria-label={'Find a name in ' + title}
          placeholder="Find a name"
        />
        <select
          aria-label={'Show ' + title.toLowerCase()}
          className="min-h-11 min-w-0 rounded-lg border px-3 text-sm"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        >
          <option value="all">All ({rows.length})</option>
          <option value="hidden">
            Hidden ({rows.length - visible.length})
          </option>
          {kind === 'category' &&
            canOrganise &&
            reviewed &&
            (rows.some(needsRules) || filter === 'rules') && (
              <option value="rules">
                Pending ({rows.filter(needsRules).length})
              </option>
            )}
        </select>
        <Button
          className="admin-primary min-h-11"
          disabled={pending || imageBusy || refreshing}
          onClick={() => edit(null)}
        >
          <Plus aria-hidden />
          Add {kind}
        </Button>
      </div>
      <div className="catalog-shortcuts">
        <Link
          href={kind === 'category' ? '/categories' : '/occasions'}
          target="_blank"
          rel="noopener noreferrer"
        >
          View shop <ArrowUpRight size={16} aria-hidden />
        </Link>
        {(['Seller form', 'Search filters'] as const).map((label) => (
          <button
            key={label}
            type="button"
            onClick={() => {
              setSurface(label);
              preview.current?.showModal();
            }}
          >
            {label}
          </button>
        ))}
        {isSuperAdmin && (
          <Link href={`/admin/staff-form-history?kind=catalog-${kind}`}>
            View form history
          </Link>
        )}
      </div>
      <div className="mb-3 space-y-2 rounded-xl bg-muted/60 p-3 text-sm leading-5">
        <p>
          <strong>Hidden</strong>
          {kind === 'category'
            ? ' categories leave the seller form and the shop, along with their products.'
            : ' occasions leave the seller form and shop filters. Products stay visible.'}{' '}
          Choose Edit to show them again.
        </p>
        {imagesAvailable && (
          <p>
            No saved or default picture? Choose <strong>Add image</strong>.
            Pictures are optional.
          </p>
        )}
        {kind === 'category' && (
          <p>
            {basicChecksEnabled || isSuperAdmin
              ? 'Categories you add get basic checks automatically. Staff with the categories job can add extra rules if needed.'
              : 'Ask a Super Admin to turn on basic checks for all categories before staff publish new listings.'}
          </p>
        )}
        {kind === 'category' && canOrganise && !reviewed && (
          <p role="alert">
            We couldn’t check which rules are ready. Open the rules for a
            category to check it.
          </p>
        )}
      </div>
      {kind === 'category' && isSuperAdmin && reviewed && (
        <CategoryDefaults
          key={JSON.stringify([
            basicChecksEnabled,
            rows.map((row) => [row.id, row.updatedAt, reviewed.has(row.id)]),
          ])}
          rows={rows}
          reviewed={reviewed}
          enabled={basicChecksEnabled}
          onApplied={() => {
            if (filter === 'rules') setFilter('all');
            setMessage(
              'Basic checks are on for all current and future categories. Existing rules stayed in place.',
            );
            router.refresh();
          }}
        />
      )}
      <dialog
        className="admin-tools-picker"
        ref={preview}
        aria-labelledby={fieldId + '-choices'}
      >
        <div>
          <h2 id={fieldId + '-choices'}>{surface}</h2>
          <button
            type="button"
            className="admin-toolbar-icon"
            aria-label="Close list"
            onClick={() => preview.current?.close()}
          >
            <X />
          </button>
        </div>
        <p className="mx-3 mb-3 text-muted-foreground">
          {surface === 'Seller form'
            ? 'These choices are available to all sellers.' +
              (kind === 'occasion'
                ? ' Sellers may also see their own suggestions.'
                : '')
            : 'Select a name to see the filtered shop in a new tab.'}
        </p>
        {visible.length ? (
          <ol className="divide-y">
            {visible.map((row) => (
              <li key={row.id}>
                {surface === 'Seller form' ? (
                  <span className="block px-3 py-2">{row.nameEn}</span>
                ) : (
                  <Link
                    href={`/shop?${kind}=${encodeURIComponent(row.slug)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {row.nameEn}
                    <ArrowUpRight size={16} aria-hidden />
                  </Link>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <p className="p-3">No shared choices are visible.</p>
        )}
      </dialog>
      {!imagesAvailable ? (
        <p className="mt-2 text-sm text-muted-foreground">
          Ask the site team to update image storage. Then you can add pictures
          to gift occasions.
        </p>
      ) : null}
      {message && !active ? (
        <output aria-live="polite" className="block mt-3 text-sm">
          {refreshing
            ? 'Catalogue entry saved. Refreshing entries...'
            : message}
        </output>
      ) : null}
      <dialog
        className="catalog-editor admin-tools-picker"
        ref={dialog}
        aria-labelledby={fieldId + '-title'}
        onCancel={(event) => {
          event.preventDefault();
          cancel();
        }}
      >
        <div>
          <h2 id={fieldId + '-title'}>{editorTitle}</h2>
          <button
            type="button"
            className="admin-toolbar-icon"
            disabled={pending || imageBusy}
            aria-label="Close editor"
            onClick={cancel}
          >
            <X />
          </button>
        </div>
        {active ? (
          <form
            data-form-id="staff.catalog"
            key={active.id || 'new'}
            onSubmit={async (event) => {
              event.preventDefault();
              if (
                pending ||
                imageBusy ||
                refreshing ||
                (imageOnly && imageDraft === undefined)
              )
                return;
              if (!catalog.config || !catalog.canSubmit) {
                setMessage(
                  catalog.message || 'Form configuration is unavailable.',
                );
                return;
              }
              const data = new FormData(event.currentTarget);
              let configured: ReturnType<typeof configuredJsonPayload>;
              try {
                const submission = readConfiguredSubmission(
                  event.currentTarget,
                  catalog.config,
                  catalogBaseKeys,
                );
                configured = configuredJsonPayload(
                  catalog.config,
                  submission.answers,
                  catalogBaseKeys,
                );
              } catch (cause) {
                setMessage(
                  cause instanceof Error
                    ? cause.message
                    : 'Review the configured fields.',
                );
                return;
              }
              const remove =
                (event.nativeEvent as SubmitEvent).submitter?.getAttribute(
                  'value',
                ) === 'remove';
              if (
                remove &&
                (!isSuperAdmin ||
                  !editing ||
                  removalBlock ||
                  !(await askBeforeChange(
                    `Remove ${editing.nameEn} from the catalogue? Existing product links will be kept in history.`,
                  )))
              )
                return;
              void save(
                {
                  kind,
                  id: editing?.id,
                  expectedUpdatedAt: editing?.updatedAt,
                  slug: data.get('slug'),
                  nameEn: data.get('nameEn'),
                  sortOrder: Number(data.get('sortOrder')),
                  isActive: data.get('isActive') === 'on',
                  ...(kind === 'category' && canOrganise
                    ? {
                        parentId: data.get('parentId') || null,
                        expectedParentId: editing?.parentId ?? null,
                      }
                    : {}),
                  ...(imagesAvailable && imageDraft !== undefined
                    ? {
                        imageId: imageDraft,
                        expectedImageId: editing?.imageId ?? null,
                      }
                    : {}),
                  ...configured,
                },
                remove,
              );
            }}
            className="space-y-4 p-3"
          >
            {!imageOnly && <FormGuide formId="staff.catalog" />}

            {message && (
              <p role="alert" className="text-destructive">
                {message}
              </p>
            )}
            {!imageOnly && (
              <p className="text-xs text-muted-foreground">* Required field</p>
            )}

            <fieldset
              disabled={pending || !catalog.canSubmit}
              className="grid min-w-0 grid-cols-1 gap-4 sm:grid-cols-2"
            >
              <legend className="sr-only">
                {editing ? 'Edit ' + editing.nameEn : 'New ' + kind}
              </legend>
              <div className={imageOnly ? 'hidden' : 'contents'}>
                <label
                  htmlFor={fieldId + '-nameEn'}
                  className="grid gap-2 text-sm font-medium"
                >
                  <span>
                    English name <span aria-hidden="true">*</span>
                  </span>
                  <Input
                    id={fieldId + '-nameEn'}
                    name="nameEn"
                    className="max-md:min-h-11"
                    defaultValue={active.nameEn}
                    required
                    minLength={2}
                    maxLength={100}
                  />
                </label>
                <label
                  htmlFor={fieldId + '-slug'}
                  className="grid gap-2 text-sm font-medium"
                >
                  <span>
                    Shop link (URL slug) <span aria-hidden="true">*</span>
                  </span>
                  <Input
                    id={fieldId + '-slug'}
                    name="slug"
                    className="max-md:min-h-11"
                    defaultValue={active.slug}
                    readOnly={Boolean(active.id)}
                    required
                    maxLength={80}
                    pattern="[a-z0-9]+(-[a-z0-9]+)*"
                    placeholder="lowercase-with-hyphens"
                  />
                </label>
                <label
                  htmlFor={fieldId + '-sortOrder'}
                  className="grid gap-2 text-sm font-medium"
                >
                  <span>
                    Display order <span aria-hidden="true">*</span>
                  </span>
                  <Input
                    id={fieldId + '-sortOrder'}
                    name="sortOrder"
                    className="max-md:min-h-11"
                    type="number"
                    min={0}
                    max={100000}
                    step={1}
                    defaultValue={active.sortOrder}
                    readOnly={Boolean(editing?.isFallback)}
                    required
                  />
                </label>
                {kind === 'category' && canOrganise ? (
                  <label className="flex min-h-11 min-w-0 items-center text-sm">
                    <span className="grid w-full min-w-0 gap-2">
                      Parent category
                      <select
                        name="parentId"
                        defaultValue={active.parentId ?? ''}
                        className="min-h-11 w-full min-w-0 max-w-full rounded border p-2"
                      >
                        <option value="">Top-level category</option>
                        {rows
                          .filter((row) => row.id !== active.id)
                          .map((row) => (
                            <option key={row.id} value={row.id}>
                              {row.nameEn}
                            </option>
                          ))}
                      </select>
                    </span>
                  </label>
                ) : null}
                <label className="flex min-h-11 items-center gap-3 text-sm">
                  <input
                    name="isActive"
                    type="checkbox"
                    defaultChecked={Boolean(active.isActive)}
                    className="size-4 accent-primary"
                  />
                  Show in the shop and seller form
                </label>
                <p className="text-sm text-muted-foreground sm:col-span-2">
                  {kind === 'category'
                    ? 'If you hide this category, its products leave the shop. Saved products and past orders stay on file.'
                    : 'If you hide this occasion, buyers and sellers lose this choice. Saved product links stay on file.'}
                  {kind === 'category' &&
                    newMode &&
                    (isSuperAdmin || basicChecksEnabled
                      ? ' Basic checks apply automatically.'
                      : ' A Super Admin can apply basic checks to all categories together.')}
                </p>
                <p className="text-muted-foreground sm:col-span-2">
                  {editing?.isFallback
                    ? 'Others stays at the end of the list.'
                    : 'Lower numbers come first. Names with the same number appear in alphabetical order.'}
                </p>
              </div>
              {imagesAvailable ? (
                <CategoryImageEditor
                  kind={kind}
                  saveLabel={imageOnly ? 'Save image' : 'Save entry'}
                  value={imageId}
                  fallbackSrc={
                    photoSrc && !photoSrc.startsWith('/api/')
                      ? photoSrc
                      : undefined
                  }
                  onChange={setImageDraft}
                  onBusyChange={setImageBusy}
                  disabled={pending || retryPending || !catalog.canSubmit}
                />
              ) : null}
              {catalog.config ? (
                <div className="sm:col-span-2">
                  <ConfiguredFields
                    config={catalog.config}
                    baseKeys={catalogBaseKeys}
                  />
                </div>
              ) : null}
              {error ? (
                <p
                  role="alert"
                  className="text-sm text-destructive sm:col-span-2"
                >
                  {error}
                </p>
              ) : null}
              {imageOnly && imageDraft === undefined && (
                <p className="text-sm text-muted-foreground sm:col-span-2">
                  {imageBusy
                    ? 'Wait for the upload to finish.'
                    : 'Choose a picture above to save an image change.'}
                </p>
              )}
              <div className="flex flex-wrap gap-2 sm:col-span-2">
                <Button
                  className="max-md:min-h-11"
                  type="submit"
                  disabled={
                    pending ||
                    imageBusy ||
                    refreshing ||
                    (imageOnly && imageDraft === undefined)
                  }
                >
                  {pending
                    ? 'Saving…'
                    : imageOnly
                      ? 'Save image'
                      : 'Save entry'}
                </Button>
                {!imageOnly && isSuperAdmin && editing && (
                  <Button
                    className="max-md:min-h-11"
                    type="submit"
                    value="remove"
                    variant="outline"
                    disabled={
                      pending ||
                      imageBusy ||
                      refreshing ||
                      Boolean(removalBlock)
                    }
                    aria-describedby={
                      removalBlock ? fieldId + '-remove-help' : undefined
                    }
                  >
                    Remove {kind}
                  </Button>
                )}
                <Button
                  className="max-md:min-h-11"
                  variant="outline"
                  type="button"
                  disabled={pending || imageBusy || refreshing}
                  onClick={cancel}
                >
                  Cancel
                </Button>
              </div>
              {!imageOnly && isSuperAdmin && removalBlock && (
                <p
                  id={fieldId + '-remove-help'}
                  className="text-sm text-muted-foreground sm:col-span-2"
                >
                  {removalBlock}
                </p>
              )}
            </fieldset>
            {!catalog.canSubmit ? (
              <p role="alert" className="mt-3 text-sm text-destructive">
                {catalog.message || 'Loading form configuration…'}
              </p>
            ) : null}
            {retryPending ? (
              <div className="mt-3 space-y-2 text-sm">
                <p>
                  A previous save may have succeeded. Check the catalogue before
                  another attempt.
                </p>
                <Button
                  className="max-md:min-h-11"
                  type="button"
                  variant="outline"
                  disabled={pending || imageBusy || refreshing}
                  onClick={async () => {
                    if (
                      !(await askBeforeChange(
                        'Starting a new attempt may duplicate a prior successful action. Check the catalogue entry first. Continue?',
                      ))
                    )
                      return;
                    clearSessionAttempt(attemptKey);
                    setRetryPending(false);
                    setError('');
                    if (catalog.status === 'stale') catalog.refresh();
                  }}
                >
                  Start a new attempt
                </Button>
              </div>
            ) : null}
          </form>
        ) : null}
      </dialog>
      <div className="divide-y">
        {rows.map((row, index) => {
          if (!matches(row)) return null;
          const source =
            kind === 'category' ? categoryImage(row)?.src : occasionImage(row);
          const image =
            source?.startsWith('/api/') && row.imageId
              ? `/api/admin/catalog/${kind}-media/${encodeURIComponent(row.imageId)}`
              : source;
          const parent =
            row.parentId && rows.find((item) => item.id === row.parentId);
          return (
            <div key={row.id} className="catalog-entry">
              {image ? (
                <Image
                  data-media-mode="cover"
                  src={image}
                  alt=""
                  width={56}
                  height={56}
                  unoptimized
                  className="size-14 rounded-xl object-cover"
                />
              ) : (
                <span className="grid size-14 place-items-center rounded-xl border border-dashed bg-muted/50 text-muted-foreground">
                  <ImagePlus size={22} aria-hidden />
                  <span className="sr-only">No image</span>
                </span>
              )}
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <h3 className="text-base font-semibold">{row.nameEn}</h3>
                <p className="text-muted-foreground">
                  {row.isFallback
                    ? 'Always last'
                    : parent
                      ? 'Under ' + parent.nameEn
                      : 'Position ' + (index + 1)}
                  {' · '}
                  {row.usageCount}{' '}
                  {row.usageCount === 1 ? 'product' : 'products'}
                  {needsRules(row) && (
                    <strong className="text-amber-900">
                      {' '}
                      · Awaiting checks
                    </strong>
                  )}
                  {!row.isActive && (
                    <strong className="text-amber-900">
                      {' '}
                      · Hidden from shop and seller form
                    </strong>
                  )}
                </p>
                {row.updatedAt != null && (
                  <p className="text-xs text-muted-foreground">
                    Updated {taskTime(row.updatedAt)}
                  </p>
                )}
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
                {kind === 'category' &&
                  canOrganise &&
                  Boolean(row.isActive) && (
                    <Link
                      className="section-link inline-flex min-h-11 items-center text-sm font-semibold"
                      href={rulesLink(row.id)}
                      aria-label={'Review rules for ' + row.nameEn}
                    >
                      Review rules
                    </Link>
                  )}
                {imagesAvailable && (
                  <button
                    type="button"
                    className="section-link inline-flex min-h-11 items-center gap-2 font-semibold"
                    aria-label={
                      (image ? 'Change image for ' : 'Add image for ') +
                      row.nameEn
                    }
                    onClick={() => edit(row, true)}
                    disabled={pending || imageBusy || refreshing}
                  >
                    {image ? 'Change image' : 'Add image'}
                  </button>
                )}
                <button
                  type="button"
                  className="admin-button"
                  onClick={() => edit(row)}
                  aria-label={'Edit ' + row.nameEn}
                  disabled={pending || imageBusy || refreshing}
                >
                  Edit
                </button>
              </div>
            </div>
          );
        })}
        {!rows.some(matches) && (
          <output className="block py-5 text-muted-foreground">
            {term || filter !== 'all'
              ? 'No matches. Try another name or choose All.'
              : 'No entries yet. Add the first ' + kind + ' above.'}
          </output>
        )}
      </div>
    </section>
  );
}
