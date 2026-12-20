import { independentProductIntakeStaffSql, independentProductStaffSql } from './party-scope';

// A full, owner-submitted listing may have no product ID until staff publish
// its category rules. Match only the latest receipt for the exact shared version.
// The two aliases are trusted SQL identifiers supplied by the caller.
export function pendingCategoryReviewSql(intake: string, draft: string) {
  return `(${intake}.first_complete_at IS NULL
    AND ${intake}.state IN ('details_needed','in_review')
    AND COALESCE((SELECT CASE WHEN json_extract(received.detail_json,'$.intent')='review'
       AND json_extract(received.detail_json,'$.categoryReviewPending')=true THEN 1 ELSE 0 END
      FROM product_intake_events received
      WHERE received.case_id=${intake}.id AND received.version_id=${intake}.version_id
        AND received.actor_id=${draft}.owner_id AND received.kind='received'
      ORDER BY received.created_at DESC,received.id DESC LIMIT 1),0)=1)`;
}

// Staff can also acknowledge help requests by starting a review of the
// question. Only a complete product or a category check is a listing review.
export function sellerIntakeStateSql(intake: string, draft: string) {
  return `CASE WHEN ${pendingCategoryReviewSql(intake, draft)} THEN 'category_review'
    WHEN ${intake}.state='in_review' AND ${intake}.first_complete_at IS NULL THEN 'details_needed'
    ELSE ${intake}.state END`;
}

export function categoryReviewSource(actorId?: string, db?: D1Database) {
  const scope = actorId ? independentProductIntakeStaffSql('ic.id', '?') : [];
  const maria = (db as (D1Database & {dialect?: string}) | undefined)?.dialect === 'mariadb';
  const categoryId = maria ? "JSON_UNQUOTE(JSON_EXTRACT(v.snapshot_json,'$.categoryId'))" : "json_extract(v.snapshot_json,'$.categoryId')";
  return {
    sql: `FROM product_intake_cases ic
      JOIN product_intake_drafts d ON d.id=ic.draft_id
      JOIN seller_profiles s ON s.id=d.seller_id AND s.user_id=d.owner_id
      JOIN product_intake_workspace_versions v ON v.id=ic.version_id AND v.draft_id=d.id
      ${db ? `LEFT JOIN categories cat ON cat.id=${categoryId}
      LEFT JOIN category_template_states policy ON policy.category_id=cat.id
      LEFT JOIN seller_public_profile_states sp ON sp.seller_id=s.id` : ''}
      WHERE ${pendingCategoryReviewSql('ic', 'd')}
        ${scope.map(predicate => 'AND ' + predicate).join(' ')}`,
    bindings: actorId ? scope.map(() => actorId) : [],
  };
}

// A rejected submission stays visible in history after the pending pointer clears.
export const reviewVersionSql = `COALESCE(h.pending_version_id,(SELECT closed.version_id
  FROM product_publication_decisions closed WHERE closed.id=h.last_event_id AND closed.action='reject'))`;

export function pendingProductCount(actorId?: string) {
  const scope = actorId ? independentProductStaffSql('products.id', '?') : [];
  const categories = categoryReviewSource(actorId);
  return {
    sql: `(SELECT COUNT(*) FROM products
      JOIN seller_profiles shop ON shop.id=products.seller_id
      JOIN categories category ON category.id=products.category_id
      LEFT JOIN product_publication_heads h ON h.product_id=products.id
      LEFT JOIN product_publication_candidates pc ON pc.product_id=products.id AND pc.id=${reviewVersionSql}
      LEFT JOIN product_intake_cases ic ON ic.id=pc.case_id AND ic.version_id=pc.workspace_version_id
      WHERE (products.status IN ('submitted','under_review','needs_changes','approved') OR h.pending_version_id IS NOT NULL)
        AND ((ic.id IS NULL AND products.status IN ('submitted','under_review'))
          OR ic.state NOT IN ('waiting_seller','ready_for_decision','resolved'))
        ${scope.map(predicate => 'AND ' + predicate).join(' ')})
        + (SELECT COUNT(*) ${categories.sql})`,
    bindings: [...(actorId ? scope.map(() => actorId) : []), ...categories.bindings],
  };
}
