'use client';

import Image from 'next/image';
import { useState, type ReactNode } from 'react';
import { taskDuration, taskTime } from '@/lib/admin/task-time';
import { formatPaisaExact } from '@/lib/marketplace/money-display';
import { detailText } from '@/lib/products/category-fields';
import { unrelatedPhotoCorrection } from '@/lib/products/guided-product-steps';
import { offerPackedWeightGrams } from '@/lib/products/offer-contracts';
import {
  choiceContents,
  choiceOptions,
  submittedChoicePrice,
  verifiedPrice,
} from '@/lib/products/review-choices';
import type { getProductPublicationReview } from '@/lib/products/publication';

type Review = Awaited<ReturnType<typeof getProductPublicationReview>>;

const amount = (paisa: number | null) =>
  paisa === null
    ? 'Unavailable'
    : formatPaisaExact(paisa).replace(/^NPR /, '').replace(/\.00$/, '');
const panel = 'min-w-0 rounded-[17px] border border-[#e6dece] bg-white';

export function SubmissionSummary({
  view,
  caseId,
  actions,
  photoReview,
  compact = false,
  approved = false,
}: {
  view: Review;
  caseId: string;
  actions?: ReactNode;
  photoReview?: { note: string; onChange: (note: string) => void };
  compact?: boolean;
  approved?: boolean;
}) {
  const snapshot = view.candidate.snapshot;
  const {
    answers,
    mediaIds,
    offers: { axes, offers },
  } = snapshot;
  const included = offers.filter((row) => row.included);
  const photos = mediaIds.filter((id) =>
    view.uploads.some(
      (upload) => upload.id === id && upload.mimeType.startsWith('image/'),
    ),
  );
  const [selected, choose] = useState<string>();
  const photo = selected && photos.includes(selected) ? selected : photos[0];
  const photoNumber = photos.indexOf(photo) + 1;
  const correction = unrelatedPhotoCorrection(photoNumber);
  const hasCorrection = photoReview?.note.split('\n').includes(correction);
  const nextNote = hasCorrection ? photoReview?.note.split('\n').filter(line => line !== correction).join('\n') ?? ''
    : [photoReview?.note, correction].filter(Boolean).join('\n');
  const image = (id: string) =>
    '/api/seller/product-intakes/media/' +
    encodeURIComponent(id) +
    '?caseId=' +
    encodeURIComponent(caseId);
  const title = detailText(answers, 'nameEn') || 'Submitted product';
  const days = detailText(answers, 'preparationDays');
  const {
    sellerName,
    submittedAt,
    dueAt,
    observedAt,
    variantPricing,
    occasionNames,
  } = view.presentation;
  const published = view.currentVersionId === view.candidate.versionId;
  const listing = view.presentation.listing;
  const status = published
    ? 'Published'
    : view.caseState === 'waiting_seller'
      ? 'With the seller'
      : view.caseState === 'resolved'
        ? 'Closed'
        : view.approvedDecisionId
          ? 'Approved'
          : 'Waiting for review';
  const omit =
    approved || published ? view.approvedOmittedDiscountOfferIds : [];
  const stockByOffer = new Map(view.operationalStock?.map(stock => [stock.offerId, stock]));
  const sellable = included.filter(row => !row.browseOnly);
  const firstStockReady = view.canReview && view.inventoryMapped && !view.currentVersionId
    && view.pendingVersionId === view.candidate.versionId && sellable.length > 0
    && sellable.every(row => {
      const stock = stockByOffer.get(row.id);
      return stock && stock.revision !== null && !stock.needsReconfirmation;
    });
  const reported = included.filter(
    (offer) => offer.stockIntent.trim() !== '',
  ).length;
  const discounts = included.filter((offer) => offer.compareAt);
  const shown = discounts.filter((offer) => {
    const oldPrice = verifiedPrice(offer, view.priceReferences);
    const price = submittedChoicePrice(offer, answers, variantPricing).buyer;
    return (
      !omit.includes(offer.id) &&
      oldPrice !== null &&
      price !== null &&
      oldPrice > price
    );
  }).length;
  return (
    <div className="@container min-w-0 space-y-3 [overflow-wrap:anywhere]">
      <div
        className={
          panel +
          ' flex min-w-0 flex-wrap items-center ' +
          (compact ? 'gap-3 px-3 py-2' : 'gap-4 p-4 @xl:gap-6 @xl:p-[22px]')
        }
      >
        {photo && (
          <a
            href={image(photo)}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open full-size photo in a new tab"
            className="block shrink-0"
          >
            <Image
              alt={title}
              src={image(photo)}
              unoptimized
              width={158}
              height={145}
              data-media-mode="contain"
              className={
                'rounded-xl bg-[#f8f5ee] object-contain ' +
                (compact ? 'size-20' : 'h-32 w-32 @xl:h-[145px] @xl:w-[158px]')
              }
            />
          </a>
        )}
        <div className="min-w-[min(100%,13rem)] flex-1 space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-heading text-2xl font-semibold">{title}</h2>
            <span className="rounded-full bg-[#fcf0d2] px-3 py-1 text-xs font-semibold text-[#804912]">
              {status}
            </span>
          </div>
          {view.canManageAvailability && view.currentVersionId && (
            <div className="space-y-1 text-sm">
              <p className="font-semibold">{!published && 'Current listing · '}{!listing ? 'Check order status below'
                : !listing.visible ? 'Hidden from shoppers' : listing.canOrder
                  ? 'Visible to shoppers · Open for orders' : 'Visible to shoppers · Orders on hold'}</p>
              {listing && listing.unchecked > 0 && <p>Seller · Check stock for {listing.unchecked} {listing.unchecked === 1 ? 'option' : 'options'}.</p>}
              {view.presentation.orders === false && <p>Staff · <a className="underline" href={'/admin/sellers/' + encodeURIComponent(view.sellerId) + '#seller-readiness'}>Check what the shop needs to take orders</a>.</p>}
              {listing && !listing.canOrder && <a className="inline-block py-2 font-semibold underline" href="#current-order-checks">See stock and order checks</a>}
            </div>
          )}
          <p className="text-sm text-muted-foreground">
            {[
              sellerName,
              view.category.name,
              days && 'Ready in ' + days + (days === '1' ? ' day' : ' days'),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {!compact && (
            <p className="whitespace-pre-line text-sm">
              {detailText(answers, 'descriptionEn')}
            </p>
          )}
          {occasionNames.length > 0 && (
            <p className="text-sm">
              Gift occasions · {occasionNames.join(', ')}
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            Submitted {taskTime(submittedAt)}
            {dueAt !== null && (
              <span
                className={
                  'block font-semibold ' +
                  (dueAt <= observedAt ? 'text-[#a62330]' : '')
                }
              >
                Due {taskTime(dueAt)} ·{' '}
                {taskDuration(Math.abs(observedAt - dueAt))}{' '}
                {dueAt <= observedAt ? 'overdue' : 'left'}
              </span>
            )}
          </p>
          {photos.length > 1 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {photos.map((id, index) => {
                const linked = included.filter((row) => row.mediaId === id);
                const distinct = axes
                  .flatMap((axis) => {
                    const values = new Set(
                      linked.map((row) => row.selection[axis.id]),
                    );
                    return values.size === 1
                      ? [
                          axis.values.find((value) => values.has(value.id))
                            ?.label,
                        ]
                      : [];
                  })
                  .filter(Boolean)
                  .join(' · ');
                return (
                  <button
                    type="button"
                    key={id}
                    aria-pressed={id === photo}
                    onClick={() => choose(id)}
                    className="flex min-h-11 max-w-full items-center gap-2 rounded-lg border p-1 pr-2 text-sm aria-pressed:border-[#14213d] aria-pressed:bg-[#f8f5ee]"
                  >
                    <Image
                      alt=""
                      src={image(id)}
                      width={30}
                      height={30}
                      data-media-mode="cover" className="size-[30px] rounded-md object-cover"
                      unoptimized
                    />
                    {distinct ||
                      (index === 0 ? 'Cover' : 'Photo ' + (index + 1))}
                  </button>
                );
              })}
            </div>
          )}
          {photo && view.canReview && photoReview && <details className="text-sm">
            <summary className="min-h-11 cursor-pointer py-3 font-semibold">Does photo {photoNumber} show a different product?</summary>
            <p>{correction}</p>
            <button type="button" className="min-h-11 font-semibold underline disabled:opacity-50"
              disabled={nextNote.length > 1000} aria-pressed={hasCorrection}
              onClick={() => photoReview.onChange(nextNote)}>
              {hasCorrection ? 'Remove from review note' : 'Add to review note'}
            </button>
            <p>{nextNote.length > 1000 ? 'Shorten your review note first.' :
              'Check the note, then ask for changes below. Nothing is sent yet.'}</p>
          </details>}
        </div>
      </div>
      <section className={panel}>
        <div className={'flex flex-wrap items-center justify-between gap-2 border-b ' +
          (compact ? 'px-3 py-2' : 'px-4 py-3 @xl:px-[22px]')}>
          <h3 className="font-heading text-xl font-semibold">
            {included.length > 1
              ? 'All ' + included.length + ' choices'
              : 'Price & stock'}
          </h3>
          <p className="text-sm text-muted-foreground">
            {view.canReview && included.length > 1 && (
              <span className="block">
                {reported} {reported === 1 ? 'choice' : 'choices'} with stock
                submitted
              </span>
            )}
            Prices in NPR per choice
          </p>
        </div>
        {firstStockReady && (
          <p className="bg-[#DFECE4] px-3 py-2 text-sm text-[#236548]">
            Stock confirmed. Publishing uses the latest counts. The seller only needs to update them if they change.
          </p>
        )}
        <table
          aria-label="Price and stock for each choice"
          className="block w-full text-sm tabular-nums @3xl:table @3xl:table-fixed"
        >
          <thead className="sr-only bg-[#fffdfa] text-left text-xs @3xl:not-sr-only @3xl:table-header-group">
            <tr>
              {[
                ...(axes.length ? axes.map((axis) => axis.label) : ['Choice']),
                'Pack',
                ...(view.canReview ? ['Submitted stock'] : []),
                'Seller’s price',
                'Hastabazaar adds',
                'Buyer pays',
              ].map((label, index) => (
                <th
                  scope="col"
                  key={index}
                  className="sticky top-[76px] z-[1] border-b bg-[#fffdfa] px-2 py-2 first:pl-4 last:bg-[#f4f8f5] last:text-[#19543f]"
                >
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="block divide-y @3xl:table-row-group">
            {included.map((row) => {
              const grams = offerPackedWeightGrams(row, snapshot.packedWeightGrams);
              const stock = stockByOffer.get(row.id);
              const prices = submittedChoicePrice(row, answers, variantPricing);
              const reference = omit.includes(row.id)
                ? null
                : verifiedPrice(row, view.priceReferences);
              const options = axes.length
                ? choiceOptions(row, axes)
                : [
                    {
                      id: 'single',
                      name: 'Choice',
                      value: detailText(answers, 'unitContents') || title,
                    },
                  ];
              const rowPhoto =
                row.mediaId && photos.includes(row.mediaId)
                  ? row.mediaId
                  : null;
              return (
                <tr
                  key={row.id}
                  className={'grid grid-cols-3 items-center @3xl:table-row ' +
                    (compact ? 'p-2 [&>td]:p-1' : 'gap-y-1 px-3 py-2 [&>td]:px-2 [&>td]:py-1.5')}
                >
                  {options.map((option, index) => (
                    <td
                      key={option.id}
                      className={compact && options.length === 1
                        ? 'col-span-2 font-semibold @3xl:first:pl-4'
                        : 'col-span-full font-semibold first:pl-4'}
                    >
                      <span className="@3xl:hidden">{option.name} · </span>
                      {index === 0 && rowPhoto && photos.length > 1 ? (
                        <button
                          type="button"
                          aria-label={
                            'View photo for ' +
                            options.map((entry) => entry.value).join(' ')
                          }
                          onClick={() => choose(rowPhoto)}
                          className="inline-flex max-w-full items-center gap-2 rounded-md text-left hover:underline"
                        >
                          <Image
                            alt=""
                            src={image(rowPhoto)}
                            width={30}
                            height={30}
                            data-media-mode="contain" className="size-[30px] rounded-md object-contain"
                            unoptimized
                          />
                          {option.value}
                        </button>
                      ) : (
                        option.value
                      )}
                    </td>
                  ))}
                  <td className={compact ? (options.length === 1 ? 'col-span-1' : 'col-span-full') : 'col-span-2'}>
                    {choiceContents(row)}
                    {grams !== null && <small className="block">Packed · {grams} g ({grams / 1000} kg)</small>}
                    {row.browseOnly && (
                      <small className="block text-muted-foreground">
                        Browse only
                      </small>
                    )}
                  </td>
                  {view.canReview && (
                    <td className={compact ? 'col-span-full' : undefined}>
                      <span className={compact ? 'text-xs @3xl:hidden' : 'block text-xs @3xl:hidden'}>
                        Submitted stock{' '}
                      </span>
                      {row.stockIntent || 'Not provided'}
                      {!row.browseOnly && <small className={compact ? 'ml-3 inline-block text-muted-foreground @3xl:ml-0 @3xl:block' : 'block text-muted-foreground'}>
                        {!stock || stock.needsReconfirmation || stock.revision === null
                          ? 'Waiting for the seller to confirm'
                          : 'Confirmed · ' + stock.available + (stock.reserved ? ' · Reserved · ' + stock.reserved : '') + (stock.paused ? ' · Paused' : '')}
                      </small>}
                    </td>
                  )}
                  <td className="col-start-1">
                    <span className="block text-xs @3xl:hidden">
                      Seller’s price
                    </span>
                    {amount(prices.seller)}
                  </td>
                  <td className="text-muted-foreground">
                    <span className="block text-xs @3xl:hidden">
                      Hastabazaar adds
                    </span>
                    {prices.added === null
                      ? 'Unavailable'
                      : '+' + amount(prices.added)}
                  </td>
                  <td className="bg-[#f4f8f5] font-bold text-[#19543f]">
                    <span className="block text-xs font-medium @3xl:hidden">
                      Buyer pays
                    </span>
                    {reference !== null &&
                      prices.buyer !== null &&
                      reference > prices.buyer && (
                        <s className="mr-1 text-xs font-normal text-muted-foreground">
                          {amount(reference)}
                        </s>
                      )}
                    {amount(prices.buyer)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {variantPricing === null && (
          <p className="p-3 text-sm text-[#a62330]">
            Buyer prices are unavailable. Refresh before approving the listing.
          </p>
        )}
        {!!discounts.length && (
          <div
            className={'space-y-1 rounded-b-[17px] border-t bg-[#edf2fa] text-sm text-[#1e3566] ' +
              (compact ? 'px-3 py-2' : 'p-4')}
            aria-live="polite"
          >
            <strong>
              {shown
                ? 'Discounts shown on ' +
                  shown +
                  ' of ' +
                  discounts.length +
                  (discounts.length === 1 ? ' choice' : ' choices')
                : 'No discount shown'}
            </strong>
            {actions ?? (
              <p>
                Buyers see an old price only when it is verified and higher than
                the current buyer price.
              </p>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
