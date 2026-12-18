import { COMPANY_SALE_PRICE, companyOwnedItemSql } from '../payments/company-owned';
import { payableOrderTotalSql } from '../db/repositories/platform-service-fee';

// The company packs its own stock only after the exact original payment has
// been captured and released. Expiry of an unused permit does not orphan an
// already committed sale. Recheck the evidence at packing and booking. Alias i is the order item. Bind the company reference.
export const companySaleReady = `${companyOwnedItemSql('i')} AND i.quantity=1 AND EXISTS (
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
    AND NOT EXISTS(SELECT 1 FROM order_fulfillment_holds h WHERE h.order_item_id=i.id AND h.ended_at IS NULL)
    AND NOT EXISTS(SELECT 1 FROM order_items other WHERE other.order_id=o.id AND other.id<>i.id)
    AND NOT EXISTS(SELECT 1 FROM managed_commercial_snapshots m WHERE m.order_item_id=i.id)
)`;
