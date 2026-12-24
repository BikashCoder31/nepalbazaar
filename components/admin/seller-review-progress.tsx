'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';

// A confirmed request can finish before the rest of the record refreshes.
// This affects the label only. No decision rights come from the client.
const ReviewProgress = createContext<{
  sellerId: string;
  requested: boolean;
  confirm: () => void;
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
  const [confirmedAt, setConfirmedAt] = useState<string | null>(null);
  const requested = confirmedAt === status;
  // Clear the interim label when a fresh server record replaces the old
  // review. Leave the mounted form and any other drafts intact.
  if (confirmedAt !== null && !requested) setConfirmedAt(null);
  return (
    <ReviewProgress.Provider
      value={{ sellerId, requested, confirm: () => setConfirmedAt(status) }}
    >
      {children}
    </ReviewProgress.Provider>
  );
}

export function SellerReviewLabel({ status }: { status: string }) {
  const scope = useContext(ReviewProgress);
  return scope?.requested && status === 'Under review'
    ? 'Needs changes'
    : status;
}

export function useSellerCorrection(sellerId: string) {
  const scope = useContext(ReviewProgress);
  return scope?.sellerId === sellerId ? scope : null;
}
