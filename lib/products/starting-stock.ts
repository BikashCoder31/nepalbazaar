import { commandReceipt, type CommandContext } from '../workflows/contracts';
import { initialStockPlan, maximumStockCount, physicalOfferIdentity, type OfferDraft, type OfferMatrix } from './offer-contracts';
import { startingStockStatements } from './offer-inventory';
import { offerAuthority, offerGuard, OfferError } from './offer-support';

const unchanged = `EXISTS (
  SELECT 1 FROM product_publication_heads h
  JOIN product_publication_candidates c ON c.id=h.current_version_id AND c.product_id=h.product_id
  JOIN products p ON p.id=h.product_id
  WHERE h.product_id=? AND c.id=? AND c.base_version_id IS NULL AND h.current_publication_id IS NOT NULL
    AND c.offer_version_id=? AND p.status='published' AND p.inventory_quantity=0
    AND NOT EXISTS (SELECT 1 FROM product_offer_identities i JOIN offer_stock s ON s.offer_id=i.id
      WHERE i.product_id=p.id)
    AND NOT EXISTS (SELECT 1 FROM product_offer_identities i JOIN offer_stock_events e ON e.offer_id=i.id
      WHERE i.product_id=p.id)
    AND NOT EXISTS (SELECT 1 FROM product_offer_current o WHERE o.product_id=p.id AND o.version_id<>c.offer_version_id)
    AND (SELECT COUNT(*) FROM product_offer_current o WHERE o.product_id=p.id)=?
)`;

// Only the first published offer set can supply a group of suggested counts.
// An edit, allocation, reservation or shared physical pool needs individual review.
export async function readStartingStock(db: D1Database, productId: string, publicVersionId: string) {
  const rows = (await db.prepare(`SELECT o.offer_id AS id, o.offer_json AS offer, o.version_id AS versionId
    FROM product_offer_current o WHERE o.product_id=? ORDER BY o.offer_id`)
    .bind(productId).all<{ id: string; offer: string; versionId: string }>()).results;
  if (rows.length < 2 || rows.length > 100) return null;
  const versionId = rows[0].versionId;
  const values = [productId, publicVersionId, versionId, rows.length];
  if (!await db.prepare('SELECT 1 WHERE ' + unchanged).bind(...values).first()) return null;
  const saved = await db.prepare('SELECT matrix_json AS matrix FROM product_offer_versions WHERE product_id=? AND id=?')
    .bind(productId, versionId).first<{ matrix: string }>();
  if (!saved) return null;
  const matrix = JSON.parse(saved.matrix) as OfferMatrix;
  const current = new Map(rows.map(row => [row.id, JSON.parse(row.offer) as OfferDraft]));
  const included = matrix.offers.filter(item => item.included);
  if (included.length !== rows.length || included.some(item => {
    const offer = current.get(item.id);
    return !offer || offer.id !== item.id || !offer.included || item.browseOnly !== offer.browseOnly ||
      physicalOfferIdentity(item) !== physicalOfferIdentity(offer) || offer.stockIntent !== item.stockIntent;
  })) return null;
  const families = included.map(item => item.stockFamilyKey.trim().normalize('NFKC').toLowerCase());
  if (new Set(families).size !== included.length) return null;
  const counts = initialStockPlan(matrix);
  if (!counts || counts.length < 2 || new Set(counts.map(item => item.offerId)).size !== counts.length) return null;
  return { counts, values };
}

type Input = { productId: string; publicVersionId: string; counts: unknown; independentStockConfirmed: boolean };
type Result = { productId: string; publicVersionId: string; confirmed: number };
const changed = 'Stock or the product has changed. Refresh stock and check the latest numbers.';

export async function confirmStartingStock(db: D1Database, ctx: CommandContext, input: Input, beforeWrite?: () => void) {
  const { productId, publicVersionId, counts } = input;
  if (ctx.expectedRevision !== null || input.independentStockConfirmed !== true ||
    !Array.isArray(counts) || counts.length < 2 || counts.length > 100) {
    throw new OfferError('Check each count and confirm you counted every item only once.', 400);
  }
  const authority = await offerAuthority(db, ctx.actorId, productId);
  const source = { action: 'product.availability.confirm_starting_stock', subjectType: 'product', subjectId: productId };
  const receipt = await commandReceipt(db, ctx, source, input);
  if (receipt.replayed) return receipt.result as Result;
  const saved = await readStartingStock(db, productId, publicVersionId);
  if (!saved || saved.counts.length !== counts.length) throw new OfferError(changed);
  const checked = saved.counts.map(({ offerId }, index) => {
    const row = counts[index];
    if (!row || row.offerId !== offerId || Object.keys(row).length !== 2 ||
      !Number.isSafeInteger(row.available) || row.available < 0 || row.available > maximumStockCount) {
      throw new OfferError('Check the number for each option. Use whole numbers, including 0 for sold out.', 400);
    }
    return { offerId, available: row.available as number };
  });
  const result = { productId, publicVersionId, confirmed: checked.length };
  beforeWrite?.();
  try {
    await db.batch([
      db.prepare('UPDATE products SET updated_at=updated_at WHERE id=?').bind(productId),
      ...authority, ...offerGuard(db, unchanged, saved.values),
      ...startingStockStatements(db, ctx, productId, checked, 'published'),
      receipt.insert(result),
    ]);
  } catch (error) {
    const retry = await commandReceipt(db, ctx, source, input);
    if (retry.replayed) return retry.result as Result;
    if (/constraint|guard|conflict/i.test(String(error))) throw new OfferError(changed);
    throw new OfferError('We could not check whether your counts were saved. Check the result before trying again.', 503);
  }
  return result;
}
