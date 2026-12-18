import {checkoutCommitClock} from '../checkout/commit-policy-guards';
import {closeUnpaidFonepay,failedReferenceSql,FONEPAY_WINDOW_MS} from './manual-payment-lifecycle';
import { prepareOrderResponseRelease } from '../orders/response-workflow';
import { prepareInitialResponseNotices } from '../orders/response-notifications';
import { payableOrderTotalSql } from '../db/repositories/platform-service-fee';
import { offerGuard } from '../products/offer-support';
import { FonepayCheckoutError, type createFonepayCheckoutClient } from './fonepay-checkout-v2';

export type FonepayTarget = { buyerId: string; productId: string; terminalId: string; maxAmountPaisa: number; autoRelease?: boolean; publicCheckout?:boolean; paused?:boolean; simulated?:boolean; stagingUntil?:number; deliverySellerId?:string };
type Client = Pick<ReturnType<typeof createFonepayCheckoutClient>, 'generateQr'|'authenticate'|'getStatus'>;

type StoredIntent = {
  deadline:number|null;
  checkedAt:number;
  failed:number;
  orderId: string;
  orderNumber: string;
  paymentId: string;
  referenceLabel: string;
  amountPaisa: number;
  orderStatus: string;
  orderPaymentStatus: string;
  paymentStatus: string;
  qrRequestedAt: number | null;
  qrBlockedAt: number | null;
  qrPayload: string | null;
  qrDisplayName: string | null;
  traceId: string | null;
};

export function prepareFonepayIntent(db: D1Database, orderId: string, paymentId: string, terminalId: string, autoRelease = false, publicCheckout = false, deliverySellerId?: string) {
  const holdId=(db as D1Database & {dialect?:string}).dialect==='mariadb' ? "CONCAT('fp:',id)" : "'fp:' || id";
  const referenceLabel = orderId.replaceAll('-', '').slice(0, 30);
  const now = Date.now();
  return [
    db.prepare(`INSERT INTO fonepay_checkout_intents(order_id,payment_id,terminal_id,reference_label)
      VALUES (?,?,?,?)`).bind(orderId, paymentId, terminalId, referenceLabel),
    db.prepare(`INSERT INTO order_fulfillment_holds(id,order_item_id,reason,source_type,source_id,
      prevents_preparation,prevents_handoff,started_at,review_due_at)
      SELECT ${holdId},id,'safety',?,?,1,1,?,? FROM order_items WHERE order_id=?`)
      .bind(deliverySellerId ? 'fonepay_delivery_test' : publicCheckout ? 'fonepay_public' : autoRelease ? 'fonepay_payment' : 'fonepay_pilot', orderId, now, now, orderId),
  ];
}

export async function fonepayStorageReady(db: D1Database) {
  try {
    await db.prepare(`SELECT order_id,payment_id,terminal_id,reference_label,qr_requested_at,qr_blocked_at,qr_payload,qr_display_name,
      trace_id,captured_at FROM fonepay_checkout_intents WHERE 1=0`).all();
    return true;
  } catch { return false; }
}

export async function readFonepayOrderProof(db: D1Database, orderId: string) {
  const payment = await db.prepare(`SELECT p.id,p.amount_paisa AS amountPaisa,p.status AS paymentStatus,
    (SELECT COUNT(*) FROM payments all_payments WHERE all_payments.order_id=p.order_id) AS paymentCount
    FROM payments p WHERE p.order_id=? AND p.provider='fonepay'`).bind(orderId)
    .first<{ id: string; amountPaisa: number; paymentStatus: string; paymentCount: number }>();
  if (!payment) return null;
  const intent = await db.prepare(`SELECT reference_label AS referenceLabel,trace_id AS traceId
    FROM fonepay_checkout_intents WHERE order_id=? AND payment_id=?`).bind(orderId, payment.id)
    .first<{ referenceLabel: string; traceId: string | null }>();
  return { ...payment, ...intent };
}

export async function readFonepayIntent(db: D1Database, target: FonepayTarget, orderNumber: string) {
  return db.prepare(`SELECT o.id AS orderId,o.order_number AS orderNumber,p.id AS paymentId,f.reference_label AS referenceLabel,
    p.amount_paisa AS amountPaisa,o.status AS orderStatus,o.payment_status AS orderPaymentStatus,p.status AS paymentStatus,
    CASE WHEN EXISTS(SELECT 1 FROM order_fulfillment_holds h WHERE h.source_id=o.id AND h.source_type='fonepay_public')
      THEN o.created_at+${FONEPAY_WINDOW_MS} ELSE NULL END AS deadline,
    ${checkoutCommitClock(db)} AS checkedAt, ${failedAttempt(db)} AS failed,
    f.qr_requested_at AS qrRequestedAt,f.qr_blocked_at AS qrBlockedAt,f.qr_payload AS qrPayload,
    f.qr_display_name AS qrDisplayName,f.trace_id AS traceId
    FROM fonepay_checkout_intents f JOIN payments p ON p.id=f.payment_id AND p.order_id=f.order_id
    JOIN orders o ON o.id=f.order_id JOIN users u ON u.id=o.customer_id AND u.status='active'
    JOIN user_roles r ON r.user_id=u.id AND r.role='customer'
    WHERE o.order_number=? AND o.customer_id=? AND f.terminal_id=? AND o.payment_mode='prepaid' AND o.currency='NPR'
    ${target.stagingUntil ? `AND EXISTS(SELECT 1 FROM order_fulfillment_holds h WHERE h.source_id=o.id
      AND h.source_type='fonepay_pilot' AND h.ended_at IS NULL AND h.prevents_preparation=1 AND h.prevents_handoff=1)` : ''}
    ${target.deliverySellerId ? `AND EXISTS(SELECT 1 FROM order_items i JOIN order_fulfillment_holds h ON h.order_item_id=i.id
      WHERE i.order_id=o.id AND i.seller_id=? AND h.source_type='fonepay_delivery_test' AND h.source_id=o.id)` : ''}
    AND p.provider='fonepay' AND p.currency='NPR' AND (p.amount_paisa=${payableOrderTotalSql('o')}
      OR (o.status='cancelled' AND p.status='cancelled')
      OR (f.captured_at IS NOT NULL AND f.trace_id IS NOT NULL AND p.amount_paisa=o.grand_total_paisa))
    AND (?=1 OR (EXISTS(SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.product_id=? AND i.quantity=1)
    AND (SELECT COUNT(*) FROM order_items i WHERE i.order_id=o.id)=1))`)
    .bind(orderNumber, target.buyerId, target.terminalId, ...(target.deliverySellerId ? [target.deliverySellerId] : []), target.publicCheckout?1:0, target.productId).first<StoredIntent>();
}

function isPending(intent: StoredIntent) {
  return intent.orderStatus === 'pending_payment' && intent.orderPaymentStatus === 'pending' && intent.paymentStatus === 'pending';
}

function failedAttempt(db:D1Database) {
  return `EXISTS(SELECT 1 FROM audit_logs a WHERE a.subject_id=f.order_id AND a.action='payment.fonepay_failed'
    AND a.request_id=${failedReferenceSql(db,'f.reference_label')})`;
}

function blockQr(db: D1Database, intent: StoredIntent, now: number) {
  return db.prepare(`UPDATE fonepay_checkout_intents SET qr_blocked_at=?,qr_payload=NULL,qr_display_name=NULL
    WHERE order_id=? AND reference_label=? AND qr_blocked_at IS NULL AND captured_at IS NULL`).bind(now, intent.orderId,intent.referenceLabel).run();
}

export async function requestFonepayQr(db: D1Database, target: FonepayTarget, orderNumber: string, client: Client, now = Date.now()) {
  const intent = await readFonepayIntent(db, target, orderNumber);
  if (target.paused || !intent || intent.amountPaisa > target.maxAmountPaisa || !isPending(intent) || intent.qrBlockedAt !== null) return null;
  const deadline = target.stagingUntil ?? intent.deadline;
  if (deadline!==null && Math.max(intent.checkedAt,now)>=deadline) return null;
  if (intent.qrPayload && intent.qrDisplayName) return { qrString: intent.qrPayload, displayName: intent.qrDisplayName };
  if (intent.qrRequestedAt !== null) return null;
  await client.authenticate();
  const reserved = await db.prepare(`UPDATE fonepay_checkout_intents SET qr_requested_at=?
    WHERE order_id=? AND reference_label=? AND qr_requested_at IS NULL AND qr_blocked_at IS NULL AND captured_at IS NULL
    AND (? IS NULL OR ${checkoutCommitClock(db)}<?)
    AND EXISTS(SELECT 1 FROM orders WHERE id=? AND status='pending_payment' AND payment_status='pending')`)
    .bind(now,intent.orderId,intent.referenceLabel,deadline,deadline,intent.orderId).run();
  if (reserved.meta.changes !== 1) return null;
  // A timeout, duplicate or invalid QR can mean the provider created a QR. Keep the
  // original reference and reconcile via the status endpoint before another attempt.
  const qr = await client.generateQr({ ...intent, billId: intent.orderNumber }).catch(async (error: unknown) => {
    await blockQr(db, intent, now);
    throw error;
  });
  const stored = await db.prepare(`UPDATE fonepay_checkout_intents SET qr_payload=?,qr_display_name=?
    WHERE order_id=? AND reference_label=? AND qr_requested_at=? AND qr_blocked_at IS NULL AND captured_at IS NULL`)
    .bind(qr.qrString, qr.displayName, intent.orderId,intent.referenceLabel, now).run();
  return stored.meta.changes === 1 ? qr : null;
}

export async function checkFonepayPayment(db: D1Database, target: FonepayTarget, orderNumber: string, client: Client, now = Date.now()) {
  const original = await readFonepayIntent(db, target, orderNumber);
  if (!original) return null;
  const evidence = { amountPaisa: original.amountPaisa, orderNumber, referenceLabel: original.referenceLabel };
  if (original.traceId && original.orderPaymentStatus === 'paid' && original.paymentStatus === 'captured') {
    if (target.autoRelease && original.orderStatus === 'placed') await releaseVerifiedPayment(db,target,original,original.traceId,now);
    return { ...evidence, status: 'paid' as const, traceId: original.traceId };
  }
  if (original.failed) return {...evidence,status:'failed' as const};
  if (!isPending(original) || original.qrRequestedAt === null) return { ...evidence, status: 'pending' as const };
  const result = await client.getStatus(original).catch(async (error: unknown) => {
    // A temporary transport failure says nothing about the underlying payment.
    if (!(error instanceof FonepayCheckoutError && error.code === 'unavailable')) await blockQr(db, original, now);
    throw error;
  });
  if (result.status === 'failed') {
    if(original.deadline===null || original.qrBlockedAt!==null) await blockQr(db,original,now);
    else await db.batch([
      db.prepare(`UPDATE fonepay_checkout_intents SET qr_blocked_at=?,qr_payload=NULL,qr_display_name=NULL
        WHERE order_id=? AND reference_label=? AND qr_blocked_at IS NULL AND captured_at IS NULL`)
        .bind(now,original.orderId,original.referenceLabel),
      db.prepare(`INSERT INTO audit_logs(id,actor_id,action,subject_type,subject_id,reason,request_id,next_json,created_at)
        SELECT ?,NULL,'payment.fonepay_failed','order',?,'Fonepay reported a failed payment.',?,?,? WHERE changes()=1`)
        .bind(crypto.randomUUID(),original.orderId,'fp-failed:'+original.referenceLabel,JSON.stringify(evidence),now)
    ]);
  }
  if (result.status !== 'success') return { ...evidence, status: result.status };

  const { orderId, paymentId, amountPaisa, referenceLabel } = original;
  const intentGuard = `EXISTS(SELECT 1 FROM fonepay_checkout_intents f JOIN orders o ON o.id=f.order_id
    JOIN payments p ON p.id=f.payment_id AND p.order_id=o.id JOIN users u ON u.id=o.customer_id AND u.status='active'
    JOIN user_roles r ON r.user_id=u.id AND r.role='customer'
    WHERE f.order_id=? AND f.payment_id=? AND f.terminal_id=? AND f.reference_label=? AND f.captured_at IS NULL AND NOT ${failedAttempt(db)}
    AND o.customer_id=? AND o.status='pending_payment' AND o.payment_status='pending' AND o.currency='NPR'
    AND p.provider='fonepay' AND p.status='pending' AND p.currency='NPR' AND p.amount_paisa=?
    AND p.amount_paisa=${payableOrderTotalSql('o')})`;
  try {
    await db.batch([
      db.prepare('UPDATE orders SET updated_at=updated_at WHERE id=?').bind(orderId),
      ...offerGuard(db, intentGuard, [orderId, paymentId, target.terminalId, referenceLabel, target.buyerId, amountPaisa]),
      db.prepare(`UPDATE fonepay_checkout_intents SET trace_id=?,captured_at=?,qr_payload=NULL,qr_display_name=NULL WHERE order_id=?`)
        .bind(result.traceId, now, orderId),
      db.prepare(`UPDATE payments SET status='captured',updated_at=? WHERE id=?`).bind(now, paymentId),
      db.prepare(`UPDATE orders SET status='placed',payment_status='paid',updated_at=? WHERE id=?`).bind(now, orderId),
      db.prepare(`INSERT INTO order_status_events(id,order_id,from_status,to_status,note,actor_id,created_at)
        VALUES (?,?,'pending_payment','placed','Fonepay payment verified. Check order holds before packing.',?,?)`)
        .bind(crypto.randomUUID(), orderId, target.buyerId, now),
      db.prepare(`INSERT INTO audit_logs(id,actor_id,action,subject_type,subject_id,reason,next_json,created_at)
        VALUES (?,?,'payment.fonepay_captured','order',?,'Verified Fonepay v2 payment status',?,?)`)
        .bind(crypto.randomUUID(), target.buyerId, orderId, JSON.stringify({ ...evidence, traceId: result.traceId }), now),
    ]);
  } catch {
    const saved = await readFonepayIntent(db, target, orderNumber);
    if (saved?.traceId !== result.traceId || saved.orderPaymentStatus !== 'paid' || saved.paymentStatus !== 'captured') {
      await blockQr(db, original, now);
      throw new FonepayCheckoutError('invalid_evidence');
    }
  }
  if (target.autoRelease) await releaseVerifiedPayment(db,target,original,result.traceId,now);
  return { ...evidence, status: 'paid' as const, traceId: result.traceId };
}

// Payment capture is durable before release. A crash between the two is safe:
// the same verified trace can finish release without charging or querying again.
async function releaseVerifiedPayment(db:D1Database,target:FonepayTarget,intent:StoredIntent,traceId:string,now:number) {
  const {orderId,paymentId,amountPaisa,referenceLabel}=intent;
  if (!target.autoRelease || amountPaisa > target.maxAmountPaisa || !traceId) return;
  const eligible = `EXISTS(SELECT 1 FROM orders o
    JOIN fonepay_checkout_intents f ON f.order_id=o.id JOIN payments pay ON pay.id=f.payment_id AND pay.order_id=o.id
    JOIN users u ON u.id=o.customer_id AND u.status='active'
    JOIN user_roles role_check ON role_check.user_id=u.id AND role_check.role='customer'
    WHERE o.id=? AND o.customer_id=? AND o.status='placed' AND o.payment_status='paid' AND o.payment_mode='prepaid'
      AND o.currency='NPR' AND pay.id=? AND pay.status='captured' AND pay.provider='fonepay' AND pay.currency='NPR'
      AND pay.amount_paisa=? AND pay.amount_paisa=${payableOrderTotalSql('o')}
      AND f.terminal_id=? AND f.reference_label=? AND f.trace_id=? AND f.captured_at IS NOT NULL
      AND f.qr_requested_at IS NOT NULL AND f.qr_blocked_at IS NULL
      AND (SELECT COUNT(*) FROM payments all_payments WHERE all_payments.order_id=o.id)=1
      AND NOT EXISTS(SELECT 1 FROM first_cod_reviews c WHERE c.order_id=o.id AND c.status<>'confirmed')
      AND EXISTS(SELECT 1 FROM order_items i WHERE i.order_id=o.id)
      AND (?=1 OR (SELECT COUNT(*) FROM order_items i WHERE i.order_id=o.id)=1)
      AND NOT EXISTS(SELECT 1 FROM order_items i WHERE i.order_id=o.id AND (
        i.fulfillment_status<>'confirmed' OR (?=0 AND (i.product_id<>? OR i.quantity<>1))
        ${target.deliverySellerId ? 'OR i.seller_id<>?' : ''}
        OR (SELECT COUNT(*) FROM order_fulfillment_holds h WHERE h.order_item_id=i.id AND h.ended_at IS NULL)<>1
        OR NOT EXISTS(SELECT 1 FROM order_fulfillment_holds h WHERE h.order_item_id=i.id
          AND h.source_type=? AND h.source_id=o.id AND h.reason='safety' AND h.ended_at IS NULL
          AND h.prevents_preparation=1 AND h.prevents_handoff=1)
        OR EXISTS(SELECT 1 FROM seller_restrictions r WHERE r.seller_id=i.seller_id AND r.obligation_mode<>'allow_existing'
          AND (r.mode='disabled' OR (r.mode='suspended' AND r.suspended_until>?))))))`;
  const isPublic=target.publicCheckout?1:0;
  const holdType=target.deliverySellerId?'fonepay_delivery_test':isPublic?'fonepay_public':'fonepay_payment';
  const args=[orderId,target.buyerId,paymentId,amountPaisa,target.terminalId,referenceLabel,traceId,isPublic,isPublic,target.productId,
    ...(target.deliverySellerId ? [target.deliverySellerId] : []),holdType,now];
  if (!await db.prepare('SELECT 1 WHERE '+eligible).bind(...args).first()) return;
  const reason='Fonepay confirmed the exact order amount. Ready to pack.';
  try {
    await db.batch([
      db.prepare('UPDATE orders SET updated_at=updated_at WHERE id=?').bind(orderId),
      ...offerGuard(db,eligible,args),
      db.prepare(`UPDATE order_fulfillment_holds SET ended_at=?,release_reason=?,revision=revision+1
        WHERE source_type=? AND source_id=? AND ended_at IS NULL
          AND order_item_id IN (SELECT id FROM order_items WHERE order_id=?)`).bind(now,reason,holdType,orderId,orderId),
      db.prepare("UPDATE orders SET status='confirmed',updated_at=? WHERE id=? AND status='placed' AND payment_status='paid'").bind(now,orderId),
      db.prepare(`INSERT INTO order_status_events(id,order_id,from_status,to_status,note,actor_id,created_at)
        VALUES(?,?,'placed','confirmed',?,NULL,?)`).bind(crypto.randomUUID(),orderId,reason,now),
      ...prepareOrderResponseRelease(db,orderId,'fonepay'),
      ...await prepareInitialResponseNotices(db,orderId),
      db.prepare(`INSERT INTO audit_logs(id,actor_id,action,subject_type,subject_id,reason,next_json,request_id,created_at)
        VALUES(?,NULL,'payment.fonepay_released','order',?,?,?,?,?)`)
        .bind(crypto.randomUUID(),orderId,reason,JSON.stringify({paymentId,traceId,amountPaisa}),'fonepay-release:'+orderId,now),
    ]);
  } catch (error) {
    // A concurrent check or a new hold can win while we assemble the batch.
    if (await db.prepare('SELECT 1 WHERE '+eligible).bind(...args).first()) throw error;
  }
}

export async function checkOutstandingFonepay(db:D1Database,target:FonepayTarget,client:Client) {
  if(target.publicCheckout) return checkPublicPayments(db,target,client);
  // There is at most one active order per pilot buyer and terminal.
  const row=await db.prepare(`SELECT o.order_number AS number FROM orders o
    JOIN fonepay_checkout_intents f ON f.order_id=o.id
    WHERE o.customer_id=? AND f.terminal_id=? AND f.qr_requested_at IS NOT NULL AND f.qr_blocked_at IS NULL
      AND ((o.status='pending_payment' AND o.payment_status='pending') OR
        (?=1 AND o.status='placed' AND o.payment_status='paid' AND EXISTS(
          SELECT 1 FROM order_fulfillment_holds h WHERE h.source_type=? AND h.source_id=o.id AND h.ended_at IS NULL)))
    LIMIT 1`).bind(target.buyerId,target.terminalId,target.autoRelease?1:0,target.deliverySellerId?'fonepay_delivery_test':'fonepay_payment').first<{number:string}>();
  if (!row) return 'idle';
  const result = await checkFonepayPayment(db,target,row.number,client);
  return result?.status ?? 'review';
}

// Bound work per tick. Rotate the least recently checked orders first, including
// a captured payment whose release was interrupted. One failure cannot block others.
async function checkPublicPayments(db:D1Database, target:FonepayTarget, client:Client) {
  const started = performance.now();
  const rows=await db.prepare(`SELECT o.order_number AS number,o.customer_id AS buyerId,p.id AS paymentId
    FROM fonepay_checkout_intents f JOIN orders o ON o.id=f.order_id
    JOIN payments p ON p.id=f.payment_id AND p.order_id=o.id
    WHERE f.terminal_id=? AND f.qr_requested_at IS NOT NULL AND NOT ${failedAttempt(db)}
      AND EXISTS(SELECT 1 FROM order_fulfillment_holds h WHERE h.source_id=o.id AND h.source_type='fonepay_public' AND h.ended_at IS NULL)
      AND (f.qr_blocked_at IS NULL OR f.captured_at IS NULL)
      AND p.provider='fonepay' AND ((o.status='pending_payment' AND o.payment_status='pending')
        OR (?=1 AND o.status='placed' AND o.payment_status='paid' AND EXISTS(
        SELECT 1 FROM order_fulfillment_holds h WHERE h.source_id=o.id AND h.source_type='fonepay_public' AND h.ended_at IS NULL)))
    ORDER BY p.updated_at,p.id LIMIT 16`).bind(target.terminalId,target.autoRelease?1:0)
    .all<{number:string;buyerId:string;paymentId:string}>();
  const states = new Set<string>(await expireUnpaidFonepay(db,target.terminalId) ? ['review'] : []);
  for (const row of rows.results) {
    // Reserve time for login and status (8 seconds each) within the 55-second job.
    // Unchecked orders keep their place at the front of the next run.
    if (performance.now() - started >= 32_000) {
      states.add('pending');
      break;
    }
    try {
      await db.prepare("UPDATE payments SET updated_at=? WHERE id=? AND provider='fonepay' AND status IN ('pending','captured')").bind(Date.now(),row.paymentId).run();
      const result=await checkFonepayPayment(db,{...target,buyerId:row.buyerId},row.number,client);
      states.add(result?.status ?? 'review');
    } catch {
      states.add('review');
    }
  }
  return (['review','failed','pending','paid'] as const).find(state=>states.has(state)) ?? 'idle';
}

// Rotate only a terminally failed reference. A duplicate click cannot replace a new QR.
export async function retryFonepay(db:D1Database,target:FonepayTarget,orderNumber:string,client:Client) {
  if(target.paused || !target.publicCheckout) return null;
  const intent=await readFonepayIntent(db,target,orderNumber);
  if(!intent || !isPending(intent) || !intent.failed || !intent.deadline || intent.amountPaisa>target.maxAmountPaisa) return null;
  const reference=crypto.randomUUID().replaceAll('-','').slice(0,30);
  const valid=`EXISTS(SELECT 1 FROM fonepay_checkout_intents f JOIN orders o ON o.id=f.order_id
    JOIN payments p ON p.id=f.payment_id AND p.order_id=o.id
    WHERE f.order_id=? AND f.reference_label=? AND f.terminal_id=? AND o.customer_id=?
    AND o.status='pending_payment' AND o.payment_status='pending' AND p.status='pending' AND p.provider='fonepay'
    AND f.qr_blocked_at IS NOT NULL AND f.captured_at IS NULL AND f.trace_id IS NULL AND ${failedAttempt(db)}
    AND o.created_at+${FONEPAY_WINDOW_MS}>${checkoutCommitClock(db)})`;
  await db.batch([
    db.prepare('UPDATE orders SET updated_at=updated_at WHERE id=?').bind(intent.orderId),
    ...offerGuard(db,valid,[intent.orderId,intent.referenceLabel,target.terminalId,target.buyerId]),
    db.prepare(`UPDATE fonepay_checkout_intents SET reference_label=?,qr_requested_at=NULL,qr_blocked_at=NULL,qr_payload=NULL,qr_display_name=NULL
       WHERE order_id=? AND reference_label=?`).bind(reference,intent.orderId,intent.referenceLabel),
    db.prepare(`INSERT INTO audit_logs(id,actor_id,action,subject_type,subject_id,reason,next_json,created_at)
      VALUES(?,?,'payment.fonepay_retry','order',?,'Customer retried after a failed payment.',?,?)`)
      .bind(crypto.randomUUID(),target.buyerId,intent.orderId,JSON.stringify({previous:intent.referenceLabel,reference}),Date.now())
  ]);
  return requestFonepayQr(db,target,orderNumber,client);
}

async function expireUnpaidFonepay(db:D1Database,terminalId:string) {
  const rows=await db.prepare(`SELECT o.id FROM orders o JOIN fonepay_checkout_intents f ON f.order_id=o.id
    WHERE o.status='pending_payment' AND o.payment_status='pending' AND f.terminal_id=?
    AND o.created_at+${FONEPAY_WINDOW_MS}<=${checkoutCommitClock(db)} AND (f.qr_requested_at IS NULL OR ${failedAttempt(db)})
    AND EXISTS(SELECT 1 FROM order_fulfillment_holds h WHERE h.source_id=o.id AND h.source_type='fonepay_public' AND h.ended_at IS NULL)
    ORDER BY o.updated_at,o.id LIMIT 16`).bind(terminalId).all<{id:string}>();
  let review=false;
  for(const {id} of rows.results) {
    if(!await closeUnpaidFonepay(db,id,terminalId).catch(()=>false)) {
      review=true;
      await db.prepare("UPDATE orders SET updated_at=? WHERE id=? AND status='pending_payment'").bind(Date.now(),id).run();
    }
  }
  return review;
}
