import Link from 'next/link';
import { sellerPickupMessage } from '@/lib/delivery/ncm-pickup';
import { ArrowLeft, CalendarDays, FileText, MessageCircle } from 'lucide-react';
import { notFound } from 'next/navigation';
import { OrderOfferDetails } from '@/components/commerce/order-offer-details';
import { OrderStatusBadge } from '@/components/commerce/order-status-badge';
import { ParcelList } from '@/components/delivery/parcel-list';
import { SellerOrderFulfillmentActions } from '@/components/seller/order-fulfillment-actions';
import { OrderMarketplaceFees } from '@/components/seller/order-marketplace-fees';
import { NextStepBox } from '@/components/ui/next-step-box';
import { WhoseTurn } from '@/components/ui/whose-turn';
import type { requireSellerCenterPage } from '@/lib/auth/seller-center';
import { companyDetails } from '@/lib/content/company-details';
import { readOrderMarketplaceFeeViews } from '@/lib/db/repositories/fee-waivers';
import { getSellerOrderDetail, type ItemFulfillmentStatus } from '@/lib/db/repositories/fulfillment';
import { customerParcel, listParcels } from '@/lib/operations/parcels';
import { getFirstCodReview } from '@/lib/orders/first-cod-review';
import { isSaleShare, readOrderShares, shareAfterRefunds } from '@/lib/seller/order-shares';
import { sellerMoney } from '@/lib/seller/presentation';
import { packedWeightSchemaAvailable, readPackedParcelPrefill } from '@/lib/shipping/packed-weight-storage';

const actionLink = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border bg-card px-3 text-sm font-semibold hover:border-[#14213D]';
const orderDetailObservedAt = () => Date.now();
const dateTime = new Intl.DateTimeFormat('en-NP', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kathmandu' });
const timeline = [
  { id: 'placed', label: 'Order placed', actor: 'Customer' },
  { id: 'packing', label: 'Start preparing', actor: 'You' },
  { id: 'ready_for_pickup', label: 'Ready for pickup', actor: 'You' },
  { id: 'dispatched', label: 'Picked up by courier', actor: 'Courier' },
  { id: 'delivered', label: 'Delivered', actor: 'Courier' },
];

const flowOrder: ItemFulfillmentStatus[] = ['packing', 'confirmed', 'ready_for_pickup', 'dispatched', 'delivered', 'cancelled'];

export async function SellerOrderDetail({
  db, seller, id, stage, embedded = false,
}: {
  db: D1Database;
  seller: Awaited<ReturnType<typeof requireSellerCenterPage>>;
  id: string;
  stage?: ItemFulfillmentStatus;
  embedded?: boolean;
}) {
  if (!seller.sellerId) notFound();
  const order = await getSellerOrderDetail(db, id, seller.sellerId);
  if (!order) notFound();
  const status = stage ?? flowOrder.find(step => order.items.some(item => item.fulfillmentStatus === step)) ?? 'confirmed';
  const stageItems = order.items.filter(item => item.fulfillmentStatus === status);
  const reviewPath = `/seller/order-responses/${encodeURIComponent(id)}`;
  const [fees, codReview, parcels, payment, snapshots, restriction, issue, pickup, milestones] = await Promise.all([
    readOrderMarketplaceFeeViews(db, order.items.map(item => item.id)),
    getFirstCodReview(db, id),
    listParcels(db, id, seller.sellerId),
    order.paymentMode === 'manual_bank' || order.status === 'pending_payment'
      ? db.prepare('SELECT 1 FROM manual_payment_windows WHERE order_id=? AND paid_at IS NOT NULL AND released_at IS NOT NULL AND closed_at IS NULL').bind(id).first()
      : true,
    db.prepare(`SELECT i.id, i.commission_bps AS bps,
      EXISTS(SELECT 1 FROM order_fulfillment_holds h WHERE h.order_item_id=i.id AND h.prevents_preparation=1 AND h.ended_at IS NULL) AS held,
      EXISTS(SELECT 1 FROM managed_commercial_snapshots m
        WHERE m.order_item_id=i.id AND m.seller_id=i.seller_id AND m.legal_seller_reference=?) AS companyHandled
      FROM order_items i WHERE i.order_id=? AND i.seller_id=?`)
      .bind(companyDetails.entityReference, id, seller.sellerId).all<{ id: string; bps: number | null; held: number; companyHandled: number }>(),
    db.prepare(`SELECT 1 FROM seller_restrictions WHERE seller_id=? AND obligation_mode<>'allow_existing'
      AND (mode='disabled' OR (mode='suspended' AND suspended_until>?))`).bind(seller.sellerId, orderDetailObservedAt()).first(),
    db.prepare(`SELECT c.public_message AS message, c.next_update_at AS updateAt FROM order_response_cases c
      JOIN order_response_portions p ON p.id=c.portion_id WHERE p.order_id=? AND p.seller_id=? AND p.operator_mode='seller'
      AND c.state NOT IN ('resolved','closed') ORDER BY c.created_at DESC LIMIT 1`)
      .bind(id, seller.sellerId).first<{ message: string | null; updateAt: number | null }>(),
    db.prepare(`SELECT j.id AS jobId, p.courier_name AS courierName, j.pickup_window_start AS startAt, j.pickup_window_end AS endAt
      FROM shipping_jobs j JOIN shipping_parcels p ON p.shipping_job_id=j.id
      WHERE j.order_id=? AND j.seller_id=? AND j.direction='outbound' AND p.method='courier'
        AND j.status IN ('pickup_requested','label_pending','label_ready','pickup_scheduled')
      ORDER BY j.pickup_window_start,j.id LIMIT 1`)
      .bind(id, seller.sellerId).first<{ jobId: string; courierName: string | null; startAt: number | null; endAt: number | null }>(),
    db.prepare(`SELECT e.order_item_id AS itemId, e.to_status AS status, MAX(e.created_at) AS at
      FROM order_item_status_events e JOIN order_items i ON i.id=e.order_item_id
      WHERE i.order_id=? AND i.seller_id=? GROUP BY e.order_item_id,e.to_status
      UNION ALL
      SELECT i.id AS itemId, 'dispatched' AS status, MIN(e.created_at) AS at
      FROM parcel_operation_events e JOIN shipping_jobs j ON j.id=e.shipping_job_id AND j.order_id=e.order_id
      JOIN order_items i ON i.order_id=j.order_id AND i.seller_id=j.seller_id
      WHERE j.order_id=? AND j.seller_id=? AND j.direction='outbound' AND e.action='dispatch'
        AND i.fulfillment_status<>'cancelled' GROUP BY i.id`)
      .bind(id, seller.sellerId, id, seller.sellerId).all<{ itemId: string; status: ItemFulfillmentStatus; at: number }>(),
  ]);
  const codPending = Boolean(codReview && codReview.status !== 'confirmed' && order.status !== 'cancelled');
  const snapshotById = new Map(snapshots.results.map(row => [row.id, row]));
  const active = status === 'confirmed' || status === 'packing';
  const actionableItems = stageItems.filter(item => {
    const snapshot = snapshotById.get(item.id);
    return snapshot && !snapshot.held && !snapshot.companyHandled;
  });
  const canAct = active && !codPending && Boolean(payment) && !restriction && seller.approvedSeller && actionableItems.length > 0 &&
    (order.status === 'confirmed' || order.status === 'packing' || order.status === 'dispatched' && parcels.length > 0);
  const parcelWeight = canAct && status === 'packing' && await packedWeightSchemaAvailable(db)
    ? { prefilledGrams: await readPackedParcelPrefill(db, id, seller.sellerId) }
    : undefined;
  const done = status === 'delivered' || status === 'cancelled';
  const turn = done ? 'done' : canAct ? 'your-turn' : 'with-hastabazaar';
  const courier = parcels.find(parcel => parcel.courierName && !['cancelled', 'returned'].includes(parcel.status));
  const bookedCourier = pickup?.courierName ?? courier?.courierName;
  const bookedSlot = pickup?.startAt == null ? '' : pickup.endAt != null && pickup.endAt >= pickup.startAt
    ? dateTime.formatRange(pickup.startAt, pickup.endAt) : dateTime.format(pickup.startAt);
  const pickupMessage = status === 'ready_for_pickup' && pickup?.jobId && bookedCourier?.trim().toLowerCase() === 'nepal can move'
    ? await sellerPickupMessage(db, seller.sellerId, id, pickup.jobId, orderDetailObservedAt()) : '';
  const bookingMessage = status === 'ready_for_pickup' && bookedCourier
    ? `${pickupMessage || 'Courier booked with ' + bookedCourier + '.'}${bookedSlot ? ` Pickup time is ${bookedSlot} Nepal time.` : ''}` : '';
  const collected = order.paymentMode === 'cod' && Boolean(courier && courier.codDuePaisa > 0 && courier.collectedPaisa >= courier.codDuePaisa);
  const stageItemIds = new Set(stageItems.map(item => item.id));
  const completedAt = new Map<string, number>();
  for (const event of milestones.results) {
    if (stageItemIds.has(event.itemId)) completedAt.set(event.status, Math.max(event.at, completedAt.get(event.status) ?? 0));
  }
  const managedItems = snapshots.results.filter(row => row.companyHandled && stageItemIds.has(row.id));
  const shares = await readOrderShares(db, seller.sellerId, managedItems.map(row => row.id));
  const sales = managedItems.map(item => shares.get(item.id)).filter(isSaleShare);
  const ordinary = stageItems.filter(item => !snapshotById.get(item.id)?.companyHandled);
  const commission = ordinary.reduce((total, item) => total + item.commissionPaisa, 0);
  const subtotal = ordinary.reduce((total, item) => total + item.lineTotalPaisa, 0);
  const rates = new Set(snapshots.results.filter(row => !row.companyHandled && stageItemIds.has(row.id)).map(row => row.bps));
  const saleRates = new Set(sales.map(row => row.rateBps));
  const heldUntil = Math.max(0, ...sales.map(row => row.status === 'held' && shareAfterRefunds(row) > 0 ? row.holdUntil ?? 0 : 0));
  const refundedShare = sales.reduce((sum, row) => sum + row.refundedSharePaisa, 0);
  const remainingShare = sales.reduce((sum, row) => sum + shareAfterRefunds(row), 0);
  const firstRate = rates.size === 1 ? rates.values().next().value : null;
  const percent = typeof firstRate === 'number' ? `${firstRate / 100}%` : null;
  const title = stageItems[0]?.productName ?? order.items[0]?.productName ?? 'Order details';
  let progressTitle = 'With Hastabazaar';
  let progressText = 'Hastabazaar is coordinating the next step.';
  if (done) {
    progressTitle = status === 'delivered' ? 'Delivered' : 'Cancelled';
    progressText = status === 'delivered' ? 'The courier has delivered these items.' : 'These items are no longer going ahead.';
  } else if (canAct) {
    progressTitle = status === 'packing' ? 'Your turn: mark ready for pickup' : 'Your turn: start preparing';
    progressText = status === 'packing' ? 'Pack and weigh the parcel before you mark it ready. This may send a pickup request straight away.' : 'Use the button when you begin making or packing these items.';
  } else if (codPending) {
    progressText = 'Hastabazaar is confirming this cash-on-delivery order before preparation begins.';
  } else if (!payment) {
    progressText = 'Hastabazaar is reviewing payment before releasing these items for preparation.';
  } else if (status === 'ready_for_pickup') {
    progressText = bookingMessage || 'Keep the parcel ready. Hastabazaar staff will check the pickup if needed. You do not need to book a courier.';
  } else if (status === 'dispatched') {
    progressText = courier ? `${courier.courierName} is handling delivery.` : 'The courier is handling delivery.';
  }
  if (issue && !done && !canAct) progressText = issue.message ?? 'Hastabazaar is reviewing the preparation issue.';
  const trackingIndex = status === 'confirmed' ? 1 : status === 'packing' ? 2 : status === 'ready_for_pickup' ? 3 : 4;
  const detailControl = <Link href={reviewPath} className={actionLink}><CalendarDays className="size-4" aria-hidden="true" />{(active || status === 'ready_for_pickup') && ordinary.length ? 'Running late?' : done ? 'Preparation history' : 'Preparation updates'}</Link>;

  return <article id="order-details" tabIndex={-1} aria-labelledby="seller-order-detail-title"
    className="min-w-0 scroll-mt-28 space-y-5 rounded-2xl border bg-[#FCF9F4] p-4 text-[#14213D] md:p-5">
    {embedded ? null : <Link href="/seller/orders" className="section-link min-h-11"><ArrowLeft className="size-4" />Back to orders</Link>}
    <div className="flex flex-wrap items-start justify-between gap-2">
      <div className="min-w-0">
        <p className="break-words font-mono text-xs text-muted-foreground">{order.orderNumber}</p>
        <h2 id="seller-order-detail-title" className="mt-1 break-words font-heading text-2xl md:text-3xl">{title}</h2>
      </div>
      <WhoseTurn status={turn} />
    </div>
    <NextStepBox title={progressTitle} className={canAct ? 'bg-[#F0EEE9]' : undefined}>{progressText}
      {bookingMessage && progressText !== bookingMessage ? <p>{bookingMessage}</p> : null}
      {!done && issue?.updateAt ? <p>{issue.updateAt < orderDetailObservedAt() ? 'Update was due' : 'Next update'} {dateTime.format(issue.updateAt)} Nepal time</p> : null}
    </NextStepBox>
    {seller.approvedSeller ? <SellerOrderFulfillmentActions key={id} actorId={seller.userId} orderId={id} items={canAct ? actionableItems : []} parcelWeight={parcelWeight} /> : null}
    {detailControl}
    <dl className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm [overflow-wrap:anywhere] sm:grid-cols-[auto_minmax(0,1fr)]">
      <dt className="text-muted-foreground">Customer</dt><dd className="break-words font-semibold">{order.address.recipientName}</dd>
      <dt className="text-muted-foreground">Deliver to</dt><dd className="break-words">{[order.address.locality, order.address.municipality, order.address.district].filter(Boolean).join(', ')}</dd>
      <dt className="text-muted-foreground">Payment</dt><dd>{order.paymentMode === 'cod' ? collected ? 'Cash collected' : 'Cash on delivery' : 'Prepaid'}{ordinary.length ? ' · ' + sellerMoney(subtotal) : null}</dd>
      {ordinary.length ? <>
        <dt className="text-muted-foreground">{status === 'cancelled' ? 'Recorded proceeds' : 'You receive'}</dt><dd><strong className="text-[#236548]">{sellerMoney(subtotal - commission)}</strong> <span className="text-muted-foreground">after {percent ? `${percent} ` : ''}recorded commission</span></dd>
      </> : null}
      {sales.length ? <>
        <dt className="text-muted-foreground">Item value</dt><dd>{sellerMoney(sales.reduce((sum, row) => sum + row.basePaisa, 0))}</dd>
        <dt className="text-muted-foreground">Selling fee{saleRates.size === 1 ? ` (${sales[0].rateBps / 100}%)` : ''}</dt>
        <dd>− {sellerMoney(sales.reduce((sum, row) => sum + row.feePaisa, 0))}</dd>
        <dt className="font-semibold">{status === 'cancelled' || refundedShare > 0 ? 'Original share' : 'Your share'}</dt>
        <dd className="font-bold text-[#236548]">{sellerMoney(sales.reduce((sum, row) => sum + row.sharePaisa, 0))}</dd>
        {refundedShare > 0 ? <>
          <dt className="text-muted-foreground">Refund deduction</dt><dd>− {sellerMoney(refundedShare)}</dd>
          <dt className="font-semibold">Your share after refunds</dt><dd className="font-bold">{sellerMoney(remainingShare)}</dd>
        </> : null}
        <dd className="col-span-full text-sm text-muted-foreground">
          {status === 'cancelled' ? 'Cancelled items do not earn money. '
            : heldUntil > orderDetailObservedAt() ? `On hold until ${dateTime.format(heldUntil)} Nepal time. ` : null}
          <Link className="underline" href="/seller/finance">Check Earnings</Link> for returns and payment updates.
        </dd>
      </> : null}
      {managedItems.length > sales.length ? <dd className="col-span-full text-muted-foreground">
        <Link className="underline" href="/seller/finance">Check Earnings</Link> for items with separate payment terms.
      </dd> : null}
    </dl>
    <h3 className="border-t pt-4 text-sm font-semibold">Order progress <span className="font-normal text-muted-foreground">· Nepal time</span></h3>
    <ol aria-label="Order progress" className="space-y-1">
      {(status === 'cancelled' ? [timeline[0], { id: 'cancelled', label: 'Cancelled', actor: 'Hastabazaar' }] : timeline).map((step, index) => {
        const complete = index < trackingIndex || done;
        const current = !done && index === trackingIndex;
        const when = index === 0 ? order.placedAt : complete ? completedAt.get(step.id) ??
          (step.id === 'cancelled' ? order.cancelledAt : step.id === 'delivered' ? courier?.deliveredAt ?? order.deliveredAt : null) : null;
        return <li key={step.id} aria-current={current ? 'step' : undefined} className="flex min-h-9 items-start gap-2 text-sm">
          <span aria-hidden="true" className={`mt-1 size-3 shrink-0 rounded-full border-2 ${complete ? 'border-[#236548] bg-[#236548]' : current ? 'border-[#A8232E]' : 'border-[#D3C5B0]'}`} />
          <div className={`min-w-0 flex-1 ${complete || current ? 'font-semibold' : 'text-muted-foreground'}`}>
            {step.id === 'packing' && complete ? 'Preparation started' : step.label}{step.id === 'delivered' && collected ? ', cash collected' : ''}
            {when ? <span className="ml-1 text-xs font-normal text-muted-foreground">{dateTime.format(when)}</span> : null}
          </div>
          <span className="text-xs text-muted-foreground">{(step.actor === 'You' && status === 'confirmed' && !canAct) || (step.actor === 'You' && stageItems.every(item => snapshotById.get(item.id)?.companyHandled)) ? 'Hastabazaar' : step.actor}</span>
        </li>;
      })}
    </ol>
    <div className="flex flex-wrap gap-2">
      <Link href="#packing-details" className={actionLink}><FileText className="size-4" aria-hidden="true" />{canAct ? 'Packing details' : 'Items and delivery'}</Link>
      <Link href="/seller/requests" className={actionLink}><MessageCircle className="size-4" aria-hidden="true" />Ask Hastabazaar</Link>
    </div>
    <details id="packing-details" className="scroll-mt-28 rounded-xl border bg-card px-3" open>
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold">Your items and shipping</summary>
      <div className="space-y-3 pb-3 text-sm">
        <div className="flex flex-wrap items-center gap-2"><span className="font-medium">Whole order</span><OrderStatusBadge status={codPending ? 'awaiting_cod_confirmation' : order.status} /></div>
        {canAct ? <p>Pack securely and keep {order.orderNumber} on the parcel.</p> : null}
        <ul className="divide-y">
          {order.items.map(item => <li key={item.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
            <div className="min-w-0"><strong className="break-words">{item.productName} × {item.quantity}</strong><p className="break-words text-muted-foreground">SKU {item.sku}</p><OrderOfferDetails offer={item.offerSnapshot} /></div>
            <div className="space-y-1"><OrderStatusBadge status={codPending ? 'awaiting_cod_confirmation' : item.fulfillmentStatus} /><p>{sellerMoney(item.lineTotalPaisa)}</p></div>
          </li>)}
        </ul>
        <p className="break-words">Customer phone {order.customerPhone}</p>
        <p>{order.shopDeliveryFees ? 'Delivery for your parcel' : 'Delivery charge'} {sellerMoney(order.shopDeliveryFees ? order.shopDeliveryFees[0]?.amountPaisa ?? 0 : order.deliveryChargePaisa)}{!done && <> · estimated arrival {order.estimatedMinDays}–{order.estimatedMaxDays} days</>}</p>
        {order.shopDeliveryFees ? <p className="text-xs text-muted-foreground">Nepal Can Move prices each shop’s parcel separately.</p> : order.deliveryPricing ? <p className="text-xs text-muted-foreground">
          {sellerMoney(order.deliveryPricing.baseChargePaisa)} for the first store plus half of that base for each additional store.
          {' '}{order.deliveryPricing.currentStoreCount} of {order.deliveryPricing.originalStoreCount} stores remain.
        </p> : <p className="text-xs text-muted-foreground">This historical order retains its recorded delivery charge.</p>}
        {!parcels.length && !done ? <p className="break-words capitalize">Shipment {order.shipmentStatus.replaceAll('_', ' ')}{order.trackingCode ? ` · ${order.trackingCode}` : ''}</p> : null}
        {!parcels.length && done && order.trackingCode ? <p className="break-words">Tracking number {order.trackingCode}</p> : null}
        <OrderMarketplaceFees fees={fees} />
        <ParcelList sellerView parcels={parcels.map(parcel => customerParcel(parcel))} />
      </div>
    </details>
  </article>;
}
