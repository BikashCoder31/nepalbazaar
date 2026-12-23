import { normalizeDistrict } from '@/lib/checkout/nepal-address';

/** Keep the full delivery address out of seller queries. */
export function sellerDistrictSql(db: D1Database, alias: 'orders' | 'o') {
  const column = `${alias}.shipping_address_json`;
  const scalar = (db as D1Database & { dialect?: string }).dialect === 'mariadb' ? 'JSON_VALUE' : 'json_extract';
  return `CASE WHEN json_valid(${column}) THEN ${scalar}(${column},'$.district') END`;
}

/** Older records can hold free text. Only return a name from the checkout district list. */
export function sellerDistrict(value: unknown) {
  return typeof value === 'string' ? normalizeDistrict(value) ?? null : null;
}
