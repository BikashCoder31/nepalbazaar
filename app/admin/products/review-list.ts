import { listProductsForReview } from '@/lib/db/repositories/products';
import { staffMutationGuard } from '@/lib/db/repositories/staff-mutation-guard';
import { detailText } from '@/lib/products/category-fields';
import type { IntakeSnapshot } from '@/lib/products/intake-workspace';
import { offerGuard } from '@/lib/products/offer-support';
import { independentProductStaffSql } from '@/lib/products/party-scope';
import { reviewVersionSql } from '@/lib/products/review-queue';
import { reviewPricingMode } from '@/lib/products/review-context';
import { submittedChoicePrice } from '@/lib/products/review-choices';
import { publicPublicationSnapshot } from '@/lib/products/publication-view';
import type { ProductPublication } from '@/lib/products/publication-contract';

type Submission = {
  id: string;
  versionId: string;
  caseId: string;
  state: string;
  snapshot: string;
  category: string;
  at: number;
  decidedAt: number | null;
  dueAt: number | null;
  shop: string;
  cover: string | null;
};

export const reviewPageSize = 40;

/** Read the exact shared version. A seller's newer private workspace may be a different product. */
export async function readReviewList(
  db: D1Database,
  actorId: string,
  page: number,
  published: boolean,
  seller?: string,
) {
  const observedAt = Date.now();
  const guard = await staffMutationGuard(db, actorId, 'product.review', Error);
  const source = await listProductsForReview(
    db,
    reviewPageSize + 1,
    published,
    seller,
    { actorId, offset: (page - 1) * reviewPageSize },
  );
  const products = source.slice(0, reviewPageSize);
  if (!products.length) return { rows: [], more: false, observedAt };
  const mode = await reviewPricingMode(db);
  const ids = products.map((row) => row.id);
  // Rejecting closes the case and clears the pending pointer. Retain that history
  // without counting a closed submission as another waiting review.
  const version = published
    ? 'h.current_version_id'
    : reviewVersionSql;
  const independent = independentProductStaffSql('h.product_id', '?').join(
    ' AND ',
  );
  const { results } = await db
    .prepare(`SELECT h.product_id AS id, pc.id AS versionId, pc.case_id AS caseId,
      ${published ? 'decision.public_json' : 'v.snapshot_json'} AS snapshot,
      ${published ? 'decision.created_at' : 'pc.created_at'} AS at,
      CASE WHEN ic.state IN ('resolved','ready_for_decision','waiting_seller') THEN h.updated_at END AS decidedAt,
      ic.state, CASE WHEN ic.first_reviewed_at IS NULL AND ic.state IN ('submitted','in_review') THEN ic.review_due_at END AS dueAt,
      COALESCE(NULLIF(sp.display_name,''),NULLIF(s.trading_name,''),'Seller') AS shop,
      cat.name_en AS category,
      (SELECT file.id FROM product_intake_media file WHERE file.draft_id=d.id AND file.state='ready'
        AND file.mime_type LIKE 'image/%' AND file.id=json_extract(v.snapshot_json,'$.mediaIds[0]')) AS cover
    FROM product_publication_heads h
    JOIN product_publication_candidates pc ON pc.product_id=h.product_id AND pc.id=${version}
    JOIN product_intake_cases ic ON ic.id=pc.case_id ${published ? '' : 'AND ic.version_id=pc.workspace_version_id'}
    JOIN product_intake_drafts d ON d.id=ic.draft_id
    JOIN product_intake_workspace_versions v ON v.id=pc.workspace_version_id AND v.draft_id=d.id
    JOIN categories cat ON cat.id=json_extract(v.snapshot_json,'$.categoryId')
    JOIN seller_profiles s ON s.id=d.seller_id
    LEFT JOIN seller_public_profile_states sp ON sp.seller_id=s.id
    ${published ? 'JOIN product_publication_decisions decision ON decision.id=h.current_publication_id AND decision.version_id=pc.id' : ''}
    WHERE h.product_id IN (${ids.map(() => '?').join(',')}) AND ${independent}`)
    .bind(...ids, actorId, actorId)
    .all<Submission>();
  const byProduct = new Map(results.map((item) => [item.id, item]));
  const rows = products.map((product) => {
    const item = byProduct.get(product.id);
    if (!item) return { product, submission: null };
    const snapshot = published
      ? publicPublicationSnapshot(
          JSON.parse(item.snapshot) as ProductPublication,
        )
      : (JSON.parse(item.snapshot) as IntakeSnapshot);
    const included = snapshot.offers.offers.filter((offer) => offer.included);
    const prices = included.map(
      (offer) => submittedChoicePrice(offer, snapshot.answers, mode).buyer,
    );
    const known = prices.filter((price) => price !== null);
    const submission = {
      caseId: item.caseId,
      state: item.state,
      at: item.at,
      decidedAt: published ? null : item.decidedAt,
      dueAt: published ? null : item.dueAt,
      shop: item.shop,
      category: published ? product.categoryName : item.category,
      title: detailText(snapshot.answers, 'nameEn'),
      photoId: item.cover,
      choices: included.length,
      reported: included.filter((offer) => offer.stockIntent.trim()).length,
      price:
        known.length && known.length === prices.length
          ? Math.min(...known)
          : null,
      range: new Set(known).size > 1,
      maximum:
        known.length === prices.length && known.length
          ? Math.max(...known)
          : null,
    };
    return { product, submission };
  });
  // Commit the captured authority and party/version checks before returning any private summary.
  const checks = results.flatMap((row) =>
    offerGuard(
      db,
      `EXISTS(SELECT 1 FROM product_publication_heads h WHERE h.product_id=? AND ${version}=? AND ${independent})`,
      [row.id, row.versionId, actorId, actorId],
    ),
  );
  await db.batch([...guard.statements, ...checks]);
  return { rows, more: source.length > reviewPageSize, observedAt };
}
