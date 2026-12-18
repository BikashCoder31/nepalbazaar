import { variantPricingEnabled } from './variant-pricing';
import { adjustableD1TriggerDigest, companyD1TriggerDigest } from '../operations/price-addition-guard.mjs';

// Both the original and configurable triggers enforce immutable line totals.
// A legacy store can turn its standard prices off and back on before upgrading.
export async function priceAdditionAccess(db: D1Database) {
  try {
    if (!await variantPricingEnabled(db)) return 'offline';
    if ('dialect' in db && db.dialect === 'mariadb') {
      const row = await db.prepare(`SELECT SHA2(JSON_ARRAY(TRIGGER_NAME,EVENT_OBJECT_TABLE,
        EVENT_MANIPULATION,ACTION_TIMING,ACTION_ORDER,REPLACE(ACTION_STATEMENT,CONCAT(CHAR(13),CHAR(10)),CHAR(10))),256) AS digest
        FROM information_schema.TRIGGERS WHERE TRIGGER_SCHEMA=DATABASE()
        AND BINARY TRIGGER_NAME='order_item_pricing_snapshot_insert'`).first<{digest:string}>();
      if (row?.digest === '0cd83b3e97530bf1ba84fd6775ff6f86443acb022f64c8797e4845f1cc38a596' ||
          row?.digest === '358c55cdf17a4e0e190e2a61f6bb516fda185e4e90d4fd689a481e6c988dd8da') return 'adjustable';
      if (row?.digest === 'f66207ad8ebb1e558a902969ea70a41db91245f01cb6ecb3179a10bca43b62d0') return 'standard';
    } else {
      const row = await db.prepare("SELECT sql FROM sqlite_schema WHERE type='trigger' AND name='order_item_pricing_snapshot_insert'").first<{sql:string}>();
      if (row?.sql) {
        const bytes = new TextEncoder().encode(row.sql.replaceAll('\r\n', '\n'));
        const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)))
          .map(b => b.toString(16).padStart(2, '0')).join('');
        if (digest === adjustableD1TriggerDigest || digest === companyD1TriggerDigest) return 'adjustable';
        if (digest === '2a89f6cc2d094d56bd93a70e103d0b8675be1feb07f6cfef25faf12d28aacd4b') return 'standard';
      }
    }
  } catch {
    // Keep unrelated business settings available during a pricing outage.
  }
  return 'unavailable';
}

export type PriceAdditionAccess = Awaited<ReturnType<typeof priceAdditionAccess>>;
