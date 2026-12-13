export type Activity = { key: string; at: number; label: string; updated?: boolean };
export type ActivityFields = {
  activityAt?: number | null;
  uploadAt?: number | null;
  action?: string | null;
};

const applicationActions: Record<string,string> = {
  'seller.application.submitted': 'Application submitted',
  'seller.registration.updated': 'Registration updated',
  'seller.application.resubmitted': 'Application resubmitted',
  'seller.application.changes_requested': 'Changes requested',
  'seller.application.approved_for_activation': 'Ready for activation',
  'seller.application.approved': 'Application approved',
  'seller.application.rejected': 'Application rejected',
};

// Keep draft saves and opening a review out of both the ordering and unread state.
export function applicationEvents(table: 's' | 'seller_profiles') {
  const match = "FROM audit_logs a WHERE a.subject_type='seller' AND a.subject_id=" + table +
    ".id AND a.action IN (" + Object.keys(applicationActions).map(key => "'" + key + "'").join(',') + ")";
  return "(SELECT MAX(a.created_at) " + match + ") AS activityAt, " +
    "(SELECT a.action " + match + " ORDER BY a.created_at DESC,a.id DESC LIMIT 1) AS action, " +
    "(SELECT MAX(d.uploaded_at) FROM seller_documents d WHERE d.seller_id=" + table + ".id) AS uploadAt";
}

export function applicationActivity(id:string, createdAt:number, fields:ActivityFields):Activity {
  const at = Math.max(createdAt, fields.activityAt ?? 0, fields.uploadAt ?? 0);
  const label = at === fields.activityAt && fields.action ? applicationActions[fields.action]
    : at === fields.uploadAt ? 'Document uploaded' : 'Application created';
  return {key:'seller_application:'+id,at,label,updated:at>createdAt && label!=='Application submitted'};
}
