import { independentProductStaffSql } from './party-scope';

// A rejected submission stays visible in history after the pending pointer clears.
export const reviewVersionSql = `COALESCE(h.pending_version_id,(SELECT closed.version_id
  FROM product_publication_decisions closed WHERE closed.id=h.last_event_id AND closed.action='reject'))`;

export function pendingProductCount(actorId?: string) {
  const scope = actorId ? independentProductStaffSql('products.id', '?') : [];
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
        ${scope.map(predicate => 'AND ' + predicate).join(' ')})`,
    bindings: actorId ? scope.map(() => actorId) : [],
  };
}
