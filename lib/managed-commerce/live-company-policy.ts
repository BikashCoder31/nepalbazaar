import { checkoutCommitClock } from '../checkout/commit-policy-guards';
import { paymentGuard } from '../payments/manual-receipts';
import { MANAGED_SUPPLIER_AGREEMENT_VERSION } from '../sellers/managed-identity';
import { liveDigest, MANAGED_LIVE_MODEL } from './live-activation-support';
import type { ManagedClearanceScope } from './live-clearance';

export const companyApproved = 'managed_maker.live.company_approved';
export const companyWithdrawn = 'managed_maker.live.company_withdrawn';
export const companySubject = 'individual_maker_programme';
export const companyCopyPrefix = 'company-copy-';
export { companyConfirmationPrefix } from './company-evidence-names';
export const individualTerms = {
  route: 'managed_maker',
  model: MANAGED_LIVE_MODEL,
  agreement: MANAGED_SUPPLIER_AGREEMENT_VERSION,
  ownsUntilPurchase: 'maker',
  sellerAndInvoiceIssuer: 'company',
  companyBps: 1200,
  makerBps: 8800,
} as const;

// Approvals recorded before the upload became optional always have an original.
export type ReviewSource =
  | { reviewSource?: 'uploaded_review'; evidenceId: string }
  | {
      reviewSource: 'super_admin_confirmation';
      evidenceId: null;
      originalOnFileConfirmed: true;
      confirmedBy: string;
      confirmedAt: number;
    };

export type Approval = ReviewSource & {
  id: string;
  sourceSellerId: string;
  scopeDigest: string;
  financialScopeId: string;
  issuerScopeDigest: string;
  issuer: string;
  externalReference: string;
  issuedAt: number;
  effectiveFrom: number;
  validUntil: number | null;
  eligibility: string;
  terms: typeof individualTerms;
  externalAuthenticityConfirmed: true;
  individualModelConfirmed: true;
  invoiceIssuerConfirmed: true;
};

function validSource(approval: Approval, now: number) {
  if (approval.reviewSource === 'super_admin_confirmation') {
    return (
      approval.evidenceId === null &&
      approval.originalOnFileConfirmed === true &&
      typeof approval.confirmedBy === 'string' &&
      approval.confirmedBy.trim().length > 0 &&
      Number.isSafeInteger(approval.confirmedAt) &&
      approval.confirmedAt >= approval.effectiveFrom &&
      approval.confirmedAt <= now
    );
  }
  return (
    (approval.reviewSource === undefined ||
      approval.reviewSource === 'uploaded_review') &&
    typeof approval.evidenceId === 'string' &&
    /^clearance-file-[a-f0-9]{64}$/.test(approval.evidenceId)
  );
}

export function programmeIssue({
  seller,
  currentOffer,
  settings,
}: ManagedClearanceScope) {
  if (
    seller.route !== individualTerms.route ||
    seller.applicantType !== 'individual' ||
    seller.taxMode !== 'NONE' ||
    seller.taxRegistrationNumber ||
    seller.registrationNumber ||
    seller.registrationAuthority ||
    (seller.storedModel && seller.storedModel !== MANAGED_LIVE_MODEL)
  )
    return 'This review covers only individuals who supply goods through Hastabazaar.';
  if (
    currentOffer.agreementVersion !== individualTerms.agreement ||
    currentOffer.retentionBps !== individualTerms.companyBps
  )
    return 'This review needs the current individual agreement with 12% for Hastabazaar and 88% for the maker.';
  if (
    !settings.company.versionId ||
    settings.model.value !== MANAGED_LIVE_MODEL ||
    settings.program.value !== 'activation_enabled'
  )
    return 'Check the company and individual selling settings first.';
  return null;
}

// The company document has its own purpose. An existing shop upload can never
// be promoted to a company review, even by guessing its private file ID.
export function programmeDigest(
  scope: ManagedClearanceScope,
  financial: { id: string; issuerScopeDigest: string },
) {
  return liveDigest({
    purpose: companySubject,
    terms: individualTerms,
    company: scope.companyScopeDigest,
    offer: scope.currentOffer.id,
    financialScopeId: financial.id,
    issuerScopeDigest: financial.issuerScopeDigest,
  });
}

const maria = (db: D1Database) =>
  (db as D1Database & { dialect?: string }).dialect === 'mariadb';
function jsonString(
  db: D1Database,
  column: 'scope_json' | 'a.command_result_json',
  key: 'companyApprovalId' | 'id',
) {
  const value = `json_extract(${column},'$.${key}')`;
  return maria(db) ? `JSON_UNQUOTE(${value})` : value;
}
export const linkedApprovalSql = (db: D1Database) =>
  jsonString(db, 'scope_json', 'companyApprovalId');

// The existing issuer row serialises first approval, use and withdrawal in
// MariaDB. D1 already serialises writes to the database within each batch.
export function programmeLock(db: D1Database, financialScopeId: string) {
  return maria(db)
    ? [
        db
          .prepare(
            'SELECT id FROM managed_live_financial_scopes WHERE id=? FOR UPDATE',
          )
          .bind(financialScopeId),
      ]
    : [];
}

// Command receipts are immutable. Withdrawal is a separate permanent decision.
// Use the indexed company subject, never a reason, filename or seller label.
function activeApprovalSql(db: D1Database, clock: string) {
  return `SELECT a.command_result_json AS details FROM audit_logs a
    WHERE a.subject_type='${companySubject}' AND a.subject_id=? AND a.action='${companyApproved}'
    AND a.command_key IS NOT NULL AND a.created_at<=${clock}
    AND (${maria(db) ? "JSON_TYPE(JSON_EXTRACT(a.command_result_json,'$.validUntil'))='NULL'" : "json_type(a.command_result_json,'$.validUntil')='null'"}
      OR CAST(json_extract(a.command_result_json,'$.validUntil') AS ${maria(db) ? 'SIGNED' : 'INTEGER'})>${clock})
    AND NOT EXISTS(SELECT 1 FROM audit_logs w WHERE w.subject_type='${companySubject}'
      AND w.subject_id=${jsonString(db, 'a.command_result_json', 'id')} AND w.action='${companyWithdrawn}' AND w.command_key IS NOT NULL)`;
}
export async function currentApproval(
  db: D1Database,
  digest: string,
  now: number,
): Promise<Approval | null> {
  if (!Number.isSafeInteger(now) || now <= 0) return null;
  const result = await db
    .prepare(
      activeApprovalSql(db, '?') +
        ' ORDER BY a.created_at DESC,a.id DESC LIMIT 1',
    )
    .bind(digest, now, now)
    .first<{ details: string }>();
  if (!result) return null;
  const approval = JSON.parse(result.details) as Approval;
  return approval.scopeDigest === digest &&
    validSource(approval, now) &&
    approval.effectiveFrom <= now &&
    approval.externalAuthenticityConfirmed === true &&
    approval.individualModelConfirmed === true &&
    approval.invoiceIssuerConfirmed === true &&
    approval.terms?.companyBps === individualTerms.companyBps &&
    approval.terms.makerBps === individualTerms.makerBps &&
    approval.terms.agreement === individualTerms.agreement &&
    (approval.validUntil === null || approval.validUntil > now)
    ? approval
    : null;
}
export function programmeGuard(
  db: D1Database,
  digest: string,
  approvalId?: string,
) {
  const query = activeApprovalSql(db, checkoutCommitClock(db));
  return approvalId
    ? paymentGuard(
        db,
        `EXISTS(${query} AND ${jsonString(db, 'a.command_result_json', 'id')}=?)`,
        [digest, approvalId],
      )
    : paymentGuard(db, `NOT EXISTS(${query})`, [digest]);
}
