// Keep an item's earnings and related fees together. Refund debits and
// recovery adjustments remain payable even if a different return is open.
export function returnHoldSql(alias: 'e' | 'seller_ledger_entries') {
  return `(${alias}.type IN ('sale','commission','reserve_hold','reserve_release','commission_reversal')
    AND EXISTS(SELECT 1 FROM return_requests rr WHERE rr.order_item_id=${alias}.order_item_id
      AND rr.status NOT IN ('rejected','resolved')))`;
}

// Only a corresponding, unreserved sale can cover its own fees. Never
// excuse a refund, a recovery, an orphan fee or a fee on a paid sale.
export const unpaidDebtSql = `COALESCE((SELECT SUM(debit.amount_paisa) FROM seller_ledger_entries debit
  WHERE debit.seller_id=? AND debit.amount_paisa<0
    AND NOT EXISTS(SELECT 1 FROM payout_entries active WHERE active.ledger_entry_id=debit.id AND active.released_at IS NULL)
    AND NOT (debit.type IN ('commission','reserve_hold') AND EXISTS(
      SELECT 1 FROM seller_ledger_entries sale
      WHERE sale.order_item_id=debit.order_item_id AND sale.seller_id=debit.seller_id
        AND sale.type='sale' AND sale.available_at=debit.available_at
        AND sale.amount_paisa>0 AND sale.amount_paisa>=(
          SELECT SUM(-cost.amount_paisa) FROM seller_ledger_entries cost
          WHERE cost.order_item_id=sale.order_item_id AND cost.seller_id=sale.seller_id
            AND cost.type IN ('commission','reserve_hold') AND cost.amount_paisa<0)
        AND NOT EXISTS(SELECT 1 FROM payout_entries reserved WHERE reserved.ledger_entry_id=sale.id AND reserved.released_at IS NULL)
    ))),0)`;

export const reservedReturnSql = `EXISTS(SELECT 1 FROM payout_entries active
  JOIN seller_ledger_entries e ON e.id=active.ledger_entry_id
  WHERE active.payout_id=? AND active.released_at IS NULL AND ${returnHoldSql('e')})`;
