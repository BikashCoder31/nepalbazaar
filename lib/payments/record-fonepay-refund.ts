import type { CommandContext } from '../workflows/contracts';
import { checkoutCommitClock } from '../checkout/commit-policy-guards';
import { financialNoticeStatements } from '../operations/financial-notices';
import { getRefundObligation, refundCommand, refundIndependence, refundText, RefundObligationError } from './refund-obligations';
import { resolveCancellationException, orderRefundStatus, refundSourceGuards } from './refund-execution';
import { refundBankStaffEvidenceSql } from './refund-evidence';
import { availableFonepaySql, captureTraceSql, verifiedFonepayRefundSql } from './fonepay-refund-proof';
import { paymentGuard } from './manual-receipts';

export interface FonepayRefundRecord {
  obligationId: string;
  originalTraceId: string;
  refundReference: string;
  amountPaisa: number;
  refundedAt: number;
  evidenceReference: string;
  originalPayerCredited: boolean;
  noOtherRefund: boolean;
  reason: string;
}

// One immutable event primary key per provider reference across all orders and staff.
// Only the private event carries the reference. Notifications use the opaque ID.
async function eventKey(reference: string) {
  const bytes = new TextEncoder().encode('fonepay-refund:' + reference.toUpperCase());
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('');
}

/** Records a completed external credit. No network call, bank packet or wallet payment. */
export async function recordFonepayRefund(db: D1Database, ctx: CommandContext, input: FonepayRefundRecord) {
  const id = refundText(input.obligationId, 'refund ID', 1, 191);
  const cmd = await refundCommand(db, ctx, 'fonepay_refunded', id, input, true);
  if (cmd.receipt.replayed) return cmd.receipt.result as { id: string; revision: number };
  const row = await getRefundObligation(db, id);
  if (!row || row.id !== id || row.state !== 'open' || row.sourceKind !== 'cancellation' ||
      !row.orderId || row.revision.toString() !== ctx.expectedRevision || row.walletPaisa || row.cashPaisa <= 0)
    throw new RefundObligationError('Open the current approved Fonepay cancellation. Check for an earlier refund first.');
  const independent = await refundIndependence(db, ctx.actorId, row.customerId, row.orderId, row.receiptId, true);
  const reference = refundText(input.refundReference, 'Fonepay refund reference', 4, 128);
  const trace = refundText(input.originalTraceId, 'original Fonepay transaction ID', 1, 191);
  refundText(input.reason, 'reason for recording the refund', 10);
  if (!/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/.test(reference) || reference.toUpperCase() === trace.toUpperCase() ||
      reference.toUpperCase().startsWith('SIM-') || input.originalPayerCredited !== true || input.noOtherRefund !== true)
    throw new RefundObligationError('Check the separate refund reference and confirm one completed credit to the original payer.', 400);
  if (input.amountPaisa !== row.cashPaisa || !Number.isSafeInteger(input.refundedAt) || input.refundedAt < row.authorizedAt)
    throw new RefundObligationError('Match the full approved amount and the Nepal time of the completed refund.', 400);
  const clock = checkoutCommitClock(db);
  const proof = `EXISTS(SELECT 1 FROM finance_evidence_intents i JOIN finance_evidence_files file ON i.id=file.id
    WHERE i.scope_kind='obligation' AND HEX(i.scope_id)=HEX(?) AND HEX(i.id)=HEX(?) AND HEX(i.uploaded_by)=HEX(?)
      AND ${refundBankStaffEvidenceSql(db,'i','?')} AND file.retained_at<=${clock})`;
  const proofValues = [row.id, input.evidenceReference, ctx.actorId, row.customerId];
  if (typeof input.evidenceReference !== 'string' || !input.evidenceReference.startsWith('fin-file-') ||
      !await db.prepare('SELECT 1 WHERE ' + proof).bind(...proofValues).first())
    throw new RefundObligationError('Upload the completed refund receipt privately on this refund first.', 400);

  const eventId = await eventKey(reference);
  const criteria = `FROM refund_obligations r JOIN fonepay_checkout_intents f ON f.order_id=r.order_id
    WHERE r.id=? AND r.revision=? AND r.cash_paisa=? AND HEX(f.trace_id)=HEX(?)
      AND f.captured_at IS NOT NULL AND f.captured_at<=? AND ?<=${clock} AND UPPER(f.reference_label)<>UPPER(?)
      AND EXISTS(SELECT 1 ${availableFonepaySql(db)} AND HEX(paid.id)=HEX(f.payment_id)
        AND HEX(${captureTraceSql(db)})=HEX(f.trace_id))
      AND NOT EXISTS(SELECT 1 FROM refund_obligation_events seen WHERE seen.id=?)`;
  const values = [id, row.revision, row.cashPaisa, trace, input.refundedAt, input.refundedAt, reference, eventId];
  const match = await db.prepare('SELECT f.payment_id AS paymentId ' + criteria).bind(...values).first<{ paymentId: string }>();
  if (!match) throw new RefundObligationError('Check the original transaction ID, refund time and reference. Stop if another refund exists or is in progress.');

  const details = { ...input, originalTraceId: trace, refundReference: reference, paymentId: match.paymentId };
  const statements = [
    ...await refundSourceGuards(db, row), ...independent,
    ...paymentGuard(db, `EXISTS(SELECT 1 ${criteria} AND HEX(f.payment_id)=HEX(?)) AND ${proof}`, [...values, match.paymentId, ...proofValues]),
    db.prepare(`UPDATE refund_obligations SET state='completed',revision=revision+1,owner_id=?
      WHERE id=? AND revision=? AND state='open'`).bind(ctx.actorId, id, row.revision),
    ...paymentGuard(db, 'changes()=1'),
    db.prepare(`INSERT INTO refund_obligation_events(id,obligation_id,actor_id,action,public_message,private_details_json,request_id,created_at)
      VALUES(?,?,?,'fonepay_refunded','Finance recorded a completed Fonepay refund to the original payer.',?,?,${clock})`)
      .bind(eventId, id, ctx.actorId, JSON.stringify(details), ctx.requestId),
    // Only a paid bank packet may change the source to 'paid'. Retain the original
    // authorization and attach provider proof to the single completed obligation.
    resolveCancellationException(db, ctx, row),
    ...orderRefundStatus(db, row.orderId),
    ...paymentGuard(db, `EXISTS(SELECT 1 FROM refund_obligations r WHERE r.id=? AND ${verifiedFonepayRefundSql(db,'r')})`, [id]),
    ...await financialNoticeStatements(db, ctx, { kind: 'finance.refund', sourceId: id, status: 'fonepay_refunded', nativeEventId: eventId }),
  ];
  return cmd.commit(statements, { id, revision: row.revision + 1 });
}
