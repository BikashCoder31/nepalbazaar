'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';

// A confirmed request can finish before the rest of the record refreshes.
// This affects the label only. No decision rights come from the client.
type ConfirmedReview = 'under_review' | 'needs_changes';

const ReviewProgress = createContext<{
  sellerId: string;
  pendingStatus: ConfirmedReview | null;
  confirm: (next: ConfirmedReview) => void;
} | null>(null);

export function SellerReviewProgress({
  sellerId,
  status,
  children,
}: {
  sellerId: string;
  status: string;
  children: ReactNode;
}) {
  const [confirmed, setConfirmed] = useState<{
    from: string;
    next: ConfirmedReview;
  } | null>(null);
  const pendingStatus = confirmed?.from === status ? confirmed.next : null;
  // Clear the interim label when a fresh server record replaces the old
  // review. Leave the mounted form and any other drafts intact.
  if (confirmed && !pendingStatus) setConfirmed(null);
  return (
    <ReviewProgress.Provider
      value={{
        sellerId,
        pendingStatus,
        confirm: (next) => setConfirmed({ from: status, next }),
      }}
    >
      {children}
    </ReviewProgress.Provider>
  );
}

export function SellerReviewLabel({ status }: { status: string }) {
  const scope = useContext(ReviewProgress);
  if (scope?.pendingStatus === 'under_review' && status === 'Submitted')
    return 'Under review';
  if (scope?.pendingStatus === 'needs_changes' && status === 'Under review')
    return 'Needs changes';
  return status;
}

export function useSellerReviewProgress(sellerId: string) {
  const scope = useContext(ReviewProgress);
  return scope?.sellerId === sellerId ? scope : null;
}
