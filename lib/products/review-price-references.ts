import { physicalOfferIdentity, type OfferMatrix } from './offer-contracts';

/** Read a choice's latest finding only for this shop, version and physical combination.
 * The caller separately checks the exact submitted price pair before displaying a discount.
 */
export async function reviewPriceReferences(
  db: D1Database,
  productId: string,
  sellerId: string,
  versionId: string,
  matrix: OfferMatrix,
) {
  const { results } = await db
    .prepare(`SELECT r.id,r.offer_id AS offerId,r.decision,r.selling_paisa AS sellingPaisa,
      r.compare_paisa AS comparePaisa,r.physical_json AS physicalIdentity
    FROM product_price_reference_reviews r
    JOIN products p ON p.id=r.product_id AND p.seller_id=r.seller_id
    WHERE r.product_id=? AND r.seller_id=? AND r.version_id=?
      AND NOT EXISTS(SELECT 1 FROM product_price_reference_reviews newer WHERE newer.product_id=r.product_id
        AND newer.version_id=r.version_id AND newer.offer_id=r.offer_id AND newer.review_revision>r.review_revision)`)
    .bind(productId, sellerId, versionId)
    .all<{
      id: string;
      offerId: string;
      decision: string;
      sellingPaisa: number;
      comparePaisa: number;
      physicalIdentity: string;
    }>();
  const choices = new Map(
    matrix.offers
      .filter((row) => row.included)
      .map((row) => [row.id, physicalOfferIdentity(row)]),
  );
  return results.flatMap(({ physicalIdentity, ...proof }) =>
    choices.get(proof.offerId) === physicalIdentity ? [proof] : [],
  );
}
