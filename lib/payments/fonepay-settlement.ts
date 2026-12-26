import { staffMutationGuard } from '../db/repositories/staff-mutation-guard';
import type { CommandContext } from '../workflows/contracts';
import { checkoutCommitClock } from '../checkout/commit-policy-guards';
import {
  bankReceiptMayAllocateSql,
  ManualPaymentError,
  paymentCommand,
  paymentGuard,
} from './manual-receipts';
import { fonepaySettledSql } from './fonepay-settlement-sql';

class AuthorityError extends ManualPaymentError {
  constructor(message: string) {
    super(message, 403);
  }
}
type Match = {
  orderId: string;
  receiptId: string;
  traceId: string;
  confirmed: boolean;
};
type Credit = {
  id: string;
  revision: number;
  bankAt: number;
  transaction: string;
};

// Match only one intact, independently verified credit. No matching by amount
// alone, no sharing a receipt with another order, recovery or cash handover.
function candidates(db: D1Database) {
  return `FROM orders o JOIN fonepay_checkout_intents f ON f.order_id=o.id
 JOIN payments p ON p.id=f.payment_id AND p.order_id=o.id
 JOIN company_money_receipts r ON r.amount_minor=p.amount_paisa AND r.currency='NPR'
 JOIN company_receipt_controls c ON c.receipt_id=r.id
 JOIN company_payment_account_current current_account ON current_account.version_id=r.account_version_id
 JOIN company_payment_account_versions account_version ON account_version.id=r.account_version_id AND account_version.status='verified'
 CROSS JOIN (SELECT ? AS id,? AS is_super_admin) finance_staff
 WHERE o.id=? AND o.payment_mode='prepaid' AND o.payment_status IN ('paid','part_refunded','refunded')
 AND p.status IN ('captured','part_refunded','refunded') AND p.provider='fonepay' AND p.currency='NPR'
 AND p.amount_paisa=o.grand_total_paisa AND f.captured_at IS NOT NULL AND f.trace_id IS NOT NULL
 AND (SELECT COUNT(*) FROM payments WHERE order_id=o.id)=1
 AND EXISTS(SELECT 1 FROM audit_logs a WHERE a.subject_id=o.id AND a.action='payment.fonepay_captured')
 AND (HEX(r.payer_reference)=HEX(f.reference_label) OR HEX(r.payer_reference)=HEX(f.trace_id))
 AND r.status='verified' AND (r.payer_user_id IS NULL OR r.payer_user_id=o.customer_id)
 AND r.bank_at>=o.created_at-60000 AND ${bankReceiptMayAllocateSql(db)}
 AND (finance_staff.is_super_admin=1 OR (
   o.customer_id<>finance_staff.id
   AND NOT EXISTS(SELECT 1 FROM order_items i JOIN seller_profiles s ON s.id=i.seller_id WHERE i.order_id=o.id AND s.user_id=finance_staff.id)
 ))
 AND NOT EXISTS(SELECT 1 FROM manual_receipt_uses u WHERE u.receipt_id=r.id AND u.state<>'released')
 AND NOT EXISTS(SELECT 1 FROM seller_recovery_allocations a WHERE a.receipt_id=r.id)
 AND NOT EXISTS(SELECT 1 FROM manual_receipt_uses u WHERE u.kind='order' AND u.target_id=o.id)
 AND NOT EXISTS(SELECT 1 FROM company_receipt_reversals x WHERE x.receipt_id=r.id)`;
}

export async function fonepaySettlement(
  db: D1Database,
  actorId: string,
  orderId: string,
) {
  const authority = await staffMutationGuard(
    db,
    actorId,
    'payment.receipt.verify',
    AuthorityError,
  );
  const status = await db
    .prepare(`SELECT ${fonepaySettledSql('o')} AS settled,
 EXISTS(SELECT 1 FROM manual_receipt_uses u WHERE u.target_id=o.id AND u.kind='order') AS assigned
 FROM orders o WHERE o.id=? AND EXISTS(SELECT 1 FROM payments p WHERE p.order_id=o.id AND p.provider='fonepay')`)
    .bind(orderId)
    .first<{ settled: number; assigned: number }>();
  if (!status) throw new ManualPaymentError('Check the original order.');
  const credits = await db
    .prepare(
      `SELECT r.id,c.revision,r.bank_at AS bankAt,r.transaction_identity AS bankTransaction ${candidates(db)} ORDER BY r.bank_at DESC LIMIT 20`,
    )
    .bind(actorId, Number(authority.role === 'super_admin'), orderId)
    .all<Omit<Credit, 'transaction'> & { bankTransaction: string }>();
  return {
    settled: Boolean(status.settled),
    review: Boolean(status.assigned && !status.settled),
    credits: credits.results.map(({ bankTransaction, ...row }) => ({
      ...row,
      transaction: bankTransaction,
    })),
  };
}

export async function matchFonepayReceipt(
  db: D1Database,
  context: CommandContext,
  input: Match,
) {
  if (
    input.confirmed !== true ||
    ![input.orderId, input.receiptId, input.traceId].every(
      (v) => typeof v === 'string' && /^[a-zA-Z0-9_-]{1,160}$/.test(v),
    )
  )
    throw new ManualPaymentError(
      'Check the bank credit and Fonepay transaction first.',
      400,
    );
  const { orderId, receiptId, traceId } = input;
  const authority = await staffMutationGuard(
    db,
    context.actorId,
    'payment.receipt.verify',
    AuthorityError,
  );
  const reason =
    'Finance checked the original Fonepay transaction against the completed company bank credit.';
  const cmd = await paymentCommand(
    db,
    context,
    'fonepay.matched',
    receiptId,
    input,
    authority.statements,
    reason,
  );
  if (cmd.receipt.replayed)
    return cmd.receipt.result as {
      orderId: string;
      receiptId: string;
      id: string;
    };
  const valid = `EXISTS(SELECT 1 ${candidates(db)} AND r.id=? AND HEX(f.trace_id)=HEX(?) AND c.revision=?)`;
  const args = [
    context.actorId,
    Number(authority.role === 'super_admin'),
    orderId,
    receiptId,
    traceId,
    Number(context.expectedRevision),
  ];
  if (
    context.expectedRevision === null ||
    !(await db
      .prepare('SELECT 1 WHERE ' + valid)
      .bind(...args)
      .first())
  )
    throw new ManualPaymentError(
      'Refresh the order and check the bank amount and payment reference.',
    );
  const id = crypto.randomUUID(),
    clock = checkoutCommitClock(db);
  return cmd.commit(
    [
      db
        .prepare('UPDATE orders SET updated_at=updated_at WHERE id=?')
        .bind(orderId),
      ...paymentGuard(db, valid, args),
      db
        .prepare(
          'UPDATE company_receipt_controls SET revision=revision+1 WHERE receipt_id=? AND revision=?',
        )
        .bind(receiptId, Number(context.expectedRevision)),
      ...paymentGuard(db, 'changes()=1'),
      db
        .prepare(`INSERT INTO manual_receipt_uses(id,receipt_id,kind,target_id,amount_minor,state,created_by,created_at)
 SELECT ?,id,'order',?,amount_minor,'allocated',?,${clock} FROM company_money_receipts WHERE id=?`)
        .bind(id, orderId, context.actorId, receiptId),
      ...paymentGuard(db, 'changes()=1'),
      db
        .prepare(`INSERT INTO audit_logs(id,actor_id,action,subject_type,subject_id,reason,next_json,created_at)
 SELECT ?,?,'payment.fonepay_matched','order',o.id,?,
   json_object('receiptId',?,'traceId',?,
     'ownOrder',CASE WHEN o.customer_id=? THEN 1 ELSE 0 END,
     'ownShop',CASE WHEN EXISTS(SELECT 1 FROM order_items i JOIN seller_profiles s ON s.id=i.seller_id
       WHERE i.order_id=o.id AND s.user_id=?) THEN 1 ELSE 0 END),${clock}
 FROM orders o WHERE o.id=?`)
        .bind(
          id,
          context.actorId,
          reason,
          receiptId,
          traceId,
          context.actorId,
          context.actorId,
          orderId,
        ),
      ...paymentGuard(db, 'changes()=1'),
      db
        .prepare(`UPDATE manual_payment_exceptions SET state='resolved',revision=revision+1,last_event_id=?,updated_at=${clock}
 WHERE source_key=? AND receipt_id=? AND state<>'resolved'`)
        .bind(id, 'receipt:' + receiptId, receiptId),
    ],
    { id, orderId, receiptId },
  );
}
