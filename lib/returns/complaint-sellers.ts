import {companyOwnedItemSql} from '../payments/company-owned';

// A single-item case belongs only to that shop. A whole-order case follows the original items.
export function complaintSellerSql(caseAlias:'c'|'complaints',sellerAlias:'s'|'shop'){
  // Older shop-only cases have no order lines. Never fall back to this for an order.
  return `((${caseAlias}.order_id IS NULL AND ${caseAlias}.order_item_id IS NULL AND ${caseAlias}.seller_id=${sellerAlias}.id)
    OR EXISTS(SELECT 1 FROM order_items scoped_item
    WHERE scoped_item.order_id=${caseAlias}.order_id AND scoped_item.seller_id=${sellerAlias}.id
      AND ((${caseAlias}.order_item_id IS NULL AND ${caseAlias}.seller_id IS NULL)
       OR (scoped_item.id=${caseAlias}.order_item_id AND ${caseAlias}.seller_id=${sellerAlias}.id))
      AND NOT ${companyOwnedItemSql('scoped_item')}))`;
}
export const complaintShopGuard=`EXISTS(SELECT 1 FROM seller_profiles shop WHERE shop.id=? AND ${complaintSellerSql('complaints','shop')})`;
