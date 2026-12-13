import { currentListingStatus } from './availability';
import { priceOfferScope } from './orderable-price-history';
import { getSellerReadiness } from '../sellers/readiness';
import { productGiftOccasionIds } from './gift-occasion-policy';
import type { IntakeSnapshot } from './intake-workspace';
import {
  variantPricingEnabled,
  VariantPricingUnavailableError,
} from './variant-pricing';
import { publicationSellerEligibility } from './eligibility';
import { unavailableSellerOccasion } from './seller-gift-occasions';

export async function reviewPricingMode(db: D1Database) {
  try {
    return await variantPricingEnabled(db);
  } catch (error) {
    if (error instanceof VariantPricingUnavailableError) return null;
    throw error;
  }
}

// Called inside the existing publication read guard, never exposed as another endpoint.
// Project only the display name and applicable product checks, never the seller's private workspace.
export async function productReviewContext(
  db: D1Database,
  candidate: {
    productId: string;
    versionId: string;
    offerVersionId: string;
    caseId: string;
    ownerId: string;
    sellerId: string;
  },
  snapshot: IntakeSnapshot,
  canReview: boolean,
  superAdmin: boolean,
) {
  const observedAt = Date.now();
  // The existing publication rule runs after the status changes in its transaction.
  // Preview that same rule here without touching the product or lifting any holds.
  const info = await db
    .prepare(`SELECT pc.created_at AS submittedAt,
    CASE WHEN ic.first_reviewed_at IS NULL AND ic.state IN ('submitted','in_review') THEN ic.review_due_at END AS dueAt,
    COALESCE(NULLIF(sp.display_name,''),NULLIF(s.trading_name,''),'Seller') AS sellerName,
    CASE WHEN ${publicationSellerEligibility('projected', observedAt)} THEN 1 ELSE 0 END AS sellerCanPublish
    FROM (SELECT id,seller_id,'published' AS status FROM products WHERE id=?) projected
    JOIN product_publication_candidates pc ON pc.product_id=projected.id AND pc.id=?
    JOIN product_intake_cases ic ON ic.id=pc.case_id
    JOIN seller_profiles s ON s.id=projected.seller_id
    LEFT JOIN seller_public_profile_states sp ON sp.seller_id=s.id`)
    .bind(candidate.productId, candidate.versionId)
    .first<{
      submittedAt: number;
      dueAt: number | null;
      sellerName: string;
      sellerCanPublish: number;
    }>();
  if (!info)
    throw new Error(
      'The submitted product changed. Open it again to check the latest details.',
    );

  const ids = productGiftOccasionIds(snapshot.answers.occasionIds);
  const occasions = ids.length
    ? (
        await db
          .prepare(
            `SELECT id,name_en AS name FROM occasions WHERE id IN (${ids.map(() => '?').join(',')})`,
          )
          .bind(...ids)
          .all<{ id: string; name: string }>()
      ).results
    : [];
  const occasionsUnavailable = await unavailableSellerOccasion(
    db,
    candidate.ownerId,
    ids,
  );
  const history = canReview
    ? (
        await db
          .prepare(`SELECT d.action,d.reason,d.created_at AS at,u.display_name AS actor
    FROM product_publication_decisions d JOIN users u ON u.id=d.actor_id
    JOIN product_publication_candidates pc ON pc.id=d.version_id
    WHERE pc.case_id=? AND pc.product_id=? ORDER BY d.created_at DESC,d.id DESC`)
          .bind(candidate.caseId, candidate.productId)
          .all<{ action: string; reason: string; at: number; actor: string }>()
      ).results
    : [];
  const discountHistory =
    canReview &&
    snapshot.offers.offers.some((row) => row.included && row.compareAt)
      ? (
          await db
            .prepare(`SELECT r.id,r.offer_id AS offerId,r.decision,r.reason,
        r.evidence_kind AS source,r.created_at AS at,r.offered_from AS start,r.offered_to AS end,
        u.display_name AS actor
      FROM product_price_reference_reviews r JOIN users u ON u.id=r.actor_id
      WHERE r.product_id=? AND r.seller_id=? AND r.version_id=?
      ORDER BY r.review_revision DESC`)
            .bind(
              candidate.productId,
              candidate.sellerId,
              candidate.offerVersionId,
            )
            .all<{
              id: string;
              offerId: string;
              decision: string;
              reason: string;
              source: string;
              at: number;
              start: number | null;
              end: number | null;
              actor: string;
            }>()
        ).results
      : [];
  const orders = superAdmin
    ? await getSellerReadiness(db, candidate.sellerId, observedAt)
        .then((state) => state.newOrders)
        .catch(() => null)
    : null;
  return {
    ...info,
    observedAt,
    priceScope: canReview ? priceOfferScope(snapshot.answers) : null,
    sellerCanPublish: Boolean(info.sellerCanPublish),
    orders,
    ...(superAdmin && orders !== null ? {
      listing: await currentListingStatus(db, candidate.productId, observedAt, orders).catch(() => null),
    } : {}),
    occasionsUnavailable,
    history,
    discountHistory,
    occasionNames: ids.map(
      (id) =>
        occasions.find((occasion) => occasion.id === id)?.name ??
        'Unavailable occasion',
    ),
    variantPricing: await reviewPricingMode(db),
  };
}
