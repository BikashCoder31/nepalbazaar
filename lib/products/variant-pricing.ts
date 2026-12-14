import { additionFor, initialPriceAdditions, validatePriceAdditions, type PricingMode } from './price-additions';

export const VARIANT_PRICING_RULE_VERSION = 'variant-price-addition-v1';

// The hosted binding supplies a schema check when enabled. Isolated D1 fixtures
// can supply true with their own verified schema.
export const VARIANT_PRICING_CAPABILITY: unique symbol = Symbol('variant pricing');

type PricingReadiness = { ready: boolean; missing: string[] };
type PricingCapability = boolean | (() => Promise<PricingReadiness>);

function variantPricingCapability(database: D1Database): PricingCapability | undefined {
  return (database as D1Database & { [VARIANT_PRICING_CAPABILITY]?: PricingCapability })[VARIANT_PRICING_CAPABILITY];
}

export class VariantPricingUnavailableError extends Error {
  constructor() {
    super('Variant pricing is temporarily unavailable.');
  }
}

export async function variantPricingEnabled(database: D1Database): Promise<boolean> {
  const capability = variantPricingCapability(database);
  if (typeof capability !== 'function') return capability === true;
  // A failing check must block pricing-dependent requests. Falling back here
  // could silently change prices between catalogue, cart and checkout.
  if (!(await capability()).ready) throw new VariantPricingUnavailableError();
  return true;
}

export async function inspectVariantPricingReadiness(database: D1Database): Promise<PricingReadiness> {
  const capability = variantPricingCapability(database);
  if (typeof capability === 'function') return capability();
  return { ready: true, missing: [] };
}

export const variantPriceAdditionDisplay = {
  ...initialPriceAdditions, nonReturnablePercent: initialPriceAdditions.nonReturnableBps / 100,
};

// The runtime capability remains a safety gate. The owner controls prices only
// after the database has passed the independent readiness check.
export async function readPricingPolicy(database: D1Database) {
  if (!(await variantPricingEnabled(database))) return { mode: false, version: null } as const;
  try {
    const row = await database.prepare(`SELECT version, value_json AS policy
      FROM business_setting_versions WHERE setting_key='price_addition_policy' AND status='published'
      ORDER BY version DESC LIMIT 1`).first<{version: number; policy: string}>();
    if (!row) return { mode: true, version: 0 } as const;
    if (!Number.isSafeInteger(row.version) || row.version < 1) throw new VariantPricingUnavailableError();
    const policy = validatePriceAdditions(JSON.parse(row.policy));
    return { mode: policy.enabled ? { ...policy, version: row.version } : false, version: row.version } as const;
  } catch {
    throw new VariantPricingUnavailableError();
  }
}

export async function variantPricingMode(database: D1Database): Promise<PricingMode> {
  return (await readPricingPolicy(database)).mode;
}

export interface ApprovedVariantPricing {
  ruleVersion: typeof VARIANT_PRICING_RULE_VERSION;
  policyVersion?: number;
  sellerBasePaisa: number;
  returnEligible: boolean;
  additionPaisa: number;
  customerUnitPaisa: number;
}

export function priceApprovedVariant(sellerBasePaisa: number, returnEligible: boolean, mode: PricingMode = true): ApprovedVariantPricing {
  if (!Number.isSafeInteger(sellerBasePaisa) || sellerBasePaisa < 0 || typeof returnEligible !== 'boolean') {
    throw new RangeError('Use a safe integer approved selling price and a return policy.');
  }
  const additionPaisa = mode ? additionFor(sellerBasePaisa, returnEligible, mode === true ? initialPriceAdditions : mode) : 0;
  const customerUnitPaisa = sellerBasePaisa + additionPaisa;
  if (!Number.isSafeInteger(customerUnitPaisa)) throw new RangeError('The customer price exceeds supported money precision.');
  return { ...(typeof mode === 'object' ? { policyVersion: mode.version } : {}), ruleVersion: VARIANT_PRICING_RULE_VERSION, sellerBasePaisa, returnEligible, additionPaisa, customerUnitPaisa };
}

/** Catalogue filtering and sorting use the same rule as the selected-offer projection. */
export function variantCustomerUnitPriceSql(baseSql: string, returnEligibleSql: string, dialect: 'sqlite' | 'mariadb', mode: PricingMode = true): string {
  if (!mode) return baseSql;
  const rules = mode === true ? initialPriceAdditions : validatePriceAdditions({
    enabled: mode.enabled, thresholdPaisa: mode.thresholdPaisa, lowAdditionPaisa: mode.lowAdditionPaisa,
    highAdditionPaisa: mode.highAdditionPaisa, nonReturnableBps: mode.nonReturnableBps,
  });
  const base = `(${baseSql})`;
  const divide = (expr: string) => dialect === 'mariadb'
    ? `(${expr} DIV 1000000)` : `CAST((${expr}) / 1000000 AS INTEGER)`;
  // Split the quotient and remainder to avoid overflow for large prices.
  const bps = rules.nonReturnableBps;
  const rounded = `(${divide(base)} * ${bps} + ${divide(`((${base} % 1000000) * ${bps} + 500000)`)})`;
  return `(${base} + CASE WHEN (${returnEligibleSql}) = 1 THEN
    CASE WHEN ${base} < ${rules.thresholdPaisa} THEN ${rules.lowAdditionPaisa} ELSE ${rules.highAdditionPaisa} END
    ELSE ${rounded} * 100 END)`;
}

/** Raw SQL inputs come from the caller's product and offer-version columns. */
export function variantPricingPublishedOfferSql(productIdSql: string, offerVersionSql: string): string {
  return `EXISTS (
    SELECT 1 FROM product_publication_heads pricing_head
    JOIN product_publication_candidates pricing_candidate
      ON pricing_candidate.id = pricing_head.current_version_id AND pricing_candidate.product_id = pricing_head.product_id
    JOIN product_publication_decisions pricing_decision
      ON pricing_decision.id = pricing_head.current_publication_id AND pricing_decision.version_id = pricing_candidate.id
    WHERE pricing_head.product_id = (${productIdSql}) AND pricing_candidate.offer_version_id = (${offerVersionSql})
      AND pricing_decision.action IN ('approve_and_publish', 'publish_approved') AND pricing_decision.public_json IS NOT NULL
  )`;
}
