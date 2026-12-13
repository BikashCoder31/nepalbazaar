export class GiftCardConflictError extends Error {}
export const MAX_GIFT_PAISA = Number.MAX_SAFE_INTEGER;
export function parseGiftAmount(value: unknown): number {
  if (
    typeof value !== 'string' ||
    !/^\d{1,14}(?:\.\d{1,2})?$/.test(value.trim())
  )
    throw new GiftCardConflictError(
      'Enter a positive rupee amount with at most two decimal places.',
    );
  const [whole, fraction = ''] = value.trim().split('.');
  const paisa = BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, '0'));
  if (paisa < BigInt(1) || paisa > BigInt(MAX_GIFT_PAISA))
    throw new GiftCardConflictError('Amount exceeds the safe money range.');
  return Number(paisa);
}
