/** The original order line determines who earned the sale, even after a shop changes hands. */
export const COMPANY_OWNED_RULE = 'company-owned-v1';
export const COMPANY_SALE_PRICE = {
  sellerBasePaisa: 6_000,
  customerUnitPaisa: 10_000,
  deliveryPaisa: 12_000,
  maximumPaisa: 22_000,
} as const;

function sqlAlias(value: string) {
  if (!/^[a-z_]+$/.test(value)) throw new Error('Invalid order source alias.');
  return value;
}

export function companyOwnedItemSql(alias: string) {
  return `(COALESCE(${sqlAlias(alias)}.commission_rule_version,'')='${COMPANY_OWNED_RULE}')`;
}

function excludedRuleSql(alias: string) {
  return `(${companyOwnedItemSql(alias)} OR COALESCE(${alias}.commission_rule_version,'') LIKE 'managed-%')`;
}

/** Use the same classification for accrual, fee reports, upcoming earnings and payout selection. */
export function independentOrderItemSql(alias: string) {
  return `(NOT EXISTS(SELECT 1 FROM managed_commercial_snapshots m WHERE m.order_item_id=${sqlAlias(alias)}.id)
    AND NOT ${excludedRuleSql(alias)})`;
}

export function independentLedgerSql(alias: string) {
  const item = `${sqlAlias(alias)}.order_item_id`;
  return `(NOT EXISTS(SELECT 1 FROM managed_commercial_snapshots m WHERE m.order_item_id=${item})
    AND NOT EXISTS(SELECT 1 FROM order_items mi WHERE mi.id=${item} AND ${excludedRuleSql('mi')}))`;
}
