import { isPackedWeightGrams } from '../shipping/packed-weight';

// A correction changes the current product, never a frozen submission. Use the
// audit trail only to detect older drafts. Read grams from the product itself.
export async function newerPackedWeight(db: D1Database, draftId: string, savedAt: number) {
  const changed = await db.prepare(`SELECT l.product_id AS productId
    FROM product_publication_links l JOIN audit_logs a
      ON a.subject_type='product' AND a.subject_id=l.product_id
    WHERE l.draft_id=? AND a.action='product.packed_weight.corrected' AND a.created_at>=?
    LIMIT 1`).bind(draftId, savedAt).first<{ productId: string }>();
  if (!changed) return undefined;
  const product = await db.prepare('SELECT packed_weight_grams AS grams FROM products WHERE id=?')
    .bind(changed.productId).first<{ grams: number | null }>();
  return isPackedWeightGrams(product?.grams) ? product.grams : null;
}
