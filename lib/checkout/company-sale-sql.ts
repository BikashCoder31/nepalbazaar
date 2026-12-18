import { COMPANY_SALE_PRICE } from '../payments/company-owned';
import { noProtectedHoldSql, verifiedIdentitySql } from '../sellers/protected-change-policy';
import { productAvailabilitySql } from '../products/availability-state';

// Only the server's restricted-delivery identifiers may appear in these SQL fragments.
// The Fonepay service checks the merchant credentials separately before taking an order.
export function companySaleTarget() {
  const env = process.env;
  const buyerId = env.FONEPAY_CHECKOUT_TEST_BUYER_ID;
  const sellerId = env.FONEPAY_CHECKOUT_TEST_SELLER_ID;
  const productId = env.FONEPAY_CHECKOUT_TEST_PRODUCT_ID;
  if (env.FONEPAY_CHECKOUT_MODE !== 'restricted-delivery' || env.FONEPAY_AUTO_RELEASE !== 'on' ||
      env.FONEPAY_CHECKOUT_MAX_PAISA !== String(COMPANY_SALE_PRICE.maximumPaisa) ||
      env.NCM_AUTO_BOOK_STAFF_ID || !buyerId || !sellerId || !productId ||
      ![buyerId, sellerId, productId].every(id => /^[a-zA-Z0-9:_-]{1,100}$/.test(id))) return null;
  return { buyerId, sellerId, productId };
}

// This check is scoped to a product whose sale has been approved separately.
// It never changes a maker's eligibility, agreement or payout beneficiary.
export function companySaleSourceSql(alias: string, now: number) {
  if (!/^[a-z_]+$/.test(alias) || !Number.isSafeInteger(now) || now <= 0)
    throw new Error('Invalid company sale lookup.');
  return `EXISTS(SELECT 1 FROM company_sale_permits cp
    LEFT JOIN company_sale_replacements replacement ON replacement.permit_id=cp.id
    JOIN shop_invoice_counter counter ON counter.id=1
    JOIN seller_profiles cs ON cs.id=cp.seller_id AND cs.user_id=cp.owner_id
    JOIN seller_participation_profiles route ON route.seller_id=cs.id
    JOIN users own ON own.id=cp.owner_id AND own.status='active'
    JOIN users buyer ON buyer.id=cp.buyer_id AND buyer.status='active'
    JOIN account_email_verifications verified ON verified.user_id=buyer.id
      AND verified.email=LOWER(buyer.email) AND verified.verified_at IS NOT NULL
    JOIN users reviewer ON reviewer.id=cp.approved_by AND reviewer.status='active'
    JOIN managed_live_financial_scopes f ON f.id=cp.financial_scope_id
    JOIN managed_live_invoice_series ledger ON ledger.financial_scope_id=f.id
    JOIN product_offer_current oc ON oc.product_id=cp.product_id AND oc.offer_id=cp.offer_id AND oc.version_id=cp.offer_version_id
    JOIN product_publication_heads ph ON ph.product_id=cp.product_id AND ph.current_version_id=cp.public_version_id
    JOIN product_publication_candidates pc ON pc.id=cp.public_version_id AND pc.product_id=cp.product_id AND pc.offer_version_id=cp.offer_version_id
    JOIN product_publication_decisions pd ON pd.id=ph.current_publication_id AND pd.version_id=pc.id
    WHERE cp.product_id=${alias}.id AND cp.seller_id=${alias}.seller_id
      AND ${alias}.status='published' AND ${alias}.return_eligible=1 AND ${alias}.made_to_order=0
      AND cp.approved_at<=${now} AND cp.expires_at>${now}
      AND cp.owner_id<>cp.approved_by AND cp.buyer_id<>cp.approved_by AND cp.buyer_id<>cp.owner_id
      AND f.issuer_model='company_commercial_invoice_v1' AND f.series_prefix='HB' AND f.series_version='HB-V1' AND f.opening_number=1
      AND ((counter.last_number=0 AND replacement.permit_id IS NULL
          AND NOT EXISTS(SELECT 1 FROM company_sale_lines claimed WHERE claimed.permit_id=cp.id))
        OR (counter.last_number=1 AND replacement.approved_by=cp.approved_by
          AND replacement.approved_at<=${now}
          AND EXISTS(SELECT 1 FROM company_sale_lines first_line
            JOIN orders old_order ON old_order.id=first_line.order_id AND old_order.customer_id=cp.buyer_id
            JOIN fonepay_checkout_intents original ON original.order_id=old_order.id
            JOIN payments old_payment ON old_payment.id=original.payment_id AND old_payment.order_id=old_order.id
            WHERE first_line.permit_id=cp.id AND first_line.attempt=1
              AND old_order.id=replacement.original_order_id AND old_order.status='cancelled'
              AND old_order.payment_status='cancelled' AND old_payment.status='cancelled'
              AND old_payment.provider='fonepay' AND original.trace_id IS NULL AND original.captured_at IS NULL
              AND original.qr_payload IS NULL AND original.qr_blocked_at IS NOT NULL)
          AND NOT EXISTS(SELECT 1 FROM company_sale_lines used WHERE used.permit_id=cp.id AND used.attempt=2)))
      AND EXISTS(SELECT 1 FROM user_roles cr WHERE cr.user_id=cp.approved_by AND cr.role='super_admin')
      AND EXISTS(SELECT 1 FROM user_roles cr WHERE cr.user_id=cp.owner_id AND cr.role IN ('seller','customer'))
      AND EXISTS(SELECT 1 FROM user_roles cr WHERE cr.user_id=cp.buyer_id AND cr.role='customer')
      AND route.participation_route='managed_maker' AND route.application_stage='approved_for_activation'
      AND cs.status IN ('approved','under_review') AND pd.ordering_facts_ready=1
      AND pd.action IN ('approve_and_publish','publish_approved') AND pd.public_json IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM company_sale_revocations rev WHERE rev.permit_id=cp.id)
      AND NOT EXISTS(SELECT 1 FROM seller_restrictions r WHERE r.seller_id=cs.id
        AND (r.mode='disabled' OR (r.mode='suspended' AND r.suspended_until>${now})))
      AND NOT EXISTS(SELECT 1 FROM product_deletions d WHERE d.product_id=cp.product_id)
      AND ${noProtectedHoldSql('cs.id','new_orders')} AND ${verifiedIdentitySql('cs.id', now)}
    ) AND ${productAvailabilitySql(alias, true)}`;
}

export function currentCompanySaleSql(alias: string, now: number) {
  const target = companySaleTarget();
  if (!target) return '0=1';
  return `(${companySaleSourceSql(alias,now)}
    AND ${alias}.id='${target.productId}' AND ${alias}.seller_id='${target.sellerId}'
    AND EXISTS(SELECT 1 FROM company_sale_permits target_permit
      WHERE target_permit.product_id=${alias}.id AND target_permit.seller_id=${alias}.seller_id
      AND target_permit.buyer_id='${target.buyerId}'))`;
}
