import { listProductsForReview } from '@/lib/db/repositories/products';
import { staffMutationGuard } from '@/lib/db/repositories/staff-mutation-guard';
import { detailText } from '@/lib/products/category-fields';
import type { IntakeSnapshot } from '@/lib/products/intake-workspace';
import { offerGuard } from '@/lib/products/offer-support';
import { independentProductIntakeStaffSql, independentProductStaffSql } from '@/lib/products/party-scope';
import { categoryReviewSource, reviewVersionSql } from '@/lib/products/review-queue';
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

type CategoryReview = {
  caseId: string;
  revision: number;
  title: string;
  category: string | null;
  shop: string;
  setup: 'unavailable' | 'needed' | 'ready';
};

async function readCategoryReviews(
  db: D1Database, actorId: string, page: number, seller?: string,
) {
  const pending = categoryReviewSource(actorId,db);
  const maria = (db as D1Database & {dialect?: string}).dialect === 'mariadb';
  const {results} = await db.prepare(`SELECT ic.id AS caseId, ic.revision,
    ${maria ? "JSON_UNQUOTE(JSON_EXTRACT(v.snapshot_json,'$.answers.nameEn'))" : "json_extract(v.snapshot_json,'$.answers.nameEn')"} AS title,
    cat.name_en AS category,
    COALESCE(NULLIF(sp.display_name,''),NULLIF(s.trading_name,''),'Seller') AS shop,
    CASE WHEN cat.id IS NULL OR cat.is_active=0 THEN 'unavailable'
      WHEN policy.version_id IS NULL THEN 'needed' ELSE 'ready' END AS setup
    ${pending.sql} ${seller ? 'AND d.seller_id=?' : ''}
    ORDER BY ic.triage_due_at,ic.id LIMIT ? OFFSET ?`)
    .bind(...pending.bindings, ...(seller ? [seller] : []), reviewPageSize + 1, (page-1)*reviewPageSize)
    .all<CategoryReview>();
  return results;
}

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
  const categorySource = published ? [] : await readCategoryReviews(db,actorId,page,seller);
  const categoryReviews = categorySource.slice(0, reviewPageSize);
  const more = source.length > reviewPageSize || categorySource.length > reviewPageSize;
  const parties = independentProductIntakeStaffSql('ic.id', '?');
  const categoryChecks = categoryReviews.flatMap((row) => offerGuard(db,
    `EXISTS(SELECT 1 FROM product_intake_cases ic JOIN product_intake_drafts d ON d.id=ic.draft_id
      JOIN seller_profiles s ON s.id=d.seller_id AND s.user_id=d.owner_id
      WHERE ic.id=? AND ic.revision=? AND ${parties.join(' AND ')})`,
    [row.caseId,row.revision,...parties.map(() => actorId)],
  ));
  if (!products.length) {
    if (categoryReviews.length) await db.batch([...guard.statements, ...categoryChecks]);
    return { rows: [], categoryReviews, more, observedAt };
  }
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
  await db.batch([...guard.statements, ...checks, ...categoryChecks]);
  return { rows, categoryReviews, more, observedAt };
}
