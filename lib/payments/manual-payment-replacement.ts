import type { CheckoutContactPolicy } from '../auth/contact-verification';
import { prepareReplacementOfferCartLine } from '../cart/offer-cart';
import { hashOpaqueToken } from '../cart/session';
import { MAX_CART_LINES, MAX_ITEM_QUANTITY, CartConflictError } from '../cart/storage';
import { checkoutCommitClock } from '../checkout/commit-policy-guards';
import { getCheckoutPolicyContext } from '../checkout/policy-context';
import { ReviewedCheckoutChangedError } from '../checkout/reviewed-quote';
import { NcmQuoteError, type NcmRateCheckout } from '../delivery/ncm-checkout';
import { getDeliveryEstimate, parseCheckoutInput } from '../checkout/validation';
import { getCart } from '../db/repositories/cart';
import { quoteCustomerServiceFee } from '../db/repositories/customer-service-fees';
import { getDeliveryRates } from '../db/repositories/delivery-rates';
import { CheckoutConflictError, placeBankReplacementCheckout } from '../db/repositories/orders';
import { staffMutationGuard } from '../db/repositories/staff-mutation-guard';
import { operationalBusinessNotificationStatements } from '../operations/business-notifications';
import { captureOrderOfferSnapshot } from '../products/offer-order-contract';
import { getPublicOfferSet } from '../products/public-offers';
import { commandReceipt, type CommandContext } from '../workflows/contracts';
import { preparePaidManualRelease } from './manual-payment-lifecycle';
import { bankReceiptMayAllocateSql, ManualPaymentError, paymentGuard } from './manual-receipts';

type ReplacementInput = {
  orderId: string;
  receiptId: string;
  expectedReceiptRevision: number;
  buyerConfirmed: true;
  reason: string;
};
type ReplacementResult = { orderId: string; orderNumber: string; totalPaisa: number };
type Source = {
  buyerId: string; authSubject: string; email: string; phone: string; locale: string;
  deliveryFor: string; recipientEmail: string | null; addressJson: string;
  claimId: string; accountVersionId: string; amountPaisa: number;
};

class ReplacementAuthorityError extends ManualPaymentError {
  constructor(message: string) { super(message, 403); }
}

const support = (reason: string) => new ManualPaymentError(`${reason} Keep this case with support for review.`);
const identity = (value: unknown) => typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,160}$/.test(value);
const selection = (options: ReadonlyArray<{name: string; value: string}>) =>
  JSON.stringify(options.map(option => JSON.stringify([option.name, option.value])).sort());

/** Reuses native checkout for stock, delivery, fees and pricing. The retry receipt,
 * verified credit, order, and link to the expired order share its commit. */
export async function placeManualPaymentReplacement(
  db: D1Database, context: CommandContext, input: ReplacementInput, contactPolicy: CheckoutContactPolicy, courier?: NcmRateCheckout,
): Promise<ReplacementResult> {
  if (!identity(input.orderId) || !identity(input.receiptId) || !Number.isSafeInteger(input.expectedReceiptRevision) ||
      input.expectedReceiptRevision < 0 || input.buyerConfirmed !== true ||
      typeof input.reason !== 'string' || input.reason.trim().length < 10 || input.reason.length > 1000 ||
      /[\p{Cc}<>]/u.test(input.reason)) {
    throw new ManualPaymentError('Select a verified receipt and record evidence that the buyer requested the replacement.', 400);
  }

  const authority = await staffMutationGuard(db, context.actorId, 'payment.receipt.verify', ReplacementAuthorityError, 'super_admin');
  const memo = {action: 'manual.payment.replacement.placed', subjectType: 'manual_payment', subjectId: input.orderId,
    auditReason: input.reason.trim()};
  const receipt = await commandReceipt(db, context, memo, input);
  if (receipt.replayed) return receipt.result as ReplacementResult;

  const predicates = `
    FROM orders o JOIN manual_payment_windows w ON w.order_id=o.id
    JOIN company_payment_instructions i ON i.order_id=o.id
    JOIN users buyer ON buyer.id=o.customer_id
    JOIN user_roles buyer_role ON buyer_role.user_id=buyer.id AND buyer_role.role='customer'
    JOIN manual_payment_claims claim ON claim.order_id=o.id AND claim.customer_id=buyer.id
    JOIN company_money_receipts r ON r.id=? AND r.account_version_id=i.account_version_id
    JOIN company_receipt_controls rc ON rc.receipt_id=r.id
    CROSS JOIN (SELECT ? AS id, 1 AS is_super_admin) finance_staff
    WHERE o.id=? AND w.revision=? AND rc.revision=?
      AND o.status='cancelled' AND o.payment_status='cancelled' AND w.closure_reason='expired'
      AND w.closed_at IS NOT NULL AND w.paid_at IS NULL
      AND buyer.status='active' AND HEX(buyer.id)<>HEX(finance_staff.id)
      AND claim.current_state IN ('submitted','clarified','needs_information')
      AND claim.bank_reference IS NOT NULL AND HEX(claim.bank_reference)=HEX(r.transaction_identity)
      AND r.status='verified' AND r.currency='NPR' AND r.bank_at>=w.issued_at
      AND HEX(r.payer_user_id)=HEX(buyer.id) AND ${bankReceiptMayAllocateSql(db)}
      AND NOT EXISTS(SELECT 1 FROM order_items line JOIN seller_profiles s ON s.id=line.seller_id
        WHERE line.order_id=o.id AND HEX(s.user_id)=HEX(finance_staff.id))
      AND NOT EXISTS(SELECT 1 FROM manual_payment_allocations allocation WHERE allocation.order_id=o.id)
      AND NOT EXISTS(SELECT 1 FROM manual_receipt_uses used WHERE used.receipt_id=r.id)
      AND NOT EXISTS(SELECT 1 FROM seller_recovery_allocations used WHERE used.receipt_id=r.id)
      AND NOT EXISTS(SELECT 1 FROM company_receipt_reversals reversal WHERE reversal.receipt_id=r.id)
      AND NOT EXISTS(SELECT 1 FROM manual_payment_exceptions e
        WHERE e.receipt_id=r.id AND e.kind='receipt_reversal' AND e.state<>'resolved')
      AND NOT EXISTS(SELECT 1 FROM manual_payment_replacements link
        WHERE link.original_order_id=o.id OR link.receipt_id=r.id)`;
  const bindings = [input.receiptId, context.actorId, input.orderId, context.expectedRevision, input.expectedReceiptRevision] as const;
  const source = await db.prepare(`SELECT buyer.id AS buyerId,buyer.auth_subject AS authSubject,
    o.customer_email AS email,o.customer_phone AS phone,o.locale,o.delivery_for AS deliveryFor,
    o.recipient_email AS recipientEmail,o.shipping_address_json AS addressJson,claim.id AS claimId,
    i.account_version_id AS accountVersionId,r.amount_minor AS amountPaisa ${predicates}`).bind(...bindings).first<Source>();
  if (!source) {
    const retry = await commandReceipt(db, context, memo, input);
    if (retry.replayed) return retry.result as ReplacementResult;
    throw support('The expired order and its unused verified receipt could not be matched.');
  }
  const items = (await db.prepare(`SELECT line.product_id AS productId,line.quantity,line.seller_id AS sellerId,
    line.sku_snapshot AS sku,product.sku AS currentSku,product.seller_id AS currentSellerId,snap.snapshot_json AS snapshotJson
    FROM order_items line JOIN products product ON product.id=line.product_id
    LEFT JOIN order_item_offer_snapshots snap ON snap.order_item_id=line.id
    WHERE line.order_id=? ORDER BY line.created_at,line.id`).bind(input.orderId)
    .all<{productId:string;quantity:number;sellerId:string;sku:string;currentSku:string;currentSellerId:string;snapshotJson:string|null}>()).results;
  if (!items.length || items.length > MAX_CART_LINES || items.some(line =>
    line.sellerId !== line.currentSellerId || line.quantity < 1 || line.quantity > MAX_ITEM_QUANTITY)) {
    throw support('The original items or quantities could not be verified.');
  }

  const cartId = crypto.randomUUID();
  const [cartHash, receiptHash] = await Promise.all([hashOpaqueToken(crypto.randomUUID()), hashOpaqueToken(crypto.randomUUID())]);
  const now = context.now;
  const draft = parseCheckoutInput({
    paymentMethod: 'manual_bank', customerEmail: source.email, customerPhone: source.phone,
    recipientEmail: source.recipientEmail, deliveryFor: source.deliveryFor, locale: source.locale,
    address: JSON.parse(source.addressJson), termsAccepted: true, idempotencyKey: crypto.randomUUID(),
  }).value;
  if (!draft) throw support('The original delivery details need a new review.');

  const cartStatements = [db.prepare(`INSERT INTO carts(id,anonymous_token_hash,currency,expires_at,created_at,updated_at)
    VALUES(?,?,'NPR',?,?,?)`).bind(cartId,cartHash,now+3600000,now,now)];
  try {
    for (const line of items) {
      if (line.snapshotJson === null) {
        if (line.sku !== line.currentSku) throw support('The original product changed.');
        cartStatements.push(db.prepare(`INSERT INTO cart_items(id,cart_id,product_id,quantity,created_at,updated_at)
          VALUES(?,?,?,?,?,?)`).bind(crypto.randomUUID(),cartId,line.productId,line.quantity,now,now));
        continue;
      }
      const original = captureOrderOfferSnapshot(JSON.parse(line.snapshotJson));
      const set = await getPublicOfferSet(db, line.productId, now);
      const current = set?.offers.find(offer => offer.id === original.offerId);
      if (!set || !current?.orderable || current.available < line.quantity || original.legacySelectionUnknown ||
          original.baseUnit !== current.baseUnit || original.unitsPerOffer !== current.unitsPerOffer ||
          selection(original.selection) !== selection(current.selection)) {
        throw support('The original item or option is unavailable.');
      }
      cartStatements.push(...await prepareReplacementOfferCartLine(db, cartId, {
        productId: line.productId, offerId: current.id, versionId: set.versionId, publicVersionId: set.publicVersionId,
        pricePaisa: current.pricePaisa, quantity: line.quantity,
      }, now));
    }
    await db.batch(cartStatements);
    const [cart, rates, fee, policyContext] = await Promise.all([
      getCart(db,cartHash), getDeliveryRates(db), quoteCustomerServiceFee(db,now), getCheckoutPolicyContext(),
    ]);
    if (cart.hasUnavailableItems || cart.items.length !== items.length) throw support('The original items are no longer available.');
    const delivery = getDeliveryEstimate(draft.address.district, cart.items.map(line => line.preparationDays), rates,
      new Set(cart.items.map(line => line.sellerId)).size);
    if (!delivery) throw support('The original delivery destination needs review.');
    const quote = await courier?.quote(db, cart.items.map(item => item.sellerId), draft.address, false, cart.items);
    const deliveryPaisa = quote?.deliveryPaisa ?? delivery.chargePaisa;
    const totalPaisa = cart.itemSubtotalPaisa + deliveryPaisa + fee.snapshot.chargedPaisa;
    if (source.amountPaisa !== totalPaisa) throw support('The verified receipt does not exactly match today’s order total.');

    let result: ReplacementResult | undefined;
    await placeBankReplacementCheckout({
      actorId: context.actorId,
      originalOrderId: input.orderId,
      async prepare(order) {
        if (order.totalPaisa !== source.amountPaisa || order.accountVersionId !== source.accountVersionId) {
          throw support('The new order amount or receiving account changed.');
        }
        result = {orderId:order.id, orderNumber:order.number, totalPaisa:order.totalPaisa};
        const clock = checkoutCommitClock(db);
        const use = crypto.randomUUID();
        const eventId = crypto.randomUUID();
        return [
          ...authority.statements,
          db.prepare('UPDATE orders SET updated_at=updated_at WHERE id=?').bind(input.orderId),
          db.prepare(`UPDATE manual_payment_windows SET revision=revision+1
            WHERE order_id=? AND revision=? AND closed_at IS NOT NULL AND paid_at IS NULL`)
            .bind(input.orderId,context.expectedRevision),
          ...paymentGuard(db,'changes()=1'),
          db.prepare('UPDATE company_receipt_controls SET revision=revision+1 WHERE receipt_id=? AND revision=?')
            .bind(input.receiptId,input.expectedReceiptRevision),
          ...paymentGuard(db,'changes()=1'),
          ...paymentGuard(db,`EXISTS(SELECT 1 ${predicates} AND claim.id=? AND r.amount_minor=?)`,
            [input.receiptId,context.actorId,input.orderId,Number(context.expectedRevision)+1,input.expectedReceiptRevision+1,source.claimId,order.totalPaisa]),
          db.prepare(`INSERT INTO manual_payment_replacements(original_order_id,replacement_order_id,receipt_id,claim_id,actor_id,created_at)
            VALUES(?,?,?,?,?,${clock})`).bind(input.orderId,order.id,input.receiptId,source.claimId,context.actorId),
          db.prepare(`INSERT INTO manual_receipt_uses(id,receipt_id,kind,target_id,amount_minor,state,created_by,created_at)
            VALUES(?,?,'order',?,?,'allocated',?,${clock})`).bind(use,input.receiptId,order.id,order.totalPaisa,context.actorId),
          db.prepare(`INSERT INTO manual_payment_allocations(id,receipt_use_id,receipt_id,order_id,amount_paisa,allocated_at,actor_id,matching_basis,exception_json)
            VALUES(?,?,?,?,?,${clock},?,?,?)`).bind(crypto.randomUUID(),use,input.receiptId,order.id,order.totalPaisa,
              context.actorId,input.reason.trim(),JSON.stringify({originalOrderId:input.orderId,claimId:source.claimId})),
          db.prepare(`UPDATE manual_payment_windows SET paid_at=${clock},last_event_id=?,revision=revision+1
            WHERE order_id=? AND paid_at IS NULL AND closed_at IS NULL`).bind(eventId,order.id),
          ...paymentGuard(db,'changes()=1'),
          db.prepare(`UPDATE orders SET payment_status='paid',updated_at=${clock} WHERE id=? AND payment_status='unpaid'`).bind(order.id),
          ...paymentGuard(db,'changes()=1'),
          db.prepare(`UPDATE payments SET status='captured',updated_at=${clock}
            WHERE order_id=? AND provider='manual_bank' AND status='pending'`).bind(order.id),
          ...paymentGuard(db,'changes()=1'),
          ...preparePaidManualRelease(db,order.id),
          ...paymentGuard(db,'EXISTS(SELECT 1 FROM manual_payment_windows WHERE order_id=? AND released_at IS NOT NULL)',[order.id]),
          db.prepare(`UPDATE manual_payment_exceptions SET state='resolved',revision=revision+1,updated_at=${clock},last_event_id=?
            WHERE source_key IN (?,?) AND state<>'resolved'`)
            .bind(eventId,'late-claim:'+input.orderId,'receipt:'+input.receiptId),
          ...await operationalBusinessNotificationStatements(db,{
            kind:'payment.order',sourceId:order.id,eventId,actorId:context.actorId,now,status:'replacement_paid',
          }),
          receipt.insert(result),
        ];
      },
    },db,cartHash,receiptHash,{
      ...draft, customerAuthSubject: source.authSubject, deliveryRateVersion: rates.version,
      reviewedQuote: {
        lines: cart.items.map(line => ({
          id:line.id,sellerId:line.sellerId,quantity:line.quantity,pricePaisa:line.pricePaisa!,
          ...(line.offerId ? {offerId:line.offerId,offerVersionId:line.offerVersionId,publicVersionId:line.publicVersionId,
            revision:line.revision} : {}),
          ...(line.selectedOffer?.pricingRuleVersion ? {pricingRuleVersion:line.selectedOffer.pricingRuleVersion} : {}),
        })),
        deliveryPaisa,...(quote ? {ncmQuotes:quote.quotes} : {}),walletPaisa:0,referralPaisa:0,promoPaisa:0,payablePaisa:totalPaisa,
        referralCampaign:null,serviceFee:fee.snapshot,policyContext,
      },
    },now,source.buyerId,contactPolicy,courier);
    if (!result) throw new Error('The replacement result could not be confirmed.');
    return result;
  } catch (error) {
    const retry = await commandReceipt(db, context, memo, input);
    if (retry.replayed) return retry.result as ReplacementResult;
    if (error instanceof NcmQuoteError) throw support(error.message);
    if (error instanceof CheckoutConflictError || error instanceof ReviewedCheckoutChangedError ||
        error instanceof CartConflictError || /operation_transaction_guards|manual_.*window_closed/i.test(String(error))) {
      throw support('The order, stock or verified receipt changed during checkout.');
    }
    throw error;
  } finally {
    // This random, expiring cart is never reachable from the buyer’s session.
    await db.batch([
      db.prepare('DELETE FROM cart_offer_lines WHERE cart_id=?').bind(cartId),
      db.prepare('DELETE FROM cart_items WHERE cart_id=?').bind(cartId),
      db.prepare('DELETE FROM carts WHERE id=?').bind(cartId),
    ]).catch(() => undefined);
  }
}
