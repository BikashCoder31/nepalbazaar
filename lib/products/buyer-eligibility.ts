import { companySaleTarget, currentCompanySaleSql } from '../checkout/company-sale-sql';
import { publicProductEligibility } from './eligibility';

/** Only pass the customer ID resolved by the server. A cart cookie is not a buyer. */
export function isCompanyBuyer(productId: string, buyerId?: string | null) {
  const target = companySaleTarget();
  return Boolean(target && target.productId === productId && target.buyerId === buyerId);
}

// This extra path is private to checkout. The catalogue, feeds, public APIs and
// seller readiness still use their ordinary visibility and order permissions.
function privateEligibility(alias: string, now: number, buyerId?: string | null) {
  const target = companySaleTarget();
  if (!target || buyerId !== target.buyerId) return null;
  // The sale predicate already requires the exact approved publication and
  // active seller, no holds, pauses or withdrawals, and verified buyer.
  return `((${currentCompanySaleSql(alias, now)})
    AND EXISTS(SELECT 1 FROM categories visible_category
      WHERE visible_category.id=${alias}.category_id AND visible_category.is_active=1))`;
}

export function buyerProductEligibility(alias: string, now: number, buyerId?: string | null) {
  const ordinary = publicProductEligibility(alias, now);
  const company = privateEligibility(alias, now, buyerId);
  return company ? `((${ordinary}) OR ${company})` : ordinary;
}

export interface CompanyOffer {
  offerId: string;
  versionId: string;
  publicVersionId: string;
  legalSellerName: string;
}

export async function companyOfferForBuyer(
  db: D1Database, productId: string, now: number, buyerId?: string | null,
): Promise<CompanyOffer | null> {
  if (!isCompanyBuyer(productId, buyerId)) return null;
  const eligible = privateEligibility('p', now, buyerId);
  if (!eligible) return null;
  const scalar = 'dialect' in db && db.dialect === 'mariadb' ? 'JSON_VALUE' : 'json_extract';
  const offer = await db.prepare(`SELECT permit.offer_id AS offerId,permit.offer_version_id AS versionId,
      permit.public_version_id AS publicVersionId,${scalar}(f.issuer_snapshot_json,'$.legalName') AS legalSellerName
    FROM products p JOIN company_sale_permits permit ON permit.product_id=p.id AND permit.seller_id=p.seller_id
    JOIN managed_live_financial_scopes f ON f.id=permit.financial_scope_id
    WHERE p.id=? AND permit.buyer_id=? AND ${eligible}`)
    .bind(productId, buyerId!).first<CompanyOffer>();
  return offer?.legalSellerName?.trim() ? offer : null;
}

/** Recheck the exact approved choice inside the cart or reservation write. */
export function companyOfferGuard(
  now: number, buyerId: string | null | undefined, productId: string, choice: Omit<CompanyOffer, 'legalSellerName'>,
) {
  const eligible = privateEligibility('p', now, buyerId);
  if (!eligible || !isCompanyBuyer(productId, buyerId)) return { sql: '0', values: [] };
  return {
    sql: `EXISTS(SELECT 1 FROM products p JOIN company_sale_permits permit ON permit.product_id=p.id
      JOIN product_offer_heads head ON head.product_id=p.id AND head.current_version_id=permit.offer_version_id AND head.inventory_mapped=1
      JOIN offer_stock stock ON stock.offer_id=permit.offer_id AND stock.confirmed_at IS NOT NULL
      WHERE p.id=? AND permit.buyer_id=? AND permit.offer_id=? AND permit.offer_version_id=?
      AND permit.public_version_id=? AND ${eligible})`,
    values: [productId, buyerId!, choice.offerId, choice.versionId, choice.publicVersionId],
  };
}
