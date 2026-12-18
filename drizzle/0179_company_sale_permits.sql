-- First-party pilot for one verified buyer, one approved offer and one prepaid delivery.
-- Install after pricing, 0177 and 0178 with writers paused. Existing agreements,
-- orders, balances, invoice records and credentials are never changed.
-- The immutable line is claimed between the order and its item in the checkout batch.
-- It cannot authorize a second item, survive a rollback, or be reused on cancellation.
CREATE TABLE company_sale_permits (
  id TEXT NOT NULL,
  seller_id TEXT NOT NULL REFERENCES seller_profiles(id),
  owner_id TEXT NOT NULL REFERENCES users(id),
  product_id TEXT NOT NULL REFERENCES products(id),
  offer_id TEXT NOT NULL REFERENCES product_offer_identities(id),
  offer_version_id TEXT NOT NULL REFERENCES product_offer_versions(id),
  public_version_id TEXT NOT NULL,
  buyer_id TEXT NOT NULL REFERENCES users(id),
  financial_scope_id TEXT NOT NULL REFERENCES managed_live_financial_scopes(id),
  approved_by TEXT NOT NULL REFERENCES users(id),
  approved_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  evidence_reference TEXT NOT NULL,
  evidence_digest TEXT NOT NULL,
  request_id TEXT NOT NULL,
  PRIMARY KEY (id),
  UNIQUE (product_id),
  UNIQUE (request_id),
  CONSTRAINT company_sale_window CHECK(approved_at>0 AND expires_at>approved_at AND expires_at<=approved_at+86400000),
  CONSTRAINT company_sale_parties CHECK(approved_by<>owner_id AND approved_by<>buyer_id AND buyer_id<>owner_id),
  CONSTRAINT company_sale_reference CHECK(length(trim(evidence_reference))>=10 AND length(evidence_digest)=64)
);
--> statement-breakpoint
CREATE TABLE company_sale_revocations (
  permit_id TEXT NOT NULL REFERENCES company_sale_permits(id),
  revoked_by TEXT NOT NULL REFERENCES users(id),
  revoked_at INTEGER NOT NULL,
  reason TEXT NOT NULL,
  PRIMARY KEY (permit_id),
  CONSTRAINT company_sale_revoke_reason CHECK(length(trim(reason))>=10)
);
--> statement-breakpoint
CREATE TABLE company_sale_lines (
  permit_id TEXT NOT NULL REFERENCES company_sale_permits(id),
  order_id TEXT NOT NULL REFERENCES orders(id),
  order_item_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (permit_id),
  UNIQUE (order_id),
  UNIQUE (order_item_id)
);
--> statement-breakpoint
CREATE TRIGGER company_sale_permit_source BEFORE INSERT ON company_sale_permits
WHEN EXISTS (SELECT 1 FROM company_sale_permits a
    WHERE a.id=NEW.id OR a.product_id=NEW.product_id OR a.request_id=NEW.request_id)
  OR NOT EXISTS (
    SELECT 1 FROM users admin
    JOIN user_roles authority ON authority.user_id=admin.id AND authority.role='super_admin'
    JOIN users buyer ON buyer.id=NEW.buyer_id AND buyer.status='active'
    JOIN user_roles customer ON customer.user_id=buyer.id AND customer.role='customer'
    JOIN account_email_verifications email ON email.user_id=buyer.id AND email.email=LOWER(buyer.email)
    JOIN seller_profiles s ON s.id=NEW.seller_id AND s.user_id=NEW.owner_id
    JOIN users owner_account ON owner_account.id=s.user_id AND owner_account.status='active'
    JOIN seller_participation_profiles sp ON sp.seller_id=s.id
    JOIN products p ON p.id=NEW.product_id AND p.seller_id=s.id
    JOIN product_offer_current offer ON offer.product_id=p.id AND offer.offer_id=NEW.offer_id AND offer.version_id=NEW.offer_version_id
    JOIN product_publication_heads publication ON publication.product_id=p.id AND publication.current_version_id=NEW.public_version_id
    JOIN managed_live_financial_scopes scope ON scope.id=NEW.financial_scope_id
    JOIN managed_live_invoice_series series ON series.financial_scope_id=scope.id
    WHERE admin.id=NEW.approved_by AND admin.status='active' AND email.verified_at IS NOT NULL
      AND s.status IN ('under_review','approved') AND sp.participation_route='managed_maker'
      AND sp.application_stage='approved_for_activation' AND p.status='published' AND p.return_eligible=1
      AND scope.series_prefix='HB' AND scope.series_version='HB-V1' AND scope.opening_number=1
      AND scope.reviewed_at<=NEW.approved_at
      AND NOT EXISTS (SELECT 1 FROM product_deletions d WHERE d.product_id=p.id)
      AND NOT EXISTS (SELECT 1 FROM seller_restrictions restriction WHERE restriction.seller_id=s.id
        AND (restriction.mode='disabled' OR (restriction.mode='suspended' AND restriction.suspended_until>NEW.approved_at)))
  )
BEGIN SELECT RAISE(ABORT,'company_sale_evidence_required'); END;
--> statement-breakpoint
CREATE TRIGGER company_sale_permit_update BEFORE UPDATE ON company_sale_permits
WHEN 1=1
BEGIN SELECT RAISE(ABORT,'company_sale_record_retained'); END;
--> statement-breakpoint
CREATE TRIGGER company_sale_permit_delete BEFORE DELETE ON company_sale_permits
WHEN 1=1
BEGIN SELECT RAISE(ABORT,'company_sale_record_retained'); END;
--> statement-breakpoint
CREATE TRIGGER company_sale_revoke_source BEFORE INSERT ON company_sale_revocations
WHEN EXISTS (SELECT 1 FROM company_sale_revocations r WHERE r.permit_id=NEW.permit_id)
  OR NOT EXISTS (
    SELECT 1 FROM company_sale_permits a
    JOIN users u ON u.id=NEW.revoked_by AND u.status='active'
    JOIN user_roles authority ON authority.user_id=u.id AND authority.role='super_admin'
    WHERE a.id=NEW.permit_id AND NEW.revoked_at>=a.approved_at
      AND NOT EXISTS (SELECT 1 FROM company_sale_lines l WHERE l.permit_id=a.id)
  )
BEGIN SELECT RAISE(ABORT,'company_sale_evidence_required'); END;
--> statement-breakpoint
CREATE TRIGGER company_sale_revoke_update BEFORE UPDATE ON company_sale_revocations
WHEN 1=1
BEGIN SELECT RAISE(ABORT,'company_sale_record_retained'); END;
--> statement-breakpoint
CREATE TRIGGER company_sale_revoke_delete BEFORE DELETE ON company_sale_revocations
WHEN 1=1
BEGIN SELECT RAISE(ABORT,'company_sale_record_retained'); END;
--> statement-breakpoint
CREATE TRIGGER company_sale_line_source BEFORE INSERT ON company_sale_lines
WHEN EXISTS (SELECT 1 FROM company_sale_lines l
    WHERE l.order_item_id=NEW.order_item_id OR l.permit_id=NEW.permit_id OR l.order_id=NEW.order_id)
  OR NOT EXISTS (
    SELECT 1 FROM company_sale_permits a JOIN orders o ON o.id=NEW.order_id AND o.customer_id=a.buyer_id
    WHERE a.id=NEW.permit_id AND a.approved_at<=NEW.created_at AND NEW.created_at<a.expires_at
      AND NOT EXISTS (SELECT 1 FROM company_sale_revocations r WHERE r.permit_id=a.id)
      AND NOT EXISTS (SELECT 1 FROM order_items i WHERE i.order_id=o.id OR i.id=NEW.order_item_id)
      AND o.created_at=NEW.created_at AND o.delivery_for='self' AND o.status='pending_payment'
      AND o.payment_mode='prepaid' AND o.payment_status='pending' AND o.currency='NPR'
      AND o.item_subtotal_paisa=10000 AND o.delivery_charge_paisa=12000 AND o.grand_total_paisa=22000
      AND o.buyer_platform_fee_paisa=0 AND o.seller_discount_paisa=0 AND o.tax_total_paisa=0
      AND o.wallet_credit_paisa=0 AND o.referral_discount_paisa=0 AND o.promo_discount_paisa=0
      AND json_extract(o.delivery_rate_snapshot_json,'$.ncm.deliveryType')='Door2Door'
      AND json_array_length(json_extract(o.delivery_rate_snapshot_json,'$.ncm.shipments'))=1
      AND json_extract(o.delivery_rate_snapshot_json,'$.ncm.shipments[0].sellerId')=a.seller_id
      AND json_extract(o.delivery_rate_snapshot_json,'$.ncm.shipments[0].amountPaisa')=12000
      AND json_extract(o.delivery_rate_snapshot_json,'$.ncm.shipments[0].originBranch')='BIRGUNJ'
      AND json_extract(o.delivery_rate_snapshot_json,'$.ncm.shipments[0].destinationBranch')='BIRGUNJ'
      AND EXISTS (
    SELECT 1 FROM users admin
    JOIN user_roles authority ON authority.user_id=admin.id AND authority.role='super_admin'
    JOIN users buyer ON buyer.id=a.buyer_id AND buyer.status='active'
    JOIN user_roles customer ON customer.user_id=buyer.id AND customer.role='customer'
    JOIN account_email_verifications email ON email.user_id=buyer.id AND email.email=LOWER(buyer.email)
    JOIN seller_profiles s ON s.id=a.seller_id AND s.user_id=a.owner_id
    JOIN users owner_account ON owner_account.id=s.user_id AND owner_account.status='active'
    JOIN seller_participation_profiles sp ON sp.seller_id=s.id
    JOIN products p ON p.id=a.product_id AND p.seller_id=s.id
    JOIN product_offer_current offer ON offer.product_id=p.id AND offer.offer_id=a.offer_id AND offer.version_id=a.offer_version_id
    JOIN product_publication_heads publication ON publication.product_id=p.id AND publication.current_version_id=a.public_version_id
    JOIN managed_live_financial_scopes scope ON scope.id=a.financial_scope_id
    JOIN managed_live_invoice_series series ON series.financial_scope_id=scope.id
    WHERE admin.id=a.approved_by AND admin.status='active' AND email.verified_at IS NOT NULL
      AND s.status IN ('under_review','approved') AND sp.participation_route='managed_maker'
      AND sp.application_stage='approved_for_activation' AND p.status='published' AND p.return_eligible=1
      AND scope.series_prefix='HB' AND scope.series_version='HB-V1' AND scope.opening_number=1
      AND scope.reviewed_at<=a.approved_at
      AND NOT EXISTS (SELECT 1 FROM product_deletions d WHERE d.product_id=p.id)
      AND NOT EXISTS (SELECT 1 FROM seller_restrictions restriction WHERE restriction.seller_id=s.id
        AND (restriction.mode='disabled' OR (restriction.mode='suspended' AND restriction.suspended_until>NEW.created_at)))
  )
  )
BEGIN SELECT RAISE(ABORT,'company_sale_evidence_required'); END;
--> statement-breakpoint
CREATE TRIGGER company_sale_line_update BEFORE UPDATE ON company_sale_lines
WHEN 1=1
BEGIN SELECT RAISE(ABORT,'company_sale_record_retained'); END;
--> statement-breakpoint
CREATE TRIGGER company_sale_line_delete BEFORE DELETE ON company_sale_lines
WHEN 1=1
BEGIN SELECT RAISE(ABORT,'company_sale_record_retained'); END;
--> statement-breakpoint
CREATE TRIGGER company_sale_exact_item BEFORE INSERT ON order_items
WHEN (NEW.commission_rule_version='company-owned-v1' OR EXISTS (
    SELECT 1 FROM company_sale_lines l WHERE l.order_id=NEW.order_id OR l.order_item_id=NEW.id))
  AND NOT EXISTS (SELECT 1 FROM company_sale_lines l JOIN company_sale_permits a ON a.id=l.permit_id
          JOIN offer_stock_reservations r ON r.id=NEW.offer_reservation_id AND r.offer_id=a.offer_id
          WHERE l.order_item_id=NEW.id AND l.order_id=NEW.order_id AND l.created_at=NEW.created_at
            AND a.product_id=NEW.product_id AND a.seller_id=NEW.seller_id AND r.version_id=a.offer_version_id
            AND r.customer_id=a.buyer_id AND r.state='reserved' AND r.quantity=1
            AND json_extract(r.snapshot_json,'$.publicVersionId')=a.public_version_id
            AND NEW.commission_rule_version='company-owned-v1' AND NEW.seller_agreement_version='company-owned-v1'
            AND NEW.commission_bps=0 AND NEW.commission_paisa=0 AND NEW.quantity=1
            AND NEW.unit_price_paisa=6000 AND NEW.line_total_paisa=6000 AND NEW.commission_base_paisa=6000
            AND NEW.return_eligible_snapshot=1 AND NEW.seller_discount_paisa=0
            AND NEW.platform_discount_paisa=0 AND NEW.tax_paisa=0)
BEGIN SELECT RAISE(ABORT,'company_sale_evidence_required'); END;
--> statement-breakpoint
CREATE TRIGGER company_sale_item_locked BEFORE UPDATE ON order_items
WHEN (NEW.commission_rule_version='company-owned-v1' OR OLD.commission_rule_version='company-owned-v1')
  AND NOT (NEW.commission_rule_version IS OLD.commission_rule_version AND NEW.seller_agreement_version IS OLD.seller_agreement_version
    AND NEW.order_id IS OLD.order_id AND NEW.id IS OLD.id AND NEW.seller_id IS OLD.seller_id AND NEW.product_id IS OLD.product_id
    AND NEW.commission_paisa=0 AND NEW.commission_bps=0 AND NEW.quantity=1 AND NEW.unit_price_paisa=6000
    AND NEW.line_total_paisa=6000 AND NEW.commission_base_paisa=6000)
BEGIN SELECT RAISE(ABORT,'company_sale_record_retained'); END;
--> statement-breakpoint
CREATE TRIGGER company_sale_item_retain BEFORE DELETE ON order_items
WHEN OLD.commission_rule_version='company-owned-v1'
BEGIN SELECT RAISE(ABORT,'company_sale_record_retained'); END;
--> statement-breakpoint
CREATE TRIGGER company_sale_fonepay_only BEFORE INSERT ON payments
WHEN EXISTS (SELECT 1 FROM company_sale_lines l WHERE l.order_id=NEW.order_id)
    AND NOT (NEW.provider='fonepay' AND NEW.method='bank' AND NEW.amount_paisa=22000 AND NEW.currency='NPR')
BEGIN SELECT RAISE(ABORT,'company_sale_fonepay_required'); END;
--> statement-breakpoint
CREATE TRIGGER company_sale_no_maker BEFORE INSERT ON managed_commercial_snapshots
WHEN EXISTS (SELECT 1 FROM company_sale_lines l WHERE l.order_item_id=NEW.order_item_id)
BEGIN SELECT RAISE(ABORT,'company_sale_no_maker'); END;
--> statement-breakpoint
CREATE TRIGGER company_sale_no_ledger_insert BEFORE INSERT ON seller_ledger_entries
WHEN EXISTS (SELECT 1 FROM company_sale_lines l WHERE l.order_item_id=NEW.order_item_id
    OR l.order_id=(SELECT f.order_id FROM refunds f WHERE f.id=NEW.refund_id))
BEGIN SELECT RAISE(ABORT,'company_sale_no_seller_ledger'); END;
--> statement-breakpoint
CREATE TRIGGER company_sale_no_seller_cost_insert BEFORE INSERT ON refund_cost_allocations
WHEN NEW.party='seller' AND EXISTS (SELECT 1 FROM company_sale_lines l
    JOIN refunds f ON f.order_id=l.order_id WHERE f.id=NEW.refund_id)
BEGIN SELECT RAISE(ABORT,'company_sale_no_seller_cost'); END;
--> statement-breakpoint
CREATE TRIGGER company_sale_no_ledger_update BEFORE UPDATE ON seller_ledger_entries
WHEN EXISTS (SELECT 1 FROM company_sale_lines l WHERE l.order_item_id=NEW.order_item_id
    OR l.order_id=(SELECT f.order_id FROM refunds f WHERE f.id=NEW.refund_id))
BEGIN SELECT RAISE(ABORT,'company_sale_no_seller_ledger'); END;
--> statement-breakpoint
CREATE TRIGGER company_sale_no_seller_cost_update BEFORE UPDATE ON refund_cost_allocations
WHEN NEW.party='seller' AND EXISTS (SELECT 1 FROM company_sale_lines l
    JOIN refunds f ON f.order_id=l.order_id WHERE f.id=NEW.refund_id)
BEGIN SELECT RAISE(ABORT,'company_sale_no_seller_cost'); END;
--> statement-breakpoint
DROP TRIGGER order_items_require_eligible_seller;
--> statement-breakpoint
CREATE TRIGGER order_items_require_eligible_seller BEFORE INSERT ON order_items
WHEN NEW.product_id IS NOT NULL AND NOT EXISTS (
 SELECT 1
 FROM products p
 JOIN seller_profiles s ON s.id=p.seller_id
 JOIN users u ON u.id=s.user_id
 LEFT JOIN seller_participation_profiles participation ON participation.seller_id=s.id
 WHERE p.id=NEW.product_id
   AND p.status='published'
   AND u.status='active'
   AND (
     (s.status='approved' AND (participation.participation_route IS NULL OR participation.participation_route='registered_seller'))
     OR (participation.participation_route='managed_maker'
          AND participation.application_stage='approved_for_activation'
          AND s.status IN ('under_review','approved') AND NEW.seller_id=s.id
          AND NEW.commission_rule_version='company-owned-v1'
          AND EXISTS(SELECT 1 FROM company_sale_lines l JOIN company_sale_permits a ON a.id=l.permit_id
            WHERE l.order_id=NEW.order_id AND l.order_item_id=NEW.id AND a.seller_id=s.id
              AND a.owner_id=s.user_id AND a.product_id=NEW.product_id))
     OR (
       participation.participation_route='managed_maker'
       AND participation.application_stage='active'
       AND participation.commercial_model IS NOT NULL
       AND participation.legal_seller_reference IS NOT NULL
       AND participation.invoice_issuer_reference IS NOT NULL
       AND (participation.payout_beneficiary_reference IS NOT NULL OR (
          participation.commercial_model='managed_sale_linked_percentage_v1' AND EXISTS (
            SELECT 1 FROM managed_live_activation_decisions a
            JOIN managed_live_clearances c ON c.id=a.clearance_id AND c.seller_id=a.seller_id AND c.owner_id=a.owner_id
            WHERE a.seller_id=s.id AND a.owner_id=s.user_id AND a.model=participation.commercial_model
              AND c.state='active' AND c.material_scope_digest=a.material_scope_digest
              AND NOT EXISTS(SELECT 1 FROM managed_live_activation_decisions newer WHERE newer.seller_id=s.id AND newer.revision>a.revision)
          )))
       AND participation.managed_agreement_version IS NOT NULL
       AND participation.managed_agreement_accepted_at IS NOT NULL
     )
   )
   AND NOT EXISTS (SELECT 1 FROM product_deletions d WHERE d.product_id=p.id)
   AND NOT EXISTS (
     SELECT 1 FROM seller_restrictions restriction
     WHERE restriction.seller_id=s.id AND (
       restriction.mode='disabled'
       OR (restriction.mode='suspended' AND restriction.suspended_until>CAST(strftime('%s','now') AS INTEGER)*1000)
     )
   )
)
BEGIN SELECT RAISE(ABORT, 'product_unavailable'); END;
--> statement-breakpoint
DROP TRIGGER managed_live_invoice_original_source;
--> statement-breakpoint
CREATE TRIGGER managed_live_invoice_original_source BEFORE INSERT ON managed_invoice_groups WHEN NEW.record_kind='live' AND NOT (
 EXISTS(SELECT 1 FROM managed_commercial_snapshots s JOIN order_items i ON i.id=s.order_item_id
   JOIN managed_live_financial_scopes f ON f.id=s.live_financial_scope_id
   WHERE i.order_id=NEW.order_id AND s.record_kind='live'
   AND ((json_type(NEW.snapshot_json,'$.shop') IS NULL AND s.invoice_issuer_reference=NEW.issuer_reference)
    OR (NEW.issuer_reference='shop:'||i.seller_id AND i.seller_id=s.seller_id
     AND i.seller_id=json_extract(NEW.snapshot_json,'$.shop.id')
     AND s.invoice_issuer_reference=json_extract(NEW.snapshot_json,'$.issuer.reference')
     AND json_extract(NEW.snapshot_json,'$.issuer.kind')='company'))
   AND f.id=json_extract(NEW.snapshot_json,'$.financialScopeId')
   AND f.issuer_model=json_extract(NEW.snapshot_json,'$.issuerModel')
   AND f.issuer_scope_digest=json_extract(NEW.snapshot_json,'$.issuerScopeDigest'))
 OR EXISTS(SELECT 1 FROM company_sale_lines l
   JOIN company_sale_permits a ON a.id=l.permit_id
   JOIN order_items i ON i.id=l.order_item_id AND i.order_id=l.order_id AND i.seller_id=a.seller_id
   JOIN managed_live_financial_scopes f ON f.id=a.financial_scope_id
   WHERE i.order_id=NEW.order_id AND NEW.issuer_reference='shop:'||i.seller_id
   AND i.commission_rule_version='company-owned-v1' AND i.product_id=a.product_id
   AND i.seller_id=json_extract(NEW.snapshot_json,'$.shop.id')
   AND json_extract(NEW.snapshot_json,'$.issuer.kind')='company'
   AND f.company_entity_reference=json_extract(NEW.snapshot_json,'$.issuer.reference')
   AND f.id=json_extract(NEW.snapshot_json,'$.financialScopeId')
   AND f.issuer_model=json_extract(NEW.snapshot_json,'$.issuerModel')
   AND f.issuer_scope_digest=json_extract(NEW.snapshot_json,'$.issuerScopeDigest')
   AND json_extract(NEW.snapshot_json,'$.issuer.pan')=json_extract(f.issuer_snapshot_json,'$.taxRegistrationNumber')
   AND json_extract(NEW.snapshot_json,'$.issuer.legalName')=json_extract(f.issuer_snapshot_json,'$.legalName')
   AND json_extract(NEW.snapshot_json,'$.goodsPaisa')=10000 AND json_extract(NEW.snapshot_json,'$.deliveryPaisa')=12000
   AND json_extract(NEW.snapshot_json,'$.totalPaisa')=22000 AND json_type(NEW.snapshot_json,'$.taxDocument')='false'
   AND json_extract(NEW.snapshot_json,'$.items[0].orderItemId')=i.id
   AND NOT EXISTS (SELECT 1 FROM managed_commercial_snapshots ms WHERE ms.order_item_id=i.id))
 OR EXISTS(SELECT 1 FROM order_items i JOIN seller_profiles p ON p.id=i.seller_id
   WHERE i.order_id=NEW.order_id AND NEW.issuer_reference='shop:'||i.seller_id
   AND i.seller_id=json_extract(NEW.snapshot_json,'$.shop.id')
   AND json_extract(NEW.snapshot_json,'$.issuer.kind')='registered'
   AND json_extract(NEW.snapshot_json,'$.issuer.reference')='registered:'||i.seller_id
   AND json_extract(NEW.snapshot_json,'$.issuerModel')='registered_shop_v1'
   AND json_type(NEW.snapshot_json,'$.financialScopeId') IS NULL
   AND p.status='approved' AND p.tax_mode IN ('PAN','VAT','BOTH') AND p.tax_mode=json_extract(NEW.snapshot_json,'$.issuer.taxMode')
   AND json_type(NEW.snapshot_json,'$.taxDocument')='false'
   AND length(p.tax_registration_number)=9 AND p.tax_registration_number=json_extract(NEW.snapshot_json,'$.issuer.pan')
   AND p.legal_name=json_extract(NEW.snapshot_json,'$.issuer.legalName')
   AND NOT EXISTS(SELECT 1 FROM seller_participation_profiles sp WHERE sp.seller_id=p.id AND sp.participation_route='managed_maker')
   AND NOT EXISTS(SELECT 1 FROM managed_commercial_snapshots ms WHERE ms.order_item_id=i.id))
) BEGIN SELECT RAISE(ABORT,'managed_live_invoice_original_source_required'); END;
--> statement-breakpoint
DROP TRIGGER order_item_pricing_snapshot_insert;
--> statement-breakpoint
CREATE TRIGGER order_item_pricing_snapshot_insert BEFORE INSERT ON order_item_pricing_snapshots BEGIN
  SELECT CASE WHEN EXISTS(
    SELECT 1 FROM order_item_pricing_snapshots WHERE order_item_id=NEW.order_item_id
  ) THEN RAISE(ABORT,'order_item_pricing_immutable') END;
  SELECT CASE WHEN NOT json_valid(NEW.snapshot_json) THEN RAISE(ABORT,'order_item_pricing_mismatch') END;
  SELECT CASE WHEN NOT EXISTS(
    SELECT 1
    FROM order_items AS item
    JOIN orders AS purchase ON purchase.id=item.order_id
    JOIN order_item_offer_snapshots AS offer ON offer.order_item_id=item.id
      AND offer.reservation_id=item.offer_reservation_id AND offer.legacy_mapping=0
    LEFT JOIN managed_commercial_snapshots AS managed ON managed.order_item_id=item.id
    LEFT JOIN business_setting_versions AS policy ON policy.setting_key='price_addition_policy'
      AND policy.status='published' AND policy.version=(
        SELECT MAX(latest.version) FROM business_setting_versions latest
        WHERE latest.setting_key='price_addition_policy' AND latest.status='published')
    WHERE ((policy.id IS NULL AND json_extract(NEW.snapshot_json,'$.policyVersion') IS NULL) OR (
        policy.version>0 AND json_type(NEW.snapshot_json,'$.policyVersion')='integer' AND json_extract(NEW.snapshot_json,'$.policyVersion')=policy.version
        AND json_type(policy.value_json,'$.enabled')='true'
        AND json_type(policy.value_json,'$.thresholdPaisa')='integer' AND json_extract(policy.value_json,'$.thresholdPaisa') BETWEEN 100 AND 100000000
        AND json_type(policy.value_json,'$.lowAdditionPaisa')='integer' AND json_extract(policy.value_json,'$.lowAdditionPaisa') BETWEEN 0 AND 100000000
        AND json_type(policy.value_json,'$.highAdditionPaisa')='integer' AND json_extract(policy.value_json,'$.highAdditionPaisa') BETWEEN 0 AND 100000000
        AND json_type(policy.value_json,'$.nonReturnableBps')='integer' AND json_extract(policy.value_json,'$.nonReturnableBps') BETWEEN 0 AND 10000
        AND json_extract(policy.value_json,'$.thresholdPaisa') % 100=0 AND json_extract(policy.value_json,'$.lowAdditionPaisa') % 100=0 AND json_extract(policy.value_json,'$.highAdditionPaisa') % 100=0))
      AND (
        item.id=NEW.order_item_id AND item.order_id=NEW.order_id AND item.created_at=NEW.created_at
        AND json_extract(NEW.snapshot_json,'$.ruleVersion')='variant-price-addition-v1'
        AND json_extract(NEW.snapshot_json,'$.offerId')=offer.offer_id
        AND json_extract(NEW.snapshot_json,'$.offerVersionId')=offer.version_id
        AND json_extract(NEW.snapshot_json,'$.publicVersionId')=json_extract(offer.snapshot_json,'$.publicVersionId')
        AND json_type(NEW.snapshot_json,'$.publicVersionId')='text'
        AND json_type(NEW.snapshot_json,'$.returnEligible') IN ('true','false')
        AND json_extract(NEW.snapshot_json,'$.returnEligible')=item.return_eligible_snapshot
      )
      AND (
        json_type(NEW.snapshot_json,'$.quantity')='integer'
        AND json_extract(NEW.snapshot_json,'$.quantity')=item.quantity
        AND item.quantity BETWEEN 1 AND 1000
        AND json_type(NEW.snapshot_json,'$.sellerBasePaisa')='integer'
        AND json_extract(NEW.snapshot_json,'$.sellerBasePaisa')=item.unit_price_paisa
        AND json_extract(offer.snapshot_json,'$.sellingPaisa')=item.unit_price_paisa
        AND item.unit_price_paisa BETWEEN 1 AND 9007199254740991
        AND json_type(NEW.snapshot_json,'$.additionPaisa')='integer'
        AND json_extract(NEW.snapshot_json,'$.additionPaisa') BETWEEN 0 AND 9007199254740991
        AND json_extract(NEW.snapshot_json,'$.additionPaisa')=CASE
          WHEN policy.id IS NOT NULL THEN CASE
            WHEN item.return_eligible_snapshot=1 THEN CASE WHEN item.unit_price_paisa<json_extract(policy.value_json,'$.thresholdPaisa')
              THEN json_extract(policy.value_json,'$.lowAdditionPaisa') ELSE json_extract(policy.value_json,'$.highAdditionPaisa') END
            ELSE 100 * (CAST(item.unit_price_paisa / 1000000 AS INTEGER) * json_extract(policy.value_json,'$.nonReturnableBps')
              + CAST(((item.unit_price_paisa % 1000000) * json_extract(policy.value_json,'$.nonReturnableBps') + 500000) / 1000000 AS INTEGER))
          END
          WHEN item.return_eligible_snapshot=1 THEN CASE WHEN item.unit_price_paisa<40000 THEN 4000 ELSE 8000 END
          ELSE 100 * (CAST(item.unit_price_paisa / 2000 AS INTEGER)
            + CASE WHEN item.unit_price_paisa % 2000 >= 1000 THEN 1 ELSE 0 END)
        END
      )
      AND (
        json_type(NEW.snapshot_json,'$.customerUnitPaisa')='integer'
        AND json_extract(NEW.snapshot_json,'$.customerUnitPaisa') BETWEEN 1 AND 9007199254740991
        AND json_extract(NEW.snapshot_json,'$.customerUnitPaisa')=item.unit_price_paisa+json_extract(NEW.snapshot_json,'$.additionPaisa')
        AND json_type(NEW.snapshot_json,'$.discounts.sellerFundedPaisa')='integer'
        AND json_extract(NEW.snapshot_json,'$.discounts.sellerFundedPaisa')=item.seller_discount_paisa
        AND item.seller_discount_paisa>=0
        AND item.line_total_paisa=item.unit_price_paisa*item.quantity-item.seller_discount_paisa
        AND item.line_total_paisa BETWEEN 0 AND 9007199254740991
      )
      AND (
        json_type(NEW.snapshot_json,'$.discounts.platformPromoPaisa')='integer'
        AND json_extract(NEW.snapshot_json,'$.discounts.platformPromoPaisa')=item.promo_discount_paisa
        AND json_type(NEW.snapshot_json,'$.discounts.platformReferralPaisa')='integer'
        AND json_extract(NEW.snapshot_json,'$.discounts.platformReferralPaisa')=item.referral_discount_paisa
        AND item.platform_discount_paisa=item.promo_discount_paisa+item.referral_discount_paisa
        AND json_type(NEW.snapshot_json,'$.discounts.promoCampaignId') IN ('text','null')
        AND json_extract(NEW.snapshot_json,'$.discounts.promoCampaignId') IS purchase.promo_campaign_id
        AND json_type(NEW.snapshot_json,'$.discounts.promoVersion') IN ('integer','null')
        AND json_extract(NEW.snapshot_json,'$.discounts.promoVersion') IS purchase.promo_revision
      )
      AND (
        json_type(NEW.snapshot_json,'$.taxPaisa')='integer'
        AND json_extract(NEW.snapshot_json,'$.taxPaisa')=item.tax_paisa AND item.tax_paisa>=0
        AND json_type(NEW.snapshot_json,'$.customerSubtotalPaisa')='integer'
        AND json_extract(NEW.snapshot_json,'$.customerSubtotalPaisa') BETWEEN 1 AND 9007199254740991
        AND json_extract(NEW.snapshot_json,'$.customerSubtotalPaisa')=json_extract(NEW.snapshot_json,'$.customerUnitPaisa')*item.quantity
        AND item.seller_discount_paisa+item.platform_discount_paisa<=json_extract(NEW.snapshot_json,'$.customerSubtotalPaisa')
        AND json_type(NEW.snapshot_json,'$.customerTotalPaisa')='integer'
        AND json_extract(NEW.snapshot_json,'$.customerTotalPaisa') BETWEEN 0 AND 9007199254740991
        AND json_extract(NEW.snapshot_json,'$.customerTotalPaisa')=
          json_extract(NEW.snapshot_json,'$.customerSubtotalPaisa')-item.seller_discount_paisa-item.platform_discount_paisa+item.tax_paisa
      )
      AND (
        json_type(NEW.snapshot_json,'$.creditAppliedPaisa')='integer'
        AND json_extract(NEW.snapshot_json,'$.creditAppliedPaisa') BETWEEN 0 AND purchase.wallet_credit_paisa
        AND json_type(NEW.snapshot_json,'$.cashPayablePaisa')='integer'
        AND json_extract(NEW.snapshot_json,'$.cashPayablePaisa') BETWEEN 0 AND 9007199254740991
        AND json_extract(NEW.snapshot_json,'$.cashPayablePaisa')=
          json_extract(NEW.snapshot_json,'$.customerTotalPaisa')-json_extract(NEW.snapshot_json,'$.creditAppliedPaisa')
      )
      AND (
        json_extract(NEW.snapshot_json,'$.commission.ruleVersion')=item.commission_rule_version
        AND json_type(NEW.snapshot_json,'$.commission.settingVersionId') IN ('text','null')
        AND json_type(NEW.snapshot_json,'$.commission.acceptanceId') IN ('text','null')
        AND json_type(NEW.snapshot_json,'$.commission.bps')='integer'
        AND json_type(NEW.snapshot_json,'$.commission.basePaisa')='integer'
        AND json_extract(NEW.snapshot_json,'$.commission.basePaisa')=item.line_total_paisa
        AND json_type(NEW.snapshot_json,'$.commission.amountPaisa')='integer'
        AND json_extract(NEW.snapshot_json,'$.commission.amountPaisa') BETWEEN 0 AND item.line_total_paisa
        AND (
          (json_extract(NEW.snapshot_json,'$.commission.kind')='registered'
            AND managed.order_item_id IS NULL AND item.commission_rule_version<>'company-owned-v1'
            AND json_extract(NEW.snapshot_json,'$.commission.agreementVersion')=item.seller_agreement_version
            AND json_extract(NEW.snapshot_json,'$.commission.bps')=item.commission_bps
            AND json_extract(NEW.snapshot_json,'$.commission.basePaisa')=item.commission_base_paisa
            AND json_extract(NEW.snapshot_json,'$.commission.amountPaisa')=item.commission_paisa
          ) OR
          (json_extract(NEW.snapshot_json,'$.commission.kind')='company_owned'
            AND managed.order_item_id IS NULL AND item.commission_rule_version='company-owned-v1'
            AND json_extract(NEW.snapshot_json,'$.commission.agreementVersion')='company-owned-v1'
            AND json_type(NEW.snapshot_json,'$.commission.settingVersionId')='null'
            AND json_extract(NEW.snapshot_json,'$.commission.bps')=0 AND json_extract(NEW.snapshot_json,'$.commission.amountPaisa')=0
            AND json_extract(NEW.snapshot_json,'$.customerTotalPaisa')=10000 AND json_extract(NEW.snapshot_json,'$.cashPayablePaisa')=10000
            AND EXISTS(SELECT 1 FROM company_sale_lines l WHERE l.order_id=item.order_id AND l.order_item_id=item.id
              AND l.permit_id=json_extract(NEW.snapshot_json,'$.commission.acceptanceId'))
          ) OR
          (json_extract(NEW.snapshot_json,'$.commission.kind')='managed_sale_linked'
            AND managed.record_kind='live' AND managed.commercial_model='managed_sale_linked_percentage_v1'
            AND managed.seller_id=item.seller_id
            AND managed.product_value_paisa=item.unit_price_paisa*item.quantity
            AND managed.maker_funded_discount_paisa=item.seller_discount_paisa
            AND managed.platform_funded_discount_paisa=item.platform_discount_paisa
            AND json_extract(NEW.snapshot_json,'$.commission.agreementVersion')=managed.agreement_version
            AND json_extract(NEW.snapshot_json,'$.commission.settingVersionId') IS managed.terms_setting_version_id
            AND json_extract(NEW.snapshot_json,'$.commission.acceptanceId') IS managed.accepted_managed_detail_id
            AND json_extract(NEW.snapshot_json,'$.commission.bps')=managed.platform_retention_bps
            AND json_extract(NEW.snapshot_json,'$.commission.basePaisa')=managed.eligible_base_paisa
            AND json_extract(NEW.snapshot_json,'$.commission.amountPaisa')=managed.platform_retained_paisa
          )
        )
      )
  ) THEN RAISE(ABORT,'order_item_pricing_mismatch') END;
END;
