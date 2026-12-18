import { checkoutCommitClock } from '../checkout/commit-policy-guards';
import { payableOrderTotalSql } from '../db/repositories/platform-service-fee';
import { offerGuard } from '../products/offer-support';
import { readFonepayIntent, type FonepayTarget } from './fonepay-checkout-orders';
import type { createFonepayCheckoutClient } from './fonepay-checkout-v2';

type Intent = NonNullable<Awaited<ReturnType<typeof readFonepayIntent>>>;
type Client = Pick<ReturnType<typeof createFonepayCheckoutClient>, 'generateQr' | 'getStatus'>;

// Recovery never rotates a reference. Only the designated buyer of the single
// company item may ask the provider once for the same bill, within the permit.
function eligibility(db: D1Database, target: FonepayTarget, intent: Intent) {
  if (!target.deliverySellerId || !target.autoRelease || target.paused || target.publicCheckout ||
      target.stagingUntil || target.simulated || intent.failed || intent.deadline !== null ||
      intent.qrRequestedAt === null || intent.qrBlockedAt === null || intent.qrPayload !== null ||
      intent.traceId !== null || intent.amountPaisa > target.maxAmountPaisa) return null;
  const sql = `EXISTS(SELECT 1 FROM company_sale_lines l JOIN company_sale_permits a ON a.id=l.permit_id
    JOIN orders o ON o.id=l.order_id AND o.customer_id=a.buyer_id
    JOIN users u ON u.id=o.customer_id AND u.status='active'
    JOIN user_roles r ON r.user_id=u.id AND r.role='customer'
    JOIN order_items i ON i.id=l.order_item_id AND i.order_id=o.id AND i.product_id=a.product_id AND i.seller_id=a.seller_id
    JOIN order_fulfillment_holds h ON h.order_item_id=i.id AND h.source_id=o.id
    JOIN fonepay_checkout_intents f ON f.order_id=o.id
    JOIN payments p ON p.order_id=o.id AND p.id=f.payment_id
    WHERE o.id=? AND o.order_number=? AND o.customer_id=? AND a.seller_id=? AND a.product_id=? AND i.quantity=1
    AND a.expires_at>${checkoutCommitClock(db)} AND NOT EXISTS(SELECT 1 FROM company_sale_revocations v WHERE v.permit_id=a.id)
    AND h.source_type='fonepay_delivery_test' AND h.ended_at IS NULL AND h.prevents_preparation=1 AND h.prevents_handoff=1
    AND o.status='pending_payment' AND o.payment_status='pending' AND o.payment_mode='prepaid' AND o.currency='NPR'
    AND p.id=? AND p.provider='fonepay' AND p.status='pending' AND p.currency='NPR' AND p.amount_paisa=?
    AND p.amount_paisa=${payableOrderTotalSql('o')} AND (SELECT COUNT(*) FROM payments x WHERE x.order_id=o.id)=1
    AND (SELECT COUNT(*) FROM order_items x WHERE x.order_id=o.id)=1
    AND f.terminal_id=? AND f.reference_label=? AND f.qr_requested_at=? AND f.qr_blocked_at=?
    AND f.qr_payload IS NULL AND f.captured_at IS NULL AND f.trace_id IS NULL
    AND NOT EXISTS(SELECT 1 FROM audit_logs x WHERE x.subject_id=o.id AND x.action='payment.fonepay_failed'))`;
  const args = [intent.orderId, intent.orderNumber, target.buyerId, target.deliverySellerId, target.productId,
    intent.paymentId, intent.amountPaisa, target.terminalId, intent.referenceLabel, intent.qrRequestedAt, intent.qrBlockedAt];
  return { sql, args };
}

const unused = `NOT EXISTS(SELECT 1 FROM audit_logs WHERE subject_id=? AND action='payment.fonepay_recovery_requested')`;

export async function canRecoverCompanyQr(db: D1Database, target: FonepayTarget, intent: Intent) {
  const guard = eligibility(db, target, intent);
  return Boolean(guard && await db.prepare('SELECT 1 WHERE ' + guard.sql + ' AND ' + unused)
    .bind(...guard.args, intent.orderId).first());
}

export async function recoverCompanyQr(db: D1Database, target: FonepayTarget, orderNumber: string, client: Client) {
  const intent = await readFonepayIntent(db, target, orderNumber);
  if (!intent || !await canRecoverCompanyQr(db, target, intent)) return false;
  const guard = eligibility(db, target, intent);
  if (!guard) return false;
  const noRecord = async () => {
    const status = await client.getStatus(intent);
    return status.status === 'pending' && status.noRecord === true;
  };
  if (!await noRecord()) return false;
  const { orderId, referenceLabel, amountPaisa } = intent;
  const lock = () => db.prepare('UPDATE orders SET updated_at=updated_at WHERE id=?').bind(orderId);
  const audit = (action: string, reason: string) => db.prepare(`INSERT INTO audit_logs
    (id,actor_id,action,subject_type,subject_id,reason,next_json,created_at) VALUES(?,?,?,'order',?,?,?,?)`)
    .bind(crypto.randomUUID(), target.buyerId, action, orderId, reason, JSON.stringify({referenceLabel, amountPaisa}), Date.now());
  // Commit the claim before the network call. A 409, interruption or mismatch
  // leaves the hold and original reference intact, even across concurrent tabs.
  await db.batch([
    lock(), ...offerGuard(db, guard.sql + ' AND ' + unused, [...guard.args, orderId]),
    audit('payment.fonepay_recovery_requested', 'Buyer reported no debit and requested the same payment reference.'),
  ]);
  const qr = await client.generateQr({ referenceLabel, amountPaisa, billId: orderNumber });
  if (!await noRecord()) return false;
  await db.batch([
    lock(), ...offerGuard(db, guard.sql, guard.args),
    db.prepare(`UPDATE fonepay_checkout_intents SET qr_payload=?,qr_display_name=?,qr_blocked_at=NULL
      WHERE order_id=? AND reference_label=? AND captured_at IS NULL`)
      .bind(qr.qrString, qr.displayName, orderId, referenceLabel),
    audit('payment.fonepay_qr_recovered', 'Fonepay returned the original reference with the matching merchant and amount.'),
  ]);
  return true;
}
