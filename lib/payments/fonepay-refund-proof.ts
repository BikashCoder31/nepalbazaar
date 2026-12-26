/** Only the refund record and its original paid order can establish a return of money.
 * The merchant's incoming bank settlement never counts as a refund. */
function scalar(db: D1Database, column: string, key: string) {
  const fn = (db as D1Database & { dialect?: string }).dialect === 'mariadb' ? 'JSON_VALUE' : 'json_extract';
  return `${fn}(${column},'$.${key}')`;
}

export function capturedFonepaySql(db: D1Database, row: 'r' | 'original' | 'obligation') {
  // Group related conditions so D1 can parse this proof inside the order inquiry.
  const capture = (key: string) => scalar(db, 'capture.next_json', key);
  return `FROM orders sale
    JOIN payments paid ON paid.order_id=sale.id
    JOIN audit_logs capture ON capture.subject_id=sale.id AND capture.subject_type='order'
      AND capture.action='payment.fonepay_captured'
    WHERE (${row}.source_kind='cancellation' AND ${row}.cash_paisa>0 AND ${row}.wallet_paisa=0
      AND ${row}.currency='NPR' AND sale.id=${row}.order_id AND HEX(sale.id)=HEX(${row}.order_id))
      AND (sale.customer_id=${row}.customer_id AND HEX(sale.customer_id)=HEX(${row}.customer_id)
      AND sale.payment_mode='prepaid' AND sale.currency='NPR' AND sale.payment_status IN ('paid','part_refunded','refunded'))
      AND (paid.provider='fonepay' AND paid.currency='NPR' AND paid.status IN ('captured','part_refunded','refunded')
      AND paid.amount_paisa=sale.grand_total_paisa AND paid.amount_paisa>=${row}.cash_paisa)
      AND ((SELECT COUNT(*) FROM payments single_payment WHERE single_payment.order_id=sale.id)=1
      AND NOT EXISTS(SELECT 1 FROM manual_payment_windows w WHERE w.order_id=sale.id))
      AND (${capture('amountPaisa')}=paid.amount_paisa AND HEX(${capture('orderNumber')})=HEX(sale.order_number)
      AND LENGTH(TRIM(${capture('traceId')}))>0)`;
}

export function availableFonepaySql(db: D1Database) {
  return `${capturedFonepaySql(db, 'r')}
    AND r.state='open' AND sale.payment_status<>'refunded' AND paid.status<>'refunded'
    AND EXISTS(SELECT 1 FROM cancellation_refund_sources c WHERE c.id=r.source_id AND c.order_id=sale.id
      AND c.customer_id=r.customer_id AND c.state='authorized' AND c.cash_paisa=r.cash_paisa)
    AND NOT EXISTS(SELECT 1 FROM outgoing_payment_packets packet WHERE packet.obligation_id=r.id
      AND packet.state NOT IN ('failed','void'))
    AND NOT EXISTS(SELECT 1 FROM refund_route_reservations reserved WHERE reserved.obligation_id=r.id)
    AND NOT EXISTS(SELECT 1 FROM refund_route_simulation_attempts sim WHERE sim.obligation_id=r.id)
    AND NOT EXISTS(SELECT 1 FROM refund_obligation_events prior WHERE prior.obligation_id=r.id AND prior.action='fonepay_refunded')`;
}

export function verifiedFonepayRefundSql(db: D1Database, row: 'original' | 'obligation' | 'r') {
  const saved = (key: string) => scalar(db, 'fp_event.private_details_json', key);
  return `(${row}.state='completed' AND ${row}.source_kind='cancellation' AND EXISTS(
    SELECT 1 FROM refund_obligation_events fp_event
    JOIN finance_evidence_intents proof ON proof.id=${saved('evidenceReference')}
    JOIN finance_evidence_files retained ON retained.id=proof.id
    JOIN cancellation_refund_sources approved ON approved.id=${row}.source_id
    WHERE fp_event.obligation_id=${row}.id AND HEX(fp_event.obligation_id)=HEX(${row}.id)
      AND (fp_event.action='fonepay_refunded' AND approved.state='authorized' AND approved.order_id=${row}.order_id
      AND approved.cash_paisa=${row}.cash_paisa AND approved.customer_id=${row}.customer_id)
      AND (proof.scope_kind='obligation' AND HEX(proof.scope_id)=HEX(${row}.id)
      AND proof.uploaded_by=fp_event.actor_id AND retained.retained_at<=fp_event.created_at)
      AND (${saved('amountPaisa')}=${row}.cash_paisa AND LENGTH(${saved('refundReference')})>=4
      AND ${saved('refundedAt')} BETWEEN ${row}.authorized_at AND fp_event.created_at)
      AND EXISTS(SELECT 1 ${capturedFonepaySql(db, row)}
        AND HEX(${scalar(db, 'capture.next_json', 'traceId')})=HEX(${saved('originalTraceId')})
        AND HEX(paid.id)=HEX(${saved('paymentId')}))
      AND NOT EXISTS(SELECT 1 FROM outgoing_payment_packets other WHERE other.obligation_id=${row}.id
        AND other.state NOT IN ('failed','void'))))`;
}

export function captureTraceSql(db: D1Database) {
  return scalar(db, 'capture.next_json', 'traceId');
}
