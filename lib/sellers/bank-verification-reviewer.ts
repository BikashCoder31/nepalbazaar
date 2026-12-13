/** Match the own-approval proof to the immutable beneficiary version. Callers may use a join or EXISTS. */
export function bankVerificationAttestationSql(db: D1Database, bank: string, approval: string) {
  const jsonValue = (db as D1Database & { dialect?: string }).dialect === 'mariadb' ? 'JSON_VALUE' : 'json_extract';
  const read = (field: string) => `${jsonValue}(${approval}.payload_json,'$.${field}')`;
  return `${approval}.case_id=${bank}.case_id
    AND HEX(${approval}.case_id)=HEX(${bank}.case_id)
    AND HEX(${approval}.actor_id)=HEX(${bank}.verified_by)
    AND HEX(${approval}.action)=HEX('verified')
    AND ${approval}.created_at=${bank}.verified_at
    AND HEX(${read('beneficiaryVersionId')})=HEX(${bank}.id)
    AND HEX(${read('documentId')})=HEX(${bank}.document_id)
    AND HEX(${read('actorRole')})=HEX('super_admin')`;
}

/** A same-owner approval needs an immutable record of current authority at the decision. */
export function bankVerificationReviewerSql(db: D1Database, bank: string, ownerIdExpression: string) {
  return `(${bank}.verified_by IS NOT NULL AND (
    HEX(${bank}.verified_by)<>HEX(${ownerIdExpression}) OR EXISTS(
      SELECT 1 FROM seller_protected_change_events bank_approval
      WHERE ${bankVerificationAttestationSql(db,bank,'bank_approval')}
    )))`;
}
