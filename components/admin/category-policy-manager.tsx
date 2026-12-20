'use client';
import { useId, useRef, useState } from 'react';
import type { getCategoryContractWorkspace } from '@/lib/products/category-contracts';
import {
  productDetailGroups,
  type CategoryContract,
  type CategoryRule,
  type ProductDetailKey,
} from '@/lib/products/category-fields';
type Workspace = Awaited<ReturnType<typeof getCategoryContractWorkspace>>;

const empty = (): CategoryContract => ({
  recommendedGroups: [],
  publicationRules: [],
  orderingRules: [],
  eligibilityRequirements: [],
  labels: {},
});
const fields = productDetailGroups.flatMap((group) => group.fields);
function RuleRows({
  rules,
  onChange,
  ordering = false,
}: {
  rules: readonly CategoryRule[];
  onChange: (rules: CategoryRule[]) => void;
  ordering?: boolean;
}) {
  return (
    <fieldset className="min-w-0 space-y-3">
      <legend className="font-semibold">
        {ordering
          ? 'Details needed before buyers can order'
          : 'Details needed before the product goes live'}
      </legend>
      <p className="text-sm">
        Choose a detail only if sellers must provide it. Explain why they need
        it.
      </p>
      {rules.map((rule, index) => (
        <div
          key={index}
          className="grid gap-3 rounded border p-3 sm:grid-cols-2"
        >
          <label className="min-w-0 text-sm">
            Required detail
            <select
              value={rule.field}
              onChange={(event) =>
                onChange(
                  rules.map((item, i) =>
                    i === index
                      ? {
                          ...item,
                          field: event.target.value as ProductDetailKey,
                        }
                      : item,
                  ),
                )
              }
              className="mt-1 block min-h-11 min-w-0 w-full rounded border p-2"
            >
              {fields.map((field) => (
                <option key={field.key} value={field.key}>
                  {field.label}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            Why sellers need to add it (at least 10 characters)
            <input
              value={rule.reason}
              onChange={(event) =>
                onChange(
                  rules.map((item, i) =>
                    i === index
                      ? { ...item, reason: event.target.value }
                      : item,
                  ),
                )
              }
              required
              minLength={10}
              maxLength={300}
              className="mt-1 block min-h-11 min-w-0 w-full rounded border p-2"
            />
          </label>
          <label className="min-w-0 text-sm">
            Applies when
            <select
              value={rule.when?.field ?? ''}
              onChange={(event) =>
                onChange(
                  rules.map((item, i) =>
                    i === index
                      ? {
                          ...item,
                          when: event.target.value
                            ? {
                                field: event.target.value as ProductDetailKey,
                                equals: 'yes',
                              }
                            : undefined,
                        }
                      : item,
                  ),
                )
              }
              className="mt-1 block min-h-11 min-w-0 w-full rounded border p-2"
            >
              <option value="">Always for this category</option>
              {fields
                .filter((field) => field.key !== rule.field)
                .map((field) => (
                  <option key={field.key} value={field.key}>
                    {field.label} has a specific value
                  </option>
                ))}
            </select>
          </label>
          {rule.when ? (
            <label className="text-sm">
              Matching value
              <input
                value={rule.when.equals}
                onChange={(event) =>
                  onChange(
                    rules.map((item, i) =>
                      i === index
                        ? {
                            ...item,
                            when: { ...item.when!, equals: event.target.value },
                          }
                        : item,
                    ),
                  )
                }
                required
                maxLength={100}
                className="mt-1 block min-h-11 min-w-0 w-full rounded border p-2"
              />
            </label>
          ) : null}
          <button
            type="button"
            onClick={() => onChange(rules.filter((_, i) => i !== index))}
            className="min-h-11 underline sm:col-span-2"
          >
            Remove this requirement
          </button>
        </div>
      ))}
      <button
        type="button"
        disabled={rules.length >= 40}
        onClick={() =>
          onChange([...rules, { field: 'specifications', reason: '' }])
        }
        className="min-h-11 rounded border px-4 py-2"
      >
        Add {ordering ? 'ordering' : 'publication'} requirement
      </button>
    </fieldset>
  );
}
function extraDetails(contract: CategoryContract) {
  return (
    contract.publicationRules.length +
    contract.orderingRules.length +
    contract.recommendedGroups.length +
    Object.keys(contract.labels).length
  );
}

export function CategoryPolicyManager({
  initial,
  requestedId,
}: {
  initial: Workspace | null;
  requestedId: string;
}) {
  const formId = useId();
  const [workspace, setWorkspace] = useState(initial);
  const [contract, setContract] = useState(() =>
    structuredClone(initial?.model.contract ?? empty()),
  );
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState('');
  const [uncertain, setUncertain] = useState(false),
    [stale, setStale] = useState(false);
  const pending = useRef<Record<string, unknown> | null>(null);
  const model = workspace?.model;
  const ready =
    model?.categoryId === requestedId &&
    (model.status === 'available' || model.status === 'unmapped');
  const unchanged = Boolean(
    model?.contract &&
    JSON.stringify(model.contract) === JSON.stringify(contract),
  );
  const custom = Boolean(
    extraDetails(contract) || contract.eligibilityRequirements.length,
  );
  const validReason = reason.trim().length >= 10 && !/[<>\p{Cc}]/u.test(reason);

  async function reload(published = false) {
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch(
        '/api/admin/category-contracts?categoryId=' +
          encodeURIComponent(requestedId),
      );
      const body = (await response.json()) as Workspace;
      if (
        !response.ok ||
        body?.model?.categoryId !== requestedId ||
        !Array.isArray(body.history) ||
        typeof body.productCount !== 'number' ||
        typeof body.draftCount !== 'number'
      )
        throw new Error();
      setWorkspace(body);
      setContract(structuredClone(body.model.contract ?? empty()));
      setReason('');
      setStale(false);
      if (published)
        setMessage(
          'Rules published. Staff can now review products in this category.',
        );
    } catch {
      setMessage(
        published
          ? 'Rules published. Reload to see the latest version.'
          : 'We couldn’t load these rules. Check your connection and try again.',
      );
      setStale(true);
    } finally {
      setBusy(false);
    }
  }
  async function publish() {
    if (busy || !ready || stale || unchanged || !validReason) return;
    const command = pending.current ?? {
      categoryId: requestedId,
      contract: structuredClone(contract),
      expectedRevision: model.revision === null ? null : String(model.revision),
      reason,
      requestId: crypto.randomUUID(),
    };
    pending.current = command;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/admin/category-contracts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(command),
      });
      const body = (await response.json()) as {
        error?: string;
        versionId?: string;
        revision?: number;
      };
      if (!response.ok) {
        if (response.status < 500 && ![408, 429].includes(response.status))
          pending.current = null;
        if (response.status === 409) setStale(true);
        throw new Error(
          body?.error ?? 'We couldn’t confirm that the rules were saved.',
        );
      }
      if (
        typeof body.versionId !== 'string' ||
        !body.versionId ||
        !Number.isSafeInteger(body.revision) ||
        body.revision! < 0
      )
        throw new Error('We couldn’t confirm that the rules were saved.');
      pending.current = null;
      setUncertain(false);
      await reload(true);
    } catch (error) {
      setMessage(
        error instanceof Error
          ? error.message
          : 'We couldn’t confirm that the rules were saved.',
      );
      setUncertain(Boolean(pending.current));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      id="category-policy"
      className="mt-5 scroll-mt-28 space-y-4 rounded-2xl border bg-card p-4 [overflow-wrap:anywhere] sm:p-6"
    >
      {!workspace || model?.categoryId !== requestedId ? (
        <>
          <p>
            We couldn’t open this category. Try again before making changes.
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => void reload()}
            className="admin-button"
          >
            Reload category
          </button>
        </>
      ) : (
        <>
          <h2 className="font-heading text-2xl">{model.name}</h2>
          {!ready ? (
            <p>
              This category is hidden or unavailable. Go back to Categories and
              check “Show in the shop and seller form” under Edit.
            </p>
          ) : (
            <form
              data-form-id="system.category-policy"
              onSubmit={(event) => {
                event.preventDefault();
                void publish();
              }}
              className="space-y-4"
            >
              <p className="text-sm leading-6">
                {model.status === 'unmapped'
                  ? 'Sellers can submit products now. A Super Admin sets the checks once before staff can publish them.'
                  : 'These rules are in place. Changes apply to the whole category.'}{' '}
                <span className="block text-muted-foreground">
                  {workspace.productCount}{' '}
                  {workspace.productCount === 1 ? 'product' : 'products'} ·{' '}
                  {workspace.draftCount} saved{' '}
                  {workspace.draftCount === 1 ? 'draft' : 'drafts'}
                </span>
              </p>
              <fieldset
                disabled={busy || uncertain || stale}
                className="min-w-0 space-y-4"
              >
                <div className="rounded-xl bg-muted/60 p-4 text-sm leading-6">
                  <h3 className="font-semibold">
                    Basic checks for every product
                  </h3>
                  <p>
                    Sellers give the name, category, description, price, photo,
                    pack contents and number of pieces. Items must be new.
                  </p>
                  <p className="mt-2">
                    Staff still review each product. Buyers can order only when
                    the shop can accept orders and stock is confirmed.
                  </p>
                </div>
                {contract.eligibilityRequirements.length > 0 && (
                  <p className="text-sm">
                    <strong>Proof still required</strong> ·{' '}
                    {contract.eligibilityRequirements.length} checks stay in
                    place. An authorized reviewer must check the evidence
                    separately.
                  </p>
                )}
                <details
                  key={model.versionId ?? 'new'}
                  open={Boolean(model.contract && extraDetails(model.contract))}
                  className="rounded-xl border px-3"
                >
                  <summary className="min-h-11 cursor-pointer py-3 font-semibold">
                    Extra details{' '}
                    {extraDetails(contract)
                      ? '(' + extraDetails(contract) + ')'
                      : '(optional)'}
                  </summary>
                  <div className="space-y-5 pb-4">
                    <p className="text-sm">
                      Suggestions help sellers fill out the form. Only add a
                      required detail if every matching product needs it.
                    </p>
                    <fieldset className="grid gap-2 sm:grid-cols-2">
                      <legend className="mb-2 font-semibold">
                        Suggestions for sellers (optional)
                      </legend>
                      {productDetailGroups.map((group) => (
                        <label
                          key={group.id}
                          className="flex min-h-11 items-center gap-2 text-sm"
                        >
                          <input
                            type="checkbox"
                            checked={contract.recommendedGroups.includes(
                              group.id,
                            )}
                            onChange={(event) =>
                              setContract({
                                ...contract,
                                recommendedGroups: event.target.checked
                                  ? [...contract.recommendedGroups, group.id]
                                  : contract.recommendedGroups.filter(
                                      (id) => id !== group.id,
                                    ),
                              })
                            }
                          />
                          {group.label}
                        </label>
                      ))}
                    </fieldset>
                    <details>
                      <summary className="cursor-pointer font-semibold">
                        Change field names for sellers
                      </summary>
                      <div className="mt-3 grid gap-3 sm:grid-cols-2">
                        {fields.map((field) => (
                          <label key={field.key} className="text-sm">
                            {field.label}
                            <input
                              value={contract.labels[field.key] ?? field.label}
                              onChange={(event) =>
                                setContract({
                                  ...contract,
                                  labels: {
                                    ...contract.labels,
                                    [field.key]: event.target.value,
                                  },
                                })
                              }
                              minLength={2}
                              maxLength={120}
                              className="mt-1 block min-h-11 w-full rounded border p-2"
                            />
                          </label>
                        ))}
                      </div>
                    </details>
                    <RuleRows
                      rules={contract.publicationRules}
                      onChange={(publicationRules) =>
                        setContract({ ...contract, publicationRules })
                      }
                    />
                    <RuleRows
                      ordering
                      rules={contract.orderingRules}
                      onChange={(orderingRules) =>
                        setContract({ ...contract, orderingRules })
                      }
                    />
                  </div>
                </details>
                {!unchanged ? (
                  <>
                    <div className="text-sm">
                      <label
                        htmlFor={formId + '-reason'}
                        className="font-semibold"
                      >
                        Why do these checks fit this category?
                      </label>
                      <p id={formId + '-help'} className="mt-1">
                        Write at least 10 characters on one line for the review
                        history.
                      </p>
                      <textarea
                        id={formId + '-reason'}
                        aria-describedby={formId + '-help'}
                        required
                        minLength={10}
                        maxLength={1000}
                        value={reason}
                        onChange={(event) => setReason(event.target.value)}
                        className="mt-2 block min-h-16 w-full rounded border p-3"
                      />
                      {reason && !validReason && (
                        <p role="alert">
                          Use at least 10 characters on one line. Leave out
                          angle brackets.
                        </p>
                      )}
                    </div>
                    <p className="text-sm">
                      These checks apply to the whole category. Existing
                      products, stock and orders stay unchanged.
                    </p>
                    <button
                      disabled={!validReason}
                      className="admin-primary min-h-11 rounded-lg px-4 py-2 font-semibold text-white disabled:opacity-60"
                    >
                      {busy
                        ? 'Saving…'
                        : custom
                          ? 'Publish category rules'
                          : 'Publish basic checks'}
                    </button>
                  </>
                ) : (
                  <p className="text-sm">No changes to publish.</p>
                )}
              </fieldset>
              {stale && (
                <div className="space-y-2">
                  <p>
                    To avoid replacing newer rules, load the latest version.
                    This will discard your unsaved edits.
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void reload()}
                    className="admin-button"
                  >
                    Discard edits and reload rules
                  </button>
                </div>
              )}
            </form>
          )}
        </>
      )}
      {message && <output className="block">{message}</output>}
      {uncertain && (
        <button
          type="button"
          disabled={busy}
          onClick={() => void publish()}
          className="admin-button min-h-11"
        >
          Retry the same request
        </button>
      )}
      {workspace && workspace.history.length > 0 && (
        <details>
          <summary className="min-h-11 cursor-pointer py-3 font-semibold">
            Review history
          </summary>
          <ol className="mt-3 space-y-2 text-sm">
            {workspace.history.map((version) => (
              <li key={version.id}>
                Version {version.version} ·{' '}
                {new Intl.DateTimeFormat('en-NP', {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                  timeZone: 'Asia/Kathmandu',
                }).format(version.createdAt)}{' '}
                Nepal time<p>{version.reason}</p>
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
