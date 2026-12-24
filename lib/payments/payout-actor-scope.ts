export function activePayoutSuperAdminSql(actor: string) {
  return `EXISTS(SELECT 1 FROM users payout_operator JOIN user_roles payout_role ON payout_role.user_id=payout_operator.id
    WHERE HEX(payout_operator.id)=HEX(${actor}) AND HEX(payout_operator.status)=HEX('active')
      AND HEX(payout_role.role)=HEX('super_admin'))`;
}

export function payoutSellerActorSql(sellerOwner: string, actor: string) {
  return `(${sellerOwner}<>${actor} OR ${activePayoutSuperAdminSql(actor)})`;
}

// Bind the actor, payout and actor again. A single personal line blocks the
// whole batch. Recheck when saving in case the linked order changed.
export const registeredPayoutBuyerSql = `(${activePayoutSuperAdminSql('?')} OR NOT EXISTS (
  SELECT 1 FROM payout_entries pe
  JOIN seller_ledger_entries e ON e.id=pe.ledger_entry_id
  JOIN order_items line ON line.id=e.order_item_id JOIN orders sale ON sale.id=line.order_id
  WHERE pe.payout_id=? AND pe.released_at IS NULL AND sale.customer_id=?))`;

export function payoutRetainedSellerActorSql(currentOwner: string, retainedOwner: string, actor: string) {
  return `(${payoutSellerActorSql(currentOwner,actor)} AND ((HEX(${currentOwner})=HEX(${actor}))=(HEX(${retainedOwner})=HEX(${actor}))))`;
}

export async function canReviewOwnPayout(db: D1Database, actorId: string) {
  return Boolean(await db.prepare(`SELECT 1 WHERE ${activePayoutSuperAdminSql('?')}`).bind(actorId).first());
}

export function retainedPayoutOwner(snapshot: string, model: string, payoutId: string, sellerId: string): string | null {
  let source;
  try { source = JSON.parse(snapshot); } catch { return null; }
  return source?.model === model && source.id === payoutId && source.sellerId === sellerId &&
    typeof source.ownerId === 'string' && source.ownerId.trim() ? source.ownerId : null;
}
