import { companySaleTarget } from '../checkout/company-sale-sql';
import { checkoutCommitClock } from '../checkout/commit-policy-guards';
import { payableOrderTotalSql } from '../db/repositories/platform-service-fee';
import { staffMutationGuard } from '../db/repositories/staff-mutation-guard';
import { managedLiveAuthority } from '../managed-commerce/live-activation-support';
import { productAvailabilitySql } from '../products/availability-state';
import { offerGuard } from '../products/offer-support';
import { noProtectedHoldSql, verifiedIdentityAtCommitSql } from '../sellers/protected-change-policy';
import { commandReceipt, type CommandContext } from '../workflows/contracts';
import { companyOwnedItemSql, COMPANY_SALE_PRICE } from './company-owned';
import { readFonepayPilotConfig } from './fonepay-checkout-config';
import type { createFonepayCheckoutClient } from './fonepay-checkout-v2';
import { prepareCompanyFonepayClosure } from './manual-payment-lifecycle';

interface ReplacementReview {
  permitId: string;
  sellerId: string;
  originalOrderId: string;
  referenceLabel: string;
  evidenceReference: string;
  evidenceDigest: string;
  /** The reviewer has checked the provider's permanent closure of this exact bill. */
  providerClosedUnpaid: boolean;
}

const invalid = () => new Error('Check the original order and the Fonepay record confirming that the bill closed unpaid.');
const validId = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9:_.-]{1,191}$/.test(value);

// Server-only Super Admin command. This authorizes one new checkout within the
// original permit. It never creates an order, issues a QR or books a pickup.
export async function approveCompanySaleReplacement(
  db: D1Database,
  ctx: Omit<CommandContext, 'expectedRevision'>,
  input: ReplacementReview,
  client: Pick<ReturnType<typeof createFonepayCheckoutClient>, 'getStatus'>,
): Promise<string> {
  const target = companySaleTarget();
  const terminalId = readFonepayPilotConfig(process.env)?.terminalId;
  if (!target || !terminalId ||
      target.sellerId !== input.sellerId || ctx.actorId === target.buyerId ||
      ![ctx.actorId,ctx.requestId,input.permitId,input.sellerId,input.originalOrderId].every(validId) ||
      typeof input.referenceLabel !== 'string' || !/^[A-Za-z0-9]{1,30}$/.test(input.referenceLabel) ||
      !Number.isSafeInteger(ctx.now) || ctx.now <= 0 || input.providerClosedUnpaid !== true ||
      typeof input.evidenceReference !== 'string' || input.evidenceReference.trim().length < 10 ||
      input.evidenceReference.length > 191 || /[\p{Cc}<>]/u.test(input.evidenceReference) ||
      typeof input.evidenceDigest !== 'string' || !/^[0-9a-f]{64}$/.test(input.evidenceDigest)) throw invalid();

  const authority = await managedLiveAuthority(db, ctx.actorId, input.sellerId);
  for (const permission of ['payment.receipt.verify', 'order.manage'] as const) {
    authority.push(...(await staffMutationGuard(db, ctx.actorId, permission, Error, 'super_admin')).statements);
  }
  const reason = 'Fonepay confirmed the original payment closed unpaid. Allow one new checkout for the same company item.';
  const receipt = await commandReceipt(db, { ...ctx, expectedRevision: null }, {
    action: 'company_sale.replacement_approved', subjectType: 'order', subjectId: input.originalOrderId,
    auditReason: reason,
  }, input);
  if (receipt.replayed) return String(receipt.result);

  const clock = checkoutCommitClock(db);
  const source = `EXISTS(SELECT 1 FROM company_sale_permits cp
    JOIN company_sale_lines line ON line.permit_id=cp.id AND line.attempt=1
    JOIN orders o ON o.id=line.order_id AND o.customer_id=cp.buyer_id
    JOIN order_items i ON i.id=line.order_item_id AND i.order_id=o.id AND i.seller_id=cp.seller_id AND i.product_id=cp.product_id
    JOIN seller_profiles shop ON shop.id=cp.seller_id AND shop.user_id=cp.owner_id
    JOIN seller_participation_profiles route ON route.seller_id=shop.id
    JOIN users owner_account ON owner_account.id=cp.owner_id AND owner_account.status='active'
    JOIN users buyer ON buyer.id=cp.buyer_id AND buyer.status='active'
    JOIN user_roles customer ON customer.user_id=buyer.id AND customer.role='customer'
    JOIN account_email_verifications v ON v.user_id=buyer.id AND v.email=LOWER(buyer.email) AND v.verified_at IS NOT NULL
    JOIN products product ON product.id=i.product_id AND product.seller_id=shop.id
    JOIN product_offer_current oc ON oc.product_id=product.id AND oc.offer_id=cp.offer_id AND oc.version_id=cp.offer_version_id
    JOIN product_publication_heads ph ON ph.product_id=product.id AND ph.current_version_id=cp.public_version_id
    JOIN order_item_offer_snapshots snapshot ON snapshot.order_item_id=i.id AND snapshot.reservation_id=i.offer_reservation_id
    JOIN offer_stock_reservations r ON r.id=snapshot.reservation_id AND r.offer_id=cp.offer_id AND r.version_id=cp.offer_version_id
    JOIN offer_stock stock ON stock.offer_id=cp.offer_id
    JOIN fonepay_checkout_intents f ON f.order_id=o.id
    JOIN payments p ON p.id=f.payment_id AND p.order_id=o.id
    JOIN order_fulfillment_holds h ON h.order_item_id=i.id AND h.source_id=o.id AND h.source_type='fonepay_delivery_test'
    JOIN managed_invoice_groups g ON g.order_id=o.id AND g.record_kind='live' AND g.invoice_number='HB-01'
    JOIN managed_live_invoice_numbers num ON num.invoice_group_id=g.id AND num.financial_scope_id=cp.financial_scope_id
    WHERE HEX(cp.id)=HEX(?) AND HEX(o.id)=HEX(?) AND HEX(cp.seller_id)=HEX(?) AND HEX(cp.product_id)=HEX(?)
      AND HEX(cp.buyer_id)=HEX(?) AND HEX(cp.approved_by)=HEX(?)
      AND cp.buyer_id<>cp.approved_by AND cp.owner_id<>cp.approved_by AND cp.buyer_id<>cp.owner_id
      AND cp.evidence_digest<>? AND cp.evidence_reference<>?
      AND cp.approved_at<=${clock} AND cp.expires_at>${clock} AND cp.approved_at<=? AND cp.expires_at>?
      AND NOT EXISTS(SELECT 1 FROM company_sale_revocations v WHERE v.permit_id=cp.id)
      AND NOT EXISTS(SELECT 1 FROM company_sale_replacements a WHERE a.permit_id=cp.id)
      AND NOT EXISTS(SELECT 1 FROM company_sale_lines other WHERE other.permit_id=cp.id AND other.attempt<>1)
      AND shop.status IN ('approved','under_review') AND route.participation_route='managed_maker'
      AND route.application_stage='approved_for_activation' AND product.status='published'
      AND product.return_eligible=1 AND product.made_to_order=0 AND ${productAvailabilitySql('product',true)}
      AND NOT EXISTS(SELECT 1 FROM seller_restrictions sr WHERE sr.seller_id=shop.id
        AND (sr.mode='disabled' OR (sr.mode='suspended' AND sr.suspended_until>${clock})))
      AND NOT EXISTS(SELECT 1 FROM product_deletions d WHERE d.product_id=product.id)
      AND ${noProtectedHoldSql('cp.seller_id','new_orders')} AND ${verifiedIdentityAtCommitSql(db,'cp.seller_id')}
      AND o.status='pending_payment' AND o.payment_status='pending' AND o.cancellation_version=0
      AND o.payment_mode='prepaid' AND o.currency='NPR' AND o.grand_total_paisa=${COMPANY_SALE_PRICE.maximumPaisa}
      AND o.item_subtotal_paisa=${COMPANY_SALE_PRICE.customerUnitPaisa} AND o.delivery_charge_paisa=${COMPANY_SALE_PRICE.deliveryPaisa}
      AND p.provider='fonepay' AND p.method='bank' AND p.status='pending' AND p.currency='NPR'
      AND p.amount_paisa=o.grand_total_paisa AND p.amount_paisa=${payableOrderTotalSql('o')}
      AND HEX(f.terminal_id)=HEX(?) AND HEX(f.reference_label)=HEX(?) AND f.captured_at IS NULL AND f.trace_id IS NULL
      AND f.qr_requested_at IS NOT NULL AND f.qr_blocked_at IS NOT NULL AND f.qr_payload IS NULL
      AND g.status='issued' AND num.invoice_number=g.invoice_number
      AND EXISTS(SELECT 1 FROM shop_invoice_counter WHERE id=1 AND last_number=1)
      AND ${companyOwnedItemSql('i')} AND i.fulfillment_status='confirmed' AND i.quantity=1 AND i.commission_paisa=0
      AND r.customer_id=cp.buyer_id AND r.state='reserved' AND r.quantity=1
      AND stock.available=0 AND stock.reserved=1 AND stock.paused=0 AND stock.needs_reconfirmation=0
      AND h.ended_at IS NULL AND h.prevents_preparation=1 AND h.prevents_handoff=1
      AND NOT EXISTS(SELECT 1 FROM order_fulfillment_holds x WHERE x.order_item_id=i.id AND x.id<>h.id AND x.ended_at IS NULL)
      AND NOT EXISTS(SELECT 1 FROM order_items x WHERE x.order_id=o.id AND x.id<>i.id)
      AND NOT EXISTS(SELECT 1 FROM payments x WHERE x.order_id=o.id AND x.id<>p.id)
      AND NOT EXISTS(SELECT 1 FROM order_response_portions x WHERE x.order_id=o.id)
      AND NOT EXISTS(SELECT 1 FROM shipping_jobs j WHERE j.order_id=o.id)
      AND NOT EXISTS(SELECT 1 FROM order_cancellation_reviews x WHERE x.order_id=o.id AND x.status='pending'))`;
  const args = [input.permitId,input.originalOrderId,target.sellerId,target.productId,target.buyerId,
    ctx.actorId,input.evidenceDigest,input.evidenceReference.trim(),ctx.now,ctx.now,terminalId,input.referenceLabel];
  if (!await db.prepare('SELECT 1 WHERE ' + source).bind(...args).first()) throw invalid();
  const closure = await prepareCompanyFonepayClosure(db,input.originalOrderId,ctx.actorId,reason,ctx.now,
    [...authority,...offerGuard(db,source,args)]);

  // The signed status client validates merchant, reference and amount. A
  // no-record response is inconclusive without the reviewed external evidence.
  const status = await client.getStatus({referenceLabel:input.referenceLabel,amountPaisa:COMPANY_SALE_PRICE.maximumPaisa});
  const current = companySaleTarget();
  if ((status.status !== 'failed' && !(status.status === 'pending' && status.noRecord === true)) ||
      current?.buyerId !== target.buyerId || current.productId !== target.productId ||
      current.sellerId !== target.sellerId || readFonepayPilotConfig(process.env)?.terminalId !== terminalId) throw invalid();
  await db.batch([...closure,receipt.insert(input.permitId),
    db.prepare(`INSERT INTO company_sale_replacements
      (permit_id,original_order_id,approved_by,approved_at,evidence_reference,evidence_digest,request_id)
      VALUES(?,?,?,${clock},?,?,?)`).bind(input.permitId,input.originalOrderId,ctx.actorId,
      input.evidenceReference.trim(),input.evidenceDigest,ctx.requestId)]);
  return input.permitId;
}
