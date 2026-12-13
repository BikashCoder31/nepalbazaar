'use client';

import { taskTime } from '@/lib/admin/task-time';
import { evaluateCategoryReadiness } from '@/lib/products/category-fields';
import type { getProductPublicationReview } from '@/lib/products/publication';

type Review = Awaited<ReturnType<typeof getProductPublicationReview>>;

export function PublishingChecks({
  view,
  canApproveAndPublish,
}: {
  view: Review;
  canApproveAndPublish: boolean;
}) {
  const snapshot = view.candidate.snapshot;
  const { availability, presentation } = view;
  const eligibility = evaluateCategoryReadiness(
    view.category,
    {
      ...snapshot.answers,
      price: snapshot.offers.offers.find((offer) => offer.included)?.price,
      coverImage: snapshot.mediaIds[0],
    },
    view.category.contract?.eligibilityRequirements,
  );
  const sellerUrl =
    '/admin/sellers/' + encodeURIComponent(view.sellerId) + '#seller-readiness';
  const ordering = view.canReview ? eligibility.ordering : [];
  const held =
    availability.staffWithdrawn ||
    availability.ownerWithdrawn ||
    availability.ownerPaused;
  const waiting =
    presentation.variantPricing === null ||
    !presentation.sellerCanPublish ||
    !view.inventoryMapped ||
    view.categoryChanged ||
    presentation.occasionsUnavailable;
  const shopChecks = view.canManageAvailability && !presentation.orders;
  if (
    !waiting &&
    !held &&
    !shopChecks &&
    !ordering.length &&
    (!view.canReview || canApproveAndPublish)
  )
    return null;
  return (
    <div className="space-y-1.5 rounded-xl border border-[#ebd6a8] bg-[#fff6e3] px-4 py-3 text-sm text-[#704109]">
      {view.categoryChanged && (
        <p>
          The category rules changed. Ask the seller to check the new rules and
          send the product again.
        </p>
      )}
      {presentation.occasionsUnavailable && (
        <p>
          A gift occasion is unavailable. Check the selection with the seller
          before approval.
        </p>
      )}
      {presentation.variantPricing === null && (
        <p>
          We could not check buyer prices. Refresh the product before
          publishing.
        </p>
      )}
      {!presentation.sellerCanPublish && (
        <p>
          This shop cannot publish yet. You can approve for later. Check shop
          approval and any restrictions first.
        </p>
      )}
      {!view.inventoryMapped && (
        <p>
          Match existing stock and orders to the new choices before publishing.
          You can approve for later.
        </p>
      )}
      {view.canReview && !canApproveAndPublish && (
        <p>
          Approval saves the review. A staff member with publishing access can
          publish it afterwards.
        </p>
      )}
      {held && (
        <p>
          Publishing will keep the current hold.{' '}
          {availability.staffWithdrawn && 'Staff have withdrawn the listing. '}
          {availability.ownerWithdrawn && 'The seller has withdrawn it. '}
          {availability.ownerPaused && 'The seller has paused orders.'}
        </p>
      )}
      {shopChecks && (
        <p>
          {presentation.orders === false
            ? 'This shop cannot take new orders yet.'
            : 'We could not check whether this shop can take orders.'}{' '}
          <a href={sellerUrl} className="font-semibold underline">
            Check seller requirements
          </a>
        </p>
      )}
      {!!ordering.length && (
        <p>
          Before customers can order, check these details.{' '}
          {ordering.map((item) => item.reason).join(' ')}
        </p>
      )}
    </div>
  );
}

const decisions: Record<string, string> = {
  approve_only: 'Approved for later',
  approve_and_publish: 'Approved and published',
  publish_approved: 'Published',
  request_changes: 'Changes requested',
  reject: 'Rejected',
};
export function PublicationHistory({ view }: { view: Review }) {
  if (!view.canReview) return null;
  return (
    <details className="rounded-xl border bg-white px-4">
      <summary className="cursor-pointer py-3 font-semibold">
        Review history · {view.presentation.history.length}
      </summary>
      <ol className="divide-y text-sm">
        {view.presentation.history.map((event, index) => (
          <li key={index} className="py-3">
            <strong>
              {decisions[event.action] ?? event.action.replaceAll('_', ' ')}
            </strong>
            <p>
              {event.actor} · {taskTime(event.at)}
            </p>
            <p className="whitespace-pre-wrap break-words text-muted-foreground">
              {event.reason}
            </p>
          </li>
        ))}
      </ol>
      {!view.presentation.history.length && (
        <p className="pb-4 text-sm">
          No decision has been recorded for this submission.
        </p>
      )}
    </details>
  );
}
