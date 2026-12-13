'use client';

import { useState, type ReactNode } from 'react';
import { taskTime } from '@/lib/admin/task-time';
import { parseNepalDateTime } from '@/lib/commission/rates';
import { formatPaisaExact } from '@/lib/marketplace/money-display';
import {
  offerMoney,
  physicalOfferIdentity,
} from '@/lib/products/offer-contracts';
import {
  choiceLabel,
  submittedChoicePrice,
  verifiedPrice,
} from '@/lib/products/review-choices';
import type { getProductPublicationReview } from '@/lib/products/publication';

type Review = Awaited<ReturnType<typeof getProductPublicationReview>>;
const field = 'min-h-11 min-w-0 w-full rounded-lg border bg-white p-2.5';
const tick = 'mt-0.5 size-5 shrink-0 accent-[#14213d]';
const label = 'grid min-w-0 gap-1.5 text-sm';
function inputDate(value: string) {
  try {
    return parseNepalDateTime(value);
  } catch {
    return null;
  }
}

export function DiscountReview({
  view,
  reason,
  caseId,
  save,
  priceHistory,
}: {
  view: Review;
  reason: string;
  caseId: string;
  save?: (payload: Record<string, unknown>) => Promise<void>;
  priceHistory: ReactNode;
}) {
  const [offerId, select] = useState('');
  const [decision, setDecision] = useState<'approved' | 'suppressed'>(
    'approved',
  );
  const [kind, setKind] = useState<
    | 'external_offer'
    | 'historical_order'
    | 'review_finding'
    | 'platform_orderable'
  >('external_offer');
  const [reference, setReference] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [same, setSame] = useState(false);
  const [observedId, setObserved] = useState('');
  const [checkedThrough, setCheckedThrough] = useState('');
  const [basis, setBasis] = useState('');
  const snapshot = view.candidate.snapshot;
  const matrix = snapshot.offers;
  const claims = matrix.offers.filter((row) => row.included && row.compareAt);
  const choice = claims.find((offer) => offer.id === offerId) ?? claims[0];
  if (!choice) return null;
  const findings = view.presentation.discountHistory.filter(
    (item) => item.offerId === choice.id,
  );
  const history = view.priceHistory.filter((row) => row.offerId === choice.id);
  const fingerprint = history.map((row) => row.id).join('|');
  const previous = offerMoney(choice.compareAt);
  const { buyer } = submittedChoicePrice(
    choice,
    snapshot.answers,
    view.presentation.variantPricing,
  );
  const observations = history.filter(
    (row) =>
      row.sellingPaisa === previous &&
      row.physicalIdentity === physicalOfferIdentity(choice) &&
      row.scope === view.presentation.priceScope,
  );
  const observation = observations.find((row) => row.id === observedId);
  const historyChecked = Boolean(
    checkedThrough && fingerprint === checkedThrough,
  );
  const start = inputDate(from);
  const end = inputDate(to);
  const conflict = start !== null && end !== null && end < start;
  const eligible =
    reason.trim().length >= 10 &&
    (kind === 'platform_orderable'
      ? Boolean(
          observation && same && historyChecked && basis.trim().length >= 10,
        )
      : reference.trim().length >= 4 &&
        (kind === 'review_finding' ||
          (start !== null && end !== null && !conflict && same)));

  function resetProof() {
    setSame(false);
    setObserved('');
    setCheckedThrough('');
    setBasis('');
    setReference('');
    setFrom('');
    setTo('');
  }

  function submit() {
    if (!eligible || !save) return;
    const recorded = kind === 'platform_orderable';
    void save({
      action: 'price_reference',
      requestId: crypto.randomUUID(),
      expectedRevision: String(view.offerRevision),
      caseId,
      versionId: view.candidate.versionId,
      expectedCaseRevision: String(view.caseRevision),
      offerId: choice.id,
      decision,
      reason,
      evidence: {
        kind,
        reference: recorded ? observation?.id : reference,
        ...(recorded
          ? {
              checkedPriceHistory: historyChecked,
              historyBasis: basis,
              historyThroughId: history[0]?.id,
              historyCount: history.length,
            }
          : {}),
        offeredFrom:
          kind === 'review_finding'
            ? null
            : recorded
              ? observation?.observedAt
              : start,
        offeredTo:
          kind === 'review_finding'
            ? null
            : recorded
              ? observation?.observedAt
              : end,
        checkedSameSellerOffer: kind === 'review_finding' ? false : same,
      },
    });
  }

  return (
    <details className="scroll-mt-28 rounded-xl border bg-white px-4">
      <summary className="min-h-11 cursor-pointer py-3 font-semibold">
        {save ? 'Check a discount' : 'View discounts'}
      </summary>
      <div
        id="original-price-evidence"
        className="scroll-mt-36 space-y-4 pb-4 text-sm [overflow-wrap:anywhere]"
      >
        <h3 className="font-semibold">Review prices before discount</h3>
        <p>
          Check the old price for this shop and the exact choice. Use dated
          proof. Unverified prices stay hidden when a Super Admin approves the
          product.
        </p>
        <ul
          className="max-h-64 divide-y overflow-y-auto rounded-xl border"
          aria-label="Discounts by choice"
        >
          {claims.map((row) => {
            const verified = verifiedPrice(row, view.priceReferences);
            const result = view.priceReferences.find(
              (item) => item.offerId === row.id,
            )?.decision;
            const price = submittedChoicePrice(
              row,
              snapshot.answers,
              view.presentation.variantPricing,
            ).buyer;
            return (
              <li key={row.id}>
                <button
                  className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 p-3 text-left aria-pressed:bg-[#eaf0f9]"
                  type="button"
                  aria-pressed={row.id === choice.id}
                  onClick={() => {
                    if (row.id !== choice.id) {
                      select(row.id);
                      resetProof();
                    }
                  }}
                >
                  <span>
                    <b>{choiceLabel(row, matrix.axes)}</b>
                    <span className="block text-muted-foreground">
                      Old price NPR {row.compareAt} · Buyer pays{' '}
                      {price === null ? 'unknown' : formatPaisaExact(price)}
                    </span>
                  </span>
                  <span>
                    {!save &&
                    view.approvedOmittedDiscountOfferIds.includes(row.id)
                      ? 'Omitted on approval'
                      : verified !== null
                        ? price !== null && verified > price
                          ? 'Verified'
                          : 'Verified · no saving'
                        : result === 'suppressed'
                          ? 'Not supported'
                          : 'Not verified'}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        {!!findings.length && (
          <section
            className="space-y-2"
            aria-label="Previous checks for this choice"
          >
            <h4 className="font-semibold">Previous checks for this choice</h4>
            <ol className="max-h-48 divide-y overflow-y-auto rounded-lg border px-3">
              {findings.map((item) => (
                <li key={item.id} className="py-2">
                  <p>
                    <strong>
                      {item.decision === 'approved'
                        ? 'Verified'
                        : 'Not supported'}
                    </strong>{' '}
                    · {item.actor} · {taskTime(item.at)}
                  </p>
                  {item.start !== null && item.end !== null && (
                    <p>
                      {item.source === 'platform_orderable'
                        ? 'Recorded price'
                        : item.source === 'historical_order'
                          ? 'Delivered order'
                          : 'Seller’s offer'}{' '}
                      · {taskTime(item.start)}
                      {item.start !== item.end && ' to ' + taskTime(item.end)}
                    </p>
                  )}
                  <p className="whitespace-pre-wrap text-muted-foreground">
                    {item.reason}
                  </p>
                </li>
              ))}
            </ol>
          </section>
        )}
        {priceHistory}
        {save && (
          <>
            <label className={label}>
              Choice to check
              <select
                className={field}
                value={choice.id}
                onChange={(event) => {
                  select(event.target.value);
                  resetProof();
                }}
              >
                {claims.map((row, index) => (
                  <option key={row.id} value={row.id}>
                    {index + 1}. {choiceLabel(row, matrix.axes)}
                  </option>
                ))}
              </select>
            </label>
            {previous !== null && buyer !== null && (
              <p className="rounded-lg bg-[#f8f5ee] p-3">
                {previous > buyer
                  ? 'Possible saving · ' + formatPaisaExact(previous - buyer)
                  : 'The old price is at or below the buyer price. Shoppers will see no discount.'}
              </p>
            )}
            <label className={label}>
              Can you confirm the old price?
              <select
                className={field}
                value={decision}
                onChange={(event) => {
                  const value =
                    event.target.value === 'approved'
                      ? 'approved'
                      : 'suppressed';
                  setDecision(value);
                  setKind(
                    value === 'suppressed'
                      ? 'review_finding'
                      : 'external_offer',
                  );
                  resetProof();
                }}
              >
                <option value="approved">I have proof of this old price</option>
                <option value="suppressed">
                  The old price is not supported
                </option>
              </select>
            </label>
            {decision === 'approved' && (
              <label className={label}>
                Where did you check?
                <select
                  className={field}
                  value={kind}
                  onChange={(event) => {
                    setKind(event.target.value as typeof kind);
                    resetProof();
                  }}
                >
                  <option value="platform_orderable">
                    Recorded price when buyers could order
                  </option>
                  <option value="external_offer">
                    Dated offer from this seller
                  </option>
                  <option value="historical_order">
                    Delivered order for this exact choice
                  </option>
                </select>
              </label>
            )}
            {kind !== 'platform_orderable' && (
              <label className={label}>
                Where did you find this information?
                {kind === 'historical_order' && (
                  <span>Enter the delivered order item ID.</span>
                )}
                <textarea
                  className={field}
                  maxLength={1000}
                  value={reference}
                  onChange={(event) => setReference(event.target.value)}
                />
              </label>
            )}
            {kind === 'platform_orderable' && (
              <>
                <label className={label}>
                  Recorded observation
                  <select
                    className={field}
                    value={observation?.id ?? ''}
                    onChange={(event) => {
                      setObserved(event.target.value);
                      setSame(false);
                      setCheckedThrough('');
                    }}
                  >
                    <option value="">Choose a matching price</option>
                    {observations.map((row) => (
                      <option key={row.id} value={row.id}>
                        {formatPaisaExact(row.sellingPaisa)} ·{' '}
                        {taskTime(row.observedAt)}
                      </option>
                    ))}
                  </select>
                </label>
                {observations.length === 0 && (
                  <p>No recorded price matches this exact choice and pack.</p>
                )}
                {history.length > 0 && (
                  <ol
                    className="max-h-44 overflow-auto rounded-lg border p-3"
                    aria-label="Price history, most recent first"
                  >
                    {history.map((row) => (
                      <li key={row.id}>
                        {formatPaisaExact(row.sellingPaisa)} ·{' '}
                        {taskTime(row.observedAt)}
                        {!observations.includes(row) &&
                          ' · Different price or choice'}
                      </li>
                    ))}
                  </ol>
                )}
                <label className="flex gap-3">
                  <input
                    type="checkbox"
                    className={tick}
                    checked={same}
                    onChange={(event) => setSame(event.target.checked)}
                  />
                  I checked the seller, choice, condition, pack and old price.
                </label>
                <label className="flex gap-3">
                  <input
                    type="checkbox"
                    className={tick}
                    checked={historyChecked}
                    onChange={(event) =>
                      setCheckedThrough(event.target.checked ? fingerprint : '')
                    }
                  />
                  I checked later prices and looked for temporary price
                  increases.
                </label>
                <label className={label}>
                  Why this recorded price supports the discount
                  <textarea
                    className={field}
                    maxLength={1000}
                    value={basis}
                    onChange={(event) => setBasis(event.target.value)}
                  />
                </label>
              </>
            )}
            {kind !== 'review_finding' && kind !== 'platform_orderable' && (
              <>
                <div className="grid min-w-0 gap-3 sm:grid-cols-2">
                  <label className={label}>
                    Offer shown from (Nepal time)
                    <input
                      type="datetime-local"
                      className={field}
                      value={from}
                      onChange={(event) => setFrom(event.target.value)}
                    />
                  </label>
                  <label className={label}>
                    Offer shown until (Nepal time)
                    <input
                      type="datetime-local"
                      className={field}
                      value={to}
                      onChange={(event) => setTo(event.target.value)}
                    />
                  </label>
                </div>
                {conflict && (
                  <p role="alert">The end must be on or after the start.</p>
                )}
                <label className="flex gap-3">
                  <input
                    type="checkbox"
                    className={tick}
                    checked={same}
                    onChange={(event) => setSame(event.target.checked)}
                  />
                  I checked the same seller, product, choice, pack and old
                  price.
                </label>
              </>
            )}
            {reason.trim().length < 10 && (
              <p>
                Add a review note of at least 10 characters to save the
                evidence.
              </p>
            )}
            <button
              type="button"
              className="admin-button disabled:opacity-50"
              disabled={!eligible}
              onClick={submit}
            >
              Save discount check
            </button>
          </>
        )}
      </div>
    </details>
  );
}
