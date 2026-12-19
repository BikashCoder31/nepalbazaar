import { COMPANY_SALE_PRICE, companyOwnedItemSql } from '../payments/company-owned';
import { payableOrderTotalSql } from '../db/repositories/platform-service-fee';

// The company packs its own stock only after the exact original payment has
// been captured and released. Expiry of an unused permit does not orphan an
// already committed sale. Recheck the evidence at packing and booking. Alias i is the order item. Bind the company reference.
function releasedCompanySale(forCancellation: boolean) {
  return `${companyOwnedItemSql('i')} AND i.quantity=1 AND EXISTS (
  SELECT 1 FROM company_sale_lines line
  JOIN company_sale_permits permit ON permit.id=line.permit_id
  JOIN managed_live_financial_scopes scope ON scope.id=permit.financial_scope_id
  JOIN orders o ON o.id=line.order_id AND o.customer_id=permit.buyer_id
  JOIN fonepay_checkout_intents f ON f.order_id=o.id
  JOIN payments pay ON pay.id=f.payment_id AND pay.order_id=o.id
  JOIN order_response_items r ON r.order_item_id=line.order_item_id
  JOIN order_response_portions company_response ON company_response.id=r.portion_id AND company_response.order_id=o.id
  WHERE line.order_item_id=i.id AND line.order_id=i.order_id AND permit.seller_id=i.seller_id
    AND permit.product_id=i.product_id AND scope.company_entity_reference=?
    AND company_response.seller_id=i.seller_id AND company_response.operator_mode='company'
    AND o.status IN ('confirmed','packing','ready_for_pickup') AND o.payment_mode='prepaid' AND o.payment_status='paid'
    AND o.currency='NPR' AND pay.provider='fonepay' AND pay.status='captured' AND pay.currency=o.currency
    AND o.grand_total_paisa=${COMPANY_SALE_PRICE.maximumPaisa} AND pay.amount_paisa=o.grand_total_paisa
    AND pay.amount_paisa=${payableOrderTotalSql('o')} AND f.captured_at IS NOT NULL AND f.trace_id IS NOT NULL
    AND EXISTS(SELECT 1 FROM order_fulfillment_holds h WHERE h.source_id=o.id AND h.order_item_id=i.id
      AND h.source_type='fonepay_delivery_test' AND h.ended_at IS NOT NULL)
    AND NOT EXISTS(SELECT 1 FROM order_fulfillment_holds h WHERE h.order_item_id=i.id AND h.ended_at IS NULL
      ${forCancellation ? "AND h.source_type<>'cancellation_review'" : ''})
    ${forCancellation ? `AND line.attempt=2 AND EXISTS(
        SELECT 1 FROM company_sale_replacements replacement
        JOIN company_sale_lines original ON original.permit_id=replacement.permit_id AND original.attempt=1
          AND original.order_id=replacement.original_order_id
        JOIN orders prior_order ON prior_order.id=original.order_id AND prior_order.status='cancelled'
          AND prior_order.payment_status='cancelled'
        WHERE replacement.permit_id=permit.id)
      AND o.status='confirmed' AND i.fulfillment_status='confirmed'
      AND o.item_subtotal_paisa=${COMPANY_SALE_PRICE.customerUnitPaisa}
      AND o.delivery_charge_paisa=${COMPANY_SALE_PRICE.deliveryPaisa}
      AND o.buyer_platform_fee_paisa=0 AND o.wallet_credit_paisa=0
      AND f.qr_blocked_at IS NULL AND LENGTH(TRIM(f.trace_id))>0
      AND (SELECT COUNT(*) FROM payments p WHERE p.order_id=o.id)=1
      AND EXISTS(SELECT 1 FROM audit_logs proof WHERE proof.action='payment.fonepay_captured'
        AND proof.subject_type='order' AND proof.subject_id=o.id)
      AND NOT EXISTS(SELECT 1 FROM shipping_jobs j WHERE j.order_id=o.id AND j.direction='outbound')
      AND NOT EXISTS(SELECT 1 FROM manual_payment_windows w WHERE w.order_id=o.id)
      AND NOT EXISTS(SELECT 1 FROM cancellation_refund_sources c WHERE c.order_id=o.id)
      AND NOT EXISTS(SELECT 1 FROM refund_obligations refund WHERE refund.order_id=o.id)` : ''}
    AND NOT EXISTS(SELECT 1 FROM order_items other WHERE other.order_id=o.id AND other.id<>i.id)
    AND NOT EXISTS(SELECT 1 FROM managed_commercial_snapshots m WHERE m.order_item_id=i.id)
)`;
}

export const companySaleReady = releasedCompanySale(false);

// The pending cancellation itself pauses packing. Only this review may proceed
// while that hold is open. Bind the order ID and the issuing company reference.
export const unshippedCompanyReplacement = `EXISTS(SELECT 1 FROM order_items i
  WHERE i.order_id=? AND ${releasedCompanySale(true)})`;
