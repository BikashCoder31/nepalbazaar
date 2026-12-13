// The agreement saved at checkout determines the original share. Returns,
// payment holds and bank checks still control what can be paid today.
export type OrderShare = {
  itemId: string;
  model: string;
  recordKind: string;
  basePaisa: number;
  rateBps: number;
  feePaisa: number;
  sharePaisa: number;
  refundedSharePaisa: number;
  status: string | null;
  holdUntil: number | null;
};

export async function readOrderShares(db: D1Database, sellerId: string, itemIds: string[]) {
  const shares = new Map<string, OrderShare>();
  for (let i = 0; i < itemIds.length; i += 80) {
    const chunk = itemIds.slice(i, i + 80);
    const rows = await db.prepare(`SELECT m.order_item_id AS itemId, m.commercial_model AS model,
      m.record_kind AS recordKind, m.eligible_base_paisa AS basePaisa, m.platform_retention_bps AS rateBps,
      m.platform_retained_paisa AS feePaisa, m.maker_entitlement_paisa AS sharePaisa,
      COALESCE((SELECT -SUM(x.amount_paisa) FROM managed_settlement_entries x
        WHERE x.entitlement_id=e.id AND x.type='refund_adjustment'),0) AS refundedSharePaisa,
      e.status, e.hold_until AS holdUntil
      FROM managed_commercial_snapshots m
      JOIN order_items i ON i.id=m.order_item_id AND i.seller_id=m.seller_id
      LEFT JOIN managed_entitlements e ON e.snapshot_id=m.id AND e.seller_id=m.seller_id
      WHERE m.seller_id=? AND m.order_item_id IN (${chunk.map(() => '?').join(',')})`)
      .bind(sellerId, ...chunk).all<OrderShare>();
    for (const row of rows.results) shares.set(row.itemId, row);
  }
  return shares;
}

export function isSaleShare(row: OrderShare | undefined): row is OrderShare {
  return row?.recordKind === 'live' && row.model === 'managed_sale_linked_percentage_v1';
}

// Only posted refund entries reduce the share shown for this sale. Transfers
// and later recovery payments belong to the seller's separate account balance.
export function shareAfterRefunds(row: Pick<OrderShare, 'sharePaisa' | 'refundedSharePaisa'>) {
  return row.sharePaisa - row.refundedSharePaisa;
}
