export type TaxonomyKind = 'category' | 'occasion';

export function fallbackCategorySql(alias: string) {
  return `(${alias}.slug = 'others' OR LOWER(TRIM(${alias}.name_en)) = 'others')`;
}

export function categoryOrderSql(alias: string) {
  return `CASE WHEN ${fallbackCategorySql(alias)} THEN 1 ELSE 0 END,
    ${alias}.sort_order, ${alias}.name_en, ${alias}.id`;
}

export function taxonomyRemovalAction(kind: TaxonomyKind) {
  return `catalog.${kind}.removed`;
}

export function removedTaxonomySql(kind: TaxonomyKind, id: string) {
  return `EXISTS(SELECT 1 FROM audit_logs removed
    WHERE removed.subject_type='${kind}' AND removed.subject_id=${id}
    AND removed.action='${taxonomyRemovalAction(kind)}')`;
}
