// The original customer payment survives a refund. A reversal of the company's
// bank credit blocks new payouts, without rewriting what the customer paid.
// Keep these AND groups balanced. D1 limits expression depth when this check
// runs inside the payout, reminder and transfer queries.
export function fonepaySettledSql(order: 'orders' | 'o' | 'fp_order') {
  return `(NOT EXISTS(SELECT 1 FROM payments fp_pay WHERE fp_pay.order_id=${order}.id AND fp_pay.provider='fonepay')
 OR EXISTS(SELECT 1 FROM manual_receipt_uses fp_use JOIN company_money_receipts fp_receipt ON fp_receipt.id=fp_use.receipt_id
 JOIN payments fp_pay ON fp_pay.order_id=fp_use.target_id
 WHERE ((fp_use.target_id=${order}.id AND fp_use.kind='order' AND fp_use.state='allocated')
    AND (fp_pay.provider='fonepay' AND fp_pay.status IN ('captured','part_refunded','refunded')))
 AND ((fp_pay.amount_paisa=${order}.grand_total_paisa AND fp_pay.currency='NPR')
    AND (fp_use.amount_minor=fp_pay.amount_paisa AND fp_receipt.amount_minor=fp_use.amount_minor))
 AND (fp_receipt.kind='bank_credit' AND fp_receipt.currency='NPR' AND fp_receipt.status='verified')
 AND (NOT EXISTS(SELECT 1 FROM company_receipt_reversals fp_rev WHERE fp_rev.receipt_id=fp_receipt.id)
    AND EXISTS(SELECT 1 FROM audit_logs fp_log WHERE fp_log.action='payment.fonepay_matched'
      AND fp_log.id=fp_use.id AND fp_log.subject_id=fp_use.target_id))))`;
}

export function ledgerFonepayReadySql(alias: 'seller_ledger_entries' | 'e') {
  return `(${alias}.amount_paisa<=0 OR NOT EXISTS(SELECT 1 FROM order_items fp_line JOIN orders fp_order ON fp_order.id=fp_line.order_id
 WHERE fp_line.id=${alias}.order_item_id AND NOT ${fonepaySettledSql('fp_order')}))`;
}
