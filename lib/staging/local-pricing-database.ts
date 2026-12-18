import { VARIANT_PRICING_CAPABILITY } from '../products/variant-pricing';
import { resolveRuntimeEnvironment } from './environment';

type PricingBindings = {
  HASTABAZAAR_VARIANT_PRICING?: string;
  HASTABAZAAR_RUNTIME_ENV?: string;
  APP_ORIGIN?: string;
  NODE_ENV?: string;
};

// Pin the SQLite CREATE statements from migrations 0157–0159 and 0161–0163, with the 0176 trigger grouping,
// ordered by object name. Table SQL includes column, key and CHECK definitions.
const schemaDigest = '7b58a9c0c9bd3e8cebf6de977eb529fd6f4d83cab2f630c02efcebc99b58b3c6';
// 0179 replaces only order_item_pricing_snapshot_insert in this inventory.
const companySaleDigest = '744b7f0061ce88f65bcc4b6bde4428b8c5d408156025391c7240dbcabfab20b9';
const tables = [
  'order_item_pricing_snapshots', 'order_delivery_shipment_allocations', 'order_delivery_unit_allocations',
  'order_delivery_unit_claims', 'order_delivery_unit_parcels', 'refund_variant_pricing_effects',
  'seller_dispatch_evidence', 'refund_route_simulation_captures', 'refund_route_simulation_attempts',
  'refund_route_simulation_events', 'refund_route_reservations',
];
const otherObjects = [
  'delivery_shipment_marker_no_rewrite', 'priced_return_original_no_rewrite', 'refund_cost_original_capacity',
  'refund_route_bank_terminal_evidence', 'refund_route_bank_attempt_guard', 'refund_route_bank_reserve',
  'refund_route_bank_release', 'priced_order_acceptance_insert', 'priced_order_acceptance_update', 'priced_order_acceptance_delete',
];
const referenceIndex = 'refund_route_original_provider_reference';
const referenceDefinition = 'CREATE UNIQUE INDEX refund_route_original_provider_reference ON refund_route_simulation_events(route,provider_reference) WHERE sequence=1';
const placeholders = (names: string[]) => names.map(() => '?').join(',');
const inventorySql = `SELECT name, sql FROM sqlite_schema WHERE sql IS NOT NULL AND
  (tbl_name IN (${placeholders(tables)}) OR name IN (${placeholders(otherObjects)})) ORDER BY name`;

async function inspectLocalPricingSchema(db: D1Database) {
  try {
    const [objects, settings] = await Promise.all([
      db.prepare(inventorySql).bind(...tables, ...otherObjects).all<{name: string; sql: string}>(),
      db.prepare('SELECT foreign_keys, ignore_check_constraints FROM pragma_foreign_keys, pragma_ignore_check_constraints')
        .first<{foreign_keys: number; ignore_check_constraints: number}>(),
    ]);
    const missing: string[] = [];
    // SQLite stores the defining SQL in sqlite_schema. Match the complete DDL,
    // including UNIQUE, column order and the entire partial-index predicate.
    if (objects.results.find(row => row.name === referenceIndex)?.sql !== referenceDefinition) {
      missing.push('index:' + referenceIndex);
    }
    const definitions = objects.results.map(row => row.sql.replaceAll('\r\n', '\n'));
    const bytes = new TextEncoder().encode(JSON.stringify(definitions));
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const hex = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
    // Exact post-upgrade inventory. No change to the other schema checks.
    if (hex !== schemaDigest && hex !== companySaleDigest &&
        hex !== 'cefee305c3ecd10c7435d25fec379a7be79c12ce6050ca627fba89f856f03b93') missing.push('pricing-schema:definitions');
    if (settings?.foreign_keys !== 1 || settings.ignore_check_constraints !== 0) missing.push('pricing-schema:constraint-checks');
    return { ready: missing.length === 0, missing };
  } catch {
    return {ready: false, missing: ['pricing-schema:unavailable']};
  }
}

export function localPricingDatabase(db: D1Database, bindings: PricingBindings): D1Database {
  if (bindings.HASTABAZAAR_VARIANT_PRICING !== 'on' || bindings.HASTABAZAAR_RUNTIME_ENV !== 'local_staging'
    || bindings.NODE_ENV === 'production' || process.env.NODE_ENV === 'production' || 'dialect' in db && db.dialect === 'mariadb') return db;
  resolveRuntimeEnvironment({runtimeEnvironment: bindings.HASTABAZAAR_RUNTIME_ENV, appOrigin: bindings.APP_ORIGIN});
  // Only concurrent checks on this request's wrapper can share work.
  let pending: ReturnType<typeof inspectLocalPricingSchema> | undefined;
  const readiness = () => pending ??= inspectLocalPricingSchema(db).finally(() => { pending = undefined; });
  return new Proxy(db, {get(target, key) {
    if (key === VARIANT_PRICING_CAPABILITY) return readiness;
    const value = Reflect.get(target, key, target);
    return typeof value === 'function' ? value.bind(target) : value;
  }});
}
