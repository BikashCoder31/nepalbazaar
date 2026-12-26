import { AdminPageTitle } from '@/components/admin/page-help';
import {ReviewBackLink} from '@/components/admin/review-back-link';
import {safeAdminReturnTo,withAdminReturnTo} from '@/lib/admin/return-context';
import {AftercareFollowupActions} from '@/components/admin/aftercare-followup-actions';
import {ReturnHandlingActions} from '@/components/admin/return-handling-actions';
import {customerRequestReason} from '@/components/commerce/customer-request-presentation';
import {OrderOfferDetails} from '@/components/commerce/order-offer-details';
import { StaffFormHistoryLinks } from '@/components/admin/staff-form-history-links';
import { can } from '@/lib/marketplace/permissions';
import { env } from 'cloudflare:workers';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Paperclip } from 'lucide-react';
import { ReturnCaseActions } from '@/components/admin/return-case-actions';
import { ReturnCaseQueue, caseQueueFilter } from '@/components/admin/return-case-queue';
import { ReturnCasePhoto } from '@/components/admin/return-case-photo';
import { AnswerDetails } from '@/components/forms/answer-details';
import { requireStaffPage } from '@/lib/auth/staff';
import { requireDatabase } from '@/lib/db/d1';
import { formatPaisaExact } from '@/lib/marketplace/money-display';
import { getOperationsReturnDetail, type ReturnCaseDetail } from '@/lib/db/repositories/returns';
import {readCareQueue} from '@/lib/admin/care-queue';
import { purchasedCover } from '@/lib/returns/listing-photo';
import { getProductMediaObject } from '@/lib/db/repositories/products';
import { recordedReturnCourierExpenses } from '@/lib/returns/courier-expenses';
import { listFormAnswersForSubjectPage } from '@/lib/db/repositories/form-answers';
import { authorizeFormAnswerRead } from '@/lib/forms/access';

export const dynamic = 'force-dynamic';


const activityTime = new Intl.DateTimeFormat('en-NP', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kathmandu' });
const photoTypes = ['image/jpeg', 'image/png', 'image/webp'];

async function listingPhoto(db: D1Database, item: ReturnCaseDetail, mayViewPrivate: boolean) {
  const snapshot = item.offerSnapshot;
  let mediaId = snapshot?.mediaId;
  if (!mediaId && snapshot?.publicVersionId) {
    mediaId = await purchasedCover(db, snapshot.productId, snapshot.publicVersionId);
  }
  const historical = Boolean(mediaId);
  if (!mediaId && !snapshot?.publicVersionId) {
    const current = await db.prepare(
      `SELECT product_media.id AS mediaId FROM order_items
       JOIN product_media ON product_media.product_id=order_items.product_id
       WHERE order_items.id=? AND product_media.mime_type IN ('image/jpeg','image/png','image/webp')
       ORDER BY product_media.sort_order, product_media.id LIMIT 1`,
    ).bind(item.orderItemId).first<{ mediaId: string }>();
    mediaId = current?.mediaId;
  }
  if (!mediaId) return undefined;
  const original = await getProductMediaObject(db, mediaId);
  if (!original || !photoTypes.includes(original.mimeType) || (original.productStatus !== 'published' && !mayViewPrivate)) return undefined;
  return { src: '/api/product-media/' + encodeURIComponent(mediaId), historical };
}

export default async function AdminReturnCasePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<{ historyKind?: string; historyAt?: string; historyId?: string;returnTo?:string; view?: string;sort?:string;page?:string }>;
}) {
  const { id } = await params;
  const staff = await requireStaffPage(
    `/admin/cases/returns/${id}`,
  );
  if(!can(staff,'refund.approve.standard')&&!can(staff,'order.manage')&&!can(staff,'case.manage'))notFound();
  const db = requireDatabase(env as unknown as { DB?: D1Database });
  const item = await getOperationsReturnDetail(db, id, staff.id);
  if (!item) notFound();
  const courierReview = can(staff, 'refund.approve.standard') ? await recordedReturnCourierExpenses(db, id) : null;
  const query = await searchParams;
  const returnTo=safeAdminReturnTo(query?.returnTo,'/admin/cases');
  const kind = query?.historyKind === 'seller' ? 'seller' : 'customer';
  const at = query?.historyAt ? Number(query.historyAt) : NaN;
  const after = Number.isSafeInteger(at) && at >= 0 && query?.historyId && query.historyId.length <= 191
    ? { createdAt: at, id: query.historyId } : undefined;
  const detailParams=new URLSearchParams({historyKind:kind});if(after){detailParams.set('historyAt',String(after.createdAt));detailParams.set('historyId',after.id);}
  const detailHref=withAdminReturnTo(`/admin/cases/returns/${encodeURIComponent(id)}?${detailParams}`,returnTo);
  const history = await listFormAnswersForSubjectPage(db, { subjectType: 'return_request',
    subjectId: item.id, formId: kind === 'seller' ? 'seller.case-return-response' : 'commerce.return-request', after });
  const allowed = await Promise.all(history.answers.map((answer) =>
    authorizeFormAnswerRead(db, { id: staff.id, role: staff.role }, answer)));
  if (allowed.some((value) => !value)) notFound();
  const hasSupportAccess = can(staff, 'case.manage');
  const canManageParcels = Boolean(item.handling && can(staff, 'order.manage'));
  const ownCase=Boolean(item.isOwnCase) && staff.role==='admin';
  const canReview = !ownCase && can(staff, 'refund.approve.standard');
  const canFollowUp = Boolean(item.staffFollowup && (hasSupportAccess || can(staff, 'order.manage')));
  const closed = ['rejected', 'resolved'].includes(item.status);
  const physical = item.physical;
  const delivered = physical?.shipments.filter(shipment=>shipment.state==='delivered' && shipment.quantity===item.quantity);
  const instructions = physical?.instructions;
  const decisionDue = ['requested','under_investigation','needs_customer_changes','pending_high_value_approval'].includes(item.status);
  const filter = caseQueueFilter(query?.view ?? (['rejected', 'resolved'].includes(item.status) ? 'closed' : undefined));
  const [queue, photo] = await Promise.all([
    hasSupportAccess ? readCareQueue(db,filter,query?.sort==='oldest',Number(query?.page)).catch(() => null) : null,
    listingPhoto(db, item, can(staff, 'product.review')),
  ]);
  const customerPhoto = hasSupportAccess ? item.evidence.find(file => file.uploadedByType === 'customer' && photoTypes.includes(file.mimeType)) : undefined;

  return (
    <div className="min-w-0 space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <AdminPageTitle><h1 className="section-title">Review a return</h1></AdminPageTitle>
        <ReviewBackLink returnTo={returnTo} actorId={staff.id}/>
      </header>
      <div className={hasSupportAccess ? 'grid min-w-0 items-start gap-7 xl:grid-cols-[minmax(12rem,16rem)_minmax(0,1fr)]' : 'min-w-0'}>
        {queue ? <ReturnCaseQueue queue={queue} actorId={staff.id} filter={filter} selected={id} /> :
          hasSupportAccess ? <p className="text-sm text-muted-foreground"><Link className="underline" href="/admin/cases">Open the case list</Link></p> : null}
        <article className="min-w-0 space-y-5 wrap-anywhere">
      <div className="flex flex-wrap justify-between gap-4">
        <div>
          <p className="text-sm text-muted-foreground">{item.sellerName} · Requested {activityTime.format(item.requestedAt)}</p>
          <h2 className="mt-1 font-heading text-2xl first-letter:uppercase md:text-3xl">{customerRequestReason(item.reason)}</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Return {item.referenceNumber} · Order {item.orderNumber} · {item.productName}
          </p>
        </div>
        <Status value={item.status} />
      </div>
      <div className="space-y-1 rounded-xl bg-muted/50 px-4 py-3 text-sm">
        <p className="font-semibold">The customer asked for {item.exchangeLabel ? 'an exchange for ' + item.exchangeLabel : item.requestedResolution==='refund'?'a refund':item.requestedResolution==='replacement'?'a replacement':item.requestedResolution.replaceAll('_',' ')} · {item.quantity} {item.quantity===1?'item':'items'}</p>
        {closed ? <p>This request is closed. You can still read the history.</p> :
          <nav aria-label="Return steps" className="flex flex-wrap items-center gap-x-5 font-semibold underline underline-offset-4">
            <a href="#return-decision" className="inline-flex min-h-11 items-center">{decisionDue ? "Review request" : "Check the next step"}</a>
            {canManageParcels && <a href="#return-handling" className="inline-flex min-h-11 items-center">Return and replacement</a>}
            {canFollowUp && <a href="#return-update" className="inline-flex min-h-11 items-center">Plan an update</a>}
            {item.refundId && <a href="#refund-record" className="inline-flex min-h-11 items-center">Check refund</a>}
          </nav>}
      </div>
      <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(18.5rem,1fr)]">
        <div className="min-w-0 space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Account label="Customer said" response={item.detail} />
            <Account label="Seller said" response={item.sellerResponse} empty="The seller has not replied yet." />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <ReturnCasePhoto label={photo && !photo.historical ? 'Current listing photo' : 'Listing photo'} src={photo?.src} alt={photo?.historical ? 'Listing photo from the original order' : 'Current listing photo'} />
            <ReturnCasePhoto label={customerPhoto ? 'Customer’s photo · ' + activityTime.format(customerPhoto.createdAt) : 'Customer’s photo'}
              src={customerPhoto ? '/api/return-evidence/' + encodeURIComponent(customerPhoto.id) : undefined} alt="Photo sent by the customer" />
          </div>
          <details aria-label="Case activity" className="rounded-xl border bg-card px-4 pb-2">
            <summary className="min-h-11 cursor-pointer content-center font-semibold">Case history ({item.events.length})</summary>
            {item.events.length ? <ol className="mt-2 space-y-2 text-sm">
              {[...item.events].reverse().map(event => <li key={event.id} className="leading-6">
                <span className="font-semibold capitalize">{event.actorType.replaceAll('_', ' ')}</span>{' '}
                {event.publicMessageEn} <span className="text-muted-foreground">· {activityTime.format(event.createdAt)}</span>
              </li>)}
            </ol> : <p className="mt-2 text-sm text-muted-foreground">No activity recorded.</p>}
          </details>
        </div>
        <section id="return-decision" className="min-w-0 scroll-mt-24 rounded-xl border bg-card p-4 md:p-5" aria-label="Return decision">
          <ReturnCaseActions
            actorId={staff.id}
            id={item.id}
            status={item.status}
            outcome={item.resolutionOutcome}
            refundStatus={item.refundStatus}
            role={staff.role}
            ownCase={ownCase}
            canApproveLarge={!ownCase && can(staff,'job.refunds')}
            canApproveStandard={canReview}
            canManageParcels={canManageParcels}
            changeOfMind={item.reason==='change_of_mind'}
            exchangeLabel={item.exchangeLabel}
            exchangeNeedsResolution={Boolean(item.exchangeLabel && item.handling &&
              (item.handling.state.handedAt || item.handling.state.receivedQuantity ||
                item.handling.shipments.some(shipment=>shipment.state==='lost')))}
            handling={canReview && item.handling ? {
              inspected: item.handling.state.inspectedQuantity, waived: item.handling.state.waivedQuantity,
              restocked: item.handling.state.restockedQuantity,
              deliveredReference: delivered?.length===1 && canManageParcels ? delivered[0].carrierReference : undefined,
              delivered: Boolean(delivered?.length),
            } : null}
            companyOwned={Boolean(item.companyOwned)}
            quantity={item.quantity}
            deliveryEntitlement={item.deliveryEntitlement}
            pricingEntitlement={item.pricingEntitlement}
            variationCheck={{ sellerResponded: Boolean(item.sellerResponse) }}
          />
        </section>
      </div>
      {can(staff,'refund.approve.standard')&&item.refundStatus?<Link className="mt-4 block underline" href={withAdminReturnTo('/admin/payments/refunds?case='+encodeURIComponent(item.id),detailHref)}>Check the refund and payment history</Link>:null}
      <StaffFormHistoryLinks returnTo={detailHref} entries={[{kind:'return-case-action',subjectId:id,label:'Staff decision answers'}]} />
      <div className="grid min-w-0 items-start gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(18.5rem,1fr)]">
        <div className="min-w-0 space-y-6">
          {courierReview && (courierReview.expenses.length > 0 || courierReview.needsPricingReconciliation) ? <section className="space-y-3 rounded-2xl border bg-card p-6" aria-label="Courier costs already recorded">
            <h2 className="font-heading text-2xl">Courier costs</h2>
            {courierReview.needsPricingReconciliation ? <p>Ask a Super Admin to check the saved customer price against the original order.</p> : null}
            <p>These are the courier’s charges. Check the agreement and proof before charging a seller.</p>
            {courierReview.expenses.length > 0 ? <ul className="space-y-2">{courierReview.expenses.map(expense=><li key={expense.id}>
              {expense.direction==='outbound'?'Delivery':'Return'} · {formatPaisaExact(expense.amountPaisa)} · Proof {expense.evidenceReference}
              {expense.claimReference?` · Courier claim ${expense.claimReference}`:null}
            </li>)}</ul> : null}
          </section>:null}
          <details className="space-y-3 rounded-xl border bg-card px-4 py-2" open={Boolean(query?.historyKind || after)}>
            <summary className="min-h-11 cursor-pointer content-center font-semibold">Saved customer and seller answers</summary>
            <nav className="flex flex-wrap gap-4 text-sm"><Link className="underline" href={withAdminReturnTo(`/admin/cases/returns/${encodeURIComponent(id)}?historyKind=customer`,returnTo)}>Customer request</Link>
              <Link className="underline" href={withAdminReturnTo(`/admin/cases/returns/${encodeURIComponent(id)}?historyKind=seller`,returnTo)}>Seller response</Link></nav>
            {history.answers.length ? history.answers.map((answer) => <AnswerDetails key={answer.id} answer={answer} />)
              : <p>No saved answers for this action.</p>}
            {history.nextCursor ? <Link className="underline" href={
              withAdminReturnTo(`/admin/cases/returns/${encodeURIComponent(id)}?historyKind=${kind}&historyAt=${history.nextCursor.createdAt}&historyId=${encodeURIComponent(history.nextCursor.id)}`,returnTo)
            }>Next 50 answers</Link> : null}
          </details>
          <section className="rounded-xl border bg-card p-4">
            <h2 className="text-xl font-semibold">Order and return details</h2>
            <OrderOfferDetails offer={item.offerSnapshot}/>
            {physical?.phase==='unreconciled' && <p className="mt-2 text-sm">Ask a Super Admin to check the missing return records before making any stock changes.</p>}
            {physical && !canManageParcels && <p className="mt-2 text-sm">Received {physical.receivedQuantity} of {physical.quantity} · Checked {physical.inspectedQuantity}{physical.waivedQuantity ? ' · Customer can keep '+physical.waivedQuantity : ''}</p>}
            {instructions && <div className="mt-3 space-y-1 rounded-lg bg-muted p-3 text-sm leading-6">
              <p className="font-semibold">Saved return instructions{instructions.reference ? " · " + instructions.reference : ""}</p>
              <p>{instructions.method} · {instructions.fundedBy==='buyer'?'Customer pays':'Hastabazaar pays'}</p>
              <p>Send to {instructions.destination}</p>
              <p>{instructions.packaging}</p>
              {physical?.handoffDueAt && <p>Planned handover by {activityTime.format(physical.handoffDueAt)}. The case stays open if pickup is late.</p>}
            </div>}
            {physical?.arrangement && <p className="mt-2 text-sm">Agreed pickup time {activityTime.format(physical.arrangement.availabilityAt)} · {physical.arrangement.remainingQuantity} remaining</p>}
            {physical?.shipments.map(shipment=><p className="mt-2 text-sm" key={shipment.id}>Replacement {shipment.state.replaceAll('_',' ')} · {shipment.quantity} {shipment.quantity===1?'item':'items'} · Due {activityTime.format(shipment.promisedAt)}{shipment.deliveredAt?' · Delivered '+activityTime.format(shipment.deliveredAt):''}</p>)}
            <dl className="mt-5 grid gap-5 text-sm sm:grid-cols-2 lg:grid-cols-3">
              <Detail label="Reason">{customerRequestReason(item.reason)}</Detail>
              <Detail label="Customer wants">
                {item.exchangeLabel ? 'Exchange · ' + item.exchangeLabel + ' · NPR 0 delivery' : item.requestedResolution.replaceAll('_',' ')}
              </Detail>
              <Detail label="Quantity">
                {item.quantity} of {item.itemQuantity}
              </Detail>
              <Detail label="First check">
                {item.eligibilityDecision.replaceAll('_',' ')}
              </Detail>
              <Detail label="Customer says seal is unbroken">
                {item.originalSealIntact ? 'Yes, check the seal' : 'No'}
              </Detail>
              {item.pricingEntitlement?.kind === 'ready' ? (
                <>
                  <Detail label="Item refund">{formatPaisaExact(item.pricingEntitlement.itemPaisa)}</Detail>
                  <Detail label={item.pricingEntitlement.canRetainVoluntaryDelivery ? "Delivery fee for these items" : "Delivery refund"}>{formatPaisaExact(item.pricingEntitlement.deliveryPaisa)}</Detail>
                </>
              ) : item.pricingEntitlement?.kind === 'needs_reconciliation' ? (
                <Detail label="Refund amount">Ask a Super Admin to check the original prices.</Detail>
              ) : <Detail label="Item value">{money(item.lineTotalPaisa || 0)}</Detail>}
              <Detail label="Delivery fee on the original order">
                {money(item.deliveryChargePaisa || 0)}
              </Detail>
            </dl>
            <p className="mt-5 rounded-xl bg-muted/35 p-4 text-sm leading-6">
              {item.eligibilityReasonEn}
            </p>
          </section>
          <section className="rounded-2xl border bg-card p-6">
            <h2 className="font-heading text-2xl">Contact and files</h2>
            <div className="mt-4 grid gap-4 text-sm sm:grid-cols-2">
              <Detail label="Customer contact">
                <span className="normal-case">
                  {item.customerEmail}
                  <br />
                  {item.customerPhone}
                </span>
              </Detail>
            </div>
            <h3 className="mt-6 flex items-center gap-2 font-semibold">
              <Paperclip className="size-4 text-primary" />
              Private files
            </h3>
            {item.evidence.length ? (
              <ul className="mt-3 space-y-2">
                {item.evidence.map((file) => (
                  <li key={file.id}>
                    <a
                      className="text-sm font-semibold text-primary hover:underline"
                      href={`/api/return-evidence/${file.id}`}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {file.originalName} · {Math.ceil(file.sizeBytes / 1024)}{' '}
                      KB
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-muted-foreground">
                No files were sent. Check what the customer, seller and courier said. Photos are optional. A missing photo alone is no reason to decline a request.
              </p>
            )}
          </section>
        </div>
        <aside className="min-w-0 space-y-6">
          {item.handling && canManageParcels ? <details open={!decisionDue && !closed} className="min-w-0 rounded-xl border bg-card px-4 py-2">
            <summary className="min-h-11 cursor-pointer content-center font-semibold">{closed?'Items and replacements':'Record a return step'}</summary>
            <ReturnHandlingActions workspace={item.handling} actorId={staff.id} superAdmin={staff.role==='super_admin'} currentInstructions={instructions} exchangeLabel={item.exchangeLabel}/>
          </details> : null}
          {item.staffFollowup && canFollowUp ? <div id="return-update" className="scroll-mt-24">
            <AftercareFollowupActions sourceType="return_request" source={item.staffFollowup} actorId={staff.id}/>
          </div> : null}
          {item.refundId ? (
            <section id="refund-record" className="scroll-mt-24 rounded-xl border bg-card p-4">
              <h2 className="text-xl font-semibold">Refund record</h2>
              <dl className="mt-4 space-y-3 text-sm">
                <div className="flex justify-between">
                  <dt>Cash amount</dt>
                  <dd>{money(item.refundCashPaisa ?? 0)}</dd>
                </div>
                <div className="flex justify-between"><dt>Shopping credit</dt><dd>{money(item.refundWalletPaisa || 0)}</dd></div>
                <div className="flex justify-between"><dt>Referral discount left out</dt><dd>{money(item.refundDiscountPaisa || 0)}</dd></div>
                <div className="flex justify-between"><dt>Promo savings left out</dt><dd>{money(item.refundPromoPaisa || 0)}</dd></div>

                <div className="flex justify-between">
                  <dt>Status</dt>
                  <dd className="capitalize">
                    {item.refundStatus?.replaceAll('_', ' ')}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt>High value</dt>
                  <dd>{item.isHighValue ? 'Yes' : 'No'}</dd>
                </div>
                <div className="flex justify-between">
                  <dt>Reference</dt>
                  <dd>{item.refundProviderReference || '—'}</dd>
                </div>
              </dl>
              <p className="mt-3 text-sm leading-6 text-muted-foreground">{item.refundProgress?.message ?? item.refundPaymentProgress?.message ?? (
                item.refundStatus==='paid' ? 'This refund is marked paid. Do not send it again.' :
                'Check the payment history before sending any money. Shopping credit returns automatically when the refund is complete.'
              )}</p>
            </section>
          ) : null}
        </aside>
      </div>
      </article>
      </div>
    </div>
  );
}
function Account({ label, response, empty = 'No message supplied.' }: { label: string; response: string | null; empty?: string }) {
  return (
    <section className="min-w-0 rounded-xl border bg-card p-4">
      <h3 className="text-xs font-semibold text-muted-foreground">{label}</h3>
      <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6">{response || empty}</p>
    </section>
  );
}
function money(paisa: number) {
  return new Intl.NumberFormat('en-NP', {
    style: 'currency',
    currency: 'NPR',
  }).format(paisa / 100);
}
const returnStatus:Record<string,string> = {
  requested:'New return', under_investigation:'Under review', needs_customer_changes:'Waiting for customer',
  pending_high_value_approval:'Needs Super Admin approval', in_transit:'On the way', rejected:'Declined',
};
function Status({ value }: { value: string }) {
  return (
    <span className="h-fit rounded-full bg-secondary px-2.5 py-1 text-xs font-semibold capitalize">
      {returnStatus[value] ?? value.replaceAll('_', ' ')}
    </span>
  );
}
function Detail({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <dt className="text-xs font-semibold uppercase text-muted-foreground">
        {label}
      </dt>
      <dd className="mt-1 capitalize">{children}</dd>
    </div>
  );
}

export const metadata = { title: 'Return details · Admin' };
