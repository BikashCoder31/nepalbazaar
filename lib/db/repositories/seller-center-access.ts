export interface SellerCenterAccess {
  userId: string;
  authSubject: string;
  email: string;
  displayName: string;
  sellerId: string | null;
  tradingName: string;
  status: string | null;
  sellerAgreementVersion: string | null;
  sellerAgreementAcceptedAt: number | null;
  approvedSeller: boolean;
  /** For the workspace link only. Managed makers do not acquire a registered seller role. */
  approvedManagedMaker?: boolean;
}

/** Read-only ownership lookup. Workspace access is never a commercial permission. */
export async function getSellerCenterAccess(db: D1Database, authSubject: string, purpose: 'access' | 'navigation' = 'access'): Promise<SellerCenterAccess | null> {
  // Only the shopping menu needs the maker label. Keep identity checks independent of shop setup.
  const makerLabel = purpose === 'navigation' ? `CASE WHEN s.status='under_review' AND EXISTS(SELECT 1 FROM seller_participation_profiles p
      WHERE p.seller_id=s.id AND p.participation_route='managed_maker' AND p.application_stage IN ('approved_for_activation','active'))
      THEN 1 ELSE 0 END` : '0';
  const row = await db.prepare(`SELECT u.id AS userId,u.auth_subject AS authSubject,u.email,u.display_name AS displayName,
    s.id AS sellerId,COALESCE(NULLIF(s.trading_name,''),u.display_name) AS tradingName,s.status,
    s.seller_agreement_version AS sellerAgreementVersion,s.seller_agreement_accepted_at AS sellerAgreementAcceptedAt,
    CASE WHEN s.status='approved' AND EXISTS(SELECT 1 FROM user_roles WHERE user_id=u.id AND role='seller') THEN 1 ELSE 0 END AS approvedSeller,
    ${makerLabel} AS approvedManagedMaker
    FROM users u LEFT JOIN seller_profiles s ON s.user_id=u.id
    WHERE u.auth_subject=? AND u.status='active'
      AND EXISTS(SELECT 1 FROM user_roles WHERE user_id=u.id AND role IN ('customer','seller'))
      AND (s.id IS NOT NULL OR EXISTS(SELECT 1 FROM audit_logs WHERE actor_id=u.id AND subject_type='user'
        AND subject_id=u.id AND action='seller.registration.started')) LIMIT 1`)
    .bind(authSubject).first<Omit<SellerCenterAccess, 'approvedSeller' | 'approvedManagedMaker'> & {
      approvedSeller: number; approvedManagedMaker: number;
    }>();
  return row ? { ...row, approvedSeller: Number(row.approvedSeller) === 1,
    approvedManagedMaker: Number(row.approvedManagedMaker) === 1 } : null;
}
