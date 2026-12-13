export const MANUAL_BANK_TRANSFER_WINDOW_MS = 60 * 60 * 1000;
export const LEGACY_MANUAL_BANK_TRANSFER_WINDOW_MS = 24 * MANUAL_BANK_TRANSFER_WINDOW_MS;
// The cutoff view uses this value for an open review without an automatic deadline.
export const MANUAL_PAYMENT_REVIEW_WITHOUT_DEADLINE = Number.MAX_SAFE_INTEGER;

/** Optional owner migration. Existing orders remain readable before it is applied. */
export async function manualPaymentReplacementStorageReady(db: D1Database) {
  try {
    await db.prepare('SELECT original_order_id,replacement_order_id,receipt_id FROM manual_payment_replacements WHERE 1=0').all();
    return true;
  } catch (error) {
    if (/no such table|doesn.t exist|unknown table/i.test(String(error))) return false;
    throw error;
  }
}
