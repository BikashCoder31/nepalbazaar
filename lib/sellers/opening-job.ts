// A draft is private. Only submitted products can move an opening job to staff.
export const openingProductSql = `CASE
  WHEN EXISTS(SELECT 1 FROM products p WHERE p.seller_id=s.id AND p.status IN ('published','approved')
    AND NOT EXISTS (SELECT 1 FROM product_deletions removed WHERE removed.product_id=p.id)) THEN 'ready'
  WHEN EXISTS(SELECT 1 FROM products p WHERE p.seller_id=s.id AND p.status IN ('submitted','under_review')
    AND NOT EXISTS (SELECT 1 FROM product_deletions removed WHERE removed.product_id=p.id))
  OR EXISTS(SELECT 1 FROM product_intake_drafts d JOIN product_intake_cases c ON c.draft_id=d.id
    WHERE d.seller_id=s.id AND d.owner_id=s.user_id AND c.state NOT IN ('resolved','waiting_seller')
      AND NOT EXISTS(SELECT 1 FROM product_intake_cases later WHERE later.draft_id=d.id AND later.cycle_number>c.cycle_number))
    THEN 'review' ELSE 'needed' END`;

export const firstProductRequest = 'Please send your first product for review so we can open your shop.';
export const verifiedBankHoldSql = `EXISTS(SELECT 1 FROM seller_capability_holds h
  JOIN seller_protected_change_cases bank_case ON bank_case.id=h.case_id
  WHERE bank_case.seller_id=s.id AND bank_case.kind='bank' AND bank_case.status='verified'
    AND h.capability='payouts' AND h.released_at IS NULL)`;
