import {checkoutCommitClock} from '../checkout/commit-policy-guards';

function guard(db:D1Database,predicate:string,values:unknown[]=[]){const id=crypto.randomUUID();return[db.prepare(`INSERT INTO operation_transaction_guards(id,valid) SELECT ?,CASE WHEN ${predicate} THEN 1 ELSE 0 END`).bind(id,...values),db.prepare('DELETE FROM operation_transaction_guards WHERE id=?').bind(id)];}
/** Internal composition only. The owning cancellation/dispatch transaction supplies its authority and order-version guards. */
export async function prepareOrderStockSettlement(db:D1Database,input:{orderId:string;itemIds:readonly string[];action:'release'|'consume';actorId:string|null;requestId:string;reason:string}){
 const statements:D1PreparedStatement[]=[],clock=checkoutCommitClock(db);
 if(new Set(input.itemIds).size!==input.itemIds.length)throw new Error('Duplicate inventory settlement line.');
 for(const itemId of input.itemIds){
  const row=await db.prepare('SELECT i.id,i.product_id AS productId,i.quantity,i.fulfillment_status AS status,s.reservation_id AS reservationId,r.offer_id AS offerId,r.quantity AS reservedQuantity,r.state,r.revision FROM order_items i LEFT JOIN order_item_offer_snapshots s ON s.order_item_id=i.id LEFT JOIN offer_stock_reservations r ON r.id=s.reservation_id WHERE i.id=? AND i.order_id=?').bind(itemId,input.orderId).first<{id:string;productId:string|null;quantity:number;status:string;reservationId:string|null;offerId:string|null;reservedQuantity:number|null;state:string|null;revision:number|null}>();
  const beforeHandover = ['confirmed', 'packing', 'ready_for_pickup'];
  const finishHold = input.action === 'consume' && row && ['dispatched', 'delivered'].includes(row.status);
  if(!row||(!beforeHandover.includes(row.status) && !finishHold))throw new Error('The original reserved order line needs reconciliation before stock settlement.');
  statements.push(...guard(db,'EXISTS(SELECT 1 FROM order_items WHERE id=? AND order_id=? AND fulfillment_status=? AND quantity=?)',[itemId,input.orderId,row.status,row.quantity]));
  if(row.reservationId){
   if(!row.offerId||row.state!=='reserved'||row.reservedQuantity!==row.quantity)throw new Error('The exact offer reservation needs reconciliation.');
   const returned=input.action==='release'?row.quantity:0;
   statements.push(db.prepare(`UPDATE offer_stock_reservations SET state=?,revision=revision+1,updated_at=${clock} WHERE id=? AND revision=? AND state='reserved'`).bind(input.action==='release'?'released':'consumed',row.reservationId,row.revision),...guard(db,'changes()=1'),db.prepare(`UPDATE offer_stock SET available=available+?,reserved=reserved-?,revision=revision+1,updated_at=${clock} WHERE offer_id=? AND reserved>=? AND available<=?`).bind(returned,row.quantity,row.offerId,row.quantity,1_000_000_000-returned),...guard(db,'changes()=1'),db.prepare(`INSERT INTO offer_stock_events(id,offer_id,kind,available_delta,reserved_delta,reason,actor_id,request_id,created_at) VALUES(?,?,?,?,?,?,?,?,${clock})`).bind(crypto.randomUUID(),row.offerId,input.action,returned,-row.quantity,input.reason,input.actorId,input.requestId+':'+itemId));
  }else{
   statements.push(...guard(db,'NOT EXISTS(SELECT 1 FROM order_item_offer_snapshots WHERE order_item_id=?) AND NOT EXISTS(SELECT 1 FROM product_offer_heads WHERE product_id=? AND inventory_mapped=1)',[itemId,row.productId]));
   if(input.action==='release'&&row.productId)statements.push(db.prepare(`UPDATE products SET inventory_quantity=inventory_quantity+?,updated_at=${clock} WHERE id=? AND inventory_quantity<=?`).bind(row.quantity,row.productId,1_000_000_000-row.quantity),...guard(db,'changes()=1'));
  }
 }
 return statements;
}

/**
 * Only settle exact offer holds belonging to this handover. Checkout already
 * reduced available stock. Older dispatches may still have an open hold at
 * delivery or collection, so finish it in the same guarded transaction.
 */
export async function prepareHandoverStock(db: D1Database, input: {
  orderId: string; sellerId?: string; actorId: string; requestId: string;
  action: 'dispatch' | 'deliver' | 'collect';
}, Conflict: new (message: string) => Error) {
  const scope = input.sellerId === undefined ? '' : ' AND i.seller_id=?';
  const values = input.sellerId === undefined ? [input.orderId] : [input.orderId, input.sellerId];
  const lines = await db.prepare(`SELECT i.id,i.fulfillment_status AS status,r.state
    FROM order_items i
    LEFT JOIN order_item_offer_snapshots s ON s.order_item_id=i.id
    LEFT JOIN offer_stock_reservations r ON r.id=s.reservation_id AND r.offer_id=s.offer_id
      AND r.version_id=s.version_id AND r.quantity=i.quantity
      AND (i.offer_reservation_id=r.id OR (i.offer_reservation_id IS NULL AND s.legacy_mapping=1))
    WHERE i.order_id=?${scope} AND i.fulfillment_status<>'cancelled'
      AND (s.reservation_id IS NOT NULL OR i.offer_reservation_id IS NOT NULL)
    ORDER BY i.id`).bind(...values).all<{id:string; status:string; state:string|null}>();
  const itemIds: string[] = [];
  for (const line of lines.results) {
    const sent = line.status === 'dispatched' || line.status === 'delivered';
    if (input.action !== 'dispatch' && sent && line.state === 'consumed') continue;
    if (line.state !== 'reserved' || (input.action === 'dispatch' ? line.status !== 'ready_for_pickup' : !sent))
      throw new Conflict('Check the stock reservation for this parcel before continuing.');
    itemIds.push(line.id);
  }
  if (!itemIds.length) return [];
  return prepareOrderStockSettlement(db, {
    orderId: input.orderId, itemIds, actorId: input.actorId, requestId: input.requestId,
    action: 'consume', reason: input.action === 'dispatch'
      ? 'Parcel handed to the courier.' : 'Closed the remaining stock hold for a parcel already handed to the courier.',
  });
}
