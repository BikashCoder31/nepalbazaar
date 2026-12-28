import { checkoutCommitClock } from '../checkout/commit-policy-guards';
import { paymentGuard } from '../payments/manual-receipts';
import { commandReceipt, type CommandContext } from '../workflows/contracts';
import {
  liveText,
  managedLiveAuthority,
  managedLiveCommand,
  ManagedLiveError,
} from './live-activation-support';
import {
  managedLiveScopeGuards,
  saveReviewedClearance,
  verifyClearanceDates,
} from './live-clearance';
import {
  companyDocument,
  retainCompanyRecord,
} from './live-clearance-evidence';
import {
  companyApproved,
  companySubject,
  companyWithdrawn,
  currentApproval,
  individualTerms,
  linkedApprovalSql,
  programmeDigest,
  programmeGuard,
  programmeIssue,
  programmeLock,
  type Approval,
  type ReviewSource,
} from './live-company-policy';
import { evaluateManagedLiveEligibility } from './live-readiness';

type Review = Awaited<ReturnType<typeof evaluateManagedLiveEligibility>>;
type ApprovalInput = Pick<
  Approval,
  | 'scopeDigest'
  | 'issuer'
  | 'externalReference'
  | 'issuedAt'
  | 'effectiveFrom'
  | 'validUntil'
  | 'eligibility'
> &
  (
    | { evidenceId: string; originalOnFileConfirmed?: never }
    | { originalOnFileConfirmed: true; evidenceId?: never }
  ) & {
    externalAuthenticityConfirmed: boolean;
    individualModelConfirmed: boolean;
    invoiceIssuerConfirmed: boolean;
    reason: string;
  };
type ApplicationInput = {
  scopeDigest: string;
  approvalId: string;
  supplierRegistrationTaxAssessmentConfirmed: boolean;
  ownershipConfirmed: boolean;
  payoutBeneficiaryConfirmed: boolean;
  reason: string;
};
type WithdrawalInput = {
  approvalId: string;
  withdrawalConfirmed: boolean;
  reason: string;
};

function programme(current: Review) {
  const unavailable =
    programmeIssue(current.scope) ??
    (!current.financial.scope
      ? 'Save the approved company invoice details first.'
      : null);
  const sellerBlockers = current.blockers
    .filter((item) => item.id !== 'external_clearance')
    .map((item) => item.detail);
  return { unavailable, sellerBlockers };
}

// A changed agreement can invalidate an earlier company decision without
// expiring the shop's retained clearance. Explain how to close that record
// before accepting a new one for the same identity.
async function earlierReview(db: D1Database, current: Review) {
  if (current.clearance) return null;
  const { scope } = current;
  return db
    .prepare(`SELECT id,external_reference AS reference FROM managed_live_clearances
    WHERE seller_id=? AND material_scope_digest=? AND state='active'
    AND (valid_until IS NULL OR valid_until>?) ORDER BY reviewed_at DESC,id DESC LIMIT 1`)
    .bind(scope.sellerId, scope.materialScopeDigest, scope.observedAt)
    .first<{ id: string; reference: string }>();
}
function earlierReviewMessage(reference: string) {
  return (
    'The terms changed. Open Business clearance history and withdraw the earlier check for ' +
    reference +
    ' before using this approval.'
  );
}

export async function companyReviewForShop(db: D1Database, current: Review) {
  const { unavailable, sellerBlockers } = programme(current);
  const { scope, financial } = current;
  const empty = {
    unavailable,
    sellerBlockers,
    scopeDigest: null,
    approval: null,
    earlierClearanceId: undefined,
    uploads: [],
    linkedShops: 0,
  };
  if (unavailable || !financial.scope) return empty;
  const scopeDigest = await programmeDigest(scope, financial.scope);
  const approval = await currentApproval(db, scopeDigest, scope.observedAt);
  if (approval) {
    const older = await earlierReview(db, current);
    if (older) sellerBlockers.push(earlierReviewMessage(older.reference));
    const count = await db
      .prepare(`SELECT COUNT(DISTINCT seller_id) AS total FROM managed_live_clearances
      WHERE state='active' AND ${linkedApprovalSql(db)}=?`)
      .bind(approval.id)
      .first<{ total: number }>();
    return {
      ...empty,
      scopeDigest,
      approval,
      earlierClearanceId: older?.id,
      linkedShops: Number(count?.total ?? 0),
    };
  }
  const uploads = await db
    .prepare(`SELECT i.id,i.original_name AS originalName
    FROM managed_clearance_evidence_intents i JOIN managed_clearance_evidence_files f ON f.id=i.id
    WHERE i.seller_id=? AND i.material_scope_digest=? ORDER BY f.retained_at DESC,i.id LIMIT 100`)
    .bind(scope.sellerId, scopeDigest)
    .all<{ id: string; originalName: string }>();
  return { ...empty, scopeDigest, uploads: uploads.results };
}

// Store the signed-in Super Admin's decision in an immutable command receipt.
// Company scope is independent of the shop used to open the form. The source
// shop identifies the decision's origin and any uploaded original.
async function companyDecision(
  db: D1Database,
  ctx: CommandContext,
  sellerId: string,
  action: typeof companyApproved | typeof companyWithdrawn,
  subjectId: string,
  input: ApprovalInput | WithdrawalInput,
) {
  const authority = await managedLiveAuthority(db, ctx.actorId, sellerId);
  if (ctx.expectedRevision !== null)
    throw new ManagedLiveError('Refresh the company review.', 400);
  const auditReason = liveText(
    input.reason,
    'reason for this company decision',
  );
  const read = () =>
    commandReceipt(
      db,
      ctx,
      { action, subjectType: companySubject, subjectId, auditReason },
      { sellerId, input },
    );
  const receipt = await read();
  const outcome = (value: unknown) => ({ id: (value as { id: string }).id });
  if (receipt.replayed) return { replay: outcome(receipt.result) };
  return {
    async commit(
      statements: D1PreparedStatement[],
      result: Approval | { id: string; sourceSellerId: string },
    ) {
      try {
        await db.batch([
          ...authority,
          ...statements,
          ...authority,
          receipt.insert(result),
        ]);
        return outcome(result);
      } catch (error) {
        await managedLiveAuthority(db, ctx.actorId, sellerId);
        const previous = await read();
        if (previous.replayed) return outcome(previous.result);
        throw error;
      }
    },
  };
}

export async function approveCompany(
  db: D1Database,
  bucket: R2Bucket | undefined,
  ctx: CommandContext,
  sellerId: string,
  input: ApprovalInput,
) {
  const onFile = input.originalOnFileConfirmed === true;
  if (
    onFile
      ? Object.hasOwn(input, 'evidenceId')
      : Object.hasOwn(input, 'originalOnFileConfirmed') || !input.evidenceId
  )
    throw new ManagedLiveError(
      'Choose an uploaded review or confirm that Hastabazaar keeps the original.',
      400,
    );
  const command = await companyDecision(
    db,
    ctx,
    sellerId,
    companyApproved,
    input.scopeDigest,
    input,
  );
  if (command.replay) return command.replay;
  if (
    input.externalAuthenticityConfirmed !== true ||
    input.individualModelConfirmed !== true ||
    input.invoiceIssuerConfirmed !== true
  )
    throw new ManagedLiveError(
      'Check the original review, the individual selling terms and the company invoice issuer.',
      400,
    );
  verifyClearanceDates(input, ctx.now);
  const current = await evaluateManagedLiveEligibility(db, sellerId, ctx.now);
  const { scope, financial } = current;
  const { unavailable } = programme(current);
  if (unavailable || !financial.scope)
    throw new ManagedLiveError(
      unavailable ?? 'Check the company invoice details.',
    );
  const scopeDigest = await programmeDigest(scope, financial.scope);
  if (scopeDigest !== input.scopeDigest)
    throw new ManagedLiveError(
      'The company terms changed. Refresh the review.',
    );
  if (await currentApproval(db, scopeDigest, ctx.now))
    throw new ManagedLiveError(
      'This company review is already saved. Check this shop against it.',
    );
  const source: ReviewSource = onFile
    ? {
        reviewSource: 'super_admin_confirmation',
        evidenceId: null,
        originalOnFileConfirmed: true,
        confirmedBy: ctx.actorId,
        confirmedAt: ctx.now,
      }
    : { reviewSource: 'uploaded_review', evidenceId: input.evidenceId };
  const approval: Approval = {
    ...source,
    id: crypto.randomUUID(),
    sourceSellerId: sellerId,
    scopeDigest,
    financialScopeId: financial.scope.id,
    issuerScopeDigest: financial.scope.issuerScopeDigest,
    issuer: liveText(input.issuer, 'professional or issuing authority', 4, 191),
    externalReference: liveText(
      input.externalReference,
      'external review reference',
      4,
      191,
    ),
    issuedAt: input.issuedAt,
    effectiveFrom: input.effectiveFrom,
    validUntil: input.validUntil,
    eligibility: liveText(
      input.eligibility,
      'conditions for an individual maker to qualify',
      20,
    ),
    terms: individualTerms,
    externalAuthenticityConfirmed: true,
    individualModelConfirmed: true,
    invoiceIssuerConfirmed: true,
  };
  let documentGuards: D1PreparedStatement[] = [];
  if (approval.reviewSource !== 'super_admin_confirmation') {
    if (!bucket)
      throw new ManagedLiveError(
        'Private document storage is unavailable.',
        503,
      );
    documentGuards = (await companyDocument(db, bucket, ctx.actorId, approval))
      .guards;
  }
  const clock = checkoutCommitClock(db);
  return command.commit(
    [
      ...programmeLock(db, financial.scope.id),
      ...programmeGuard(db, scopeDigest),
      ...managedLiveScopeGuards(db, scope, ctx.now, {
        terms: false,
        orders: false,
      }),
      ...financial.guards,
      ...documentGuards,
      ...paymentGuard(db, `?<=${clock} AND (? IS NULL OR ?>${clock})`, [
        input.effectiveFrom,
        input.validUntil,
        input.validUntil,
      ]),
      ...paymentGuard(
        db,
        `COALESCE((SELECT id FROM business_setting_versions WHERE setting_key='managed_sale_linked_platform_retention_bps'
      AND status='published' AND effective_from<=${clock} AND (effective_until IS NULL OR effective_until>${clock})
      ORDER BY effective_from DESC,version DESC LIMIT 1),'')=?`,
        [scope.currentOffer.settingVersionIds.retention ?? ''],
      ),
    ],
    approval,
  );
}

export async function applyCompany(
  db: D1Database,
  bucket: R2Bucket,
  ctx: CommandContext,
  sellerId: string,
  input: ApplicationInput,
) {
  const command = await managedLiveCommand(
    db,
    ctx,
    'company_applied',
    sellerId,
    input,
  );
  if (command.receipt.replayed)
    return command.receipt.result as { id: string; revision: number };
  if (
    ctx.expectedRevision !== null ||
    input.ownershipConfirmed !== true ||
    input.supplierRegistrationTaxAssessmentConfirmed !== true ||
    input.payoutBeneficiaryConfirmed !== true
  )
    throw new ManagedLiveError(
      'Check this maker’s registration, taxes, ownership, risk and who earns from the sale.',
      400,
    );
  const reason = liveText(
    input.reason,
    'shop’s eligibility, ownership transfer and risk details',
    20,
  );
  const current = await evaluateManagedLiveEligibility(db, sellerId, ctx.now);
  const { scope, financial } = current;
  const { unavailable, sellerBlockers } = programme(current);
  if (unavailable || sellerBlockers.length || !financial.scope)
    throw new ManagedLiveError(
      unavailable ?? sellerBlockers[0] ?? 'Check the company invoice details.',
    );
  if (scope.materialScopeDigest !== input.scopeDigest || current.clearance)
    throw new ManagedLiveError(
      'The shop details or checks changed. Refresh this shop.',
    );
  const digest = await programmeDigest(scope, financial.scope);
  const approval = await currentApproval(db, digest, ctx.now);
  if (!approval || approval.id !== input.approvalId)
    throw new ManagedLiveError(
      'The company approval changed or ended. Check the current review.',
    );
  const older = await earlierReview(db, current);
  if (older) throw new ManagedLiveError(earlierReviewMessage(older.reference));
  const record = await retainCompanyRecord(
    db,
    bucket,
    ctx,
    { sellerId, materialScopeDigest: input.scopeDigest },
    approval,
  );
  return saveReviewedClearance(
    db,
    ctx,
    {
      sellerId,
      scopeDigest: input.scopeDigest,
      evidenceIds: [record.id],
      financialScopeId: approval.financialScopeId,
      issuerModel: financial.scope.issuerModel,
      issuerScopeDigest: approval.issuerScopeDigest,
      issuer: approval.issuer,
      externalReference: approval.externalReference,
      issuedAt: approval.issuedAt,
      effectiveFrom: approval.effectiveFrom,
      validUntil: approval.validUntil,
      externalAuthenticityConfirmed: true,
      invoiceIssuerConfirmed: true,
      supplierRegistrationTaxAssessmentConfirmed:
        input.supplierRegistrationTaxAssessmentConfirmed,
      payoutBeneficiaryConfirmed: input.payoutBeneficiaryConfirmed,
      reason,
    },
    command,
    { approval, guards: record.guards },
  );
}

export async function withdrawCompany(
  db: D1Database,
  ctx: CommandContext,
  sellerId: string,
  input: WithdrawalInput,
) {
  const command = await companyDecision(
    db,
    ctx,
    sellerId,
    companyWithdrawn,
    input.approvalId,
    input,
  );
  if (command.replay) return command.replay;
  if (input.withdrawalConfirmed !== true)
    throw new ManagedLiveError(
      'Confirm that new orders will stop for all shops using this approval.',
      400,
    );
  const current = await evaluateManagedLiveEligibility(db, sellerId, ctx.now);
  if (!current.financial.scope)
    throw new ManagedLiveError('Check the company invoice details.');
  const digest = await programmeDigest(current.scope, current.financial.scope);
  const approval = await currentApproval(db, digest, ctx.now);
  if (!approval || approval.id !== input.approvalId)
    throw new ManagedLiveError('Refresh the current company review.');
  // Withdraw linked decisions in the same transaction, so even native order
  // checks that use only the seller clearance see the withdrawal immediately.
  return command.commit(
    [
      ...programmeLock(db, approval.financialScopeId),
      ...programmeGuard(db, digest, approval.id),
      db
        .prepare(`UPDATE managed_live_clearances SET state='revoked',revision=revision+1,revoked_by=?,
      revoked_at=${checkoutCommitClock(db)},revocation_reason=? WHERE state='active' AND ${linkedApprovalSql(db)}=?`)
        .bind(ctx.actorId, input.reason, approval.id),
    ],
    { id: approval.id, sourceSellerId: sellerId },
  );
}
