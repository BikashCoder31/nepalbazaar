export function UnverifiedDiscountNotice({ count, canOmit }: { count: number; canOmit: boolean }) {
  if (!count) return null;
  return <p className="text-sm text-muted-foreground">
    {canOmit
      ? `Approval leaves out ${count} unverified ${count === 1 ? 'discount' : 'discounts'}. Buyers see only the selling price for those choices. The seller doesn’t need to resubmit.`
      : 'Verify the prices before discount, or ask Super Admin to approve at the regular prices.'}
  </p>;
}
