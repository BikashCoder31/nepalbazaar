import { companyOwnedItemSql } from '@/lib/payments/company-owned';
import { isSaleShare, readOrderShares, shareAfterRefunds } from '@/lib/seller/order-shares';
import { sellerDistrict, sellerDistrictSql } from '@/lib/seller/order-district';
import type { ItemFulfillmentStatus } from '@/lib/db/repositories/fulfillment';
import { listOrdersForSeller } from '@/lib/db/repositories/orders';
import { companyDetails } from '@/lib/content/company-details';
import { withFirstCodPresentation } from '@/lib/orders/first-cod-review';
import { currentProductMediaOrder, currentProductMediaSql } from '@/lib/products/publication-media';

export const orderSteps = [
  { id: 'confirmed', label: 'To prepare', hint: 'Start preparing when you begin making or packing the order.' },
  { id: 'packing', label: 'Preparing', hint: 'Mark your items ready once they are packed for pickup.' },
  { id: 'ready_for_pickup', label: 'Ready for pickup', hint: 'Hastabazaar coordinates pickup with the courier.' },
  { id: 'dispatched', label: 'With courier', hint: 'The courier delivers the parcel and collects cash on delivery where applicable.' },
  { id: 'delivered', label: 'Delivered', hint: 'These items have reached the customer.' },
  { id: 'cancelled', label: 'Cancelled', hint: 'These items are no longer going ahead.' },
] as const;

type QueueItem = {
  id: string;
  orderId: string;
  status: ItemFulfillmentStatus;
  name: string;
  amountPaisa: number;
  commissionPaisa: number;
  mediaId: string | null;
  companyHandled: number;
  held: number;
};

const orderQueueObservedAt = () => Date.now();

export async function readSellerOrderQueue(db: D1Database, sellerId: string) {
  const [orders, rows, delivery, restriction] = await Promise.all([
    listOrdersForSeller(db, sellerId).then(orders => withFirstCodPresentation(db, orders)),
    db.prepare(`
      SELECT i.id, i.order_id AS orderId, i.fulfillment_status AS status,
        i.product_name_snapshot AS name, i.line_total_paisa AS amountPaisa, i.commission_paisa AS commissionPaisa,
        (SELECT m.id FROM product_media m JOIN products p ON p.id=m.product_id
          WHERE p.id=i.product_id AND p.seller_id=i.seller_id AND m.mime_type LIKE 'image/%'
            AND ${currentProductMediaSql('m')} ORDER BY ${currentProductMediaOrder('m')},m.id LIMIT 1) AS mediaId,
        EXISTS(SELECT 1 FROM managed_commercial_snapshots m
          WHERE m.order_item_id=i.id AND m.seller_id=i.seller_id AND m.legal_seller_reference=?) AS companyHandled,
        EXISTS(SELECT 1 FROM order_fulfillment_holds h
          WHERE h.order_item_id=i.id AND h.prevents_preparation=1 AND h.ended_at IS NULL) AS held
      FROM order_items i
      INNER JOIN (
        SELECT o.id FROM orders o WHERE EXISTS(SELECT 1 FROM order_items recent WHERE recent.order_id=o.id AND recent.seller_id=? AND NOT ${companyOwnedItemSql('recent')})
        ORDER BY o.created_at DESC LIMIT 100
      ) recent_orders ON recent_orders.id=i.order_id
      WHERE i.seller_id=? AND NOT ${companyOwnedItemSql('i')}
      ORDER BY i.id
    `).bind(companyDetails.entityReference, sellerId, sellerId).all<QueueItem>(),
    db.prepare(`
      SELECT o.id, o.payment_mode AS paymentMode, ${sellerDistrictSql(db, 'o')} AS district,
        EXISTS(SELECT 1 FROM shipping_jobs j JOIN shipping_parcels p ON p.shipping_job_id=j.id WHERE j.order_id=o.id) AS hasParcels,
        EXISTS(SELECT 1 FROM manual_payment_windows w
        WHERE w.order_id=o.id AND w.paid_at IS NOT NULL AND w.released_at IS NOT NULL AND w.closed_at IS NULL) AS released
      FROM orders o WHERE EXISTS(SELECT 1 FROM order_items i WHERE i.order_id=o.id AND i.seller_id=? AND NOT ${companyOwnedItemSql('i')})
      ORDER BY o.created_at DESC LIMIT 100
    `).bind(sellerId).all<{id: string; paymentMode: string; district: string | null; released: number; hasParcels: number}>(),
    db.prepare(`SELECT 1 FROM seller_restrictions WHERE seller_id=? AND obligation_mode<>'allow_existing'
      AND (mode='disabled' OR (mode='suspended' AND suspended_until>?))`).bind(sellerId, orderQueueObservedAt()).first(),
  ]);
  const shares = await readOrderShares(db, sellerId, rows.results.filter(row => row.companyHandled).map(row => row.id));
  const items = Map.groupBy(rows.results.map(item => {
    const share = shares.get(item.id);
    const expectedPaisa = item.status === 'cancelled' ? 0
      : !item.companyHandled ? item.amountPaisa - item.commissionPaisa
      : isSaleShare(share) ? shareAfterRefunds(share) : null;
    const { id, orderId, status, name, amountPaisa, commissionPaisa, mediaId, companyHandled, held } = item;
    return { id, orderId, status, name, amountPaisa, commissionPaisa, mediaId, companyHandled, held,
      expectedPaisa, hasRefund: isSaleShare(share) && share.refundedSharePaisa > 0 };
  }), item => item.orderId);
  const deliveryByOrder = new Map(delivery.results.map(row => [row.id, row]));
  return orders.map(order => {
    const { id, orderNumber, status, sellerStatus, placedAt, itemCount, sellerSubtotalPaisa, sellerCommissionPaisa, firstCodPending } = order;
    const row = deliveryByOrder.get(id);
    return {
      id, orderNumber, status, sellerStatus, placedAt, itemCount, sellerSubtotalPaisa, sellerCommissionPaisa, firstCodPending,
      items: items.get(id) ?? [], district: sellerDistrict(row?.district), hasParcels: Boolean(row?.hasParcels),
      paymentPending: (row?.paymentMode === 'manual_bank' || status === 'pending_payment') && !row?.released,
      restricted: Boolean(restriction),
    };
  });
}

export type SellerQueueOrder = Awaited<ReturnType<typeof readSellerOrderQueue>>[number];

export function isSellerOrderTurn(order: SellerQueueOrder, stage: ItemFulfillmentStatus) {
  return !order.firstCodPending && !order.paymentPending && !order.restricted && order.items.some(item => item.status === stage &&
    (stage === 'confirmed' || stage === 'packing') && !item.held && !item.companyHandled) &&
    (order.status === 'confirmed' || order.status === 'packing' || order.status === 'dispatched' && order.hasParcels);
}
