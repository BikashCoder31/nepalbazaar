/**
 * A checkout receipt can stand in for sign-in only on orders placed as a guest.
 * Check the current owner in the same statement as the read or write, including
 * when the browser still has a receipt from an older version of checkout.
 */
export function guestReceiptMatchSql(table: 'orders' | 'o' = 'orders'): string {
  return `(${table}.customer_id IS NULL AND ${table}.receipt_token_hash = ?)`;
}
