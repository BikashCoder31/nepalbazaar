/** Match the own-approval proof to the document's immutable verification audit event. */
export function documentVerificationAttestationSql(db: D1Database, document: string, approval: string) {
  const jsonValue = (db as D1Database & { dialect?: string }).dialect === 'mariadb' ? 'JSON_VALUE' : 'json_extract';
  return `${approval}.id=${document}.review_request_id
    AND HEX(${approval}.id)=HEX(${document}.review_request_id)
    AND HEX(${approval}.actor_id)=HEX(${document}.reviewed_by)
    AND HEX(${approval}.action)=HEX('seller.document.verified')
    AND HEX(${approval}.subject_type)=HEX('seller_document')
    AND HEX(${approval}.subject_id)=HEX(${document}.id)
    AND ${approval}.created_at=${document}.reviewed_at
    AND HEX(${jsonValue}(${approval}.next_json,'$.actorRole'))=HEX('super_admin')`;
}

/** The retained review must identify the Super Admin who approved their own evidence. */
export function sellerDocumentVerificationReviewerSql(db: D1Database, document: string, ownerIdExpression: string) {
  return `(${document}.reviewed_by IS NOT NULL AND (
    HEX(${document}.reviewed_by)<>HEX(${ownerIdExpression}) OR EXISTS(
      SELECT 1 FROM audit_logs document_approval
      WHERE ${documentVerificationAttestationSql(db,document,'document_approval')}
    )))`;
}
